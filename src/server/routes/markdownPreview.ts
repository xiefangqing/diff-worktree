import type { Express, Request, Response } from "express";

import { getRequestRepoRoot } from "../repoContext";
import { openMarkdownPreview } from "../services/markdownPreviewService";

function getMarkdownPreviewErrorStatus(message: string): number {
  if (/outside the repository|Only \.md files|restricted|shell metacharacters/i.test(message)) {
    return 400;
  }

  if (/File not found/i.test(message)) {
    return 404;
  }

  return 500;
}

export function registerMarkdownPreviewRoute(app: Express, defaultRepoRoot: string) {
  app.post("/api/markdown-preview", async (req: Request, res: Response) => {
    const targetPath = req.body?.path;

    if (typeof targetPath !== "string" || !targetPath) {
      res.status(400).json({ error: "Missing or invalid path." });
      return;
    }

    try {
      const payload = await openMarkdownPreview(getRequestRepoRoot(req, defaultRepoRoot), targetPath);
      res.json({ ok: true, ...payload });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to preview Markdown file.";
      res.status(getMarkdownPreviewErrorStatus(message)).json({ error: message });
    }
  });
}
