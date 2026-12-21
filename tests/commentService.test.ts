import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  clearComments,
  createComment,
  deleteComment,
  formatCommentsForCli,
  listComments,
  normalizeBranchKey,
  updateComment,
} from "../src/server/services/commentService";

const createdDirs: string[] = [];
let previousXdg: string | undefined;

function makeTempDir(prefix: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  createdDirs.push(dir);
  return dir;
}

beforeEach(() => {
  previousXdg = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = makeTempDir("diff-worktree-comment-config-");
});

afterEach(() => {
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

describe("commentService", () => {
  it("normalizes empty branch names to HEAD for detached HEAD isolation", () => {
    expect(normalizeBranchKey("")).toBe("HEAD");
    expect(normalizeBranchKey("   ")).toBe("HEAD");
    expect(normalizeBranchKey("feat/comments")).toBe("feat/comments");
  });

  it("isolates comments by repository root and current working branch", () => {
    createComment("/repo-a", "feat/login", {
      scope: "line",
      path: "src/auth.ts",
      startLine: 10,
      endLine: 12,
      anchor: "const token = getToken();",
      baseBranch: "main",
      body: "Handle missing token",
    });
    createComment("/repo-a", "feat/pay", {
      scope: "review",
      body: "Looks clean overall",
    });
    createComment("/repo-b", "feat/login", {
      scope: "file",
      path: "src/auth.ts",
      body: "Split helper",
    });

    const loginComments = listComments("/repo-a", "feat/login");
    expect(loginComments).toHaveLength(1);
    expect(loginComments[0]).toMatchObject({
      scope: "line",
      path: "src/auth.ts",
      startLine: 10,
      endLine: 12,
      resolved: false,
    });
    expect(listComments("/repo-a", "feat/pay")).toHaveLength(1);
    expect(listComments("/repo-b", "feat/login")).toHaveLength(1);
  });

  it("updates comment body and resolved flag, and cleans empty buckets on delete", () => {
    const created = createComment("/repo", "main", {
      scope: "file",
      path: "src/app.ts",
      body: "Initial note",
    });

    const updated = updateComment("/repo", "main", created.id, {
      body: "Refined note",
      resolved: true,
    });
    expect(updated).toMatchObject({
      id: created.id,
      body: "Refined note",
      resolved: true,
    });

    expect(deleteComment("/repo", "main", created.id)).toBe(true);
    expect(deleteComment("/repo", "main", created.id)).toBe(false);
    expect(listComments("/repo", "main")).toEqual([]);

    const storePath = path.join(process.env.XDG_CONFIG_HOME as string, "diff-workspace", "comments.json");
    expect(JSON.parse(fs.readFileSync(storePath, "utf8"))).toEqual({});
  });

  it("clears all comments on the current branch without touching other branches or repos", () => {
    const first = createComment("/repo-a", "feat/login", {
      scope: "review",
      body: "Note 1",
    });
    createComment("/repo-a", "feat/login", {
      scope: "file",
      path: "src/a.ts",
      body: "Note 2",
    });
    updateComment("/repo-a", "feat/login", first.id, { resolved: true });
    createComment("/repo-a", "feat/other", {
      scope: "review",
      body: "Keep on other branch",
    });
    createComment("/repo-b", "feat/login", {
      scope: "review",
      body: "Keep on other repo",
    });

    expect(clearComments("/repo-a", "feat/login")).toBe(2);
    expect(clearComments("/repo-a", "feat/login")).toBe(0);
    expect(listComments("/repo-a", "feat/login")).toEqual([]);
    expect(listComments("/repo-a", "feat/other")).toHaveLength(1);
    expect(listComments("/repo-b", "feat/login")).toHaveLength(1);
  });

  it("rejects empty bodies and invalid line ranges", () => {
    expect(() =>
      createComment("/repo", "main", {
        scope: "review",
        body: "   ",
      }),
    ).toThrow(/empty/i);

    expect(() =>
      createComment("/repo", "main", {
        scope: "line",
        path: "src/a.ts",
        startLine: 0,
        body: "Bad line",
      }),
    ).toThrow(/startLine/i);
  });

  it("formats unresolved comments by default and includes resolved comments when requested", () => {
    const first = createComment("/repo", "feat/x", {
      scope: "review",
      body: "Check error handling",
    });
    const second = createComment("/repo", "feat/x", {
      scope: "line",
      path: "src/a.ts",
      startLine: 5,
      endLine: 6,
      anchor: "return null;",
      body: "Return undefined instead",
    });
    updateComment("/repo", "feat/x", first.id, { resolved: true });

    const all = listComments("/repo", "feat/x");
    const unresolvedText = formatCommentsForCli(all, { currentBranch: "feat/x" });
    expect(unresolvedText).not.toContain("Check error handling");
    expect(unresolvedText).toContain(`## src/a.ts`);
    expect(unresolvedText).toContain(`[${second.id}] (L5-6): Return undefined instead`);

    const allText = formatCommentsForCli(all, { currentBranch: "feat/x", includeResolved: true });
    expect(allText).toContain("[resolved]");
    expect(allText).toContain("Check error handling");
  });
});
