import type { CAC } from "cac";

import {
  formatCommentsForCli,
  listComments,
  normalizeBranchKey,
} from "../../server/services/commentService";
import { getCurrentBranch } from "../../server/services/gitService";
import { findRepoRoot } from "../../server/services/repoLocator";

export function registerCommentsCommand(cli: CAC) {
  cli
    .command("comments [cwd]", "Print saved review comments for the current branch")
    .option("--json", "Output comments as JSON")
    .option("--all", "Include resolved comments")
    .action(async (cwd: string | undefined, options: { json?: boolean; all?: boolean }) => {
      const repoRoot = findRepoRoot(cwd ?? process.cwd());
      if (!repoRoot) {
        throw new Error("No Git repository found from the current directory upward.");
      }

      const currentBranch = normalizeBranchKey(await getCurrentBranch(repoRoot));
      const allComments = listComments(repoRoot, currentBranch);
      const comments = options.all ? allComments : allComments.filter((item) => !item.resolved);

      if (options.json) {
        process.stdout.write(
          `${JSON.stringify({ repoRoot, currentBranch, comments }, null, 2)}\n`,
        );
        return;
      }

      process.stdout.write(
        `${formatCommentsForCli(allComments, { currentBranch, includeResolved: options.all })}\n`,
      );
    });
}
