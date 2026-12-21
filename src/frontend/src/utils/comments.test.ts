import { describe, expect, it } from "vitest";

import type { ReviewComment } from "../types";
import {
  buildCommentsPrompt,
  countUnresolvedByFile,
  extractLinesAnchor,
  resolveCommentLocation,
} from "./comments";

function makeComment(overrides: Partial<ReviewComment>): ReviewComment {
  return {
    id: "c_1",
    scope: "line",
    path: "src/example.ts",
    startLine: 2,
    endLine: 3,
    anchor: "const b = 2;\nconst c = 3;",
    body: "Simplify this block",
    resolved: false,
    createdAt: "2026-12-21T00:00:00.000Z",
    updatedAt: "2026-12-21T00:00:00.000Z",
    ...overrides,
  };
}

describe("comments utils", () => {
  it("extracts 1-indexed line ranges cleanly", () => {
    const content = "line1\nline2\nline3\nline4";
    expect(extractLinesAnchor(content, 2, 3)).toBe("line2\nline3");
  });

  it("relocates shifted line comments using the saved anchor nearest to original line", () => {
    const original = makeComment({
      startLine: 2,
      endLine: 3,
      anchor: "const b = 2;\nconst c = 3;",
    });
    const shiftedContent = [
      "// header",
      "// extra line",
      "const a = 1;",
      "const b = 2;",
      "const c = 3;",
      "const d = 4;",
    ].join("\n");

    expect(resolveCommentLocation(original, shiftedContent)).toEqual({
      startLine: 4,
      endLine: 5,
      relocated: true,
      outdated: false,
    });
  });

  it("marks comments as outdated when the anchored lines no longer exist", () => {
    const comment = makeComment({
      startLine: 2,
      endLine: 2,
      anchor: "return legacyValue();",
    });

    expect(resolveCommentLocation(comment, "const a = 1;\nreturn newValue();")).toEqual({
      startLine: 2,
      endLine: 2,
      relocated: false,
      outdated: true,
    });
  });

  it("builds a clean Markdown prompt with only unresolved comments grouped by scope and file", () => {
    const prompt = buildCommentsPrompt(
      [
        makeComment({ id: "c_r", scope: "review", path: undefined, startLine: undefined, endLine: undefined, anchor: undefined, body: "Add unit tests" }),
        makeComment({ id: "c_f", scope: "file", path: "src/b.ts", startLine: undefined, endLine: undefined, anchor: undefined, body: "Extract helper" }),
        makeComment({ id: "c_l", scope: "line", path: "src/b.ts", startLine: 8, endLine: 9, anchor: "doWork();", body: "Handle error" }),
        makeComment({ id: "c_done", resolved: true, body: "Already fixed" }),
      ],
      { currentBranch: "feat/comments" },
    );

    expect(prompt).toContain("Branch: `feat/comments`");
    expect(prompt).toContain("## Overall Review");
    expect(prompt).toContain("- Add unit tests");
    expect(prompt).toContain("## `src/b.ts`");
    expect(prompt).toContain("- **[File]** Extract helper");
    expect(prompt).toContain("- **[L8-9]** Handle error");
    expect(prompt).not.toContain("Already fixed");
  });

  it("uses a longer code fence when an anchor contains triple backticks", () => {
    const prompt = buildCommentsPrompt([
      makeComment({
        id: "c_md",
        path: "docs/guide.md",
        startLine: 1,
        endLine: 3,
        anchor: "```ts\nconst x = 1;\n```",
        body: "Fix snippet",
      }),
    ]);

    expect(prompt).toContain("  ````\n  ```ts\n  const x = 1;\n  ```\n  ````");
  });

  it("counts unresolved comments per file excluding overall review comments", () => {
    const counts = countUnresolvedByFile([
      makeComment({ id: "c_1", path: "src/a.ts", resolved: false }),
      makeComment({ id: "c_2", path: "src/a.ts", resolved: true }),
      makeComment({ id: "c_3", path: "src/a.ts", scope: "file", resolved: false }),
      makeComment({ id: "c_4", scope: "review", path: undefined, resolved: false }),
    ]);

    expect(counts).toEqual({ "src/a.ts": 2 });
  });
});
