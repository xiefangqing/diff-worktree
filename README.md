# diff-worktree

[中文文档](README.zh-CN.md)

`diff-worktree` is a CLI-launched local Git worktree review tool. It starts a local web UI for the current repository so you can compare your workspace against a selected local branch, edit files inline, leave structured review comments, cache per-file change summaries, and inspect any repository file before committing.

![diff-worktree UI](docs/images/diff-worktree-ui.png)

## Features

- **Collapsible branch panel**: shows local branches, the current branch, upstream status, and ahead/behind counts; supports refreshing repository state, fast-forwarding updatable local branches, and deleting non-current local branches. Collapsed by default and toggleable from the diff tree header.
- **Workspace change tree**: groups added, modified, deleted, and renamed files by directory, shows per-file unresolved comment badges, and supports copying absolute paths or reverting a file with `Use Remote`.
- **Side-by-side diff & inline editing**: compares the selected branch on the left with your local workspace on the right in Monaco Editor, with change navigation, fold/unfold toggle, and automatic save back to local files.
- **Review progress**: mark files as reviewed; the reviewed state automatically invalidates when file content changes.
- **File highlight rules**: highlight important files with glob or directory patterns (defaults to `CLAUDE.md`, `AGENTS.md`, `docs/`), supporting `./` and repo-root-prefixed paths.
- **Quick open any file (`Ctrl+P` / `Cmd+P`)**: fuzzy-search all non-ignored repository files and preview unchanged files in a read-only Monaco Editor, or jump straight to the diff for changed files.
- **Switch Git repositories (`Ctrl+O` / `Cmd+O`)**: switch to another local Git repository directly from the UI without restarting the CLI, with recent repository history, path input with directory completion, native OS folder picker, and URL `?repo=` syncing for multi-tab isolation.
- **Structured review comments**: add line, multi-line selection, file-level, and overall review comments with anchor-based relocation after edits, resolve/reopen workflow, and one-click `Copy Prompt` export for AI coding agents. Persisted per repository and branch.
- **Cached file change summaries (`Alt+S`)**: display cached per-file change summaries with automatic staleness detection via review hash, plus single-file and batch AI prompt generation and CLI import.
- **Markdown preview**: click `Preview` on any non-deleted `.md` file (in diff or read-only mode) to save pending edits and launch `@xiefangqing/md-preview` locally; preview processes are cleaned up when the server exits.

## Usage

Run inside a Git repository to start the local web UI:

```sh
npx @xiefangqing/diff-worktree
```

The command prints the local URL and opens the browser by default. You can also pass a repository path or options:

```sh
npx @xiefangqing/diff-worktree /path/to/repo
npx @xiefangqing/diff-worktree --port 3000
npx @xiefangqing/diff-worktree --no-open
```

### Start options

| Option | Description |
| --- | --- |
| `[cwd]` | Git repository path. Defaults to the current directory. |
| `--port <port>` | Local web server port. Defaults to an automatically selected available port. |
| `--no-open` | Do not open the browser after startup. |

### CLI subcommands

Read saved review comments for the current branch:

```sh
diff-worktree comments [cwd]
diff-worktree comments --all
diff-worktree comments --json
```

| Option | Description |
| --- | --- |
| `--all` | Include resolved comments (unresolved only by default). |
| `--json` | Output comments as JSON. |

Read, write, batch-import, or clear cached file change summaries for the current branch:

```sh
diff-worktree summary [cwd]
diff-worktree summary --set "src/app.ts" --base "main" --text "Summary text"
diff-worktree summary --file summaries.json --base "main"
diff-worktree summary --clear "src/app.ts"
diff-worktree summary --clear
```

| Option | Description |
| --- | --- |
| `--set <path>` | File path to save a summary for (used with `--text`). |
| `--text <summary>` | Summary text for `--set`. |
| `--file <jsonPath>` | Batch import summaries from a JSON object (`{ "<path>": "<summary>" }`) or array (`[{ path, summary, baseBranch? }]`). |
| `--base <branch>` | Base branch used to compute `reviewHash` (defaults to the current branch). |
| `--clear [path]` | Clear the cached summary for one file, or all summaries on the current branch when omitted. |
| `--json` | Output summaries as JSON. |

> Comments, summaries, and reviewed states are persisted under `$XDG_CONFIG_HOME/diff-workspace/` (or `~/.config/diff-workspace/`).

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+O` / `Cmd+O` | Open or switch to another local Git repository |
| `Ctrl+P` / `Cmd+P` | Open quick file search across the repository |
| `Alt+S` | Toggle cached change summary banner for the active diff file |
| `Ctrl+Enter` / `Cmd+Enter` | Submit new or edited review comment |
| `Esc` | Close modal or cancel comment editor |

## Workflow

1. Optionally expand the `Target` panel from the top-left icon in the diff tree to choose a comparison branch.
2. Browse workspace changes in the diff tree, or press `Ctrl+P` / `Cmd+P` to inspect any unchanged file in read-only mode.
3. Review the side-by-side diff, edit the right side to save directly to disk, or click `Preview` on Markdown files.
4. Click line numbers or select lines on the right side to leave review comments, then use `Copy Prompt` or `diff-worktree comments` to hand unresolved feedback to an AI assistant.
5. Press `Alt+S` to view or generate cached file summaries, and check off files as reviewed in the tree.

## Local Development

```sh
pnpm install
pnpm run build
pnpm run dev
```

Build the package:

```sh
pnpm run build
```

## Publishing

The npm package is `@xiefangqing/diff-worktree`. The installed command is `diff-worktree`.

From the repository root, verify the package before publishing:

```sh
pnpm test
pnpm run build
npm pack --dry-run
npm publish --dry-run
```

Confirm that the package contains `dist/main.js`, `dist/frontend/index.html`, and the frontend assets. Install the tarball in a temporary directory and check `diff-worktree --help`, `diff-worktree --version`, and startup against a Git repository with `--no-open`. Open the printed URL to verify branch listing and file diffs.

Enable two-factor authentication (2FA) in the npm account settings before publishing. Log in to the official npm registry as `xiefangqing`, then publish:

```sh
npm login --registry=https://registry.npmjs.org/
npm whoami --registry=https://registry.npmjs.org/
npm publish
npm view @xiefangqing/diff-worktree name version dist-tags --registry=https://registry.npmjs.org/
npx --registry=https://registry.npmjs.org/ @xiefangqing/diff-worktree --help
```

`publishConfig` sets the official registry and public access. Publishing runs the build through `prepublishOnly`. Login alone is insufficient: npm rejects direct publishing without 2FA or a granular access token with bypass 2FA enabled. For manual releases, use 2FA and complete the authentication prompt.

Before subsequent releases, update the version in both `package.json` and `src/cli/main.ts`. Published name/version pairs cannot be reused; fix a bad release by publishing a new version and deprecating the affected version when necessary.
