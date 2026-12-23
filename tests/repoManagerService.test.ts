import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Server } from "node:http";
import { execFileSync } from "node:child_process";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createServer } from "../src/server/createServer";
import { REPO_ROOT_HEADER } from "../src/server/repoContext";
import {
  expandHomePath,
  listDirectories,
  listRecentRepos,
  pickFolderNative,
  recordRecentRepo,
  removeRecentRepo,
  resolveGitRepository,
  stripSurroundingQuotes,
} from "../src/server/services/repoManagerService";

const createdDirs: string[] = [];
let originalXdgConfigHome: string | undefined;

function makeTempDir(prefix: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  createdDirs.push(dir);
  return dir;
}

function runGit(cwd: string, args: string[]) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
  }).trim();
}

function createGitRepo(prefix: string, branch = "main") {
  const repoRoot = makeTempDir(prefix);
  runGit(repoRoot, ["init", `--initial-branch=${branch}`]);
  runGit(repoRoot, ["config", "user.name", "Test User"]);
  runGit(repoRoot, ["config", "user.email", "test@example.com"]);
  fs.writeFileSync(path.join(repoRoot, "README.md"), `# ${branch}\n`, "utf8");
  runGit(repoRoot, ["add", "README.md"]);
  runGit(repoRoot, ["commit", "-m", "init"]);
  return repoRoot;
}

async function startTestServer(repoRoot: string) {
  const app = createServer({ repoRoot });
  const server = await new Promise<Server>((resolve, reject) => {
    const nextServer = app.listen(0, "127.0.0.1", () => resolve(nextServer));
    nextServer.on("error", reject);
  });

  const addr = server.address();
  if (!addr || typeof addr === "string") {
    throw new Error("Expected numeric port");
  }

  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

beforeEach(() => {
  originalXdgConfigHome = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = makeTempDir("diff-worktree-xdg-");
});

afterEach(() => {
  if (originalXdgConfigHome === undefined) {
    delete process.env.XDG_CONFIG_HOME;
  } else {
    process.env.XDG_CONFIG_HOME = originalXdgConfigHome;
  }

  while (createdDirs.length > 0) {
    const dir = createdDirs.pop();
    if (dir) {
      fs.rmSync(dir, { force: true, recursive: true, maxRetries: 5, retryDelay: 50 });
    }
  }
});

describe("repoManagerService", () => {
  it("strips surrounding quotes and expands tilde paths", () => {
    expect(stripSurroundingQuotes('  "C:\\work\\repo"  ')).toBe("C:\\work\\repo");
    expect(stripSurroundingQuotes("'/tmp/repo'")).toBe("/tmp/repo");
    expect(expandHomePath("~", "/Users/alice")).toBe("/Users/alice");
    expect(expandHomePath("~/code/app", "/Users/alice")).toBe(path.join("/Users/alice", "code/app"));
  });

  it("resolves repository roots from subdirectories and rejects non-git folders", () => {
    const repoRoot = createGitRepo("diff-worktree-resolve-");
    const nestedDir = path.join(repoRoot, "src", "nested");
    fs.mkdirSync(nestedDir, { recursive: true });

    expect(resolveGitRepository(`"${nestedDir}"`)).toBe(repoRoot);

    const nonGitDir = makeTempDir("diff-worktree-nongit-");
    expect(() => resolveGitRepository(nonGitDir)).toThrow(/No Git repository found/i);
    expect(() => resolveGitRepository(path.join(nonGitDir, "does-not-exist"))).toThrow(
      /Directory not found/i,
    );
  });

  it("persists, deduplicates, lists, and removes recent repositories", () => {
    const repoA = createGitRepo("diff-worktree-recent-a-");
    const repoB = createGitRepo("diff-worktree-recent-b-");

    recordRecentRepo(repoA);
    recordRecentRepo(repoB);
    const ordered = recordRecentRepo(repoA);

    expect(ordered.map((item) => item.path)).toEqual([repoA, repoB]);
    expect(ordered.every((item) => item.exists)).toBe(true);

    const listed = listRecentRepos();
    expect(listed.map((item) => item.path)).toEqual([repoA, repoB]);

    const afterRemove = removeRecentRepo(repoA);
    expect(afterRemove.map((item) => item.path)).toEqual([repoB]);
  });

  it("lists subdirectories with git repository markers and prefix filtering", () => {
    const workspace = makeTempDir("diff-worktree-dirs-");
    const gitRepoDir = path.join(workspace, "alpha-repo");
    const plainDir = path.join(workspace, "alpha-plain");
    const hiddenDir = path.join(workspace, ".hidden-dir");
    fs.mkdirSync(path.join(gitRepoDir, ".git"), { recursive: true });
    fs.mkdirSync(plainDir, { recursive: true });
    fs.mkdirSync(hiddenDir, { recursive: true });
    fs.writeFileSync(path.join(workspace, "notes.txt"), "hello", "utf8");

    const allDirs = listDirectories(`${workspace}${path.sep}`);
    expect(allDirs.baseDir).toBe(workspace);
    expect(allDirs.entries).toEqual([
      { name: "alpha-repo", path: gitRepoDir, isGitRepo: true },
      { name: "alpha-plain", path: plainDir, isGitRepo: false },
    ]);

    const filtered = listDirectories(path.join(workspace, "alpha-p"));
    expect(filtered.entries).toEqual([
      { name: "alpha-plain", path: plainDir, isGitRepo: false },
    ]);
  });

  it("handles native folder picker responses across win32, darwin, and linux", async () => {
    const winExec = vi.fn().mockResolvedValue({ stdout: "C:\\work\\repo-a\r\n", stderr: "" });
    const winResult = await pickFolderNative(undefined, {
      platform: "win32",
      execFileAsync: winExec,
    });
    expect(winResult).toEqual({ cancelled: false, path: "C:\\work\\repo-a" });
    expect(winExec).toHaveBeenCalledWith(
      "powershell.exe",
      expect.arrayContaining(["-STA", "-Command"]),
      expect.objectContaining({ windowsHide: true }),
    );

    const macCancelExec = vi.fn().mockRejectedValue(
      Object.assign(new Error("User canceled. (-128)"), { stderr: "execution error: User canceled. (-128)" }),
    );
    expect(
      await pickFolderNative(undefined, { platform: "darwin", execFileAsync: macCancelExec }),
    ).toEqual({ cancelled: true });

    const linuxFallbackExec = vi
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error("not found"), { code: "ENOENT" }))
      .mockResolvedValueOnce({ stdout: "/home/dev/repo-b\n", stderr: "" });
    expect(
      await pickFolderNative(undefined, { platform: "linux", execFileAsync: linuxFallbackExec }),
    ).toEqual({ cancelled: false, path: "/home/dev/repo-b" });

    const linuxMissingBoth = vi
      .fn()
      .mockRejectedValue(Object.assign(new Error("not found"), { code: "ENOENT" }));
    await expect(
      pickFolderNative(undefined, { platform: "linux", execFileAsync: linuxMissingBoth }),
    ).rejects.toThrow(/zenity or kdialog/i);
  });
});

describe("request-scoped repo switching routes", () => {
  it("isolates requests via X-Repo-Root header and supports /api/repos/open", async () => {
    const repoA = createGitRepo("diff-worktree-srv-a-", "main");
    const repoB = createGitRepo("diff-worktree-srv-b-", "develop");
    const server = await startTestServer(repoA);

    try {
      const defaultSummary = await fetch(`${server.baseUrl}/api/repo/summary`).then((r) => r.json());
      expect(defaultSummary).toMatchObject({ repoRoot: repoA, currentBranch: "main" });

      const switchedSummary = await fetch(`${server.baseUrl}/api/repo/summary`, {
        headers: { [REPO_ROOT_HEADER]: repoB },
      }).then((r) => r.json());
      expect(switchedSummary).toMatchObject({ repoRoot: repoB, currentBranch: "develop" });

      const invalidHeaderRes = await fetch(`${server.baseUrl}/api/repo/summary`, {
        headers: { [REPO_ROOT_HEADER]: path.join(repoA, "..", "nonexistent-dir") },
      });
      expect(invalidHeaderRes.status).toBe(400);

      const malformedEncodingRes = await fetch(`${server.baseUrl}/api/repo/summary`, {
        headers: { [REPO_ROOT_HEADER]: "%E0%A4%A" },
      });
      expect(malformedEncodingRes.status).toBe(400);

      // Non-ASCII / Chinese repository paths must work via URI-encoded X-Repo-Root header.
      const chineseRepo = createGitRepo("diff-worktree-中文仓库-", "feat-cn");
      const chineseSummaryRes = await fetch(`${server.baseUrl}/api/repo/summary`, {
        headers: { [REPO_ROOT_HEADER]: encodeURIComponent(chineseRepo) },
      });
      expect(chineseSummaryRes.status).toBe(200);
      expect(await chineseSummaryRes.json()).toMatchObject({
        repoRoot: chineseRepo,
        currentBranch: "feat-cn",
      });

      // /api/repos/open must remain reachable even if the client sends a stale X-Repo-Root header.
      const openRes = await fetch(`${server.baseUrl}/api/repos/open`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [REPO_ROOT_HEADER]: path.join(repoA, "..", "stale-deleted-repo"),
        },
        body: JSON.stringify({ path: repoB }),
      });
      expect(openRes.status).toBe(200);
      const openPayload = (await openRes.json()) as {
        summary: { repoRoot: string; currentBranch: string };
        repos: Array<{ path: string }>;
      };
      expect(openPayload.summary).toMatchObject({ repoRoot: repoB, currentBranch: "develop" });
      expect(openPayload.repos[0]?.path).toBe(repoB);
    } finally {
      await server.close();
    }
  });
});
