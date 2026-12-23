import type {
  BranchStatus,
  CreateCommentPayload,
  DiffFilePayload,
  DiffTreeNode,
  DirectoryListPayload,
  FileSummaryEntry,
  OpenRepoResponse,
  PickRepoResponse,
  RecentRepoEntry,
  RepoSummary,
  ReviewComment,
  UpdateCommentPayload,
  WorkspaceFilePayload,
} from "../types";

const REPO_ROOT_HEADER = "x-repo-root";

let activeRepoRoot: string | undefined;

export class ApiError extends Error {
  status: number;
  selectedPath?: string;

  constructor(message: string, status: number, selectedPath?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.selectedPath = selectedPath;
  }
}

export function setActiveRepoRoot(repoRoot: string | undefined) {
  activeRepoRoot = repoRoot?.trim() ? repoRoot.trim() : undefined;
}

export function getActiveRepoRoot(): string | undefined {
  return activeRepoRoot;
}

async function requestJson<T>(input: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (activeRepoRoot && !headers.has(REPO_ROOT_HEADER)) {
    headers.set(REPO_ROOT_HEADER, encodeURIComponent(activeRepoRoot));
  }

  const response = await fetch(input, { ...init, headers });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as
      | { error?: string; selectedPath?: string }
      | null;
    throw new ApiError(
      body?.error ?? `Request failed: ${response.status}`,
      response.status,
      body?.selectedPath,
    );
  }

  return response.json() as Promise<T>;
}

export function getRepoSummary() {
  return requestJson<RepoSummary>("/api/repo/summary");
}

export async function getBranches() {
  return requestJson<BranchStatus[]>("/api/branches");
}

export async function getDiffTree(baseBranch: string) {
  const payload = await requestJson<{ tree: DiffTreeNode[] }>(
    `/api/diff-tree?baseBranch=${encodeURIComponent(baseBranch)}`,
  );
  return payload.tree;
}

export function getDiffFile(baseBranch: string, filePath: string) {
  return requestJson<DiffFilePayload>(
    `/api/diff-file?baseBranch=${encodeURIComponent(baseBranch)}&path=${encodeURIComponent(filePath)}`,
  );
}

export async function getWorkspaceFiles() {
  const payload = await requestJson<{ files: string[] }>("/api/workspace-files");
  return payload.files;
}

export function getWorkspaceFile(filePath: string) {
  return requestJson<WorkspaceFilePayload>(
    `/api/workspace-file?path=${encodeURIComponent(filePath)}`,
  );
}

export function saveWorkspaceFile(baseBranch: string, path: string, content: string) {
  return requestJson<{ path: string; saved: true; reviewHash?: string }>("/api/workspace-file", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ baseBranch, path, content }),
  });
}

export function setReviewState(path: string, reviewHash: string, reviewed: boolean) {
  return requestJson<{ ok: true }>("/api/review", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ path, reviewHash, reviewed }),
  });
}

export function useRemoteVersion(baseBranch: string, filePath: string) {
  return requestJson<{ ok: true }>("/api/use-remote", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ baseBranch, path: filePath }),
  });
}

export function refreshRepo() {
  return requestJson<BranchStatus[]>("/api/refresh", {
    method: "POST",
  });
}

export function updateLocalBranch(branchName: string) {
  return requestJson<BranchStatus[]>("/api/branches/local/update", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ branchName }),
  });
}

export function deleteLocalBranch(branchName: string) {
  return requestJson<BranchStatus[]>("/api/branches/local/delete", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ branchName }),
  });
}

export function getComments() {
  return requestJson<{ currentBranch: string; comments: ReviewComment[] }>("/api/comments");
}

export function createComment(data: CreateCommentPayload) {
  return requestJson<{ comment: ReviewComment }>("/api/comments", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function updateComment(id: string, data: UpdateCommentPayload) {
  return requestJson<{ comment: ReviewComment }>(`/api/comments/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function deleteComment(id: string) {
  return requestJson<{ ok: true }>(`/api/comments/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export function clearComments() {
  return requestJson<{ ok: true; clearedCount: number }>("/api/comments", {
    method: "DELETE",
  });
}

export function getSummaries() {
  return requestJson<{ currentBranch: string; summaries: Record<string, FileSummaryEntry> }>("/api/summaries");
}

export function previewMarkdown(data: { path: string }) {
  return requestJson<{ ok: true; path: string }>("/api/markdown-preview", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function getRecentRepos() {
  return requestJson<{ repos: RecentRepoEntry[]; defaultRepoRoot: string }>("/api/repos/recent");
}

export function openRepo(data: { path: string }) {
  return requestJson<OpenRepoResponse>("/api/repos/open", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function removeRecentRepo(data: { path: string }) {
  return requestJson<{ repos: RecentRepoEntry[] }>("/api/repos/recent", {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function pickRepo(data?: { initialDir?: string }) {
  return requestJson<PickRepoResponse>("/api/repos/pick", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(data ?? {}),
  });
}

export function listDirectories(data: { path: string }) {
  return requestJson<DirectoryListPayload>(`/api/fs/dirs?path=${encodeURIComponent(data.path)}`);
}
