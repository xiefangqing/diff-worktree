import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

import cac from "cac";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { registerCommentsCommand } from "../src/cli/commands/comments";
import { registerStartCommand } from "../src/cli/commands/start";
import { registerSummaryCommand } from "../src/cli/commands/summary";
import { createServer } from "../src/server/createServer";

const createdDirs: string[] = [];
const activeServers: Server[] = [];
let previousXdg: string | undefined;

function makeTempDir(prefix: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  createdDirs.push(dir);
  return dir;
}

function runGit(cwd: string, args: string[]) {
  execFileSync("git", args, { cwd, stdio: "ignore" });
}

function createRepoWithChange() {
  const repoRoot = makeTempDir("diff-worktree-comments-route-");
  runGit(repoRoot, ["init", "-b", "main"]);
  runGit(repoRoot, ["config", "user.name", "Test"]);
  runGit(repoRoot, ["config", "user.email", "test@example.com"]);
  fs.mkdirSync(path.join(repoRoot, "src"), { recursive: true });
  fs.writeFileSync(path.join(repoRoot, "src", "a.ts"), "export const a = 1;\n", "utf8");
  runGit(repoRoot, ["add", "."]);
  runGit(repoRoot, ["commit", "-m", "init"]);
  fs.writeFileSync(path.join(repoRoot, "src", "a.ts"), "export const a = 2;\n", "utf8");
  return repoRoot;
}

async function startTestServer(repoRoot: string) {
  const app = createServer({ repoRoot });
  const server = await new Promise<Server>((resolve) => {
    const next = app.listen(0, () => resolve(next));
  });
  activeServers.push(server);
  const address = server.address() as AddressInfo;
  return `http://127.0.0.1:${address.port}`;
}

beforeEach(() => {
  previousXdg = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = makeTempDir("diff-worktree-route-xdg-");
});

afterEach(async () => {
  while (activeServers.length > 0) {
    const server = activeServers.pop();
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }

  if (previousXdg === undefined) {
    delete process.env.XDG_CONFIG_HOME;
  } else {
    process.env.XDG_CONFIG_HOME = previousXdg;
  }

  while (createdDirs.length > 0) {
    const dir = createdDirs.pop();
    if (dir) {
      fs.rmSync(dir, { force: true, recursive: true });
    }
  }
});

describe("comments and summaries routes + CLI", () => {
  it("supports full CRUD via /api/comments and reads via CLI comments command", async () => {
    const repoRoot = createRepoWithChange();
    const baseUrl = await startTestServer(repoRoot);

    const createRes = await fetch(`${baseUrl}/api/comments`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        scope: "line",
        path: "src/a.ts",
        startLine: 1,
        endLine: 1,
        anchor: "export const a = 2;",
        baseBranch: "main",
        body: "Use a descriptive constant name",
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { comment: { id: string; body: string; resolved: boolean } };
    expect(created.comment.body).toBe("Use a descriptive constant name");

    const listRes = await fetch(`${baseUrl}/api/comments`);
    expect(listRes.status).toBe(200);
    const listed = (await listRes.json()) as { currentBranch: string; comments: { id: string }[] };
    expect(listed.currentBranch).toBe("main");
    expect(listed.comments).toHaveLength(1);

    // Verify CLI subcommand resolves cleanly without colliding with the default [cwd] command.
    const outputChunks: string[] = [];
    const writeSpy = vi
      .spyOn(process.stdout, "write")
      .mockImplementation((chunk: string | Uint8Array) => {
        outputChunks.push(String(chunk));
        return true;
      });

    try {
      const cli = cac("diff-worktree");
      registerCommentsCommand(cli);
      registerSummaryCommand(cli);
      registerStartCommand(cli);
      cli.parse(["node", "diff-worktree", "comments", repoRoot, "--json"], { run: false });
      await cli.runMatchedCommand();
    } finally {
      writeSpy.mockRestore();
    }

    const cliJson = JSON.parse(outputChunks.join("")) as {
      currentBranch: string;
      comments: { id: string; body: string }[];
    };
    expect(cliJson.currentBranch).toBe("main");
    expect(cliJson.comments[0]?.body).toBe("Use a descriptive constant name");

    const patchRes = await fetch(`${baseUrl}/api/comments/${created.comment.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ resolved: true }),
    });
    expect(patchRes.status).toBe(200);

    const deleteRes = await fetch(`${baseUrl}/api/comments/${created.comment.id}`, {
      method: "DELETE",
    });
    expect(deleteRes.status).toBe(200);

    await fetch(`${baseUrl}/api/comments`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ scope: "review", body: "First to clear" }),
    });
    const secondRes = await fetch(`${baseUrl}/api/comments`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ scope: "file", path: "src/a.ts", body: "Second to clear" }),
    });
    const secondCreated = (await secondRes.json()) as { comment: { id: string } };
    await fetch(`${baseUrl}/api/comments/${secondCreated.comment.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ resolved: true }),
    });

    const clearRes = await fetch(`${baseUrl}/api/comments`, { method: "DELETE" });
    expect(clearRes.status).toBe(200);
    expect(await clearRes.json()).toEqual({ ok: true, clearedCount: 2 });

    const afterClearRes = await fetch(`${baseUrl}/api/comments`);
    const afterClear = (await afterClearRes.json()) as { comments: unknown[] };
    expect(afterClear.comments).toEqual([]);
  });

  it("writes summaries via CLI and serves them with matching reviewHash on /api/summaries", async () => {
    const repoRoot = createRepoWithChange();
    const baseUrl = await startTestServer(repoRoot);

    const outputChunks: string[] = [];
    const writeSpy = vi
      .spyOn(process.stdout, "write")
      .mockImplementation((chunk: string | Uint8Array) => {
        outputChunks.push(String(chunk));
        return true;
      });

    try {
      const cli = cac("diff-worktree");
      registerCommentsCommand(cli);
      registerSummaryCommand(cli);
      registerStartCommand(cli);
      cli.parse(
        [
          "node",
          "diff-worktree",
          "summary",
          repoRoot,
          "--set",
          "src/a.ts",
          "--text",
          "Updates exported constant from 1 to 2.",
        ],
        { run: false },
      );
      await cli.runMatchedCommand();
    } finally {
      writeSpy.mockRestore();
    }

    const res = await fetch(`${baseUrl}/api/summaries`);
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      currentBranch: string;
      summaries: Record<string, { summary: string; reviewHash?: string }>;
    };
    expect(data.currentBranch).toBe("main");
    expect(data.summaries["src/a.ts"]?.summary).toBe("Updates exported constant from 1 to 2.");
    expect(data.summaries["src/a.ts"]?.reviewHash).toMatch(/^[0-9a-f]{32}$/);
  });

  it("normalizes Windows separators before computing reviewHash on POST /api/summaries", async () => {
    const repoRoot = createRepoWithChange();
    const baseUrl = await startTestServer(repoRoot);

    const postRes = await fetch(`${baseUrl}/api/summaries`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        path: "src\\a.ts",
        summary: "Normalized path summary",
        baseBranch: "main",
      }),
    });
    expect(postRes.status).toBe(201);
    const body = (await postRes.json()) as {
      summaries: Array<{ path: string; reviewHash?: string }>;
    };
    expect(body.summaries[0]?.path).toBe("src/a.ts");
    expect(body.summaries[0]?.reviewHash).toMatch(/^[0-9a-f]{32}$/);
  });
});
