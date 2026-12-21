import fs from "node:fs";
import type { CAC } from "cac";

import { normalizeBranchKey } from "../../server/services/commentService";
import { getReviewHashes } from "../../server/services/diffService";
import { getCurrentBranch } from "../../server/services/gitService";
import { findRepoRoot } from "../../server/services/repoLocator";
import {
  clearSummary,
  listSummaries,
  setSummariesBatch,
  type UpsertSummaryInput,
} from "../../server/services/summaryService";

interface SummaryCommandOptions {
  set?: string;
  text?: string;
  file?: string;
  base?: string;
  clear?: boolean | string;
  json?: boolean;
}

function parseBatchSummaryFile(jsonPath: string): Array<{ path: string; summary: string; baseBranch?: string }> {
  const raw = JSON.parse(fs.readFileSync(jsonPath, "utf8")) as unknown;
  if (Array.isArray(raw)) {
    return raw.map((item) => {
      if (!item || typeof item !== "object") {
        throw new Error("Each entry in the summary JSON array must be an object.");
      }

      const record = item as Record<string, unknown>;
      return {
        path: typeof record.path === "string" ? record.path : "",
        summary: typeof record.summary === "string" ? record.summary : "",
        baseBranch: typeof record.baseBranch === "string" ? record.baseBranch : undefined,
      };
    });
  }

  if (raw && typeof raw === "object") {
    return Object.entries(raw as Record<string, unknown>).map(([filePath, value]) => ({
      path: filePath,
      summary: typeof value === "string" ? value : "",
    }));
  }

  throw new Error("Summary JSON file must be an object mapping file paths to summaries, or an array of { path, summary }.");
}

export function registerSummaryCommand(cli: CAC) {
  cli
    .command("summary [cwd]", "Read or write cached file change summaries for the current branch")
    .option("--set <path>", "File path to save a summary for")
    .option("--text <summary>", "Summary text (used with --set)")
    .option("--file <jsonPath>", "Batch import summaries from a JSON file")
    .option("--base <branch>", "Base branch used to compute reviewHash (defaults to current branch)")
    .option("--clear [path]", "Clear cached summary for a file, or all summaries on this branch")
    .option("--json", "Output summaries as JSON")
    .action(async (cwd: string | undefined, options: SummaryCommandOptions) => {
      const repoRoot = findRepoRoot(cwd ?? process.cwd());
      if (!repoRoot) {
        throw new Error("No Git repository found from the current directory upward.");
      }

      const currentBranch = normalizeBranchKey(await getCurrentBranch(repoRoot));

      if (options.clear !== undefined && options.clear !== false) {
        const targetPath = typeof options.clear === "string" ? options.clear : undefined;
        clearSummary(repoRoot, currentBranch, targetPath);
        process.stdout.write(
          targetPath
            ? `Cleared summary for ${targetPath}.\n`
            : `Cleared all summaries for branch ${currentBranch}.\n`,
        );
        return;
      }

      if (options.set || options.file) {
        const rawEntries = options.file
          ? parseBatchSummaryFile(options.file)
          : [{ path: options.set ?? "", summary: options.text ?? "", baseBranch: options.base }];

        const normalizedEntries = rawEntries.map((entry) => {
          const filePath = entry.path.trim().replace(/\\/g, "/");
          const summary = entry.summary.trim();
          if (!filePath) {
            throw new Error("Summary file path cannot be empty.");
          }
          if (!summary) {
            throw new Error(`Summary text for ${filePath} cannot be empty.`);
          }

          return {
            path: filePath,
            summary,
            baseBranch: entry.baseBranch ?? options.base ?? currentBranch,
          };
        });

        const pathsByBaseBranch = new Map<string, Set<string>>();
        for (const entry of normalizedEntries) {
          const bucket = pathsByBaseBranch.get(entry.baseBranch) ?? new Set<string>();
          bucket.add(entry.path);
          pathsByBaseBranch.set(entry.baseBranch, bucket);
        }

        const hashesByBaseBranch = new Map<string, Map<string, string>>();
        await Promise.all(
          [...pathsByBaseBranch.entries()].map(async ([baseBranch, paths]) => {
            const hashes = await getReviewHashes(repoRoot, baseBranch, [...paths]);
            hashesByBaseBranch.set(baseBranch, hashes);
          }),
        );

        const inputs: UpsertSummaryInput[] = normalizedEntries.map((entry) => ({
          path: entry.path,
          summary: entry.summary,
          baseBranch: entry.baseBranch,
          reviewHash: hashesByBaseBranch.get(entry.baseBranch)?.get(entry.path),
        }));

        const saved = setSummariesBatch(repoRoot, currentBranch, inputs);
        if (options.json) {
          process.stdout.write(`${JSON.stringify({ repoRoot, currentBranch, summaries: saved }, null, 2)}\n`);
        } else {
          process.stdout.write(`Saved ${saved.length} file summary item(s) for branch ${currentBranch}.\n`);
        }
        return;
      }

      const summaries = listSummaries(repoRoot, currentBranch);
      if (options.json) {
        process.stdout.write(`${JSON.stringify({ repoRoot, currentBranch, summaries }, null, 2)}\n`);
        return;
      }

      const entries = Object.values(summaries).sort((a, b) => a.path.localeCompare(b.path));
      if (entries.length === 0) {
        process.stdout.write(`No cached file summaries found for branch ${currentBranch}.\n`);
        return;
      }

      const output = entries
        .map((entry) => `## ${entry.path}\n${entry.summary}`)
        .join("\n\n");
      process.stdout.write(`${output}\n`);
    });
}
