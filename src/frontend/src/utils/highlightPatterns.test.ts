import { describe, expect, it } from "vitest";

import {
  DEFAULT_HIGHLIGHT_FILE_PATTERNS,
  formatPatternText,
  matchesHighlightPattern,
  parsePatternText,
} from "./highlightPatterns";

describe("parsePatternText", () => {
  it("splits on commas, trims, and drops empty entries", () => {
    expect(parsePatternText("*.test.ts,  *.spec.ts ")).toEqual(["*.test.ts", "*.spec.ts"]);
  });

  it("ignores a trailing comma while the user is still typing", () => {
    expect(parsePatternText("*.test.ts,")).toEqual(["*.test.ts"]);
  });

  it("treats full-width commas as separators", () => {
    expect(parsePatternText("*.test.ts，*.spec.ts")).toEqual(["*.test.ts", "*.spec.ts"]);
  });

  it("returns an empty list for blank input", () => {
    expect(parsePatternText("  ,  ， ")).toEqual([]);
  });
});

describe("formatPatternText", () => {
  it("joins patterns with a comma and space", () => {
    expect(formatPatternText(["*.test.ts", "*.spec.ts"])).toBe("*.test.ts, *.spec.ts");
  });
});

describe("matchesHighlightPattern", () => {
  it("matches basename-only patterns regardless of directory", () => {
    expect(matchesHighlightPattern("src/components/App.test.ts", ["*.test.ts"])).toBe(true);
    expect(matchesHighlightPattern("src/components/App.ts", ["*.test.ts"])).toBe(false);
  });

  it("matches path patterns against the full normalized path", () => {
    expect(matchesHighlightPattern("src\\utils\\foo.snap", ["src/**/*.snap"])).toBe(true);
    expect(matchesHighlightPattern("test/foo.snap", ["src/**/*.snap"])).toBe(false);
  });

  it("ignores blank patterns", () => {
    expect(matchesHighlightPattern("App.test.ts", ["", "   "])).toBe(false);
  });

  it("matches directory names at any depth like gitignore when there is no leading or middle slash", () => {
    expect(matchesHighlightPattern("components/App.tsx", ["components"])).toBe(true);
    expect(matchesHighlightPattern("src/frontend/components/App.tsx", ["components"])).toBe(true);
    expect(matchesHighlightPattern("src/frontend/components/nested/Button.tsx", ["components"])).toBe(true);
    expect(matchesHighlightPattern("src/my-components/App.tsx", ["components"])).toBe(false);

    // Trailing slash only matches directories, not a file of the same name.
    expect(matchesHighlightPattern("src/components/App.tsx", ["components/"])).toBe(true);
    expect(matchesHighlightPattern("src/components", ["components/"])).toBe(false);
  });

  it("anchors patterns with a leading or middle slash to the repository root like gitignore", () => {
    expect(matchesHighlightPattern("src/components/App.tsx", ["src/components"])).toBe(true);
    expect(matchesHighlightPattern("src/components/nested/App.tsx", ["src/components/"])).toBe(true);
    expect(matchesHighlightPattern("other/src/components/App.tsx", ["src/components"])).toBe(false);
    expect(matchesHighlightPattern("src/components-extra/App.tsx", ["src/components"])).toBe(false);

    expect(matchesHighlightPattern("tests/a.ts", ["/tests"])).toBe(true);
    expect(matchesHighlightPattern("packages/a/tests/a.ts", ["/tests"])).toBe(false);
    expect(matchesHighlightPattern("tests/a.ts", ["./tests"])).toBe(true);
    expect(matchesHighlightPattern("packages/a/tests/a.ts", ["./tests/"])).toBe(false);
  });

  it("strips the current repoRoot from pasted absolute directory paths and anchors them to root", () => {
    expect(
      matchesHighlightPattern("src/components/App.tsx", ["C:\\work\\repo\\src\\components"], {
        repoRoot: "C:\\work\\repo",
      }),
    ).toBe(true);
    expect(
      matchesHighlightPattern("src/components/App.tsx", ["c:/work/repo/src/components/"], {
        repoRoot: "C:\\work\\repo",
      }),
    ).toBe(true);
    expect(
      matchesHighlightPattern("packages/a/tests/a.ts", ["C:\\work\\repo\\tests"], {
        repoRoot: "C:\\work\\repo",
      }),
    ).toBe(false);
    expect(
      matchesHighlightPattern("tests/a.ts", ["/Users/dev/repo/tests"], {
        repoRoot: "/Users/dev/repo",
      }),
    ).toBe(true);
    expect(
      matchesHighlightPattern("src/a.ts", ["C:\\work\\repo\\"], {
        repoRoot: "C:\\work\\repo",
      }),
    ).toBe(false);
  });

  it("matches CLAUDE.md, AGENTS.md, and docs/ with the default patterns", () => {
    expect(DEFAULT_HIGHLIGHT_FILE_PATTERNS).toEqual(["CLAUDE.md", "AGENTS.md", "docs/"]);
    expect(matchesHighlightPattern("CLAUDE.md", DEFAULT_HIGHLIGHT_FILE_PATTERNS)).toBe(true);
    expect(matchesHighlightPattern("packages/a/CLAUDE.md", DEFAULT_HIGHLIGHT_FILE_PATTERNS)).toBe(true);
    expect(matchesHighlightPattern("AGENTS.md", DEFAULT_HIGHLIGHT_FILE_PATTERNS)).toBe(true);
    expect(matchesHighlightPattern("docs/guide.md", DEFAULT_HIGHLIGHT_FILE_PATTERNS)).toBe(true);
    expect(matchesHighlightPattern("packages/a/docs/nested/spec.md", DEFAULT_HIGHLIGHT_FILE_PATTERNS)).toBe(true);
    expect(matchesHighlightPattern("src/docs", DEFAULT_HIGHLIGHT_FILE_PATTERNS)).toBe(false);
    expect(matchesHighlightPattern("src/App.test.ts", DEFAULT_HIGHLIGHT_FILE_PATTERNS)).toBe(false);
  });
});
