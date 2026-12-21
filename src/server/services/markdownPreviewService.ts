import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import type { ChildProcess, SpawnOptions } from "node:child_process";

import { resolveWorkspacePath } from "./workspaceFileService";

const MARKDOWN_FILE_PATTERN = /\.md$/i;
const MD_PREVIEW_PACKAGE = "@xiefangqing/md-preview";
const READY_URL_PATTERN = /https?:\/\/(?:localhost|127\.0\.0\.1):\d+/;
const WIN_CMD_METACHAR_PATTERN = /["%&|^!<>()\r\n]/;
const PREVIEW_READY_TIMEOUT_MS = 20_000;
const requireFromHere = createRequire(import.meta.url);

export type SpawnProcess = (
  command: string,
  args: readonly string[],
  options: SpawnOptions,
) => ChildProcess;

export interface MarkdownPreviewRuntimeOptions {
  platform?: NodeJS.Platform;
  killProcessGroup?: (pid: number, signal?: NodeJS.Signals) => void;
  resolveCliPath?: () => string | undefined;
  resolveNpxCliPath?: () => string | undefined;
  readyTimeoutMs?: number;
}

let activePreviewProcess: ChildProcess | null = null;
let cancelPendingPreview: (() => void) | null = null;
let activePreviewGeneration = 0;
let cachedCliPath: string | undefined;

export function isMarkdownFile(filePath: string): boolean {
  return MARKDOWN_FILE_PATTERN.test(filePath);
}

function getNpmCacheCandidates(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): string[] {
  const candidates: string[] = [];
  if (env.npm_config_cache) {
    candidates.push(env.npm_config_cache);
  }

  if (platform === "win32") {
    if (env.LOCALAPPDATA) {
      candidates.push(path.join(env.LOCALAPPDATA, "npm-cache"));
    }
    if (env.APPDATA) {
      candidates.push(path.join(env.APPDATA, "npm-cache"));
    }
  } else {
    candidates.push(path.join(os.homedir(), ".npm"));
  }

  return [...new Set(candidates)];
}

export function findCachedMdPreviewCli(
  options: {
    platform?: NodeJS.Platform;
    env?: NodeJS.ProcessEnv;
    npmCacheDirs?: string[];
  } = {},
): string | undefined {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;

  if (!options.npmCacheDirs) {
    if (cachedCliPath && fs.existsSync(cachedCliPath)) {
      return cachedCliPath;
    }

    try {
      const pkgPath = requireFromHere.resolve(`${MD_PREVIEW_PACKAGE}/package.json`);
      const cliCandidate = path.join(path.dirname(pkgPath), "bin", "cli.mjs");
      if (fs.existsSync(cliCandidate)) {
        cachedCliPath = cliCandidate;
        return cliCandidate;
      }
    } catch {
      // Package is not installed in local node_modules; fall through to npx cache scan.
    }
  }

  const cacheDirs = options.npmCacheDirs ?? getNpmCacheCandidates(platform, env);
  let newestPath: string | undefined;
  let newestMtime = -1;

  for (const cacheDir of cacheDirs) {
    const npxDir = path.join(cacheDir, "_npx");
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(npxDir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) {
        continue;
      }

      const candidate = path.join(
        npxDir,
        entry.name,
        "node_modules",
        "@xiefangqing",
        "md-preview",
        "bin",
        "cli.mjs",
      );

      try {
        const stats = fs.statSync(candidate);
        if (stats.isFile() && stats.mtimeMs > newestMtime) {
          newestMtime = stats.mtimeMs;
          newestPath = candidate;
        }
      } catch {
        // Entry does not contain md-preview.
      }
    }
  }

  if (!options.npmCacheDirs && newestPath) {
    cachedCliPath = newestPath;
  }

  return newestPath;
}

export function findNpxCliPath(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const candidates: string[] = [];
  if (env.npm_execpath) {
    candidates.push(path.join(path.dirname(env.npm_execpath), "npx-cli.js"));
  }
  candidates.push(path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npx-cli.js"));

  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return candidate;
      }
    } catch {
      // Ignore inaccessible candidate paths.
    }
  }

  return undefined;
}

export function buildMarkdownPreviewCommand(
  resolvedPath: string,
  platform: NodeJS.Platform = process.platform,
  cliPath?: string,
  npxCliPath?: string,
): { command: string; args: string[]; options: SpawnOptions } {
  if (cliPath) {
    return {
      command: process.execPath,
      args: [cliPath, resolvedPath],
      options: {},
    };
  }

  if (platform === "win32") {
    if (npxCliPath) {
      return {
        command: process.execPath,
        args: [npxCliPath, "-y", MD_PREVIEW_PACKAGE, resolvedPath],
        options: {},
      };
    }

    if (WIN_CMD_METACHAR_PATTERN.test(resolvedPath)) {
      throw new Error(
        "Cannot launch npx markdown preview for a path containing Windows shell metacharacters.",
      );
    }

    return {
      command: process.env.ComSpec || "cmd.exe",
      args: ["/d", "/s", "/c", `"npx -y ${MD_PREVIEW_PACKAGE} "${resolvedPath}""`],
      options: { windowsVerbatimArguments: true },
    };
  }

  return {
    command: "npx",
    args: ["-y", MD_PREVIEW_PACKAGE, resolvedPath],
    options: {},
  };
}

function detachPipeStreams(child: ChildProcess) {
  for (const stream of [child.stdout, child.stderr]) {
    if (!stream) {
      continue;
    }

    stream.removeAllListeners("data");
    stream.resume();
    (stream as { unref?: () => void }).unref?.();
  }
}

function terminatePreviewProcess(
  child: ChildProcess,
  spawnProcess: SpawnProcess,
  options: MarkdownPreviewRuntimeOptions = {},
) {
  if (child.killed || child.exitCode !== null || child.signalCode !== null) {
    return;
  }

  const platform = options.platform ?? process.platform;

  if (platform === "win32" && typeof child.pid === "number") {
    try {
      const killer = spawnProcess("taskkill", ["/pid", String(child.pid), "/t", "/f"], {
        stdio: "ignore",
        windowsHide: true,
      });
      killer.once("error", () => {});
      killer.unref();
      return;
    } catch {
      // Fall back to direct kill if taskkill is unavailable.
    }
  }

  if (platform !== "win32" && typeof child.pid === "number") {
    const killGroup = options.killProcessGroup ?? ((pid, signal) => process.kill(-pid, signal));
    try {
      killGroup(child.pid, "SIGTERM");
      return;
    } catch {
      // Fall back to direct kill if the child is not a process group leader.
    }
  }

  try {
    child.kill("SIGTERM");
  } catch {
    // Ignore errors when the preview process has already exited.
  }
}

export function closeMarkdownPreview(
  spawnProcess: SpawnProcess = spawn,
  options: MarkdownPreviewRuntimeOptions = {},
) {
  activePreviewGeneration += 1;
  const cancelPending = cancelPendingPreview;
  cancelPendingPreview = null;
  const previous = activePreviewProcess;
  activePreviewProcess = null;

  cancelPending?.();

  if (previous) {
    terminatePreviewProcess(previous, spawnProcess, options);
  }
}

export async function openMarkdownPreview(
  repoRoot: string,
  relativePath: string,
  spawnProcess: SpawnProcess = spawn,
  runtimeOptions: MarkdownPreviewRuntimeOptions = {},
): Promise<{ path: string; url?: string }> {
  if (!isMarkdownFile(relativePath)) {
    throw new Error("Only .md files can be previewed.");
  }

  const resolvedPath = resolveWorkspacePath(repoRoot, relativePath);
  if (!fs.existsSync(resolvedPath) || !fs.statSync(resolvedPath).isFile()) {
    throw new Error(`File not found: ${relativePath}`);
  }

  const realRoot = fs.realpathSync(repoRoot);
  const realTarget = fs.realpathSync(resolvedPath);
  const relativeRealPath = path.relative(realRoot, realTarget);
  if (
    relativeRealPath === ".." ||
    relativeRealPath.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relativeRealPath)
  ) {
    throw new Error(`Path ${relativePath} is outside the repository root.`);
  }

  const platform = runtimeOptions.platform ?? process.platform;
  const resolveCliPath = runtimeOptions.resolveCliPath ?? (() => findCachedMdPreviewCli({ platform }));
  const resolveNpxCliPath = runtimeOptions.resolveNpxCliPath ?? (() => findNpxCliPath());
  const readyTimeoutMs = runtimeOptions.readyTimeoutMs ?? PREVIEW_READY_TIMEOUT_MS;
  const cliPath = resolveCliPath();
  const npxCliPath = !cliPath && platform === "win32" ? resolveNpxCliPath() : undefined;

  closeMarkdownPreview(spawnProcess, runtimeOptions);
  const generation = activePreviewGeneration;

  const { command, args, options } = buildMarkdownPreviewCommand(
    resolvedPath,
    platform,
    cliPath,
    npxCliPath,
  );

  const url = await new Promise<string | undefined>((resolve, reject) => {
    // On Windows, detached: true sets CREATE_NEW_CONSOLE and overrides windowsHide: true,
    // popping a persistent black console window on every click. Keep detached off on Windows
    // so windowsHide hides the console, and use taskkill /t /f when replacing or closing it.
    const child = spawnProcess(command, args, {
      cwd: repoRoot,
      detached: platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      ...options,
    });

    activePreviewProcess = child;

    let settled = false;
    let stdoutBuffer = "";
    let stderrBuffer = "";

    const clearPendingCanceller = () => {
      if (cancelPendingPreview === cancelThisPreview) {
        cancelPendingPreview = null;
      }
    };

    const timeout = setTimeout(() => {
      if (settled) {
        return;
      }

      settled = true;
      clearPendingCanceller();
      detachPipeStreams(child);
      terminatePreviewProcess(child, spawnProcess, runtimeOptions);
      if (activePreviewProcess === child) {
        activePreviewProcess = null;
      }
      reject(new Error("Timed out waiting for Markdown preview server to start."));
    }, readyTimeoutMs);
    timeout.unref?.();

    const cancelThisPreview = () => {
      if (settled) {
        return;
      }

      settled = true;
      clearTimeout(timeout);
      clearPendingCanceller();
      detachPipeStreams(child);
      reject(new Error("Markdown preview request was cancelled."));
    };

    cancelPendingPreview = cancelThisPreview;

    const finishSuccess = (readyUrl?: string) => {
      if (settled) {
        return;
      }

      settled = true;
      clearTimeout(timeout);
      clearPendingCanceller();
      detachPipeStreams(child);
      child.unref();

      if (generation !== activePreviewGeneration) {
        terminatePreviewProcess(child, spawnProcess, runtimeOptions);
        reject(new Error("Markdown preview request was cancelled."));
        return;
      }

      activePreviewProcess = child;
      resolve(readyUrl);
    };

    const finishError = (error: Error) => {
      if (settled) {
        return;
      }

      settled = true;
      clearTimeout(timeout);
      clearPendingCanceller();
      detachPipeStreams(child);
      if (activePreviewProcess === child) {
        activePreviewProcess = null;
      }
      reject(error);
    };

    child.once("error", (error) => {
      finishError(error);
    });

    child.once("exit", (code) => {
      if (activePreviewProcess === child) {
        activePreviewProcess = null;
      }

      if (!settled) {
        const detail = stderrBuffer.trim();
        finishError(
          new Error(
            detail || `Markdown preview exited unexpectedly (code ${code ?? "unknown"}).`,
          ),
        );
      }
    });

    child.stdout?.on("data", (chunk: Buffer | string) => {
      stdoutBuffer += chunk.toString();
      const match = stdoutBuffer.match(READY_URL_PATTERN);
      if (match) {
        finishSuccess(match[0]);
      }
    });

    child.stderr?.on("data", (chunk: Buffer | string) => {
      stderrBuffer += chunk.toString();
    });

    child.once("spawn", () => {
      // If a custom/test spawn returns a child without piped stdout, fall back to spawn readiness.
      if (!child.stdout) {
        finishSuccess(undefined);
      }
    });
  });

  return url ? { path: relativePath, url } : { path: relativePath };
}
