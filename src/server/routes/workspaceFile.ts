import type { Express, Request, Response } from "express";

import { getRequestRepoRoot } from "../repoContext";
import { getReviewHash } from "../services/diffService";
import {
  listWorkspaceFiles,
  readWorkspaceFile,
  writeWorkspaceFile,
} from "../services/workspaceFileService";

function getWorkspaceReadErrorStatus(message: string): number {
  if (/outside the repository|restricted/i.test(message)) {
    return 400;
  }

  if (/File not found/i.test(message)) {
    return 404;
  }

  return 500;
}

export function registerWorkspaceFileRoute(app: Express, defaultRepoRoot: string) {
  app.get("/api/workspace-files", async (req: Request, res: Response) => {
    try {
      const files = await listWorkspaceFiles(getRequestRepoRoot(req, defaultRepoRoot));
      res.json({ files });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : "Failed to list workspace files.",
      });
    }
  });

  app.get("/api/workspace-file", async (req: Request, res: Response) => {
    const targetPath = req.query.path;

    if (typeof targetPath !== "string" || !targetPath) {
      res.status(400).json({ error: "Missing path query parameter." });
      return;
    }

    try {
      const payload = await readWorkspaceFile(getRequestRepoRoot(req, defaultRepoRoot), targetPath);
      res.json(payload);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to read workspace file.";
      res.status(getWorkspaceReadErrorStatus(message)).json({ error: message });
    }
  });

  app.post("/api/workspace-file", async (req: Request, res: Response) => {
    const baseBranch = req.body?.baseBranch;
    const targetPath = req.body?.path;
    const content = req.body?.content;

    if (typeof baseBranch !== "string" || !baseBranch) {
      res.status(400).json({ error: "Missing or invalid baseBranch." });
      return;
    }

    if (typeof targetPath !== "string" || !targetPath || typeof content !== "string") {
      res.status(400).json({ error: "Missing or invalid path/content." });
      return;
    }

    try {
      const repoRoot = getRequestRepoRoot(req, defaultRepoRoot);
      const payload = await writeWorkspaceFile(repoRoot, targetPath, content);
      // The tree keys each checkbox on this hash, so the client needs the new one to drop a stale
      // "reviewed" tick without refetching the whole tree.
      res.json({ ...payload, reviewHash: await getReviewHash(repoRoot, baseBranch, targetPath) });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to save workspace file.";
      const status = /outside the repository|restricted/i.test(message) ? 400 : 500;
      res.status(status).json({ error: message });
    }
  });
}
