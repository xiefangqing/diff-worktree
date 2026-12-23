import type { NextFunction, Request, Response } from "express";

import { resolveGitRepository } from "./services/repoManagerService";

export const REPO_ROOT_HEADER = "x-repo-root";

export interface RepoRequest extends Request {
  repoRoot?: string;
}

export function getRequestRepoRoot(req: Request, fallbackRepoRoot: string): string {
  const candidate = (req as RepoRequest).repoRoot;
  return typeof candidate === "string" && candidate ? candidate : fallbackRepoRoot;
}

export function createRepoContextMiddleware(defaultRepoRoot: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    const rawHeader = req.header(REPO_ROOT_HEADER);
    if (!rawHeader || !rawHeader.trim()) {
      (req as RepoRequest).repoRoot = defaultRepoRoot;
      next();
      return;
    }

    try {
      const decodedHeader = decodeURIComponent(rawHeader);
      const resolved = resolveGitRepository(decodedHeader);
      (req as RepoRequest).repoRoot = resolved;
      next();
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : "Invalid Git repository path.",
      });
    }
  };
}
