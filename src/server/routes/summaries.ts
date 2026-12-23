import type { Express, Request, Response } from "express";

import { getRequestRepoRoot } from "../repoContext";
import { normalizeBranchKey } from "../services/commentService";
import { getReviewHashes } from "../services/diffService";
import { getCurrentBranch } from "../services/gitService";
import {
  clearSummary,
  listSummaries,
  setSummariesBatch,
  type UpsertSummaryInput,
} from "../services/summaryService";

export function registerSummariesRoute(app: Express, defaultRepoRoot: string) {
  app.get("/api/summaries", async (req: Request, res: Response) => {
    try {
      const repoRoot = getRequestRepoRoot(req, defaultRepoRoot);
      const currentBranch = normalizeBranchKey(await getCurrentBranch(repoRoot));
      const summaries = listSummaries(repoRoot, currentBranch);
      res.json({ currentBranch, summaries });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : "Failed to load file summaries.",
      });
    }
  });

  app.post("/api/summaries", async (req: Request, res: Response) => {
    try {
      const repoRoot = getRequestRepoRoot(req, defaultRepoRoot);
      const currentBranch = normalizeBranchKey(await getCurrentBranch(repoRoot));
      const rawItems: unknown[] = Array.isArray(req.body?.items)
        ? req.body.items
        : req.body?.path !== undefined
          ? [req.body]
          : [];

      if (rawItems.length === 0) {
        res.status(400).json({ error: "Missing summary payload." });
        return;
      }

      const normalizedItems: Array<{
        path: string;
        summary: string;
        baseBranch: string;
        providedHash?: string;
      }> = [];

      for (const item of rawItems) {
        if (!item || typeof item !== "object") {
          res.status(400).json({ error: "Invalid summary item." });
          return;
        }

        const candidate = item as Record<string, unknown>;
        const filePath =
          typeof candidate.path === "string" ? candidate.path.trim().replace(/\\/g, "/") : "";
        const summary = typeof candidate.summary === "string" ? candidate.summary.trim() : "";
        if (!filePath) {
          res.status(400).json({ error: "Summary file path cannot be empty." });
          return;
        }
        if (!summary) {
          res.status(400).json({ error: `Summary text for ${filePath} cannot be empty.` });
          return;
        }

        const baseBranch =
          typeof candidate.baseBranch === "string" && candidate.baseBranch.trim()
            ? candidate.baseBranch.trim()
            : currentBranch;
        const providedHash =
          typeof candidate.reviewHash === "string" && candidate.reviewHash.trim()
            ? candidate.reviewHash.trim()
            : undefined;

        normalizedItems.push({
          path: filePath,
          summary,
          baseBranch,
          providedHash,
        });
      }

      const pathsByBaseBranch = new Map<string, Set<string>>();
      for (const item of normalizedItems) {
        if (item.providedHash) {
          continue;
        }
        const bucket = pathsByBaseBranch.get(item.baseBranch) ?? new Set<string>();
        bucket.add(item.path);
        pathsByBaseBranch.set(item.baseBranch, bucket);
      }

      const hashesByBaseBranch = new Map<string, Map<string, string>>();
      await Promise.all(
        [...pathsByBaseBranch.entries()].map(async ([baseBranch, paths]) => {
          const hashes = await getReviewHashes(repoRoot, baseBranch, [...paths]);
          hashesByBaseBranch.set(baseBranch, hashes);
        }),
      );

      const inputs: UpsertSummaryInput[] = normalizedItems.map((item) => ({
        path: item.path,
        summary: item.summary,
        baseBranch: item.baseBranch,
        reviewHash: item.providedHash ?? hashesByBaseBranch.get(item.baseBranch)?.get(item.path),
      }));

      const saved = setSummariesBatch(repoRoot, currentBranch, inputs);
      res.status(201).json({ summaries: saved });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to save file summary.";
      const status = message.includes("cannot be empty") ? 400 : 500;
      res.status(status).json({ error: message });
    }
  });

  app.delete("/api/summaries", async (req: Request, res: Response) => {
    try {
      const repoRoot = getRequestRepoRoot(req, defaultRepoRoot);
      const currentBranch = normalizeBranchKey(await getCurrentBranch(repoRoot));
      const targetPath = typeof req.query.path === "string" && req.query.path ? req.query.path : undefined;
      const cleared = clearSummary(repoRoot, currentBranch, targetPath);
      res.json({ ok: true, cleared });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : "Failed to clear file summaries.",
      });
    }
  });
}
