export type SyncStatus =
  | "upToDate"
  | "ahead"
  | "behind"
  | "diverged"
  | "noUpstream";

export interface RepoSummary {
  repoRoot: string;
  homeDir: string;
  currentBranch: string;
  defaultSelectedBranch: string;
}

export interface BranchStatus {
  name: string;
  displayName?: string;
  isCurrent: boolean;
  upstreamName?: string;
  ahead: number;
  behind: number;
  syncStatus: SyncStatus;
  lastCommitOid: string;
  lastCommitMessage: string;
  lastCommitAuthorDate: string;
  canDelete?: boolean;
  canUpdate?: boolean;
  disabledReason?: string;
}

export type ChangeType = "added" | "modified" | "deleted" | "renamed";

export interface DiffTreeNode {
  path: string;
  name: string;
  type: "file" | "directory";
  changeType?: ChangeType;
  oldPath?: string;
  children?: DiffTreeNode[];
  // md5 over (repoRoot, path, base content, workspace content); only on files.
  reviewHash?: string;
  // True when reviewHash matches the locally persisted reviewed hash.
  reviewed?: boolean;
}

export interface DiffFilePayload {
  path: string;
  changeType: ChangeType;
  oldPath?: string;
  language: string;
  left: string;
  right: string;
  isBinary: boolean;
  tooLarge: boolean;
  reviewHash?: string;
}

export interface WorkspaceFilePayload {
  path: string;
  language: string;
  content: string;
  isBinary: boolean;
  tooLarge: boolean;
}

export type CommentScope = "line" | "file" | "review";

export interface ReviewComment {
  id: string;
  scope: CommentScope;
  path?: string;
  startLine?: number;
  endLine?: number;
  anchor?: string;
  baseBranch?: string;
  body: string;
  resolved: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateCommentPayload {
  scope: CommentScope;
  path?: string;
  startLine?: number;
  endLine?: number;
  anchor?: string;
  baseBranch?: string;
  body: string;
}

export interface UpdateCommentPayload {
  body?: string;
  resolved?: boolean;
}

export interface FileSummaryEntry {
  path: string;
  summary: string;
  reviewHash?: string;
  baseBranch?: string;
  updatedAt: string;
}

export interface RecentRepoEntry {
  path: string;
  name: string;
  lastOpenedAt: string;
  exists: boolean;
}

export interface DirectoryEntry {
  name: string;
  path: string;
  isGitRepo: boolean;
}

export interface DirectoryListPayload {
  baseDir: string;
  entries: DirectoryEntry[];
}

export interface OpenRepoResponse {
  summary: RepoSummary;
  repos: RecentRepoEntry[];
}

export interface PickRepoResponse {
  cancelled: boolean;
  path?: string;
  summary?: RepoSummary;
  repos?: RecentRepoEntry[];
}
