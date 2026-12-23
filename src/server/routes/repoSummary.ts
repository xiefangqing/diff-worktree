import type { Express, Request, Response } from "express";

import { getRequestRepoRoot } from "../repoContext";
import { getRepoSummary } from "../services/gitService";

export function registerRepoSummaryRoute(app: Express, defaultRepoRoot: string) {
  app.get("/api/repo/summary", async (req: Request, res: Response) => {
    try {
      const summary = await getRepoSummary(getRequestRepoRoot(req, defaultRepoRoot));
      res.json(summary);
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : "Failed to load repository summary.",
      });
    }
  });
}
