import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  clearSummary,
  getSummary,
  listSummaries,
  setSummariesBatch,
  setSummary,
} from "../src/server/services/summaryService";

const createdDirs: string[] = [];
let previousXdg: string | undefined;

function makeTempDir(prefix: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  createdDirs.push(dir);
  return dir;
}

beforeEach(() => {
  previousXdg = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = makeTempDir("diff-worktree-summary-config-");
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

describe("summaryService", () => {
  it("stores and isolates file summaries by repo root and current branch", () => {
    setSummary("/repo", "feat/a", {
      path: "src\\auth.ts",
      summary: "Refactors token refresh flow",
      reviewHash: "hash-1",
      baseBranch: "main",
    });
    setSummary("/repo", "feat/b", {
      path: "src/auth.ts",
      summary: "Different branch summary",
    });

    expect(getSummary("/repo", "feat/a", "src/auth.ts")).toMatchObject({
      path: "src/auth.ts",
      summary: "Refactors token refresh flow",
      reviewHash: "hash-1",
      baseBranch: "main",
    });
    expect(getSummary("/repo", "feat/b", "src/auth.ts")?.summary).toBe("Different branch summary");
  });

  it("supports batch upserts and selective or full branch clearing", () => {
    setSummariesBatch("/repo", "main", [
      { path: "src/a.ts", summary: "Summary A" },
      { path: "src/b.ts", summary: "Summary B" },
    ]);

    expect(Object.keys(listSummaries("/repo", "main"))).toEqual(["src/a.ts", "src/b.ts"]);

    expect(clearSummary("/repo", "main", "src/a.ts")).toBe(true);
    expect(Object.keys(listSummaries("/repo", "main"))).toEqual(["src/b.ts"]);

    expect(clearSummary("/repo", "main")).toBe(true);
    expect(listSummaries("/repo", "main")).toEqual({});
  });
});
