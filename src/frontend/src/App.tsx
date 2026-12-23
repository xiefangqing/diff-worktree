import { useEffect, useMemo, useRef, useState } from "react";

import {
  clearComments,
  createComment,
  deleteComment,
  deleteLocalBranch,
  getBranches,
  getComments,
  getDiffFile,
  getDiffTree,
  getRecentRepos,
  getRepoSummary,
  getSummaries,
  getWorkspaceFile,
  getWorkspaceFiles,
  listDirectories,
  openRepo,
  pickRepo,
  previewMarkdown,
  refreshRepo,
  removeRecentRepo,
  saveWorkspaceFile,
  setActiveRepoRoot,
  setReviewState,
  updateComment,
  updateLocalBranch,
  useRemoteVersion,
} from "./api/client";
import { BranchPane } from "./components/BranchPane";
import { CommentPanel } from "./components/CommentPanel";
import { DiffTreePane } from "./components/DiffTreePane";
import { DiffViewerPane } from "./components/DiffViewerPane";
import type { JumpTarget } from "./components/DiffViewerPane";
import { OpenRepoModal } from "./components/OpenRepoModal";
import { QuickOpenModal } from "./components/QuickOpenModal";
import type {
  BranchStatus,
  CommentScope,
  DiffFilePayload,
  DiffTreeNode,
  FileSummaryEntry,
  RecentRepoEntry,
  RepoSummary,
  ReviewComment,
  WorkspaceFilePayload,
} from "./types";
import { countUnresolvedByFile } from "./utils/comments";
import { DEFAULT_HIGHLIGHT_FILE_PATTERNS } from "./utils/highlightPatterns";

const SESSION_SELECTED_BRANCH_KEY = "diff-worktree:selected-branch";
const SESSION_SELECTED_FILE_KEY = "diff-worktree:selected-file";
const LOCAL_BRANCH_PANE_OPEN_KEY = "diff-worktree:branch-pane-open";
const LOCAL_SHOW_WHOLE_FILE_KEY = "diff-worktree:show-whole-file";
const LOCAL_HIGHLIGHT_FILES_ENABLED_KEY = "diff-worktree:highlight-files-enabled";
const LOCAL_HIGHLIGHT_FILE_PATTERNS_KEY = "diff-worktree:highlight-file-patterns";
const LEGACY_LOCAL_HIGHLIGHT_TEST_FILES_KEY = "diff-worktree:highlight-test-files";
const URL_REPO_QUERY_PARAM = "repo";

function readRepoFromUrl(): string | undefined {
  if (typeof window === "undefined") {
    return undefined;
  }

  try {
    const value = new URLSearchParams(window.location.search).get(URL_REPO_QUERY_PARAM);
    return value?.trim() ? value.trim() : undefined;
  } catch {
    return undefined;
  }
}

function writeRepoToUrl(
  repoRoot: string | undefined,
  defaultRepoRoot: string | undefined,
  mode: "push" | "replace" = "push",
) {
  if (typeof window === "undefined" || typeof window.history === "undefined") {
    return;
  }

  try {
    const url = new URL(window.location.href);
    if (!repoRoot || (defaultRepoRoot && repoRoot === defaultRepoRoot)) {
      url.searchParams.delete(URL_REPO_QUERY_PARAM);
    } else {
      url.searchParams.set(URL_REPO_QUERY_PARAM, repoRoot);
    }

    const nextUrl = `${url.pathname}${url.search}${url.hash}`;
    const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (nextUrl === currentUrl) {
      return;
    }

    if (mode === "push") {
      window.history.pushState(null, "", nextUrl);
    } else {
      window.history.replaceState(null, "", nextUrl);
    }
  } catch {
    // Ignore history API failures and keep the app functional.
  }
}

function readSessionValue(key: string): string | undefined {
  if (typeof window === "undefined") {
    return undefined;
  }

  try {
    return window.sessionStorage.getItem(key) ?? undefined;
  } catch {
    return undefined;
  }
}

function writeSessionValue(key: string, value: string | undefined) {
  if (typeof window === "undefined") {
    return;
  }

  try {
    if (value) {
      window.sessionStorage.setItem(key, value);
    } else {
      window.sessionStorage.removeItem(key);
    }
  } catch {
    // Ignore session storage failures and keep the app functional.
  }
}

function readLocalBoolean(key: string, fallback = false): boolean {
  if (typeof window === "undefined") {
    return fallback;
  }

  try {
    const value = window.localStorage.getItem(key);
    return value === null ? fallback : value === "true";
  } catch {
    return fallback;
  }
}

function writeLocalBoolean(key: string, value: boolean) {
  if (typeof window === "undefined") {
    return;
  }

  try {
    window.localStorage.setItem(key, value ? "true" : "false");
  } catch {
    // Ignore local storage failures and keep the app functional.
  }
}

function readLocalStringArray(key: string, fallback: string[]): string[] {
  if (typeof window === "undefined") {
    return fallback;
  }

  try {
    const value = window.localStorage.getItem(key);
    if (value === null) {
      return fallback;
    }

    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) && parsed.every((item) => typeof item === "string")
      ? parsed
      : fallback;
  } catch {
    return fallback;
  }
}

function writeLocalStringArray(key: string, value: string[]) {
  if (typeof window === "undefined") {
    return;
  }

  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore local storage failures and keep the app functional.
  }
}

// repoRoot comes from node's path.resolve (backslashes on Windows) while node.path is git output
// (always forward slashes), so a plain join would hand the user a mixed-separator path.
function toAbsolutePath(repoRoot: string, filePath: string) {
  if (repoRoot.includes("\\")) {
    return `${repoRoot}\\${filePath.replace(/\//g, "\\")}`;
  }

  return `${repoRoot}/${filePath}`;
}

// repoRoot is reported with native separators, so both kinds have to be split on.
function repoNameFromPath(repoRoot: string) {
  return repoRoot.split(/[\\/]/).filter(Boolean).pop();
}

function findFirstFile(nodes: DiffTreeNode[]): string | undefined {
  for (const node of nodes) {
    if (node.type === "file") {
      return node.path;
    }

    const nested = findFirstFile(node.children ?? []);
    if (nested) {
      return nested;
    }
  }

  return undefined;
}

function hasFile(nodes: DiffTreeNode[], targetPath: string | undefined): boolean {
  if (!targetPath) {
    return false;
  }

  for (const node of nodes) {
    if (node.type === "file" && node.path === targetPath) {
      return true;
    }

    if (node.type === "directory" && hasFile(node.children ?? [], targetPath)) {
      return true;
    }
  }

  return false;
}

function hasNode(nodes: DiffTreeNode[], targetPath: string | undefined): boolean {
  if (!targetPath) {
    return false;
  }

  for (const node of nodes) {
    if (node.path === targetPath) {
      return true;
    }

    if (node.type === "directory" && hasNode(node.children ?? [], targetPath)) {
      return true;
    }
  }

  return false;
}

function collectFilePaths(nodes: DiffTreeNode[], acc = new Set<string>()): Set<string> {
  for (const node of nodes) {
    if (node.type === "file") {
      acc.add(node.path);
    } else {
      collectFilePaths(node.children ?? [], acc);
    }
  }

  return acc;
}

function findFileReviewHash(nodes: DiffTreeNode[], targetPath: string | undefined): string | undefined {
  if (!targetPath) {
    return undefined;
  }

  for (const node of nodes) {
    if (node.type === "file" && node.path === targetPath) {
      return node.reviewHash;
    }

    if (node.type === "directory") {
      const nested = findFileReviewHash(node.children ?? [], targetPath);
      if (nested) {
        return nested;
      }
    }
  }

  return undefined;
}

function collectPendingSummaryPaths(
  nodes: DiffTreeNode[],
  summaries: Record<string, FileSummaryEntry>,
  acc: string[] = [],
): string[] {
  for (const node of nodes) {
    if (node.type === "file") {
      const cached = summaries[node.path];
      const isOutdated = Boolean(
        cached?.reviewHash && node.reviewHash && cached.reviewHash !== node.reviewHash,
      );
      if (!cached || isOutdated) {
        acc.push(node.path);
      }
    } else {
      collectPendingSummaryPaths(node.children ?? [], summaries, acc);
    }
  }

  return acc;
}

// The tree keys each checkbox on reviewHash, so re-targeting the saved file's node is enough to drop
// a stale "reviewed" tick; refetching the tree instead would blank the open editor.
function applyReviewHash(
  nodes: DiffTreeNode[],
  targetPath: string,
  reviewHash: string | undefined,
): DiffTreeNode[] {
  return nodes.map((node) => {
    if (node.type === "directory") {
      return { ...node, children: applyReviewHash(node.children ?? [], targetPath, reviewHash) };
    }

    return node.path === targetPath ? { ...node, reviewHash, reviewed: false } : node;
  });
}

export function App() {
  const [summary, setSummary] = useState<RepoSummary | null>(null);
  const [localBranches, setLocalBranches] = useState<BranchStatus[]>([]);
  const [selectedBranch, setSelectedBranch] = useState<string | undefined>(() => readSessionValue(SESSION_SELECTED_BRANCH_KEY));
  const [diffTree, setDiffTree] = useState<DiffTreeNode[]>([]);
  const [selectedTreePath, setSelectedTreePath] = useState<string>();
  const [selectedFilePath, setSelectedFilePath] = useState<string | undefined>(() => readSessionValue(SESSION_SELECTED_FILE_KEY));
  const [diffFile, setDiffFile] = useState<DiffFilePayload | null>(null);
  const [error, setError] = useState<string>();
  const [branchesLoading, setBranchesLoading] = useState(true);
  const [treeLoading, setTreeLoading] = useState(false);
  const [diffLoading, setDiffLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [treeReloadNonce, setTreeReloadNonce] = useState(0);
  const [loadedTreeKey, setLoadedTreeKey] = useState<string>();
  const [branchPaneOpen, setBranchPaneOpen] = useState(() => readLocalBoolean(LOCAL_BRANCH_PANE_OPEN_KEY, false));
  const [showWholeFile, setShowWholeFile] = useState(() => readLocalBoolean(LOCAL_SHOW_WHOLE_FILE_KEY));
  const [highlightFilesEnabled, setHighlightFilesEnabled] = useState(() =>
    readLocalBoolean(
      LOCAL_HIGHLIGHT_FILES_ENABLED_KEY,
      readLocalBoolean(LEGACY_LOCAL_HIGHLIGHT_TEST_FILES_KEY),
    ),
  );
  const [highlightFilePatterns, setHighlightFilePatterns] = useState(() =>
    readLocalStringArray(LOCAL_HIGHLIGHT_FILE_PATTERNS_KEY, DEFAULT_HIGHLIGHT_FILE_PATTERNS),
  );
  const [draftContent, setDraftContent] = useState("");
  const [persistedContent, setPersistedContent] = useState("");
  const [draftVersion, setDraftVersion] = useState(0);
  const [comments, setComments] = useState<ReviewComment[]>([]);
  const [fileSummaries, setFileSummaries] = useState<Record<string, FileSummaryEntry>>({});
  const [summariesRefreshing, setSummariesRefreshing] = useState(false);
  const [commentPanelOpen, setCommentPanelOpen] = useState(false);
  const [focusedCommentId, setFocusedCommentId] = useState<string>();
  const [jumpTarget, setJumpTarget] = useState<JumpTarget | null>(null);
  const [quickOpenOpen, setQuickOpenOpen] = useState(false);
  const [workspaceFiles, setWorkspaceFiles] = useState<string[] | null>(null);
  const [workspaceFilesLoading, setWorkspaceFilesLoading] = useState(false);
  const [workspaceFilesError, setWorkspaceFilesError] = useState<string>();
  const [viewingWorkspacePath, setViewingWorkspacePath] = useState<string>();
  const [workspaceFile, setWorkspaceFile] = useState<WorkspaceFilePayload | null>(null);
  const [workspaceFileLoading, setWorkspaceFileLoading] = useState(false);
  const [repoSwitchNonce, setRepoSwitchNonce] = useState(0);
  const [repoContextReady, setRepoContextReady] = useState(() => !readRepoFromUrl());
  const [openRepoOpen, setOpenRepoOpen] = useState(false);
  const [recentRepos, setRecentRepos] = useState<RecentRepoEntry[]>([]);
  const [recentReposLoading, setRecentReposLoading] = useState(false);
  const [openRepoSubmitting, setOpenRepoSubmitting] = useState(false);
  const [openRepoPicking, setOpenRepoPicking] = useState(false);
  const [openRepoError, setOpenRepoError] = useState<string>();

  const unresolvedCommentCounts = useMemo(() => countUnresolvedByFile(comments), [comments]);
  const changedFilePaths = useMemo(() => collectFilePaths(diffTree), [diffTree]);
  const currentFileReviewHash = useMemo(
    () => findFileReviewHash(diffTree, selectedFilePath) ?? diffFile?.reviewHash,
    [diffTree, selectedFilePath, diffFile?.reviewHash],
  );
  const pendingSummaryPaths = useMemo(
    () => collectPendingSummaryPaths(diffTree, fileSummaries),
    [diffTree, fileSummaries],
  );

  const selectedBranchRef = useRef<string | undefined>(undefined);
  const selectedTreePathRef = useRef<string | undefined>(undefined);
  const selectedFilePathRef = useRef<string | undefined>(undefined);
  const draftContentRef = useRef("");
  const persistedContentRef = useRef("");
  const draftVersionRef = useRef(0);
  const commentPanelDismissedRef = useRef(false);
  const summaryRef = useRef<RepoSummary | null>(null);
  const defaultRepoRootRef = useRef<string | undefined>(undefined);
  const popStateSeqRef = useRef(0);
  const preservedErrorRef = useRef<string | undefined>(undefined);

  function clearTransientError() {
    setError((current) => (preservedErrorRef.current && current === preservedErrorRef.current ? current : undefined));
  }

  summaryRef.current = summary;
  selectedBranchRef.current = selectedBranch;
  selectedTreePathRef.current = selectedTreePath;
  selectedFilePathRef.current = selectedFilePath;
  draftContentRef.current = draftContent;
  persistedContentRef.current = persistedContent;
  draftVersionRef.current = draftVersion;

  const hasValidSelectedBranch =
    Boolean(selectedBranch) &&
    (localBranches.length === 0 || localBranches.some((branch) => branch.name === selectedBranch));
  const activeTreeKey =
    !branchesLoading && hasValidSelectedBranch
      ? `${summary?.repoRoot ?? ""}:${selectedBranch}:${refreshNonce}:${treeReloadNonce}:${repoSwitchNonce}`
      : undefined;
  const isTreeReady = Boolean(activeTreeKey) && loadedTreeKey === activeTreeKey;

  function applyBranchLists(branches: BranchStatus[]) {
    setLocalBranches(branches);
  }

  useEffect(() => {
    let cancelled = false;

    async function loadInitial() {
      const urlRepo = readRepoFromUrl();
      if (urlRepo) {
        setActiveRepoRoot(urlRepo);
      }

      try {
        const repoSummary = await getRepoSummary();
        if (cancelled) {
          return;
        }

        if (!urlRepo) {
          defaultRepoRootRef.current = repoSummary.repoRoot;
        } else {
          setActiveRepoRoot(repoSummary.repoRoot);
          writeRepoToUrl(repoSummary.repoRoot, defaultRepoRootRef.current, "replace");
        }
        setSummary(repoSummary);
        setSelectedBranch((current) => current ?? repoSummary.defaultSelectedBranch);
        setError(undefined);
        setRepoContextReady(true);
      } catch (loadError) {
        if (cancelled) {
          return;
        }

        const firstMessage =
          loadError instanceof Error ? loadError.message : "Failed to load repository summary.";
        if (urlRepo) {
          setActiveRepoRoot(undefined);
          writeRepoToUrl(undefined, undefined, "replace");
          try {
            const fallbackSummary = await getRepoSummary();
            if (cancelled) {
              return;
            }
            defaultRepoRootRef.current = fallbackSummary.repoRoot;
            setSummary(fallbackSummary);
            setSelectedBranch((current) => current ?? fallbackSummary.defaultSelectedBranch);
            setBranchesLoading(true);
            preservedErrorRef.current = firstMessage;
            setRepoContextReady(true);
            setError(firstMessage);
            return;
          } catch {
            // Fall through and report the original error.
          }
        }

        setRepoContextReady(true);
        setError(firstMessage);
      }
    }

    void loadInitial();

    return () => {
      cancelled = true;
    };
  }, []);

  // The tab names the repository under review; index.html keeps the tool name until the summary lands.
  useEffect(() => {
    const repoName = summary ? repoNameFromPath(summary.repoRoot) : undefined;

    if (repoName) {
      document.title = `审查：${repoName}`;
    }
  }, [summary]);

  useEffect(() => {
    if (!repoContextReady) {
      return;
    }

    let cancelled = false;

    async function loadBranches() {
      try {
        const branches = await getBranches();
        if (!cancelled) {
          applyBranchLists(branches);
          clearTransientError();
        }
      } catch (loadError) {
        if (!cancelled) {
          setError(loadError instanceof Error ? loadError.message : "Failed to load branches.");
        }
      } finally {
        if (!cancelled) {
          setBranchesLoading(false);
        }
      }
    }

    void loadBranches();

    return () => {
      cancelled = true;
    };
  }, [repoContextReady, repoSwitchNonce]);

  useEffect(() => {
    if (!repoContextReady) {
      return;
    }

    let cancelled = false;

    async function loadCommentsAndSummaries() {
      try {
        const [commentsPayload, summariesPayload] = await Promise.all([
          getComments(),
          getSummaries(),
        ]);
        if (!cancelled) {
          setComments(commentsPayload.comments);
          setFileSummaries(summariesPayload.summaries);
          if (
            !commentPanelDismissedRef.current &&
            commentsPayload.comments.some((item) => !item.resolved)
          ) {
            setCommentPanelOpen(true);
          }
        }
      } catch (loadError) {
        if (!cancelled) {
          setError(loadError instanceof Error ? loadError.message : "Failed to load review annotations.");
        }
      }
    }

    void loadCommentsAndSummaries();

    return () => {
      cancelled = true;
    };
  }, [repoContextReady, refreshNonce, repoSwitchNonce]);

  useEffect(() => {
    if (branchesLoading || localBranches.length === 0) {
      return;
    }

    if (selectedBranch && localBranches.some((branch) => branch.name === selectedBranch)) {
      return;
    }

    const fallbackBranch =
      localBranches.find((branch) => branch.name === summary?.defaultSelectedBranch)?.name ?? localBranches[0]?.name;

    if (fallbackBranch && fallbackBranch !== selectedBranch) {
      setSelectedBranch(fallbackBranch);
    }
  }, [localBranches, branchesLoading, selectedBranch, summary?.defaultSelectedBranch]);

  useEffect(() => {
    writeSessionValue(SESSION_SELECTED_BRANCH_KEY, selectedBranch);
  }, [selectedBranch]);

  useEffect(() => {
    writeSessionValue(SESSION_SELECTED_FILE_KEY, selectedFilePath);
  }, [selectedFilePath]);

  useEffect(() => {
    writeLocalBoolean(LOCAL_BRANCH_PANE_OPEN_KEY, branchPaneOpen);
  }, [branchPaneOpen]);

  useEffect(() => {
    writeLocalBoolean(LOCAL_SHOW_WHOLE_FILE_KEY, showWholeFile);
  }, [showWholeFile]);

  useEffect(() => {
    writeLocalBoolean(LOCAL_HIGHLIGHT_FILES_ENABLED_KEY, highlightFilesEnabled);
  }, [highlightFilesEnabled]);

  useEffect(() => {
    writeLocalStringArray(LOCAL_HIGHLIGHT_FILE_PATTERNS_KEY, highlightFilePatterns);
  }, [highlightFilePatterns]);

  useEffect(() => {
    if (!activeTreeKey || !selectedBranch) {
      return;
    }

    const activeBranch = selectedBranch;
    const requestTreeKey = activeTreeKey;
    let cancelled = false;

    async function loadTree() {
      setTreeLoading(true);
      setDiffFile(null);
      setDraftContent("");
      setPersistedContent("");

      try {
        const nextTree = await getDiffTree(activeBranch);
        if (cancelled) {
          return;
        }

        setDiffTree(nextTree);
        const currentSelectedFilePath = selectedFilePathRef.current;
        const currentSelectedTreePath = selectedTreePathRef.current;
        const nextSelectedFilePath = hasFile(nextTree, currentSelectedFilePath)
          ? currentSelectedFilePath
          : findFirstFile(nextTree);
        const nextSelectedTreePath = hasNode(nextTree, currentSelectedTreePath)
          ? currentSelectedTreePath
          : nextSelectedFilePath;
        setSelectedTreePath(nextSelectedTreePath);
        setSelectedFilePath(nextSelectedFilePath);
        setLoadedTreeKey(requestTreeKey);
        setDiffLoading(Boolean(nextSelectedFilePath));
        clearTransientError();
      } catch (loadError) {
        if (!cancelled) {
          setDiffLoading(false);
          setError(loadError instanceof Error ? loadError.message : "Failed to load diff tree.");
        }
      } finally {
        if (!cancelled) {
          setTreeLoading(false);
        }
      }
    }

    void loadTree();

    return () => {
      cancelled = true;
    };
  }, [activeTreeKey, selectedBranch]);

  useEffect(() => {
    if (!isTreeReady) {
      return;
    }

    if (!selectedBranch || !selectedFilePath) {
      setDiffFile(null);
      setDraftContent("");
      setPersistedContent("");
      setDiffLoading(false);
      return;
    }

    const activeBranch = selectedBranch;
    const activeFilePath = selectedFilePath;
    let cancelled = false;

    setDiffFile(null);
    setDraftContent("");
    setPersistedContent("");

    async function loadDiff() {
      setDiffLoading(true);

      try {
        const payload = await getDiffFile(activeBranch, activeFilePath);
        if (!cancelled) {
          setDiffFile(payload);
          const hasNewerLocalDraft =
            selectedBranchRef.current === activeBranch &&
            selectedFilePathRef.current === activeFilePath &&
            draftContentRef.current !== persistedContentRef.current;
          if (!hasNewerLocalDraft) {
            setDraftContent(payload.right);
            setPersistedContent(payload.right);
          }
          setError(undefined);
        }
      } catch (loadError) {
        if (!cancelled) {
          setError(loadError instanceof Error ? loadError.message : "Failed to load diff file.");
        }
      } finally {
        if (!cancelled) {
          setDiffLoading(false);
        }
      }
    }

    void loadDiff();

    return () => {
      cancelled = true;
    };
  }, [isTreeReady, loadedTreeKey, selectedBranch, selectedFilePath]);

  useEffect(() => {
    if (!selectedBranch || !selectedFilePath || draftContent === persistedContent) {
      return;
    }

    const activeBranch = selectedBranch;
    const activeFilePath = selectedFilePath;
    const activeDraftVersion = draftVersion;
    const activeDraftContent = draftContent;

    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const payload = await saveWorkspaceFile(activeBranch, activeFilePath, activeDraftContent);
          if (
            selectedBranchRef.current !== activeBranch ||
            selectedFilePathRef.current !== activeFilePath ||
            draftVersionRef.current !== activeDraftVersion
          ) {
            return;
          }

          setPersistedContent(activeDraftContent);
          setDiffTree((current) => applyReviewHash(current, activeFilePath, payload.reviewHash));
          setError(undefined);
        } catch (saveError) {
          if (
            selectedBranchRef.current !== activeBranch ||
            selectedFilePathRef.current !== activeFilePath ||
            draftVersionRef.current !== activeDraftVersion
          ) {
            return;
          }

          setError(saveError instanceof Error ? saveError.message : "Failed to save workspace file.");
        }
      })();
    }, 500);

    return () => {
      window.clearTimeout(timer);
    };
  }, [draftContent, draftVersion, persistedContent, selectedBranch, selectedFilePath]);

  useEffect(() => {
    if (!viewingWorkspacePath) {
      setWorkspaceFile(null);
      setWorkspaceFileLoading(false);
      return;
    }

    const activePath = viewingWorkspacePath;
    let cancelled = false;

    setWorkspaceFile(null);
    setWorkspaceFileLoading(true);

    async function loadWorkspaceFile() {
      try {
        const payload = await getWorkspaceFile(activePath);
        if (!cancelled) {
          setWorkspaceFile(payload);
          setError(undefined);
        }
      } catch (loadError) {
        if (!cancelled) {
          setViewingWorkspacePath(undefined);
          setError(loadError instanceof Error ? loadError.message : "Failed to load workspace file.");
        }
      } finally {
        if (!cancelled) {
          setWorkspaceFileLoading(false);
        }
      }
    }

    void loadWorkspaceFile();

    return () => {
      cancelled = true;
    };
  }, [viewingWorkspacePath, refreshNonce]);

  async function handleOpenQuickOpen() {
    setOpenRepoOpen(false);
    setQuickOpenOpen(true);

    if (workspaceFiles !== null || workspaceFilesLoading) {
      return;
    }

    setWorkspaceFilesLoading(true);
    setWorkspaceFilesError(undefined);
    try {
      const files = await getWorkspaceFiles();
      setWorkspaceFiles(files);
    } catch (loadError) {
      setWorkspaceFilesError(
        loadError instanceof Error ? loadError.message : "Failed to list workspace files.",
      );
    } finally {
      setWorkspaceFilesLoading(false);
    }
  }

  async function flushPendingDraftBeforeRepoSwitch() {
    const activeBranch = selectedBranchRef.current;
    const activeFilePath = selectedFilePathRef.current;
    const currentDraft = draftContentRef.current;
    const currentPersisted = persistedContentRef.current;

    if (!activeBranch || !activeFilePath || currentDraft === currentPersisted) {
      return;
    }

    await saveWorkspaceFile(activeBranch, activeFilePath, currentDraft);
    persistedContentRef.current = currentDraft;
    setPersistedContent(currentDraft);
  }

  async function switchToRepository(
    nextSummary: RepoSummary,
    options: { pushHistory?: boolean } = {},
  ) {
    if (summaryRef.current?.repoRoot === nextSummary.repoRoot) {
      setOpenRepoOpen(false);
      setOpenRepoError(undefined);
      return;
    }

    await flushPendingDraftBeforeRepoSwitch();

    setActiveRepoRoot(nextSummary.repoRoot);
    if (options.pushHistory !== false) {
      writeRepoToUrl(nextSummary.repoRoot, defaultRepoRootRef.current, "push");
    }

    writeSessionValue(SESSION_SELECTED_BRANCH_KEY, undefined);
    writeSessionValue(SESSION_SELECTED_FILE_KEY, undefined);

    setSummary(nextSummary);
    setSelectedBranch(nextSummary.defaultSelectedBranch);
    setLocalBranches([]);
    setBranchesLoading(true);
    setDiffTree([]);
    setSelectedTreePath(undefined);
    setSelectedFilePath(undefined);
    setDiffFile(null);
    setDraftContent("");
    setPersistedContent("");
    setDraftVersion(0);
    setLoadedTreeKey(undefined);
    setDiffLoading(false);
    setTreeLoading(false);
    setComments([]);
    setFileSummaries({});
    setFocusedCommentId(undefined);
    setJumpTarget(null);
    commentPanelDismissedRef.current = false;
    setCommentPanelOpen(false);
    setWorkspaceFiles(null);
    setWorkspaceFilesError(undefined);
    setViewingWorkspacePath(undefined);
    setWorkspaceFile(null);
    setWorkspaceFileLoading(false);
    setQuickOpenOpen(false);
    setOpenRepoOpen(false);
    setOpenRepoError(undefined);
    preservedErrorRef.current = undefined;
    setError(undefined);
    setRepoSwitchNonce((current) => current + 1);
  }

  async function handleOpenRepoModal() {
    setQuickOpenOpen(false);
    setOpenRepoOpen(true);
    setOpenRepoError(undefined);
    setRecentReposLoading(true);

    try {
      const payload = await getRecentRepos();
      if (payload.defaultRepoRoot && !defaultRepoRootRef.current) {
        defaultRepoRootRef.current = payload.defaultRepoRoot;
      }
      setRecentRepos(payload.repos);
    } catch (loadError) {
      setOpenRepoError(
        loadError instanceof Error ? loadError.message : "Failed to load recent repositories.",
      );
    } finally {
      setRecentReposLoading(false);
    }
  }

  async function handleOpenRepoPath(targetPath: string) {
    popStateSeqRef.current += 1;
    setOpenRepoSubmitting(true);
    setOpenRepoError(undefined);

    try {
      const payload = await openRepo({ path: targetPath });
      setRecentRepos(payload.repos);
      await switchToRepository(payload.summary);
    } catch (openError) {
      setOpenRepoError(
        openError instanceof Error ? openError.message : "Failed to open Git repository.",
      );
    } finally {
      setOpenRepoSubmitting(false);
    }
  }

  async function handlePickRepoFolder(): Promise<{ selectedPath?: string } | void> {
    popStateSeqRef.current += 1;
    setOpenRepoPicking(true);
    setOpenRepoError(undefined);

    try {
      const payload = await pickRepo({ initialDir: summaryRef.current?.repoRoot });
      if (payload.cancelled) {
        return;
      }

      if (payload.repos) {
        setRecentRepos(payload.repos);
      }

      if (payload.summary) {
        await switchToRepository(payload.summary);
      }
    } catch (pickError) {
      const message =
        pickError instanceof Error ? pickError.message : "Failed to open native folder picker.";
      setOpenRepoError(message);

      if (
        pickError &&
        typeof pickError === "object" &&
        "selectedPath" in pickError &&
        typeof pickError.selectedPath === "string"
      ) {
        return { selectedPath: pickError.selectedPath };
      }
    } finally {
      setOpenRepoPicking(false);
    }
  }

  async function handleRemoveRecentRepo(targetPath: string) {
    try {
      const payload = await removeRecentRepo({ path: targetPath });
      setRecentRepos(payload.repos);
    } catch (removeError) {
      setOpenRepoError(
        removeError instanceof Error ? removeError.message : "Failed to remove recent repository.",
      );
    }
  }

  const openQuickOpenRef = useRef(handleOpenQuickOpen);
  openQuickOpenRef.current = handleOpenQuickOpen;
  const openRepoModalRef = useRef(handleOpenRepoModal);
  openRepoModalRef.current = handleOpenRepoModal;
  const switchToRepositoryRef = useRef(switchToRepository);
  switchToRepositoryRef.current = switchToRepository;

  useEffect(() => {
    function handleGlobalKeyDown(event: KeyboardEvent) {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) {
        return;
      }

      const lowerKey = event.key.toLowerCase();
      if (lowerKey === "p") {
        event.preventDefault();
        void openQuickOpenRef.current();
        return;
      }

      if (lowerKey === "o") {
        event.preventDefault();
        void openRepoModalRef.current();
      }
    }

    window.addEventListener("keydown", handleGlobalKeyDown);
    return () => {
      window.removeEventListener("keydown", handleGlobalKeyDown);
    };
  }, []);

  useEffect(() => {
    function handlePopState() {
      const seq = popStateSeqRef.current + 1;
      popStateSeqRef.current = seq;
      const urlRepo = readRepoFromUrl();
      const targetRepo = urlRepo ?? defaultRepoRootRef.current;
      if (targetRepo && targetRepo === summaryRef.current?.repoRoot) {
        return;
      }

      void (async () => {
        try {
          let nextSummary: RepoSummary;
          if (targetRepo) {
            const payload = await openRepo({ path: targetRepo });
            nextSummary = payload.summary;
          } else {
            const previousRepoRoot = summaryRef.current?.repoRoot;
            setActiveRepoRoot(undefined);
            try {
              nextSummary = await getRepoSummary();
              defaultRepoRootRef.current = nextSummary.repoRoot;
            } finally {
              // Restore until switchToRepository flushes any pending draft on the previous repo.
              setActiveRepoRoot(previousRepoRoot);
            }
          }

          if (seq !== popStateSeqRef.current) {
            return;
          }

          await switchToRepositoryRef.current(nextSummary, { pushHistory: false });
        } catch (popError) {
          if (seq !== popStateSeqRef.current) {
            return;
          }

          setError(
            popError instanceof Error ? popError.message : "Failed to switch repository.",
          );
        }
      })();
    }

    window.addEventListener("popstate", handlePopState);
    return () => {
      window.removeEventListener("popstate", handlePopState);
    };
  }, []);

  async function handleRefresh() {
    setRefreshing(true);

    try {
      applyBranchLists(await refreshRepo());
      setWorkspaceFiles(null);
      setRefreshNonce((current) => current + 1);
      preservedErrorRef.current = undefined;
      setError(undefined);
    } catch (refreshError) {
      setError(refreshError instanceof Error ? refreshError.message : "Failed to refresh repository state.");
    } finally {
      setRefreshing(false);
    }
  }

  async function handleCopyAbsolutePath(filePath: string) {
    if (!navigator.clipboard) {
      setError("Copying needs a secure context: open the tool on the localhost URL it printed, not a network address.");
      return;
    }

    if (!summary?.repoRoot) {
      setError("Cannot resolve the absolute path before the repository is loaded.");
      return;
    }

    try {
      await navigator.clipboard.writeText(toAbsolutePath(summary.repoRoot, filePath));
      setError(undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to copy the absolute path.");
    }
  }

  async function handleUseRemote(filePath: string) {
    if (!selectedBranch) {
      return;
    }

    try {
      await useRemoteVersion(selectedBranch, filePath);
      setTreeReloadNonce((current) => current + 1);
      setError(undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to use remote version.");
    }
  }

  async function handleUpdateLocalBranch(branchName: string) {
    try {
      applyBranchLists(await updateLocalBranch(branchName));
      setTreeReloadNonce((current) => current + 1);
      setError(undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update branch.");
    }
  }

  async function handleDeleteLocalBranch(branchName: string) {
    if (!window.confirm(`Delete local branch ${branchName}?`)) {
      return;
    }

    try {
      applyBranchLists(await deleteLocalBranch(branchName));
      setError(undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete local branch.");
    }
  }

  async function handleToggleReview(node: DiffTreeNode, reviewed: boolean) {
    if (!node.reviewHash) {
      return;
    }

    try {
      await setReviewState(node.path, node.reviewHash, reviewed);
      setError(undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update review state.");
    }
  }

  function handleSelectBranch(branchName: string) {
    setViewingWorkspacePath(undefined);
    setWorkspaceFile(null);
    setSelectedBranch(branchName);
  }

  function handleSelectFile(filePath: string) {
    setViewingWorkspacePath(undefined);
    setWorkspaceFile(null);
    setSelectedFilePath(filePath);
  }

  function handleSelectTreeItem(node: DiffTreeNode) {
    setSelectedTreePath(node.path);

    if (node.type === "file") {
      setViewingWorkspacePath(undefined);
      setWorkspaceFile(null);
      setSelectedFilePath(node.path);
    }
  }

  function handleQuickOpenSelect(filePath: string) {
    setQuickOpenOpen(false);

    if (changedFilePaths.has(filePath)) {
      setViewingWorkspacePath(undefined);
      setWorkspaceFile(null);
      setSelectedTreePath(filePath);
      setSelectedFilePath(filePath);
      return;
    }

    setViewingWorkspacePath(filePath);
  }

  function handleCloseWorkspaceFile() {
    setViewingWorkspacePath(undefined);
    setWorkspaceFile(null);
  }

  function handleDraftChange(next: string) {
    setDraftContent(next);
    setDraftVersion((current) => current + 1);
  }

  function handleToggleShowWholeFile() {
    setShowWholeFile((current) => !current);
  }

  async function handleCreateComment(payload: {
    scope: CommentScope;
    path?: string;
    startLine?: number;
    endLine?: number;
    anchor?: string;
    body: string;
  }) {
    try {
      const response = await createComment({
        ...payload,
        baseBranch: selectedBranch,
      });
      setComments((current) => [...current, response.comment]);
      setFocusedCommentId(response.comment.id);
      setCommentPanelOpen(true);
      setError(undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create comment.");
      throw err;
    }
  }

  async function handleUpdateComment(id: string, body: string) {
    try {
      const response = await updateComment(id, { body });
      setComments((current) =>
        current.map((item) => (item.id === id ? response.comment : item)),
      );
      setError(undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update comment.");
      throw err;
    }
  }

  async function handleToggleCommentResolved(comment: ReviewComment) {
    try {
      const response = await updateComment(comment.id, { resolved: !comment.resolved });
      setComments((current) =>
        current.map((item) => (item.id === comment.id ? response.comment : item)),
      );
      setError(undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update comment status.");
    }
  }

  async function handleDeleteComment(id: string) {
    try {
      await deleteComment(id);
      setComments((current) => current.filter((item) => item.id !== id));
      setError(undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete comment.");
    }
  }

  async function handleClearComments() {
    if (comments.length === 0) {
      return;
    }

    if (!window.confirm(`Clear all ${comments.length} comments on this branch?`)) {
      return;
    }

    try {
      await clearComments();
      setComments([]);
      setFocusedCommentId(undefined);
      setError(undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to clear comments.");
    }
  }

  function handleFocusComment(commentId: string) {
    setFocusedCommentId(commentId);
    setCommentPanelOpen(true);
  }

  function handleJumpToComment(comment: ReviewComment, resolvedStartLine?: number) {
    setFocusedCommentId(comment.id);

    if (comment.path) {
      if (!changedFilePaths.has(comment.path)) {
        setViewingWorkspacePath(comment.path);
        return;
      }

      setViewingWorkspacePath(undefined);
      setWorkspaceFile(null);
      setSelectedTreePath(comment.path);
      setSelectedFilePath(comment.path);
    }

    const targetLine = resolvedStartLine ?? comment.startLine;
    if (comment.scope === "line" && targetLine !== undefined) {
      setJumpTarget((current) => ({
        path: comment.path,
        lineNumber: targetLine,
        nonce: (current?.nonce ?? 0) + 1,
      }));
    }
  }

  async function handleCopyPrompt(promptText: string): Promise<boolean> {
    if (!navigator.clipboard) {
      return false;
    }

    try {
      await navigator.clipboard.writeText(promptText);
      setError(undefined);
      return true;
    } catch {
      return false;
    }
  }

  async function handleRefreshSummaries() {
    setSummariesRefreshing(true);

    try {
      const payload = await getSummaries();
      setFileSummaries(payload.summaries);
      setError(undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to refresh file summaries.");
    } finally {
      setSummariesRefreshing(false);
    }
  }

  async function handlePreviewMarkdown(filePath: string) {
    try {
      if (selectedBranch && selectedFilePath === filePath && draftContent !== persistedContent) {
        const activeBranch = selectedBranch;
        const activeFilePath = filePath;
        const activeDraftVersion = draftVersion;
        const activeDraftContent = draftContent;
        const saved = await saveWorkspaceFile(activeBranch, activeFilePath, activeDraftContent);

        if (
          selectedBranchRef.current === activeBranch &&
          selectedFilePathRef.current === activeFilePath &&
          draftVersionRef.current === activeDraftVersion
        ) {
          setPersistedContent(activeDraftContent);
        }
        if (selectedBranchRef.current === activeBranch) {
          setDiffTree((current) => applyReviewHash(current, activeFilePath, saved.reviewHash));
        }
      }

      await previewMarkdown({ path: filePath });
      setError(undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to preview Markdown file.");
    }
  }

  function handleCloseCommentPanel() {
    commentPanelDismissedRef.current = true;
    setCommentPanelOpen(false);
  }

  function handleToggleCommentPanel() {
    setCommentPanelOpen((current) => {
      const next = !current;
      commentPanelDismissedRef.current = !next;
      return next;
    });
  }

  const activeCommentFilePath = viewingWorkspacePath ?? selectedFilePath;
  let activeCommentFileContent: string | undefined = draftContent;
  if (viewingWorkspacePath) {
    activeCommentFileContent =
      workspaceFile?.path === viewingWorkspacePath ? workspaceFile.content : undefined;
  }

  return (
    <main
      className={`app-shell${branchPaneOpen ? " app-shell-with-branches" : ""}${commentPanelOpen ? " app-shell-with-comments" : ""}`}
    >
      {branchPaneOpen ? (
        <BranchPane
          localBranches={localBranches}
          homeDir={summary?.homeDir}
          loading={branchesLoading}
          onClose={() => setBranchPaneOpen(false)}
          onDeleteLocalBranch={handleDeleteLocalBranch}
          onOpenRepo={() => void handleOpenRepoModal()}
          onSelectBranch={handleSelectBranch}
          onUpdateLocalBranch={handleUpdateLocalBranch}
          repoRoot={summary?.repoRoot}
          selectedBranch={selectedBranch}
        />
      ) : null}
      <DiffTreePane
        key={`tree:${repoSwitchNonce}`}
        branchPaneOpen={branchPaneOpen}
        defaultHighlightFilePatterns={DEFAULT_HIGHLIGHT_FILE_PATTERNS}
        highlightFilePatterns={highlightFilePatterns}
        highlightFilesEnabled={highlightFilesEnabled}
        loading={treeLoading}
        nodes={diffTree}
        onCopyAbsolutePath={handleCopyAbsolutePath}
        onHighlightFilePatternsChange={setHighlightFilePatterns}
        onHighlightFilesEnabledChange={setHighlightFilesEnabled}
        onOpenQuickOpen={() => void handleOpenQuickOpen()}
        onOpenRepo={() => void handleOpenRepoModal()}
        onRefresh={handleRefresh}
        onSelectFile={handleSelectFile}
        onSelectItem={handleSelectTreeItem}
        onToggleBranchPane={() => setBranchPaneOpen((current) => !current)}
        onToggleReview={handleToggleReview}
        onUseRemote={handleUseRemote}
        refreshDisabled={branchesLoading || refreshing}
        refreshing={refreshing}
        repoRoot={summary?.repoRoot}
        selectedBranch={selectedBranch}
        selectedPath={viewingWorkspacePath ? undefined : selectedTreePath}
        selectedFilePath={viewingWorkspacePath ? undefined : selectedFilePath}
        unresolvedCommentCounts={unresolvedCommentCounts}
      />
      <DiffViewerPane
        key={`viewer:${repoSwitchNonce}`}
        commentPanelOpen={commentPanelOpen}
        comments={comments}
        currentReviewHash={currentFileReviewHash}
        diffFile={diffFile}
        draftContent={draftContent}
        fileSummary={selectedFilePath ? fileSummaries[selectedFilePath] : undefined}
        focusedCommentId={focusedCommentId}
        jumpTarget={jumpTarget}
        loading={diffLoading || treeLoading}
        onCloseWorkspaceFile={handleCloseWorkspaceFile}
        onCopyAbsolutePath={handleCopyAbsolutePath}
        onCreateComment={handleCreateComment}
        onDraftChange={handleDraftChange}
        onFocusComment={handleFocusComment}
        onPreviewMarkdown={handlePreviewMarkdown}
        onRefreshSummaries={handleRefreshSummaries}
        onToggleCommentPanel={handleToggleCommentPanel}
        onToggleShowWholeFile={handleToggleShowWholeFile}
        pendingSummaryPaths={pendingSummaryPaths}
        selectedBranch={selectedBranch}
        showWholeFile={showWholeFile}
        summariesRefreshing={summariesRefreshing}
        workspaceFile={workspaceFile}
        workspaceFileLoading={workspaceFileLoading}
      />
      {commentPanelOpen ? (
        <CommentPanel
          comments={comments}
          currentBranch={summary?.currentBranch}
          currentFileContent={activeCommentFileContent}
          focusedCommentId={focusedCommentId}
          onClearComments={handleClearComments}
          onClose={handleCloseCommentPanel}
          onCopyPrompt={handleCopyPrompt}
          onCreateComment={handleCreateComment}
          onDeleteComment={handleDeleteComment}
          onJumpToComment={handleJumpToComment}
          onToggleResolved={handleToggleCommentResolved}
          onUpdateComment={handleUpdateComment}
          selectedFilePath={activeCommentFilePath}
        />
      ) : null}
      <QuickOpenModal
        changedPaths={changedFilePaths}
        error={workspaceFilesError}
        files={workspaceFiles ?? []}
        loading={workspaceFilesLoading}
        onClose={() => setQuickOpenOpen(false)}
        onSelectFile={handleQuickOpenSelect}
        open={quickOpenOpen}
      />
      <OpenRepoModal
        currentRepoRoot={summary?.repoRoot}
        error={openRepoError}
        homeDir={summary?.homeDir}
        onClose={() => setOpenRepoOpen(false)}
        onListDirectories={(rawPath) => listDirectories({ path: rawPath })}
        onOpenPath={handleOpenRepoPath}
        onPickFolder={handlePickRepoFolder}
        onRemoveRecent={handleRemoveRecentRepo}
        open={openRepoOpen}
        opening={openRepoSubmitting}
        picking={openRepoPicking}
        recentLoading={recentReposLoading}
        recentRepos={recentRepos}
      />
      {error ? <div className="global-error">{error}</div> : null}
    </main>
  );
}
