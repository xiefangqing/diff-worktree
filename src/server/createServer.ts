import express from "express";
import type { Express } from "express";

import { createRepoContextMiddleware, getRequestRepoRoot } from "./repoContext";
import { registerBranchActionsRoute } from "./routes/branchActions";
import { registerBranchesRoute } from "./routes/branches";
import { registerCommentsRoute } from "./routes/comments";
import { registerDiffFileRoute } from "./routes/diffFile";
import { registerDiffTreeRoute } from "./routes/diffTree";
import { registerMarkdownPreviewRoute } from "./routes/markdownPreview";
import { registerRefreshRoute } from "./routes/refresh";
import { registerReposRoute } from "./routes/repos";
import { registerRepoSummaryRoute } from "./routes/repoSummary";
import { registerReviewRoute } from "./routes/review";
import { registerSummariesRoute } from "./routes/summaries";
import { registerUseRemoteRoute } from "./routes/useRemote";
import { registerWorkspaceFileRoute } from "./routes/workspaceFile";
import { resolveFrontendDistPath } from "./frontendAssets";

export interface ServerContext {
  repoRoot: string;
}

export function createServer(context: ServerContext): Express {
  const app = express();
  const frontendDistPath = resolveFrontendDistPath(import.meta.url);

  app.use(express.json());

  // Repository switcher & directory listing routes must stay reachable even when the
  // client currently holds a stale/deleted repoRoot in its URL or header.
  registerReposRoute(app, context.repoRoot);

  app.use("/api", createRepoContextMiddleware(context.repoRoot));

  app.get("/api/health", (req, res) => {
    res.json({
      ok: true,
      repoRoot: getRequestRepoRoot(req, context.repoRoot),
    });
  });

  registerRepoSummaryRoute(app, context.repoRoot);
  registerBranchesRoute(app, context.repoRoot);
  registerBranchActionsRoute(app, context.repoRoot);
  registerDiffTreeRoute(app, context.repoRoot);
  registerDiffFileRoute(app, context.repoRoot);
  registerMarkdownPreviewRoute(app, context.repoRoot);
  registerWorkspaceFileRoute(app, context.repoRoot);
  registerReviewRoute(app, context.repoRoot);
  registerCommentsRoute(app, context.repoRoot);
  registerSummariesRoute(app, context.repoRoot);
  registerUseRemoteRoute(app, context.repoRoot);
  registerRefreshRoute(app, context.repoRoot);

  if (frontendDistPath) {
    app.use(express.static(frontendDistPath));
    app.get("/{*path}", (req, res, next) => {
      if (req.path.startsWith("/api/")) {
        next();
        return;
      }

      res.sendFile("index.html", { root: frontendDistPath });
    });
  }

  return app;
}
