import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import type { FileSummaryEntry } from "../../shared/types";
import { normalizeBranchKey } from "./commentService";

// Persisted as { [repoRoot]: { [branchKey]: { [filePath]: FileSummaryEntry } } }.
export interface SummaryStore {
  [repoRoot: string]: {
    [branchKey: string]: {
      [filePath: string]: FileSummaryEntry;
    };
  };
}

export interface UpsertSummaryInput {
  path: string;
  summary: string;
  reviewHash?: string;
  baseBranch?: string;
}

function configDir() {
  const base = process.env.XDG_CONFIG_HOME?.trim() || path.join(os.homedir(), ".config");
  return path.join(base, "diff-workspace");
}

function storePath() {
  return path.join(configDir(), "summaries.json");
}

function readStore(): SummaryStore {
  try {
    const parsed = JSON.parse(fs.readFileSync(storePath(), "utf8")) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as SummaryStore) : {};
  } catch {
    return {};
  }
}

function writeStore(store: SummaryStore) {
  fs.mkdirSync(configDir(), { recursive: true });
  fs.writeFileSync(storePath(), `${JSON.stringify(store, null, 2)}\n`, "utf8");
}

function normalizePath(filePath: string): string {
  return filePath.trim().replace(/\\/g, "/");
}

export function listSummaries(
  repoRoot: string,
  currentBranch: string,
): Record<string, FileSummaryEntry> {
  const branchKey = normalizeBranchKey(currentBranch);
  const bucket = readStore()[repoRoot]?.[branchKey];
  return bucket && typeof bucket === "object" ? bucket : {};
}

export function getSummary(
  repoRoot: string,
  currentBranch: string,
  filePath: string,
): FileSummaryEntry | undefined {
  return listSummaries(repoRoot, currentBranch)[normalizePath(filePath)];
}

export function setSummary(
  repoRoot: string,
  currentBranch: string,
  input: UpsertSummaryInput,
): FileSummaryEntry {
  const [saved] = setSummariesBatch(repoRoot, currentBranch, [input]);
  return saved;
}

export function setSummariesBatch(
  repoRoot: string,
  currentBranch: string,
  inputs: UpsertSummaryInput[],
): FileSummaryEntry[] {
  if (inputs.length === 0) {
    return [];
  }

  const branchKey = normalizeBranchKey(currentBranch);
  const store = readStore();
  const repoEntry = store[repoRoot] ?? {};
  const branchEntry = repoEntry[branchKey] ?? {};
  const now = new Date().toISOString();
  const savedEntries: FileSummaryEntry[] = [];

  for (const input of inputs) {
    const filePath = normalizePath(input.path);
    const summary = input.summary.trim();
    if (!filePath) {
      throw new Error("Summary file path cannot be empty.");
    }
    if (!summary) {
      throw new Error(`Summary text for ${filePath} cannot be empty.`);
    }

    const entry: FileSummaryEntry = {
      path: filePath,
      summary,
      ...(input.reviewHash ? { reviewHash: input.reviewHash } : {}),
      ...(input.baseBranch ? { baseBranch: input.baseBranch } : {}),
      updatedAt: now,
    };

    branchEntry[filePath] = entry;
    savedEntries.push(entry);
  }

  repoEntry[branchKey] = branchEntry;
  store[repoRoot] = repoEntry;
  writeStore(store);

  return savedEntries;
}

export function clearSummary(
  repoRoot: string,
  currentBranch: string,
  filePath?: string,
): boolean {
  const branchKey = normalizeBranchKey(currentBranch);
  const store = readStore();
  const repoEntry = store[repoRoot];
  const branchEntry = repoEntry?.[branchKey];
  if (!repoEntry || !branchEntry) {
    return false;
  }

  if (filePath) {
    const normalized = normalizePath(filePath);
    if (!(normalized in branchEntry)) {
      return false;
    }

    delete branchEntry[normalized];
    if (Object.keys(branchEntry).length === 0) {
      delete repoEntry[branchKey];
    } else {
      repoEntry[branchKey] = branchEntry;
    }
  } else {
    delete repoEntry[branchKey];
  }

  if (Object.keys(repoEntry).length === 0) {
    delete store[repoRoot];
  } else {
    store[repoRoot] = repoEntry;
  }

  writeStore(store);
  return true;
}
