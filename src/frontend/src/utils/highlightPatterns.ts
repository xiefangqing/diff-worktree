import { minimatch } from "minimatch";

export const DEFAULT_HIGHLIGHT_FILE_PATTERNS = [
  "CLAUDE.md",
  "AGENTS.md",
  "docs/",
];

export function parsePatternText(text: string): string[] {
  // Accept both half-width "," and full-width "，" separators; a glob pattern
  // never legitimately contains either, and Chinese IME often produces "，".
  return text
    .split(/[,，]/)
    .map((pattern) => pattern.trim())
    .filter(Boolean);
}

export function formatPatternText(patterns: string[]): string {
  return patterns.join(", ");
}

function normalizeSlashes(value: string): string {
  return value.replaceAll("\\", "/");
}

function stripRepoRootPrefix(
  pattern: string,
  repoRoot?: string,
): { pattern: string; fromRepoRoot: boolean } {
  if (!repoRoot) {
    return { pattern, fromRepoRoot: false };
  }

  const normalizedRoot = normalizeSlashes(repoRoot).replace(/\/+$/, "");
  if (!normalizedRoot) {
    return { pattern, fromRepoRoot: false };
  }

  const isWindowsRoot = /^[a-zA-Z]:\//.test(normalizedRoot);
  const rootPrefix = `${normalizedRoot}/`;
  const comparePattern = isWindowsRoot ? pattern.toLowerCase() : pattern;
  const comparePrefix = isWindowsRoot ? rootPrefix.toLowerCase() : rootPrefix;

  if (comparePattern.startsWith(comparePrefix)) {
    return {
      pattern: pattern.slice(rootPrefix.length),
      fromRepoRoot: true,
    };
  }

  return { pattern, fromRepoRoot: false };
}

export function matchesHighlightPattern(
  path: string,
  patterns: string[],
  options?: { repoRoot?: string },
): boolean {
  const normalizedPath = normalizeSlashes(path);
  const segments = normalizedPath.split("/");
  const basename = segments.at(-1) ?? normalizedPath;
  const parentSegments = segments.slice(0, -1);

  return patterns.some((rawPattern) => {
    const slashNormalized = normalizeSlashes(rawPattern).trim();
    if (!slashNormalized) {
      return false;
    }

    const { pattern: stripped, fromRepoRoot } = stripRepoRootPrefix(
      slashNormalized,
      options?.repoRoot,
    );
    const directoryOnly = stripped.endsWith("/");
    let trimmed = stripped.replace(/\/+$/, "");
    if (!trimmed) {
      return false;
    }

    let anchored = fromRepoRoot;
    while (trimmed.startsWith("./")) {
      trimmed = trimmed.slice(2);
      anchored = true;
    }
    if (trimmed.startsWith("/")) {
      trimmed = trimmed.replace(/^\/+/, "");
      anchored = true;
    }
    if (!trimmed) {
      return false;
    }

    if (trimmed.includes("/")) {
      anchored = true;
    }

    if (anchored) {
      if (directoryOnly) {
        return minimatch(normalizedPath, `${trimmed}/**`, { dot: true });
      }

      return (
        minimatch(normalizedPath, trimmed, { dot: true }) ||
        minimatch(normalizedPath, `${trimmed}/**`, { dot: true })
      );
    }

    if (directoryOnly) {
      return parentSegments.some((segment) => minimatch(segment, trimmed, { dot: true }));
    }

    return (
      minimatch(basename, trimmed, { dot: true }) ||
      parentSegments.some((segment) => minimatch(segment, trimmed, { dot: true }))
    );
  });
}
