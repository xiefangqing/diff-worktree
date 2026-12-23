import type { Express, Request, Response } from "express";

import { getRequestRepoRoot } from "../repoContext";
import { refreshBranches } from "../services/gitService";

export function registerRefreshRoute(app: Express, defaultRepoRoot: string) {
  app.post("/api/refresh", async (req: Request, res: Response) => {
    try {
      const branchLists = await refreshBranches(getRequestRepoRoot(req, defaultRepoRoot), { syncRemotes: true });
      res.json(branchLists);
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : "Failed to refresh repository state.",
      });
    }
  });
}
