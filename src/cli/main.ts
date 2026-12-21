#!/usr/bin/env node

import cac from "cac";

import { registerCommentsCommand } from "./commands/comments";
import { registerStartCommand } from "./commands/start";
import { registerSummaryCommand } from "./commands/summary";

const cli = cac("diff-worktree");

registerCommentsCommand(cli);
registerSummaryCommand(cli);
registerStartCommand(cli);

cli.help();
cli.version("0.9.0");

async function main() {
  cli.parse(process.argv, { run: false });
  await cli.runMatchedCommand();
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});
