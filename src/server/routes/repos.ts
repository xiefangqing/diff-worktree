import path from "node:path";
import type { Express, Request, Response } from "express";

import { getRepoSummary } from "../services/gitService";
import {
  listDirectories,
  listRecentRepos,
  pickFolderNative,
  recordRecentRepo,
  removeRecentRepo,
  resolveGitRepository,
  type FolderPickerRuntimeOptions,
} from "../services/repoManagerService";

function getRepoPathErrorStatus(message: string): number {
  if (/cannot be empty|not found|not a directory|No Git repository/i.test(message)) {
    return 400;
  }

  return 500;
}

function tryRecordRecentRepo(repoRoot: string) {
  try {
    return recordRecentRepo(repoRoot);
  } catch {
    return listRecentRepos(repoRoot);
  }
}

export function registerReposRoute(
  app: Express,
  defaultRepoRoot: string,
  pickerOptions?: FolderPickerRuntimeOptions,
) {
  app.get("/api/repos/recent", (_req: Request, res: Response) => {
    try {
      res.json({
        repos: listRecentRepos(defaultRepoRoot),
        defaultRepoRoot,
      });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : "Failed to load recent repositories.",
      });
    }
  });

  app.post("/api/repos/open", async (req: Request, res: Response) => {
    const rawPath = req.body?.path;
    if (typeof rawPath !== "string" || !rawPath.trim()) {
      res.status(400).json({ error: "Missing or invalid repository path." });
      return;
    }

    try {
      const repoRoot = resolveGitRepository(rawPath);
      const summary = await getRepoSummary(repoRoot);
      const repos = tryRecordRecentRepo(repoRoot);
      res.json({ summary, repos });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to open repository.";
      res.status(getRepoPathErrorStatus(message)).json({ error: message });
    }
  });

  app.delete("/api/repos/recent", (req: Request, res: Response) => {
    const rawPath = req.body?.path;
    if (typeof rawPath !== "string" || !rawPath.trim()) {
      res.status(400).json({ error: "Missing or invalid repository path." });
      return;
    }

    try {
      const repos = removeRecentRepo(rawPath);
      res.json({ repos });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : "Failed to remove recent repository.",
      });
    }
  });

  app.post("/api/repos/pick", async (req: Request, res: Response) => {
    const rawInitialDir = typeof req.body?.initialDir === "string" ? req.body.initialDir : undefined;

    try {
      const picked = await pickFolderNative(rawInitialDir ?? defaultRepoRoot, pickerOptions);
      if (picked.cancelled || !picked.path) {
        res.json({ cancelled: true });
        return;
      }

      try {
        const repoRoot = resolveGitRepository(picked.path);
        const summary = await getRepoSummary(repoRoot);
        const repos = tryRecordRecentRepo(repoRoot);
        res.json({
          cancelled: false,
          path: picked.path,
          summary,
          repos,
        });
      } catch (resolveError) {
        const message =
          resolveError instanceof Error
            ? resolveError.message
            : `No Git repository found at: ${picked.path}`;
        res.status(400).json({
          error: message,
          selectedPath: picked.path,
        });
      }
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : "Failed to open native folder picker.",
      });
    }
  });

  app.get("/api/fs/dirs", (req: Request, res: Response) => {
    const rawPath = typeof req.query.path === "string" ? req.query.path : "";
    const fallbackDir = path.dirname(defaultRepoRoot);

    try {
      res.json(listDirectories(rawPath, fallbackDir));
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : "Failed to list directories.",
      });
    }
  });
}
