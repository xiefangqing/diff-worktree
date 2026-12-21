import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import type { ChildProcess } from "node:child_process";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

import { afterEach, describe, expect, it, vi } from "vitest";

import { createServer } from "../src/server/createServer";
import {
  buildMarkdownPreviewCommand,
  closeMarkdownPreview,
  findCachedMdPreviewCli,
  openMarkdownPreview,
} from "../src/server/services/markdownPreviewService";

const createdDirs: string[] = [];
const activeServers: Server[] = [];

function makeTempRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "diff-worktree-md-preview-"));
  createdDirs.push(dir);
  return dir;
}

function createFakeChild(pid: number) {
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const child = Object.assign(new EventEmitter(), {
    pid,
    killed: false,
    exitCode: null,
    signalCode: null,
    stdout,
    stderr,
    kill: vi.fn(),
    unref: vi.fn(),
  }) as unknown as ChildProcess & { stdout: PassThrough; stderr: PassThrough };

  return child;
}

afterEach(async () => {
  closeMarkdownPreview();

  while (activeServers.length > 0) {
    const server = activeServers.pop();
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }

  while (createdDirs.length > 0) {
    const dir = createdDirs.pop();
    if (dir) {
      fs.rmSync(dir, { force: true, recursive: true });
    }
  }
});

describe("markdownPreviewService", () => {
  it("prefers direct node execution when a cached md-preview cli exists and falls back to npx otherwise", () => {
    const directCmd = buildMarkdownPreviewCommand(
      "C:\\repo\\docs\\guide.md",
      "win32",
      "C:\\cache\\bin\\cli.mjs",
    );
    expect(directCmd).toEqual({
      command: process.execPath,
      args: ["C:\\cache\\bin\\cli.mjs", "C:\\repo\\docs\\guide.md"],
      options: {},
    });

    const winNpxCliCmd = buildMarkdownPreviewCommand(
      "C:\\repo\\docs\\a&b.md",
      "win32",
      undefined,
      "C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npx-cli.js",
    );
    expect(winNpxCliCmd).toEqual({
      command: process.execPath,
      args: [
        "C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npx-cli.js",
        "-y",
        "@xiefangqing/md-preview",
        "C:\\repo\\docs\\a&b.md",
      ],
      options: {},
    });

    const winCmd = buildMarkdownPreviewCommand("C:\\repo\\docs\\需求 说明.md", "win32");
    expect(winCmd.args.slice(0, 3)).toEqual(["/d", "/s", "/c"]);
    expect(winCmd.args[3]).toBe('"npx -y @xiefangqing/md-preview "C:\\repo\\docs\\需求 说明.md""');
    expect(winCmd.options).toEqual({ windowsVerbatimArguments: true });

    expect(() =>
      buildMarkdownPreviewCommand("C:\\repo\\docs\\a&calc.md", "win32"),
    ).toThrow(/shell metacharacters/i);

    const posixCmd = buildMarkdownPreviewCommand("/repo/docs/guide.md", "darwin");
    expect(posixCmd).toEqual({
      command: "npx",
      args: ["-y", "@xiefangqing/md-preview", "/repo/docs/guide.md"],
      options: {},
    });
  });

  it("locates the newest cached md-preview cli.mjs inside npm _npx cache directories", () => {
    const cacheRoot = makeTempRepo();
    const olderCli = path.join(
      cacheRoot,
      "_npx",
      "hash-old",
      "node_modules",
      "@xiefangqing",
      "md-preview",
      "bin",
      "cli.mjs",
    );
    const newerCli = path.join(
      cacheRoot,
      "_npx",
      "hash-new",
      "node_modules",
      "@xiefangqing",
      "md-preview",
      "bin",
      "cli.mjs",
    );

    fs.mkdirSync(path.dirname(olderCli), { recursive: true });
    fs.mkdirSync(path.dirname(newerCli), { recursive: true });
    fs.writeFileSync(olderCli, "// old\n");
    fs.writeFileSync(newerCli, "// new\n");
    fs.utimesSync(olderCli, new Date(1_000_000), new Date(1_000_000));
    fs.utimesSync(newerCli, new Date(2_000_000), new Date(2_000_000));

    expect(findCachedMdPreviewCli({ npmCacheDirs: [cacheRoot] })).toBe(newerCli);
  });

  it("waits until stdout prints the preview URL before resolving, keeps windowsHide on Windows, and kills the previous tree on replacement", async () => {
    const repoRoot = makeTempRepo();
    const docsDir = path.join(repoRoot, "docs");
    fs.mkdirSync(docsDir, { recursive: true });
    fs.writeFileSync(path.join(docsDir, "guide.md"), "# Guide\n", "utf8");
    fs.writeFileSync(path.join(docsDir, "notes.md"), "# Notes\n", "utf8");

    const spawnedChildren: ReturnType<typeof createFakeChild>[] = [];
    let nextPid = 4100;
    const spawnSpy = vi.fn((command: string) => {
      const child = createFakeChild(command === "taskkill" ? 9999 : (nextPid += 1));
      if (command !== "taskkill") {
        spawnedChildren.push(child);
      }
      queueMicrotask(() => child.emit("spawn"));
      return child;
    });

    const firstPromise = openMarkdownPreview(repoRoot, "docs/guide.md", spawnSpy, {
      platform: "win32",
      resolveCliPath: () => "C:\\cache\\md-preview\\bin\\cli.mjs",
    });

    // Not resolved yet merely because spawn fired; must wait for ready URL on stdout.
    let firstResolved = false;
    void firstPromise.then(() => {
      firstResolved = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(firstResolved).toBe(false);

    spawnedChildren[0]!.stdout.write("正在预览 guide.md\nhttp://localhost:51234\n");
    const first = await firstPromise;

    expect(first).toEqual({ path: "docs/guide.md", url: "http://localhost:51234" });
    expect(spawnSpy).toHaveBeenCalledTimes(1);
    expect(spawnSpy.mock.calls[0]?.[0]).toBe(process.execPath);
    expect(spawnSpy.mock.calls[0]?.[2]).toMatchObject({
      cwd: repoRoot,
      detached: false,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });

    const secondPromise = openMarkdownPreview(repoRoot, "docs/notes.md", spawnSpy, {
      platform: "win32",
      resolveCliPath: () => "C:\\cache\\md-preview\\bin\\cli.mjs",
    });
    spawnedChildren[1]!.stdout.write("http://localhost:51235\n");
    const second = await secondPromise;

    expect(second).toEqual({ path: "docs/notes.md", url: "http://localhost:51235" });
    expect(spawnSpy).toHaveBeenCalledTimes(3);
    expect(spawnSpy.mock.calls[1]).toEqual([
      "taskkill",
      ["/pid", "4101", "/t", "/f"],
      { stdio: "ignore", windowsHide: true },
    ]);

    closeMarkdownPreview(spawnSpy, { platform: "win32" });
    expect(spawnSpy).toHaveBeenCalledTimes(4);
    expect(spawnSpy.mock.calls[3]).toEqual([
      "taskkill",
      ["/pid", "4102", "/t", "/f"],
      { stdio: "ignore", windowsHide: true },
    ]);
  });

  it("surfaces stderr when the preview server exits before becoming ready", async () => {
    const repoRoot = makeTempRepo();
    fs.writeFileSync(path.join(repoRoot, "broken.md"), "# Broken\n", "utf8");

    const spawnSpy = vi.fn(() => {
      const child = createFakeChild(6001);
      queueMicrotask(() => {
        child.stderr.write("md-preview 启动失败：端口被占用\n");
        child.emit("exit", 1);
      });
      return child;
    });

    await expect(
      openMarkdownPreview(repoRoot, "broken.md", spawnSpy, {
        platform: "win32",
        resolveCliPath: () => undefined,
      }),
    ).rejects.toThrow(/端口被占用/);
  });

  it("uses a detached process group on POSIX and kills the previous group on replacement", async () => {
    const repoRoot = makeTempRepo();
    fs.writeFileSync(path.join(repoRoot, "a.md"), "# A\n", "utf8");
    fs.writeFileSync(path.join(repoRoot, "b.md"), "# B\n", "utf8");

    const killGroup = vi.fn();
    let nextPid = 5200;
    const spawnSpy = vi.fn(() => {
      const child = createFakeChild((nextPid += 1));
      queueMicrotask(() => {
        child.emit("spawn");
        child.stdout.write(`http://localhost:${nextPid}\n`);
      });
      return child;
    });

    await openMarkdownPreview(repoRoot, "a.md", spawnSpy, {
      platform: "darwin",
      killProcessGroup: killGroup,
      resolveCliPath: () => undefined,
    });
    expect(spawnSpy.mock.calls[0]?.[2]).toMatchObject({
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });

    await openMarkdownPreview(repoRoot, "b.md", spawnSpy, {
      platform: "darwin",
      killProcessGroup: killGroup,
      resolveCliPath: () => undefined,
    });
    expect(killGroup).toHaveBeenCalledWith(5201, "SIGTERM");

    closeMarkdownPreview(spawnSpy, { platform: "darwin", killProcessGroup: killGroup });
    expect(killGroup).toHaveBeenCalledWith(5202, "SIGTERM");
  });

  it("rejects non-markdown, outside-repo, and missing files", async () => {
    const repoRoot = makeTempRepo();
    fs.writeFileSync(path.join(repoRoot, "index.ts"), "export {};\n", "utf8");

    await expect(openMarkdownPreview(repoRoot, "index.ts")).rejects.toThrow(/Only \.md files/i);
    await expect(openMarkdownPreview(repoRoot, "../outside.md")).rejects.toThrow(
      /outside the repository/i,
    );
    await expect(openMarkdownPreview(repoRoot, "missing.md")).rejects.toThrow(/File not found/i);
  });

  it("terminates a pending preview process and cancels its promise when superseded before ready", async () => {
    const repoRoot = makeTempRepo();
    fs.writeFileSync(path.join(repoRoot, "first.md"), "# First\n", "utf8");
    fs.writeFileSync(path.join(repoRoot, "second.md"), "# Second\n", "utf8");

    const spawnedChildren: ReturnType<typeof createFakeChild>[] = [];
    let nextPid = 7100;
    const spawnSpy = vi.fn((command: string) => {
      const child = createFakeChild(command === "taskkill" ? 9999 : (nextPid += 1));
      if (command !== "taskkill") {
        spawnedChildren.push(child);
      }
      queueMicrotask(() => child.emit("spawn"));
      return child;
    });

    const firstPromise = openMarkdownPreview(repoRoot, "first.md", spawnSpy, {
      platform: "win32",
      resolveCliPath: () => "C:\\cache\\md-preview\\bin\\cli.mjs",
    });

    const secondPromise = openMarkdownPreview(repoRoot, "second.md", spawnSpy, {
      platform: "win32",
      resolveCliPath: () => "C:\\cache\\md-preview\\bin\\cli.mjs",
    });

    await expect(firstPromise).rejects.toThrow(/cancelled/i);
    expect(spawnSpy.mock.calls[1]).toEqual([
      "taskkill",
      ["/pid", "7101", "/t", "/f"],
      { stdio: "ignore", windowsHide: true },
    ]);

    spawnedChildren[1]!.stdout.write("http://localhost:52002\n");
    await expect(secondPromise).resolves.toEqual({
      path: "second.md",
      url: "http://localhost:52002",
    });
  });

  it("validates requests on POST /api/markdown-preview", async () => {
    const repoRoot = makeTempRepo();
    const app = createServer({ repoRoot });
    const server = await new Promise<Server>((resolve) => {
      const next = app.listen(0, () => resolve(next));
    });
    activeServers.push(server);
    const { port } = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;

    const badTypeRes = await fetch(`${baseUrl}/api/markdown-preview`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: "src/app.ts" }),
    });
    expect(badTypeRes.status).toBe(400);

    const missingRes = await fetch(`${baseUrl}/api/markdown-preview`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: "docs/missing.md" }),
    });
    expect(missingRes.status).toBe(404);
  });
});
