import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import type { ExecFileOptions } from "node:child_process";

import type { DirectoryEntry, DirectoryListPayload, RecentRepoEntry } from "../../shared/types";
import { findRepoRoot } from "./repoLocator";

const MAX_RECENT_REPOS = 20;
const MAX_DIRECTORY_ENTRIES = 50;
const FOLDER_PICKER_TIMEOUT_MS = 120_000;

interface StoredRecentRepo {
  path: string;
  lastOpenedAt: string;
}

interface RecentRepoStore {
  repos: StoredRecentRepo[];
}

export type ExecFileRunner = (
  file: string,
  args: readonly string[],
  options: ExecFileOptions,
) => Promise<{ stdout: string; stderr: string }>;

export interface FolderPickerRuntimeOptions {
  platform?: NodeJS.Platform;
  execFileAsync?: ExecFileRunner;
}

function defaultExecFileRunner(
  file: string,
  args: readonly string[],
  options: ExecFileOptions,
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(file, [...args], { ...options, encoding: "utf8" }, (error, stdout, stderr) => {
      if (error) {
        const enriched = error as Error & { stdout?: string; stderr?: string; code?: string | number };
        enriched.stdout = typeof stdout === "string" ? stdout : String(stdout ?? "");
        enriched.stderr = typeof stderr === "string" ? stderr : String(stderr ?? "");
        reject(enriched);
        return;
      }

      resolve({
        stdout: typeof stdout === "string" ? stdout : String(stdout ?? ""),
        stderr: typeof stderr === "string" ? stderr : String(stderr ?? ""),
      });
    });
  });
}

function configDir() {
  const base = process.env.XDG_CONFIG_HOME?.trim() || path.join(os.homedir(), ".config");
  return path.join(base, "diff-workspace");
}

function storePath() {
  return path.join(configDir(), "recent-repos.json");
}

function readStore(): RecentRepoStore {
  try {
    const parsed = JSON.parse(fs.readFileSync(storePath(), "utf8")) as unknown;
    if (parsed && typeof parsed === "object" && Array.isArray((parsed as RecentRepoStore).repos)) {
      const repos = (parsed as RecentRepoStore).repos.filter(
        (item): item is StoredRecentRepo =>
          Boolean(item) &&
          typeof item === "object" &&
          typeof item.path === "string" &&
          item.path.trim().length > 0 &&
          typeof item.lastOpenedAt === "string",
      );
      return { repos };
    }
    return { repos: [] };
  } catch {
    return { repos: [] };
  }
}

function writeStore(store: RecentRepoStore) {
  fs.mkdirSync(configDir(), { recursive: true });
  fs.writeFileSync(storePath(), `${JSON.stringify(store, null, 2)}\n`, "utf8");
}

function compareKey(targetPath: string, platform: NodeJS.Platform = process.platform): string {
  const resolved = path.resolve(targetPath);
  return platform === "win32" ? resolved.toLowerCase() : resolved;
}

export function stripSurroundingQuotes(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim();
  }

  return trimmed;
}

export function expandHomePath(rawPath: string, homeDir = os.homedir()): string {
  const cleaned = stripSurroundingQuotes(rawPath);
  if (cleaned === "~") {
    return homeDir;
  }

  if (cleaned.startsWith("~/") || cleaned.startsWith("~\\")) {
    return path.join(homeDir, cleaned.slice(2));
  }

  return cleaned;
}

export function repoNameFromPath(repoPath: string): string {
  const segments = repoPath.split(/[\\/]/).filter(Boolean);
  return segments[segments.length - 1] ?? repoPath;
}

export function isGitDirectory(dirPath: string): boolean {
  try {
    return fs.existsSync(path.join(dirPath, ".git"));
  } catch {
    return false;
  }
}

export function resolveGitRepository(rawPath: string): string {
  const expanded = expandHomePath(rawPath);
  if (!expanded) {
    throw new Error("Repository path cannot be empty.");
  }

  const normalizedInput = /^[a-zA-Z]:$/.test(expanded) ? `${expanded}${path.sep}` : expanded;
  const resolved = path.resolve(normalizedInput);

  let stats: fs.Stats;
  try {
    stats = fs.statSync(resolved);
  } catch {
    throw new Error(`Directory not found: ${resolved}`);
  }

  if (!stats.isDirectory()) {
    throw new Error(`Path is not a directory: ${resolved}`);
  }

  const repoRoot = findRepoRoot(resolved);
  if (!repoRoot) {
    throw new Error(`No Git repository found at or above: ${resolved}`);
  }

  return repoRoot;
}

function toRecentEntry(item: StoredRecentRepo): RecentRepoEntry {
  const exists = fs.existsSync(item.path) && isGitDirectory(item.path);
  return {
    path: item.path,
    name: repoNameFromPath(item.path),
    lastOpenedAt: item.lastOpenedAt,
    exists,
  };
}

export function listRecentRepos(currentRepoRoot?: string): RecentRepoEntry[] {
  const store = readStore();
  const entries = store.repos.map(toRecentEntry);

  if (currentRepoRoot) {
    const targetKey = compareKey(currentRepoRoot);
    const hasCurrent = entries.some((entry) => compareKey(entry.path) === targetKey);
    if (!hasCurrent) {
      entries.unshift({
        path: currentRepoRoot,
        name: repoNameFromPath(currentRepoRoot),
        lastOpenedAt: new Date().toISOString(),
        exists: fs.existsSync(currentRepoRoot) && isGitDirectory(currentRepoRoot),
      });
    }
  }

  return entries;
}

export function recordRecentRepo(repoRoot: string): RecentRepoEntry[] {
  const resolved = path.resolve(repoRoot);
  const targetKey = compareKey(resolved);
  const store = readStore();
  const filtered = store.repos.filter((item) => compareKey(item.path) !== targetKey);
  const nextRepos: StoredRecentRepo[] = [
    { path: resolved, lastOpenedAt: new Date().toISOString() },
    ...filtered,
  ].slice(0, MAX_RECENT_REPOS);

  writeStore({ repos: nextRepos });
  return nextRepos.map(toRecentEntry);
}

export function removeRecentRepo(targetPath: string): RecentRepoEntry[] {
  const expanded = expandHomePath(targetPath);
  if (!expanded) {
    return listRecentRepos();
  }

  const targetKey = compareKey(expanded);
  const store = readStore();
  const nextRepos = store.repos.filter((item) => compareKey(item.path) !== targetKey);
  if (nextRepos.length !== store.repos.length) {
    writeStore({ repos: nextRepos });
  }

  return nextRepos.map(toRecentEntry);
}

function isExistingDirectory(targetPath: string): boolean {
  try {
    return fs.statSync(targetPath).isDirectory();
  } catch {
    return false;
  }
}

export function listDirectories(rawInput: string, fallbackDir?: string): DirectoryListPayload {
  const expanded = expandHomePath(rawInput);

  let baseDir: string;
  let prefix = "";

  if (!expanded) {
    baseDir = fallbackDir && isExistingDirectory(fallbackDir) ? path.resolve(fallbackDir) : os.homedir();
  } else {
    const normalized = /^[a-zA-Z]:$/.test(expanded) ? `${expanded}${path.sep}` : expanded;
    const endsWithSep = normalized.endsWith("/") || normalized.endsWith("\\");
    const resolved = path.resolve(normalized);

    if (endsWithSep && isExistingDirectory(resolved)) {
      baseDir = resolved;
    } else if (!endsWithSep && isExistingDirectory(resolved)) {
      baseDir = path.dirname(resolved);
      if (baseDir === resolved) {
        prefix = "";
      } else {
        prefix = path.basename(resolved);
      }
    } else {
      baseDir = path.dirname(resolved);
      prefix = path.basename(resolved);
    }
  }

  if (!isExistingDirectory(baseDir)) {
    return { baseDir, entries: [] };
  }

  let dirEntries: fs.Dirent[];
  try {
    dirEntries = fs.readdirSync(baseDir, { withFileTypes: true });
  } catch {
    return { baseDir, entries: [] };
  }

  const lowerPrefix = prefix.toLowerCase();
  const showHidden = lowerPrefix.startsWith(".");
  const matched: Array<DirectoryEntry & { exactPrefix: boolean }> = [];

  for (const dirent of dirEntries) {
    if (!showHidden && dirent.name.startsWith(".")) {
      continue;
    }

    const fullPath = path.join(baseDir, dirent.name);
    let isDir = dirent.isDirectory();
    if (!isDir && dirent.isSymbolicLink()) {
      isDir = isExistingDirectory(fullPath);
    }
    if (!isDir) {
      continue;
    }

    const lowerName = dirent.name.toLowerCase();
    if (lowerPrefix && !lowerName.includes(lowerPrefix)) {
      continue;
    }

    matched.push({
      name: dirent.name,
      path: fullPath,
      isGitRepo: isGitDirectory(fullPath),
      exactPrefix: lowerPrefix ? lowerName.startsWith(lowerPrefix) : true,
    });
  }

  matched.sort((left, right) => {
    if (left.exactPrefix !== right.exactPrefix) {
      return left.exactPrefix ? -1 : 1;
    }
    if (left.isGitRepo !== right.isGitRepo) {
      return left.isGitRepo ? -1 : 1;
    }
    return left.name.localeCompare(right.name);
  });

  return {
    baseDir,
    entries: matched.slice(0, MAX_DIRECTORY_ENTRIES).map(({ name, path: entryPath, isGitRepo }) => ({
      name,
      path: entryPath,
      isGitRepo,
    })),
  };
}

function escapePowerShellSingleQuoted(value: string): string {
  return value.replace(/'/g, "''");
}

function escapeAppleScriptString(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function buildWindowsFolderPickerScript(initialDir?: string): string {
  const lines = [
    "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
    "Add-Type -AssemblyName System.Windows.Forms",
    "$owner = New-Object System.Windows.Forms.Form",
    "$owner.TopMost = $true",
    "$owner.StartPosition = 'CenterScreen'",
    "$owner.ShowInTaskbar = $false",
    "$owner.Opacity = 0",
    "$owner.Width = 1",
    "$owner.Height = 1",
    "$dialog = New-Object System.Windows.Forms.FolderBrowserDialog",
    "$dialog.Description = 'Select a Git repository folder'",
    "$dialog.ShowNewFolderButton = $false",
  ];

  if (initialDir && isExistingDirectory(initialDir)) {
    lines.push(`$dialog.SelectedPath = '${escapePowerShellSingleQuoted(path.resolve(initialDir))}'`);
  }

  lines.push(
    "$owner.Show()",
    "$owner.Activate()",
    "$result = $dialog.ShowDialog($owner)",
    "$owner.Close()",
    "$owner.Dispose()",
    "if ($result -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($dialog.SelectedPath) }",
  );

  return lines.join("; ");
}

function isCommandNotFoundError(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && (error as { code?: unknown }).code === "ENOENT");
}

export async function pickFolderNative(
  initialDir?: string,
  options: FolderPickerRuntimeOptions = {},
): Promise<{ cancelled: boolean; path?: string }> {
  const platform = options.platform ?? process.platform;
  const run = options.execFileAsync ?? defaultExecFileRunner;
  const validInitialDir = initialDir && isExistingDirectory(initialDir) ? path.resolve(initialDir) : undefined;

  if (platform === "win32") {
    const script = buildWindowsFolderPickerScript(validInitialDir);
    const { stdout } = await run(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-STA", "-Command", script],
      { windowsHide: true, timeout: FOLDER_PICKER_TIMEOUT_MS },
    );
    const picked = stdout.trim();
    return picked ? { cancelled: false, path: picked } : { cancelled: true };
  }

  if (platform === "darwin") {
    const defaultLocationClause = validInitialDir
      ? ` default location POSIX file "${escapeAppleScriptString(validInitialDir)}"`
      : "";
    const script = `POSIX path of (choose folder with prompt "Select a Git repository"${defaultLocationClause})`;
    try {
      const { stdout } = await run("osascript", ["-e", script], {
        timeout: FOLDER_PICKER_TIMEOUT_MS,
      });
      const picked = stdout.trim().replace(/\/+$/, "") || "/";
      return { cancelled: false, path: picked };
    } catch (error) {
      const stderr = error && typeof error === "object" && "stderr" in error ? String(error.stderr ?? "") : "";
      const message = error instanceof Error ? error.message : "";
      if (stderr.includes("-128") || message.includes("-128")) {
        return { cancelled: true };
      }
      throw error;
    }
  }

  // Linux / other POSIX systems: try zenity first, then kdialog.
  try {
    const zenityArgs = ["--file-selection", "--directory", "--title=Select a Git repository"];
    if (validInitialDir) {
      zenityArgs.push(`--filename=${validInitialDir}${path.sep}`);
    }
    const { stdout } = await run("zenity", zenityArgs, { timeout: FOLDER_PICKER_TIMEOUT_MS });
    const picked = stdout.trim();
    return picked ? { cancelled: false, path: picked } : { cancelled: true };
  } catch (zenityError) {
    if (!isCommandNotFoundError(zenityError)) {
      const exitCode =
        zenityError && typeof zenityError === "object" && "code" in zenityError
          ? zenityError.code
          : undefined;
      if (exitCode === 1) {
        return { cancelled: true };
      }
      throw zenityError;
    }
  }

  try {
    const kdialogArgs = ["--getexistingdirectory", validInitialDir ?? os.homedir(), "--title", "Select a Git repository"];
    const { stdout } = await run("kdialog", kdialogArgs, { timeout: FOLDER_PICKER_TIMEOUT_MS });
    const picked = stdout.trim();
    return picked ? { cancelled: false, path: picked } : { cancelled: true };
  } catch (kdialogError) {
    if (isCommandNotFoundError(kdialogError)) {
      throw new Error(
        "Native folder picker requires zenity or kdialog on Linux. Please type or paste the repository path directly.",
      );
    }

    const exitCode =
      kdialogError && typeof kdialogError === "object" && "code" in kdialogError
        ? kdialogError.code
        : undefined;
    if (exitCode === 1) {
      return { cancelled: true };
    }
    throw kdialogError;
  }
}
