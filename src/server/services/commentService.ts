import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";

import type {
  CommentScope,
  CreateCommentPayload,
  ReviewComment,
  UpdateCommentPayload,
} from "../../shared/types";

const DETACHED_HEAD_KEY = "HEAD";
const VALID_SCOPES: readonly CommentScope[] = ["line", "file", "review"];

// Persisted as { [repoRoot]: { [branchKey]: ReviewComment[] } }.
export interface CommentStore {
  [repoRoot: string]: {
    [branchKey: string]: ReviewComment[];
  };
}

function configDir() {
  const base = process.env.XDG_CONFIG_HOME?.trim() || path.join(os.homedir(), ".config");
  return path.join(base, "diff-workspace");
}

function storePath() {
  return path.join(configDir(), "comments.json");
}

export function normalizeBranchKey(branch?: string): string {
  const trimmed = branch?.trim();
  return trimmed ? trimmed : DETACHED_HEAD_KEY;
}

function readStore(): CommentStore {
  try {
    const parsed = JSON.parse(fs.readFileSync(storePath(), "utf8")) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as CommentStore) : {};
  } catch {
    return {};
  }
}

function writeStore(store: CommentStore) {
  fs.mkdirSync(configDir(), { recursive: true });
  fs.writeFileSync(storePath(), `${JSON.stringify(store, null, 2)}\n`, "utf8");
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1;
}

export function validateCreatePayload(payload: unknown): CreateCommentPayload {
  if (!payload || typeof payload !== "object") {
    throw new Error("Invalid comment payload.");
  }

  const candidate = payload as Record<string, unknown>;
  const scope = candidate.scope;
  if (typeof scope !== "string" || !VALID_SCOPES.includes(scope as CommentScope)) {
    throw new Error("Invalid comment scope.");
  }

  const body = typeof candidate.body === "string" ? candidate.body.trim() : "";
  if (!body) {
    throw new Error("Comment body cannot be empty.");
  }

  const baseBranch =
    typeof candidate.baseBranch === "string" && candidate.baseBranch.trim()
      ? candidate.baseBranch.trim()
      : undefined;

  if (scope === "review") {
    return {
      scope: "review",
      baseBranch,
      body,
    };
  }

  const filePath = typeof candidate.path === "string" ? candidate.path.trim() : "";
  if (!filePath) {
    throw new Error("Missing file path for file/line comment.");
  }

  if (scope === "file") {
    return {
      scope: "file",
      path: filePath,
      baseBranch,
      body,
    };
  }

  if (!isPositiveInteger(candidate.startLine)) {
    throw new Error("Line comment requires a positive integer startLine.");
  }

  const rawEndLine = candidate.endLine ?? candidate.startLine;
  if (!isPositiveInteger(rawEndLine)) {
    throw new Error("Line comment requires a positive integer endLine.");
  }

  const startLine = Math.min(candidate.startLine, rawEndLine);
  const endLine = Math.max(candidate.startLine, rawEndLine);
  const anchor = typeof candidate.anchor === "string" ? candidate.anchor : undefined;

  return {
    scope: "line",
    path: filePath,
    startLine,
    endLine,
    anchor,
    baseBranch,
    body,
  };
}

export function listComments(repoRoot: string, currentBranch: string): ReviewComment[] {
  const branchKey = normalizeBranchKey(currentBranch);
  const items = readStore()[repoRoot]?.[branchKey];
  return Array.isArray(items) ? items : [];
}

export function createComment(
  repoRoot: string,
  currentBranch: string,
  rawPayload: CreateCommentPayload,
): ReviewComment {
  const payload = validateCreatePayload(rawPayload);
  const branchKey = normalizeBranchKey(currentBranch);
  const now = new Date().toISOString();
  const comment: ReviewComment = {
    id: `c_${randomBytes(4).toString("hex")}`,
    scope: payload.scope,
    ...(payload.path ? { path: payload.path } : {}),
    ...(payload.startLine !== undefined ? { startLine: payload.startLine } : {}),
    ...(payload.endLine !== undefined ? { endLine: payload.endLine } : {}),
    ...(payload.anchor !== undefined ? { anchor: payload.anchor } : {}),
    ...(payload.baseBranch ? { baseBranch: payload.baseBranch } : {}),
    body: payload.body,
    resolved: false,
    createdAt: now,
    updatedAt: now,
  };

  const store = readStore();
  const repoEntry = store[repoRoot] ?? {};
  const list = Array.isArray(repoEntry[branchKey]) ? repoEntry[branchKey] : [];
  repoEntry[branchKey] = [...list, comment];
  store[repoRoot] = repoEntry;
  writeStore(store);

  return comment;
}

export function updateComment(
  repoRoot: string,
  currentBranch: string,
  id: string,
  patch: UpdateCommentPayload,
): ReviewComment | undefined {
  const branchKey = normalizeBranchKey(currentBranch);
  const store = readStore();
  const list = store[repoRoot]?.[branchKey];
  if (!Array.isArray(list)) {
    return undefined;
  }

  const index = list.findIndex((item) => item.id === id);
  if (index === -1) {
    return undefined;
  }

  const existing = list[index];
  let nextBody = existing.body;
  if (patch.body !== undefined) {
    const trimmed = patch.body.trim();
    if (!trimmed) {
      throw new Error("Comment body cannot be empty.");
    }
    nextBody = trimmed;
  }

  const nextResolved = patch.resolved !== undefined ? patch.resolved : existing.resolved;
  const updated: ReviewComment = {
    ...existing,
    body: nextBody,
    resolved: nextResolved,
    updatedAt: new Date().toISOString(),
  };

  const nextList = [...list];
  nextList[index] = updated;
  store[repoRoot][branchKey] = nextList;
  writeStore(store);

  return updated;
}

export function deleteComment(repoRoot: string, currentBranch: string, id: string): boolean {
  const branchKey = normalizeBranchKey(currentBranch);
  const store = readStore();
  const repoEntry = store[repoRoot];
  const list = repoEntry?.[branchKey];
  if (!repoEntry || !Array.isArray(list)) {
    return false;
  }

  const nextList = list.filter((item) => item.id !== id);
  if (nextList.length === list.length) {
    return false;
  }

  if (nextList.length === 0) {
    delete repoEntry[branchKey];
  } else {
    repoEntry[branchKey] = nextList;
  }

  if (Object.keys(repoEntry).length === 0) {
    delete store[repoRoot];
  } else {
    store[repoRoot] = repoEntry;
  }

  writeStore(store);
  return true;
}

export function clearComments(repoRoot: string, currentBranch: string): number {
  const branchKey = normalizeBranchKey(currentBranch);
  const store = readStore();
  const repoEntry = store[repoRoot];
  const list = repoEntry?.[branchKey];
  if (!repoEntry || !Array.isArray(list) || list.length === 0) {
    return 0;
  }

  const clearedCount = list.length;
  delete repoEntry[branchKey];

  if (Object.keys(repoEntry).length === 0) {
    delete store[repoRoot];
  } else {
    store[repoRoot] = repoEntry;
  }

  writeStore(store);
  return clearedCount;
}

function buildCodeFence(text: string): string {
  const matches = text.match(/`+/g);
  const maxRun = matches ? Math.max(...matches.map((run) => run.length)) : 0;
  return "`".repeat(Math.max(3, maxRun + 1));
}

function formatLineLabel(comment: ReviewComment): string {
  if (comment.startLine === undefined) {
    return "";
  }

  if (comment.endLine !== undefined && comment.endLine !== comment.startLine) {
    return `L${comment.startLine}-${comment.endLine}`;
  }

  return `L${comment.startLine}`;
}

export function formatCommentsForCli(
  comments: ReviewComment[],
  options: { currentBranch: string; includeResolved?: boolean },
): string {
  const filtered = options.includeResolved ? comments : comments.filter((item) => !item.resolved);
  if (filtered.length === 0) {
    return options.includeResolved
      ? `No comments found for branch ${options.currentBranch}.`
      : `No unresolved comments found for branch ${options.currentBranch}.`;
  }

  const lines: string[] = [`# Review Comments (${options.currentBranch})`, ""];
  const reviewComments = filtered.filter((item) => item.scope === "review");
  if (reviewComments.length > 0) {
    lines.push("## Overall Review", "");
    for (const item of reviewComments) {
      const status = item.resolved ? "[resolved] " : "";
      lines.push(`- ${status}[${item.id}] ${item.body}`);
    }
    lines.push("");
  }

  const byFile = new Map<string, ReviewComment[]>();
  for (const item of filtered) {
    if (item.scope === "review" || !item.path) {
      continue;
    }

    const bucket = byFile.get(item.path) ?? [];
    bucket.push(item);
    byFile.set(item.path, bucket);
  }

  for (const [filePath, fileComments] of [...byFile.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    lines.push(`## ${filePath}`, "");
    const sorted = [...fileComments].sort((left, right) => {
      if (left.scope !== right.scope) {
        return left.scope === "file" ? -1 : 1;
      }

      return (left.startLine ?? 0) - (right.startLine ?? 0);
    });

    for (const item of sorted) {
      const status = item.resolved ? "[resolved] " : "";
      const location = item.scope === "line" ? ` (${formatLineLabel(item)})` : " (file)";
      lines.push(`- ${status}[${item.id}]${location}: ${item.body}`);
      if (item.anchor) {
        const fence = buildCodeFence(item.anchor);
        lines.push(`  ${fence}`);
        for (const anchorLine of item.anchor.split(/\r?\n/)) {
          lines.push(`  ${anchorLine}`);
        }
        lines.push(`  ${fence}`);
      }
    }
    lines.push("");
  }

  return lines.join("\n").trimEnd();
}
