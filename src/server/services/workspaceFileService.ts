import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

import type { WorkspaceFilePayload } from "../../shared/types";

const execFileAsync = promisify(execFile);
const MAX_WORKSPACE_FILE_BYTES = 256 * 1024;
const MAX_GIT_LIST_BUFFER = 10 * 1024 * 1024;

function toLanguage(filePath: string) {
  const ext = path.extname(filePath).slice(1);
  return ext || "plaintext";
}

function isOutsideRoot(rootPath: string, targetPath: string): boolean {
  const relativeToRoot = path.relative(rootPath, targetPath);
  return (
    relativeToRoot === ".." ||
    relativeToRoot.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relativeToRoot)
  );
}

function isRestrictedGitPath(rootPath: string, targetPath: string): boolean {
  const relativeToRoot = path.relative(rootPath, targetPath);
  const firstSegment = relativeToRoot.split(path.sep)[0];
  return firstSegment?.toLowerCase() === ".git";
}

export function resolveWorkspacePath(repoRoot: string, relativePath: string) {
  const normalizedPath = path.normalize(relativePath);
  const resolvedRoot = path.resolve(repoRoot);
  const resolvedPath = path.resolve(resolvedRoot, normalizedPath);

  if (isOutsideRoot(resolvedRoot, resolvedPath)) {
    throw new Error(`Path ${relativePath} is outside the repository root.`);
  }

  if (isRestrictedGitPath(resolvedRoot, resolvedPath)) {
    throw new Error(`Access to restricted path ${relativePath} is not allowed.`);
  }

  return resolvedPath;
}

async function assertRealpathWithinRepo(
  repoRoot: string,
  resolvedPath: string,
  relativePath: string,
) {
  const [realRoot, realTarget] = await Promise.all([
    fs.promises.realpath(repoRoot),
    fs.promises.realpath(resolvedPath),
  ]);

  if (isOutsideRoot(realRoot, realTarget)) {
    throw new Error(`Path ${relativePath} is outside the repository root.`);
  }

  if (isRestrictedGitPath(realRoot, realTarget)) {
    throw new Error(`Access to restricted path ${relativePath} is not allowed.`);
  }
}

function parseGitPathLines(stdout: string): string[] {
  return stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

export async function listWorkspaceFiles(repoRoot: string): Promise<string[]> {
  const [allResult, deletedResult] = await Promise.all([
    execFileAsync(
      "git",
      ["-c", "core.quotePath=false", "ls-files", "--cached", "--others", "--exclude-standard"],
      {
        cwd: repoRoot,
        maxBuffer: MAX_GIT_LIST_BUFFER,
      },
    ),
    execFileAsync(
      "git",
      ["-c", "core.quotePath=false", "ls-files", "--deleted"],
      {
        cwd: repoRoot,
        maxBuffer: MAX_GIT_LIST_BUFFER,
      },
    ),
  ]);

  const deletedPaths = new Set(parseGitPathLines(deletedResult.stdout));
  const uniquePaths = new Set(
    parseGitPathLines(allResult.stdout).filter((filePath) => !deletedPaths.has(filePath)),
  );

  return [...uniquePaths].sort((left, right) => left.localeCompare(right));
}

export async function readWorkspaceFile(
  repoRoot: string,
  relativePath: string,
): Promise<WorkspaceFilePayload> {
  const resolvedPath = resolveWorkspacePath(repoRoot, relativePath);

  let stats: fs.Stats;
  try {
    stats = await fs.promises.stat(resolvedPath);
  } catch {
    throw new Error(`File not found: ${relativePath}`);
  }

  if (!stats.isFile()) {
    throw new Error(`File not found: ${relativePath}`);
  }

  await assertRealpathWithinRepo(repoRoot, resolvedPath, relativePath);

  const language = toLanguage(relativePath);
  if (stats.size > MAX_WORKSPACE_FILE_BYTES) {
    return {
      path: relativePath,
      language,
      content: "",
      isBinary: false,
      tooLarge: true,
    };
  }

  const buffer = await fs.promises.readFile(resolvedPath);
  const isBinary = buffer.includes(0);

  return {
    path: relativePath,
    language,
    content: isBinary ? "" : buffer.toString("utf8"),
    isBinary,
    tooLarge: false,
  };
}

export async function writeWorkspaceFile(repoRoot: string, relativePath: string, content: string) {
  const resolvedPath = resolveWorkspacePath(repoRoot, relativePath);

  await fs.promises.mkdir(path.dirname(resolvedPath), { recursive: true });
  await fs.promises.writeFile(resolvedPath, content, "utf8");

  return {
    path: relativePath,
    saved: true as const,
  };
}
