import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

import { afterEach, describe, expect, it, vi } from "vitest";

import type { Request, Response } from "express";

import { registerWorkspaceFileRoute } from "../src/server/routes/workspaceFile";

const createdDirs: string[] = [];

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

function createRepo() {
  const repoRoot = makeTempDir("diff-worktree-workspace-file-");
  runGit(repoRoot, ["init", "--initial-branch=main"]);
  runGit(repoRoot, ["config", "user.name", "Test User"]);
  runGit(repoRoot, ["config", "user.email", "test@example.com"]);
  fs.writeFileSync(path.join(repoRoot, "README.md"), "base\n");
  runGit(repoRoot, ["add", "README.md"]);
  runGit(repoRoot, ["commit", "-m", "chore: base"]);
  return repoRoot;
}

function commitFile(repoRoot: string, relativePath: string, content: string) {
  const absolutePath = path.join(repoRoot, relativePath);
  fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
  fs.writeFileSync(absolutePath, content);
  runGit(repoRoot, ["add", relativePath]);
  runGit(repoRoot, ["commit", "-m", `add ${relativePath}`]);
}

type RouteHandler = (req: Request, res: Response) => Promise<void> | void;

function createHandlers(repoRoot: string) {
  const routes = new Map<string, RouteHandler>();

  registerWorkspaceFileRoute(
    {
      get: (routePath: string, nextHandler: RouteHandler) => {
        routes.set(`GET ${routePath}`, nextHandler);
      },
      post: (routePath: string, nextHandler: RouteHandler) => {
        routes.set(`POST ${routePath}`, nextHandler);
      },
    } as never,
    repoRoot,
  );

  function requireHandler(key: string) {
    const handler = routes.get(key);
    if (!handler) {
      throw new Error(`Expected route handler ${key} to register.`);
    }
    return handler;
  }

  return {
    listFiles: requireHandler("GET /api/workspace-files"),
    readFile: requireHandler("GET /api/workspace-file"),
    writeFile: requireHandler("POST /api/workspace-file"),
  };
}

function createHandler(repoRoot: string) {
  return createHandlers(repoRoot).writeFile;
}

function createResponseRecorder() {
  let statusCode = 200;
  let jsonBody: unknown;

  const response = {
    json(body: unknown) {
      jsonBody = body;
      return this;
    },
    status(code: number) {
      statusCode = code;
      return this;
    },
  };

  return {
    response: response as unknown as Response,
    get jsonBody() {
      return jsonBody;
    },
    get statusCode() {
      return statusCode;
    },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  while (createdDirs.length > 0) {
    const dir = createdDirs.pop();
    if (dir) {
      fs.rmSync(dir, { force: true, recursive: true });
    }
  }
});

describe("POST /api/workspace-file", () => {
  it("writes content to a repo-relative file and creates parent directories", async () => {
    const repoRoot = createRepo();
    const handler = createHandler(repoRoot);
    const recorder = createResponseRecorder();

    await handler(
      {
        body: {
          baseBranch: "main",
          path: "src/generated/new.ts",
          content: "export const value = 1;\n",
        },
      } as Request,
      recorder.response,
    );

    expect(recorder.statusCode).toBe(200);
    expect(recorder.jsonBody).toEqual({
        path: "src/generated/new.ts",
        saved: true,
        reviewHash: expect.stringMatching(/^[0-9a-f]{32}$/),
    });
    expect(fs.readFileSync(path.join(repoRoot, "src/generated/new.ts"), "utf8")).toBe(
      "export const value = 1;\n",
    );
  });

  it("rejects writes that escape the repository root", async () => {
    const repoRoot = createRepo();
    const handler = createHandler(repoRoot);
    const recorder = createResponseRecorder();

    await handler(
      {
        body: {
          baseBranch: "main",
          path: "../outside.txt",
          content: "nope\n",
        },
      } as Request,
      recorder.response,
    );

    expect(recorder.statusCode).toBe(400);
    expect(recorder.jsonBody).toEqual({
        error: expect.stringMatching(/outside the repository/i),
    });
  });

  it("rejects malformed bodies with a 400 response", async () => {
    const repoRoot = createRepo();
    const handler = createHandler(repoRoot);
    const recorder = createResponseRecorder();

    await handler(
      {
        body: {
          content: "missing path\n",
        },
      } as Request,
      recorder.response,
    );

    expect(recorder.statusCode).toBe(400);
    expect(recorder.jsonBody).toEqual({
        error: expect.any(String),
    });
  });

  it("writes renamed targets to the new repo-relative path", async () => {
    const repoRoot = createRepo();
    const handler = createHandler(repoRoot);
    const recorder = createResponseRecorder();

    await handler(
      {
        body: {
          baseBranch: "main",
          path: "src/renamed/new-name.ts",
          content: "export const renamed = true;\n",
        },
      } as Request,
      recorder.response,
    );

    expect(recorder.statusCode).toBe(200);
    expect(fs.readFileSync(path.join(repoRoot, "src/renamed/new-name.ts"), "utf8")).toBe(
      "export const renamed = true;\n",
    );
  });

  it("reports a review hash that follows the saved content", async () => {
    const repoRoot = createRepo();
    commitFile(repoRoot, "src/a.ts", "export const a = 1;\n");
    const handler = createHandler(repoRoot);

    const firstRecorder = createResponseRecorder();
    await handler(
      {
        body: { baseBranch: "main", path: "src/a.ts", content: "export const a = 2;\n" },
      } as Request,
      firstRecorder.response,
    );
    const secondRecorder = createResponseRecorder();
    await handler(
      {
        body: { baseBranch: "main", path: "src/a.ts", content: "export const a = 3;\n" },
      } as Request,
      secondRecorder.response,
    );

    const firstHash = (firstRecorder.jsonBody as { reviewHash?: string }).reviewHash;
    const secondHash = (secondRecorder.jsonBody as { reviewHash?: string }).reviewHash;
    expect(firstHash).toMatch(/^[0-9a-f]{32}$/);
    expect(secondHash).not.toBe(firstHash);
  });

  it("omits the review hash once the saved content matches the base branch again", async () => {
    const repoRoot = createRepo();
    commitFile(repoRoot, "src/a.ts", "export const a = 1;\n");
    const handler = createHandler(repoRoot);
    const recorder = createResponseRecorder();

    await handler(
      {
        body: { baseBranch: "main", path: "src/a.ts", content: "export const a = 1;\n" },
      } as Request,
      recorder.response,
    );

    expect(recorder.statusCode).toBe(200);
    expect(recorder.jsonBody).toEqual({
      path: "src/a.ts",
      saved: true,
    });
  });

  it("rejects a save that carries no base branch to compute the review hash against", async () => {
    const repoRoot = createRepo();
    const handler = createHandler(repoRoot);
    const recorder = createResponseRecorder();

    await handler(
      {
        body: {
          path: "src/a.ts",
          content: "export const a = 2;\n",
        },
      } as Request,
      recorder.response,
    );

    expect(recorder.statusCode).toBe(400);
    expect(fs.existsSync(path.join(repoRoot, "src/a.ts"))).toBe(false);
  });
});

describe("GET /api/workspace-files", () => {
  it("lists tracked and untracked non-ignored files including non-ASCII paths", async () => {
    const repoRoot = createRepo();
    commitFile(repoRoot, "src/util.ts", "export const ok = true;\n");
    commitFile(repoRoot, ".gitignore", "ignored.log\n");
    fs.mkdirSync(path.join(repoRoot, "docs"), { recursive: true });
    fs.writeFileSync(path.join(repoRoot, "docs/说明.md"), "# 指南\n");
    fs.writeFileSync(path.join(repoRoot, "ignored.log"), "skip\n");

    const { listFiles } = createHandlers(repoRoot);
    const recorder = createResponseRecorder();

    await listFiles({} as Request, recorder.response);

    expect(recorder.statusCode).toBe(200);
    const body = recorder.jsonBody as { files: string[] };
    expect(body.files).toContain("README.md");
    expect(body.files).toContain("src/util.ts");
    expect(body.files).toContain("docs/说明.md");
    expect(body.files).not.toContain("ignored.log");
  });
  it("excludes tracked files deleted from the working tree", async () => {
    const repoRoot = createRepo();
    commitFile(repoRoot, "src/deleted.ts", "export const gone = true;\n");
    fs.rmSync(path.join(repoRoot, "src/deleted.ts"));

    const { listFiles } = createHandlers(repoRoot);
    const recorder = createResponseRecorder();

    await listFiles({} as Request, recorder.response);

    expect(recorder.statusCode).toBe(200);
    const body = recorder.jsonBody as { files: string[] };
    expect(body.files).not.toContain("src/deleted.ts");
  });
});

describe("GET /api/workspace-file", () => {
  it("reads an unchanged workspace text file with detected language", async () => {
    const repoRoot = createRepo();
    commitFile(repoRoot, "src/helper.ts", "export function sum(a: number, b: number) { return a + b; }\n");

    const { readFile } = createHandlers(repoRoot);
    const recorder = createResponseRecorder();

    await readFile({ query: { path: "src/helper.ts" } } as unknown as Request, recorder.response);

    expect(recorder.statusCode).toBe(200);
    expect(recorder.jsonBody).toEqual({
      path: "src/helper.ts",
      language: "ts",
      content: "export function sum(a: number, b: number) { return a + b; }\n",
      isBinary: false,
      tooLarge: false,
    });
  });

  it("rejects missing paths and paths escaping the repository root with 400", async () => {
    const repoRoot = createRepo();
    const { readFile } = createHandlers(repoRoot);

    const missingRecorder = createResponseRecorder();
    await readFile({ query: {} } as unknown as Request, missingRecorder.response);
    expect(missingRecorder.statusCode).toBe(400);

    const escapeRecorder = createResponseRecorder();
    await readFile({ query: { path: "../secret.txt" } } as unknown as Request, escapeRecorder.response);
    expect(escapeRecorder.statusCode).toBe(400);
    expect(escapeRecorder.jsonBody).toEqual({
      error: expect.stringMatching(/outside the repository/i),
    });

    const gitConfigRecorder = createResponseRecorder();
    await readFile({ query: { path: ".git/config" } } as unknown as Request, gitConfigRecorder.response);
    expect(gitConfigRecorder.statusCode).toBe(400);
    expect(gitConfigRecorder.jsonBody).toEqual({
      error: expect.stringMatching(/restricted/i),
    });
  });

  it("allows root files whose names start with double dots", async () => {
    const repoRoot = createRepo();
    fs.writeFileSync(path.join(repoRoot, "..notes.md"), "# Notes\n", "utf8");
    const { readFile } = createHandlers(repoRoot);
    const recorder = createResponseRecorder();

    await readFile({ query: { path: "..notes.md" } } as unknown as Request, recorder.response);
    expect(recorder.statusCode).toBe(200);
    expect(recorder.jsonBody).toMatchObject({
      path: "..notes.md",
      content: "# Notes\n",
    });
  });

  it("returns 404 for nonexistent files or directories", async () => {
    const repoRoot = createRepo();
    commitFile(repoRoot, "src/a.ts", "export const a = 1;\n");
    const { readFile } = createHandlers(repoRoot);

    const missingRecorder = createResponseRecorder();
    await readFile({ query: { path: "src/missing.ts" } } as unknown as Request, missingRecorder.response);
    expect(missingRecorder.statusCode).toBe(404);

    const dirRecorder = createResponseRecorder();
    await readFile({ query: { path: "src" } } as unknown as Request, dirRecorder.response);
    expect(dirRecorder.statusCode).toBe(404);
  });

  it("flags binary and oversized workspace files without returning raw content", async () => {
    const repoRoot = createRepo();
    fs.writeFileSync(path.join(repoRoot, "icon.bin"), Buffer.from([0x89, 0x50, 0x00, 0x47]));
    fs.writeFileSync(path.join(repoRoot, "huge.txt"), "x".repeat(300 * 1024));
    const { readFile } = createHandlers(repoRoot);

    const binaryRecorder = createResponseRecorder();
    await readFile({ query: { path: "icon.bin" } } as unknown as Request, binaryRecorder.response);
    expect(binaryRecorder.statusCode).toBe(200);
    expect(binaryRecorder.jsonBody).toEqual({
      path: "icon.bin",
      language: "bin",
      content: "",
      isBinary: true,
      tooLarge: false,
    });

    const largeRecorder = createResponseRecorder();
    await readFile({ query: { path: "huge.txt" } } as unknown as Request, largeRecorder.response);
    expect(largeRecorder.statusCode).toBe(200);
    expect(largeRecorder.jsonBody).toEqual({
      path: "huge.txt",
      language: "txt",
      content: "",
      isBinary: false,
      tooLarge: true,
    });
  });
});
