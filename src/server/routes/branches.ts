import type { Express, Request, Response } from "express";

import { getRequestRepoRoot } from "../repoContext";
import { refreshBranches } from "../services/gitService";

export function registerBranchesRoute(app: Express, defaultRepoRoot: string) {
  app.get("/api/branches", async (req: Request, res: Response) => {
    try {
      const branchLists = await refreshBranches(getRequestRepoRoot(req, defaultRepoRoot));
      res.json(branchLists);
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : "Failed to load branches.",
      });
    }
  });
}
