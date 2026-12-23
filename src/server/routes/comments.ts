import type { Express, Request, Response } from "express";

import { getRequestRepoRoot } from "../repoContext";
import {
  clearComments,
  createComment,
  deleteComment,
  listComments,
  normalizeBranchKey,
  updateComment,
} from "../services/commentService";
import { getCurrentBranch } from "../services/gitService";

export function registerCommentsRoute(app: Express, defaultRepoRoot: string) {
  app.get("/api/comments", async (req: Request, res: Response) => {
    try {
      const repoRoot = getRequestRepoRoot(req, defaultRepoRoot);
      const currentBranch = normalizeBranchKey(await getCurrentBranch(repoRoot));
      const comments = listComments(repoRoot, currentBranch);
      res.json({ currentBranch, comments });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : "Failed to load comments.",
      });
    }
  });

  app.post("/api/comments", async (req: Request, res: Response) => {
    try {
      const repoRoot = getRequestRepoRoot(req, defaultRepoRoot);
      const currentBranch = normalizeBranchKey(await getCurrentBranch(repoRoot));
      const comment = createComment(repoRoot, currentBranch, req.body);
      res.status(201).json({ comment });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to create comment.";
      const status =
        message.includes("Invalid") || message.includes("Missing") || message.includes("cannot be empty") || message.includes("requires")
          ? 400
          : 500;
      res.status(status).json({ error: message });
    }
  });

  app.patch("/api/comments/:id", async (req: Request, res: Response) => {
    const id = req.params.id;
    const body = req.body?.body;
    const resolved = req.body?.resolved;

    if (body !== undefined && typeof body !== "string") {
      res.status(400).json({ error: "Invalid comment body." });
      return;
    }

    if (resolved !== undefined && typeof resolved !== "boolean") {
      res.status(400).json({ error: "Invalid resolved flag." });
      return;
    }

    if (body === undefined && resolved === undefined) {
      res.status(400).json({ error: "Nothing to update." });
      return;
    }

    try {
      const repoRoot = getRequestRepoRoot(req, defaultRepoRoot);
      const currentBranch = normalizeBranchKey(await getCurrentBranch(repoRoot));
      const comment = updateComment(repoRoot, currentBranch, id, { body, resolved });
      if (!comment) {
        res.status(404).json({ error: `Comment not found: ${id}` });
        return;
      }

      res.json({ comment });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to update comment.";
      const status = message.includes("cannot be empty") ? 400 : 500;
      res.status(status).json({ error: message });
    }
  });

  app.delete("/api/comments", async (req: Request, res: Response) => {
    try {
      const repoRoot = getRequestRepoRoot(req, defaultRepoRoot);
      const currentBranch = normalizeBranchKey(await getCurrentBranch(repoRoot));
      const clearedCount = clearComments(repoRoot, currentBranch);
      res.json({ ok: true, clearedCount });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : "Failed to clear comments.",
      });
    }
  });

  app.delete("/api/comments/:id", async (req: Request, res: Response) => {
    const id = req.params.id;

    try {
      const repoRoot = getRequestRepoRoot(req, defaultRepoRoot);
      const currentBranch = normalizeBranchKey(await getCurrentBranch(repoRoot));
      const removed = deleteComment(repoRoot, currentBranch, id);
      if (!removed) {
        res.status(404).json({ error: `Comment not found: ${id}` });
        return;
      }

      res.json({ ok: true });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : "Failed to delete comment.",
      });
    }
  });
}
