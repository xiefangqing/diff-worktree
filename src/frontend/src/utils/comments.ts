import type { ReviewComment } from "../types";

export interface ResolvedCommentLocation {
  startLine?: number;
  endLine?: number;
  relocated: boolean;
  outdated: boolean;
}

function splitLines(text: string): string[] {
  return text.split(/\r?\n/);
}

export function extractLinesAnchor(content: string, startLine: number, endLine: number): string {
  const lines = splitLines(content);
  const safeStart = Math.max(1, Math.min(startLine, lines.length));
  const safeEnd = Math.max(safeStart, Math.min(endLine, lines.length));
  return lines.slice(safeStart - 1, safeEnd).join("\n");
}

function matchesAt(
  lines: string[],
  anchorLines: string[],
  startIndex: number,
  trimWhitespace: boolean,
): boolean {
  if (startIndex < 0 || startIndex + anchorLines.length > lines.length) {
    return false;
  }

  for (let offset = 0; offset < anchorLines.length; offset += 1) {
    const fileLine = lines[startIndex + offset];
    const anchorLine = anchorLines[offset];
    if (trimWhitespace) {
      if (fileLine.trim() !== anchorLine.trim()) {
        return false;
      }
    } else if (fileLine !== anchorLine) {
      return false;
    }
  }

  return true;
}

function findNearestMatch(
  lines: string[],
  anchorLines: string[],
  originalStartLine: number,
  trimWhitespace: boolean,
): number | undefined {
  let bestStartLine: number | undefined;
  let bestDistance = Number.POSITIVE_INFINITY;

  for (let index = 0; index <= lines.length - anchorLines.length; index += 1) {
    if (!matchesAt(lines, anchorLines, index, trimWhitespace)) {
      continue;
    }

    const candidateLine = index + 1;
    const distance = Math.abs(candidateLine - originalStartLine);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestStartLine = candidateLine;
    }
  }

  return bestStartLine;
}

export function resolveCommentLocation(
  comment: ReviewComment,
  fileContent: string | undefined,
): ResolvedCommentLocation {
  if (comment.scope !== "line" || comment.startLine === undefined) {
    return {
      relocated: false,
      outdated: false,
    };
  }

  const startLine = comment.startLine;
  const endLine = comment.endLine ?? startLine;

  if (fileContent === undefined || !comment.anchor) {
    return {
      startLine,
      endLine,
      relocated: false,
      outdated: false,
    };
  }

  const lines = splitLines(fileContent);
  const anchorLines = splitLines(comment.anchor);

  if (matchesAt(lines, anchorLines, startLine - 1, false)) {
    return {
      startLine,
      endLine: startLine + anchorLines.length - 1,
      relocated: false,
      outdated: false,
    };
  }

  const exactMatch = findNearestMatch(lines, anchorLines, startLine, false);
  if (exactMatch !== undefined) {
    return {
      startLine: exactMatch,
      endLine: exactMatch + anchorLines.length - 1,
      relocated: exactMatch !== startLine,
      outdated: false,
    };
  }

  const trimmedMatch = findNearestMatch(lines, anchorLines, startLine, true);
  if (trimmedMatch !== undefined) {
    return {
      startLine: trimmedMatch,
      endLine: trimmedMatch + anchorLines.length - 1,
      relocated: trimmedMatch !== startLine,
      outdated: false,
    };
  }

  return {
    startLine,
    endLine,
    relocated: false,
    outdated: true,
  };
}

export function formatLineRange(startLine?: number, endLine?: number): string {
  if (startLine === undefined) {
    return "";
  }

  if (endLine !== undefined && endLine !== startLine) {
    return `L${startLine}-${endLine}`;
  }

  return `L${startLine}`;
}

function buildCodeFence(text: string): string {
  const matches = text.match(/`+/g);
  const maxRun = matches ? Math.max(...matches.map((run) => run.length)) : 0;
  return "`".repeat(Math.max(3, maxRun + 1));
}

export function buildCommentsPrompt(
  comments: ReviewComment[],
  options: { currentBranch?: string } = {},
): string {
  const unresolved = comments.filter((item) => !item.resolved);
  if (unresolved.length === 0) {
    return "";
  }

  const lines: string[] = [
    "Please address the following code review comments:",
  ];

  if (options.currentBranch) {
    lines.push(`Branch: \`${options.currentBranch}\``);
  }

  lines.push("");

  const reviewComments = unresolved.filter((item) => item.scope === "review");
  if (reviewComments.length > 0) {
    lines.push("## Overall Review", "");
    for (const item of reviewComments) {
      lines.push(`- ${item.body}`);
    }
    lines.push("");
  }

  const byFile = new Map<string, ReviewComment[]>();
  for (const item of unresolved) {
    if (item.scope === "review" || !item.path) {
      continue;
    }

    const bucket = byFile.get(item.path) ?? [];
    bucket.push(item);
    byFile.set(item.path, bucket);
  }

  for (const [filePath, fileComments] of [...byFile.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    lines.push(`## \`${filePath}\``, "");
    const sorted = [...fileComments].sort((left, right) => {
      if (left.scope !== right.scope) {
        return left.scope === "file" ? -1 : 1;
      }

      return (left.startLine ?? 0) - (right.startLine ?? 0);
    });

    for (const item of sorted) {
      if (item.scope === "file") {
        lines.push(`- **[File]** ${item.body}`);
      } else {
        const range = formatLineRange(item.startLine, item.endLine);
        lines.push(`- **[${range}]** ${item.body}`);
        if (item.anchor) {
          const fence = buildCodeFence(item.anchor);
          lines.push(`  ${fence}`);
          for (const codeLine of splitLines(item.anchor)) {
            lines.push(`  ${codeLine}`);
          }
          lines.push(`  ${fence}`);
        }
      }
    }
    lines.push("");
  }

  return lines.join("\n").trimEnd();
}

export function countUnresolvedByFile(comments: ReviewComment[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const item of comments) {
    if (item.resolved || !item.path || item.scope === "review") {
      continue;
    }

    counts[item.path] = (counts[item.path] ?? 0) + 1;
  }

  return counts;
}
