import { useEffect, useMemo, useRef, useState } from "react";
import Editor, { DiffEditor } from "@monaco-editor/react";
import type { Monaco, MonacoDiffEditor } from "@monaco-editor/react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  ChevronsDownUp,
  ChevronsUpDown,
  Copy,
  Eye,
  FileText,
  FileX2,
  Loader2,
  MessageSquare,
  MessageSquarePlus,
  PackageX,
  RefreshCw,
  X,
} from "lucide-react";

import type { DiffFilePayload, FileSummaryEntry, ReviewComment, WorkspaceFilePayload } from "../types";
import { extractLinesAnchor, formatLineRange, resolveCommentLocation } from "../utils/comments";
import { normalizeMonacoLanguage } from "./monacoLanguage";

// One remembered position per file opened would grow for the whole session, so only the newest are kept.
const MAX_REMEMBERED_FILES = 100;
const MONACO_GUTTER_GLYPH_MARGIN = 2;
const MONACO_GUTTER_LINE_NUMBERS = 3;

interface LineSelectionRange {
  startLine: number;
  endLine: number;
}

interface InlineComposerState {
  scope: "line" | "file";
  startLine?: number;
  endLine?: number;
  anchor?: string;
}

export interface JumpTarget {
  path?: string;
  lineNumber: number;
  nonce: number;
}

interface DiffViewerPaneProps {
  comments?: ReviewComment[];
  commentPanelOpen?: boolean;
  currentReviewHash?: string;
  diffFile: DiffFilePayload | null;
  draftContent: string;
  fileSummary?: FileSummaryEntry;
  focusedCommentId?: string;
  jumpTarget?: JumpTarget | null;
  loading: boolean;
  onCloseWorkspaceFile?: () => void;
  onCopyAbsolutePath?: (filePath: string) => void;
  onCreateComment?: (payload: {
    scope: "line" | "file";
    path: string;
    startLine?: number;
    endLine?: number;
    anchor?: string;
    body: string;
  }) => Promise<void>;
  onDraftChange: (next: string) => void;
  onFocusComment?: (commentId: string) => void;
  onPreviewMarkdown?: (filePath: string) => Promise<void> | void;
  onRefreshSummaries?: () => Promise<void> | void;
  onToggleCommentPanel?: () => void;
  onToggleShowWholeFile: () => void;
  pendingSummaryPaths?: string[];
  selectedBranch?: string;
  showWholeFile: boolean;
  summariesRefreshing?: boolean;
  workspaceFile?: WorkspaceFilePayload | null;
  workspaceFileLoading?: boolean;
}

function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }

  const tagName = target.tagName;
  return tagName === "INPUT" || tagName === "TEXTAREA" || tagName === "SELECT" || target.isContentEditable;
}

function getSummaryEmptyMessage(status: "idle" | "copied" | "copiedAll" | "failed"): string {
  if (status === "copiedAll") {
    return "Batch AI prompt copied. Paste it into your chat, then click refresh above to load all summaries.";
  }

  if (status === "copied") {
    return "AI prompt copied. Paste it into your chat, then click refresh above to load the summary.";
  }

  if (status === "failed") {
    return "Clipboard unavailable. Copy the prompt below into your chat, then click refresh above:";
  }

  return "No cached summary for this file yet. Copy the prompt below into your chat, then click refresh above:";
}

function buildSummaryPrompt(filePath: string, baseBranch?: string): string {
  const baseArg = baseBranch ? ` --base "${baseBranch}"` : "";
  const diffHint = baseBranch ? `相对于 \`${baseBranch}\` 分支的改动` : "当前工作区的改动";
  return [
    `请查看 \`${filePath}\` ${diffHint}，用简短中文说明核心作用与主要改动点（3–5 条以内），然后执行以下命令写入缓存：`,
    `diff-worktree summary --set "${filePath}"${baseArg} --text "<总结内容>"`,
    `（若未全局安装 diff-worktree，改用 node dist/main.js summary ... 或 npx @xiefangqing/diff-worktree summary ...）`,
  ].join("\n");
}

function buildBatchSummaryPrompt(filePaths: string[], baseBranch?: string): string {
  const baseArg = baseBranch ? ` --base "${baseBranch}"` : "";
  const diffHint = baseBranch ? `相对于 \`${baseBranch}\` 分支的改动` : "当前工作区的改动";
  const fileList = filePaths.map((filePath) => `- ${filePath}`).join("\n");
  return [
    `请查看以下 ${filePaths.length} 个文件${diffHint}，为每个文件用简短中文说明核心作用与主要改动点（3–5 条以内），将结果写入临时 JSON 文件（格式为 \`{ "<path>": "<总结内容>" }\`），再执行以下命令批量导入缓存：`,
    `diff-worktree summary --file "<jsonPath>"${baseArg}`,
    `（若未全局安装 diff-worktree，改用 node dist/main.js summary ... 或 npx @xiefangqing/diff-worktree summary ...；导入后删除临时 JSON 文件）`,
    "",
    "待总结文件：",
    fileList,
  ].join("\n");
}

function EmptyState({
  icon,
  title,
  message,
  tone = "default",
}: {
  icon?: React.ReactNode;
  title: string;
  message: string;
  tone?: "default" | "gentle";
}) {
  return (
    <div className="empty-state-shell empty-state-shell-centered">
      <div className={`empty-state-card${tone === "gentle" ? " empty-state-card-gentle" : ""}`}>
        {icon ? (
          <div className="empty-state-badge" aria-hidden="true">
            {icon}
          </div>
        ) : null}
        <h3 className="empty-state-title">{title}</h3>
        <p className="empty-state-description">{message}</p>
      </div>
    </div>
  );
}

interface ViewAnchor {
  lineNumber: number;
  offset: number;
}

interface FileViewState extends ViewAnchor {
  contentHash: number;
}

interface DiffLineChange {
  modifiedStartLineNumber: number;
  modifiedEndLineNumber: number;
}

function topVisibleLine(diffEditor: MonacoDiffEditor) {
  return diffEditor.getModifiedEditor().getVisibleRanges()[0]?.startLineNumber ?? 1;
}

// A pure deletion is reported with modifiedEndLineNumber = 0 and a start one line above where it sits
// (see toLineChanges in monaco's diffEditorWidget), so its modified lines have to be normalised first:
// without this the change never matches the viewport test and the fallback anchors the wrong change.
function changeModifiedRange(change: DiffLineChange) {
  if (change.modifiedEndLineNumber === 0) {
    const lineNumber = change.modifiedStartLineNumber + 1;
    return { start: lineNumber, end: lineNumber };
  }

  return { start: change.modifiedStartLineNumber, end: change.modifiedEndLineNumber };
}

// Folding and unfolding move every line below an unchanged region, so the view has to be re-anchored.
// Pick the first change at or below the viewport top: that is the change the reviewer is sitting on.
function resolveAnchorLine(diffEditor: MonacoDiffEditor) {
  const changes = diffEditor.getLineChanges();

  if (!changes || changes.length === 0) {
    return undefined;
  }

  const topLine = topVisibleLine(diffEditor);
  const anchor =
    changes.find((change) => changeModifiedRange(change).end >= topLine) ?? changes[changes.length - 1];

  return changeModifiedRange(anchor).start;
}

// Where the line sits inside the viewport. Storing this offset rather than a raw scroll position keeps
// a remembered place usable when the folding mode changed between two visits, because both numbers are
// measured against whichever layout is current when the anchor is applied. The second argument counts
// view zones: the "N lines hidden" bars are view zones, so ignoring them would shift the anchor by
// their total height whenever the folding mode changes between the two measurements.
function captureAnchor(diffEditor: MonacoDiffEditor, lineNumber: number): ViewAnchor {
  const modified = diffEditor.getModifiedEditor();

  return { lineNumber, offset: modified.getTopForLineNumber(lineNumber, true) - modified.getScrollTop() };
}

function applyAnchor(diffEditor: MonacoDiffEditor, anchor: ViewAnchor) {
  const modified = diffEditor.getModifiedEditor();
  modified.setScrollTop(modified.getTopForLineNumber(anchor.lineNumber, true) - anchor.offset);
}

// Cheap fingerprint of the text being reviewed, only ever compared against another fingerprint, so a
// collision costs a stale scroll position and never a wrong render.
function hashContent(value: string) {
  let hash = 0;

  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) | 0;
  }

  return hash;
}

export function DiffViewerPane({
  comments = [],
  commentPanelOpen = false,
  currentReviewHash,
  diffFile,
  draftContent,
  fileSummary,
  focusedCommentId,
  jumpTarget = null,
  loading,
  onCloseWorkspaceFile,
  onCopyAbsolutePath,
  onCreateComment,
  onDraftChange,
  onFocusComment,
  onPreviewMarkdown,
  onRefreshSummaries,
  onToggleCommentPanel,
  onToggleShowWholeFile,
  pendingSummaryPaths = [],
  selectedBranch,
  showWholeFile,
  summariesRefreshing = false,
  workspaceFile = null,
  workspaceFileLoading = false,
}: DiffViewerPaneProps) {
  const editorLanguage = normalizeMonacoLanguage(diffFile?.language);
  const workspaceEditorLanguage = normalizeMonacoLanguage(workspaceFile?.language);
  const isWorkspaceMode = Boolean(workspaceFile || workspaceFileLoading);
  const diffEditorRef = useRef<MonacoDiffEditor | null>(null);
  const monacoRef = useRef<Monaco | null>(null);
  const mountedFilePathRef = useRef<string | null>(null);
  const disposablesRef = useRef<{ dispose: () => void }[]>([]);
  const commentDecorationsRef = useRef<string[]>([]);
  const hoverDecorationsRef = useRef<string[]>([]);
  const isReadOnly = diffFile?.changeType === "deleted";
  const pendingFoldAnchorRef = useRef<ViewAnchor | null>(null);
  const pendingRestoreRef = useRef<ViewAnchor | null>(null);
  const consumedJumpNonceRef = useRef<number | null>(null);
  const fileViewStatesRef = useRef(new Map<string, FileViewState>());
  const activeFileRef = useRef<{ path: string; contentHash: number } | null>(null);
  const [editorMountNonce, setEditorMountNonce] = useState(0);
  const [hoveredLine, setHoveredLine] = useState<number | null>(null);
  const [selectionRange, setSelectionRange] = useState<LineSelectionRange | null>(null);
  const [composer, setComposer] = useState<InlineComposerState | null>(null);
  const [composerBody, setComposerBody] = useState("");
  const [composerSubmitting, setComposerSubmitting] = useState(false);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [summaryCopyStatus, setSummaryCopyStatus] = useState<"idle" | "copied" | "copiedAll" | "failed">("idle");
  const [fallbackSummaryPrompt, setFallbackSummaryPrompt] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const inlineComposerInputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (composer) {
      inlineComposerInputRef.current?.focus();
    }
  }, [composer]);

  const canShowDiffContent = Boolean(!isWorkspaceMode && !loading && diffFile && !diffFile.isBinary && !diffFile.tooLarge);
  const isMarkdownFile = Boolean(
    diffFile && diffFile.changeType !== "deleted" && /\.md$/i.test(diffFile.path),
  );
  const isWorkspaceMarkdownFile = Boolean(workspaceFile && /\.md$/i.test(workspaceFile.path));
  const effectiveReviewHash = currentReviewHash ?? diffFile?.reviewHash;
  const isSummaryOutdated = Boolean(
    fileSummary?.reviewHash &&
      effectiveReviewHash &&
      fileSummary.reviewHash !== effectiveReviewHash,
  );
  const summaryPromptText = diffFile ? buildSummaryPrompt(diffFile.path, selectedBranch) : "";

  async function copySummaryPrompt(promptText: string, mode: "single" | "all" = "single") {
    if (!promptText || !navigator.clipboard) {
      setSummaryCopyStatus("failed");
      setFallbackSummaryPrompt(promptText || null);
      return;
    }

    try {
      await navigator.clipboard.writeText(promptText);
      setSummaryCopyStatus(mode === "all" ? "copiedAll" : "copied");
      setFallbackSummaryPrompt(null);
    } catch {
      setSummaryCopyStatus("failed");
      setFallbackSummaryPrompt(promptText);
    }
  }

  function handleCopyAllPendingSummaries() {
    if (pendingSummaryPaths.length === 0) {
      return;
    }

    void copySummaryPrompt(buildBatchSummaryPrompt(pendingSummaryPaths, selectedBranch), "all");
  }

  function handleToggleSummary() {
    const nextOpen = !summaryOpen;
    setSummaryOpen(nextOpen);
    if (nextOpen && (!fileSummary || isSummaryOutdated)) {
      void copySummaryPrompt(summaryPromptText);
    }
  }

  async function handlePreviewMarkdown(filePath: string) {
    if (!onPreviewMarkdown || previewing) {
      return;
    }

    setPreviewing(true);
    try {
      await onPreviewMarkdown(filePath);
    } finally {
      setPreviewing(false);
    }
  }

  const toggleSummaryRef = useRef(handleToggleSummary);
  toggleSummaryRef.current = handleToggleSummary;

  const fileLineComments = useMemo(() => {
    if (!diffFile) {
      return [];
    }

    return comments
      .filter((item) => item.scope === "line" && item.path === diffFile.path)
      .map((comment) => ({
        comment,
        location: resolveCommentLocation(comment, draftContent),
      }));
  }, [comments, diffFile, draftContent]);

  const draftContentRef = useRef(draftContent);
  draftContentRef.current = draftContent;

  const fileLineCommentsRef = useRef(fileLineComments);
  fileLineCommentsRef.current = fileLineComments;

  const onFocusCommentRef = useRef(onFocusComment);
  onFocusCommentRef.current = onFocusComment;

  const canCommentOnLines = Boolean(onCreateComment && !isReadOnly);
  const canCommentOnLinesRef = useRef(canCommentOnLines);
  canCommentOnLinesRef.current = canCommentOnLines;

  useEffect(() => {
    setComposer(null);
    setComposerBody("");
    setHoveredLine(null);
    setSelectionRange(null);
    setSummaryOpen(false);
    setSummaryCopyStatus("idle");
    setFallbackSummaryPrompt(null);
    setPreviewing(false);
  }, [diffFile?.path, workspaceFile?.path]);

  useEffect(() => {
    if (!canShowDiffContent) {
      return;
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (isEditableEventTarget(event.target) || document.querySelector('[role="dialog"]')) {
        return;
      }

      if (event.altKey && !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === "s") {
        event.preventDefault();
        toggleSummaryRef.current();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [canShowDiffContent]);

  useEffect(() => {
    return () => {
      disposablesRef.current.forEach((disposable) => disposable.dispose());
      disposablesRef.current = [];
    };
  }, []);

  // Decide what to restore as soon as the next file's text is known. A file whose text changed since
  // the last visit has no place worth returning to, so its remembered position is dropped.
  useEffect(() => {
    if (!diffFile || diffFile.isBinary || diffFile.tooLarge) {
      return;
    }

    const contentHash = hashContent(`${diffFile.left}\n${diffFile.right}`);
    const stored = fileViewStatesRef.current.get(diffFile.path);

    if (stored && stored.contentHash !== contentHash) {
      fileViewStatesRef.current.delete(diffFile.path);
    }

    activeFileRef.current = { path: diffFile.path, contentHash };
    pendingRestoreRef.current = fileViewStatesRef.current.get(diffFile.path) ?? null;
  }, [diffFile]);

  // Runs after the child DiffEditor has pushed the new options, so the anchor can be measured again
  // against the folded/unfolded layout.
  useEffect(() => {
    const pending = pendingFoldAnchorRef.current;
    const diffEditor = diffEditorRef.current;

    if (!pending || !diffEditor) {
      return;
    }

    pendingFoldAnchorRef.current = null;
    applyAnchor(diffEditor, pending);
  }, [showWholeFile]);

  useEffect(() => {
    if (!canShowDiffContent) {
      diffEditorRef.current = null;
      mountedFilePathRef.current = null;
      commentDecorationsRef.current = [];
      hoverDecorationsRef.current = [];
    }
  }, [canShowDiffContent]);

  useEffect(() => {
    if (!jumpTarget || consumedJumpNonceRef.current === jumpTarget.nonce) {
      return;
    }

    const diffEditor = diffEditorRef.current;
    if (!diffEditor || (jumpTarget.path && mountedFilePathRef.current !== jumpTarget.path)) {
      return;
    }

    const modified = diffEditor.getModifiedEditor();
    if (typeof modified.revealLineInCenter === "function") {
      modified.revealLineInCenter(jumpTarget.lineNumber);
      consumedJumpNonceRef.current = jumpTarget.nonce;
    }
  }, [jumpTarget, editorMountNonce, diffFile?.path]);

  useEffect(() => {
    const diffEditor = diffEditorRef.current;
    const monaco = monacoRef.current;
    if (!diffEditor || !monaco || !diffFile || mountedFilePathRef.current !== diffFile.path) {
      return;
    }

    const nextDecorations = fileLineComments
      .filter(({ location }) => !location.outdated && location.startLine !== undefined)
      .flatMap(({ comment, location }) => {
        const startLine = location.startLine as number;
        const endLine = location.endLine ?? startLine;
        const statusClass = comment.resolved
          ? "comment-glyph-resolved"
          : "comment-glyph-unresolved";
        const focusedClass = focusedCommentId === comment.id ? " comment-glyph-focused" : "";
        const hoverMessage = { value: comment.body };

        if (endLine <= startLine) {
          return [
            {
              range: new monaco.Range(startLine, 1, startLine, 1),
              options: {
                glyphMarginClassName: `comment-glyph-marker ${statusClass}${focusedClass}`,
                glyphMarginHoverMessage: hoverMessage,
              },
            },
          ];
        }

        const rangeDecorations = [
          {
            range: new monaco.Range(startLine, 1, startLine, 1),
            options: {
              glyphMarginClassName: `comment-glyph-range-start ${statusClass}${focusedClass}`,
              glyphMarginHoverMessage: hoverMessage,
            },
          },
        ];

        if (endLine > startLine + 1) {
          rangeDecorations.push({
            range: new monaco.Range(startLine + 1, 1, endLine - 1, 1),
            options: {
              glyphMarginClassName: `comment-glyph-range-middle ${statusClass}${focusedClass}`,
              glyphMarginHoverMessage: hoverMessage,
            },
          });
        }

        rangeDecorations.push({
          range: new monaco.Range(endLine, 1, endLine, 1),
          options: {
            glyphMarginClassName: `comment-glyph-range-end ${statusClass}${focusedClass}`,
            glyphMarginHoverMessage: hoverMessage,
          },
        });

        return rangeDecorations;
      });

    if (nextDecorations.length === 0 && commentDecorationsRef.current.length === 0) {
      return;
    }

    const modified = diffEditor.getModifiedEditor();
    if (typeof modified.deltaDecorations !== "function") {
      return;
    }

    commentDecorationsRef.current = modified.deltaDecorations(
      commentDecorationsRef.current,
      nextDecorations,
    );
  }, [fileLineComments, diffFile?.path, editorMountNonce, focusedCommentId]);

  useEffect(() => {
    const diffEditor = diffEditorRef.current;
    const monaco = monacoRef.current;
    if (!diffEditor || !monaco || !diffFile || mountedFilePathRef.current !== diffFile.path) {
      return;
    }

    const hasExistingMarker =
      hoveredLine !== null &&
      fileLineComments.some(({ location }) => {
        if (location.outdated || location.startLine === undefined) {
          return false;
        }
        const endLine = location.endLine ?? location.startLine;
        return hoveredLine >= location.startLine && hoveredLine <= endLine;
      });

    const nextHoverDecorations =
      canCommentOnLines && hoveredLine !== null && !hasExistingMarker
        ? [
            {
              range: new monaco.Range(hoveredLine, 1, hoveredLine, 1),
              options: {
                glyphMarginClassName: "comment-glyph-add",
                glyphMarginHoverMessage: { value: `Add comment on line ${hoveredLine}` },
              },
            },
          ]
        : [];

    if (nextHoverDecorations.length === 0 && hoverDecorationsRef.current.length === 0) {
      return;
    }

    const modified = diffEditor.getModifiedEditor();
    if (typeof modified.deltaDecorations !== "function") {
      return;
    }

    hoverDecorationsRef.current = modified.deltaDecorations(
      hoverDecorationsRef.current,
      nextHoverDecorations,
    );
  }, [canCommentOnLines, hoveredLine, fileLineComments, diffFile?.path, editorMountNonce]);

  function openLineComposer(startLine: number, endLine = startLine) {
    const safeStart = Math.min(startLine, endLine);
    const safeEnd = Math.max(startLine, endLine);
    setComposer({
      scope: "line",
      startLine: safeStart,
      endLine: safeEnd,
      anchor: extractLinesAnchor(draftContentRef.current, safeStart, safeEnd),
    });
    setComposerBody("");
  }

  function openFileComposer() {
    setComposer({ scope: "file" });
    setComposerBody("");
  }

  async function handleSubmitComposer() {
    if (!composer || !diffFile || !onCreateComment || composerSubmitting) {
      return;
    }

    const trimmed = composerBody.trim();
    if (!trimmed) {
      return;
    }

    setComposerSubmitting(true);
    try {
      await onCreateComment({
        scope: composer.scope,
        path: diffFile.path,
        startLine: composer.startLine,
        endLine: composer.endLine,
        anchor: composer.anchor,
        body: trimmed,
      });
      setComposer(null);
      setComposerBody("");
    } catch {
      // Error feedback is surfaced by the parent; keep draft text so the user can retry.
    } finally {
      setComposerSubmitting(false);
    }
  }

  function applyPendingRestore(diffEditor: MonacoDiffEditor) {
    const pending = pendingRestoreRef.current;

    // The diff must be in place before the anchor can be measured: until it lands the editor reports the
    // unfolded layout, and when the baseline side is empty the diff resolves without a worker round trip,
    // so onDidUpdateDiff has already fired before the pane could subscribe to it.
    if (!pending || !diffEditor.getLineChanges()) {
      return;
    }

    pendingRestoreRef.current = null;
    applyAnchor(diffEditor, pending);
  }

  function goToPreviousChange() {
    diffEditorRef.current?.goToDiff("previous");
  }

  function goToNextChange() {
    diffEditorRef.current?.goToDiff("next");
  }

  function handleToggleShowWholeFile() {
    const diffEditor = diffEditorRef.current;
    const anchorLine = diffEditor ? resolveAnchorLine(diffEditor) : undefined;

    if (diffEditor && anchorLine !== undefined) {
      pendingFoldAnchorRef.current = captureAnchor(diffEditor, anchorLine);
    }

    onToggleShowWholeFile();
  }

  const branchHeaderLabel = selectedBranch ? `${selectedBranch} VS workspace` : "No branch";

  return (
    <section className="pane pane-wide">
      <header className="pane-header">
        <span className="pane-meta-truncate pane-branch-label" title={branchHeaderLabel}>
          {branchHeaderLabel}
        </span>
        {onToggleCommentPanel ? (
          <div className="pane-header-right">
            <button
              aria-label="Toggle comments panel"
              aria-pressed={commentPanelOpen}
              className={`header-pill-button${commentPanelOpen ? " header-pill-button-active" : ""}`}
              onClick={onToggleCommentPanel}
              title="Toggle review comments panel"
              type="button"
            >
              <MessageSquare aria-hidden="true" size={12} strokeWidth={1.9} />
              <span>Comments</span>
            </button>
          </div>
        ) : null}
      </header>
      <div className="pane-body pane-body-diff">
        {isWorkspaceMode ? (
          <>
            {workspaceFileLoading ? (
              <EmptyState
                message="Loading the selected workspace file."
                title="Loading file preview"
              />
            ) : workspaceFile ? (
              <>
                <div className="diff-meta">
                  <div className="diff-path" title={workspaceFile.path}>
                    {workspaceFile.path}
                  </div>
                  <div className="diff-meta-actions">
                    <div className="pill pill-readonly">read-only</div>
                    {onCopyAbsolutePath ? (
                      <button
                        aria-label="Copy absolute path"
                        className="ghost-button ghost-button-icon ghost-button-plain"
                        onClick={() => onCopyAbsolutePath(workspaceFile.path)}
                        title="Copy absolute path"
                        type="button"
                      >
                        <Copy aria-hidden="true" size={14} strokeWidth={1.8} />
                      </button>
                    ) : null}
                    {onPreviewMarkdown && isWorkspaceMarkdownFile ? (
                      <button
                        aria-label="Preview Markdown"
                        className="diff-summary-toggle diff-preview-button"
                        disabled={previewing}
                        onClick={() => void handlePreviewMarkdown(workspaceFile.path)}
                        title="Preview Markdown (@xiefangqing/md-preview)"
                        type="button"
                      >
                        {previewing ? (
                          <Loader2 aria-hidden="true" className="diff-preview-spinner" size={13} strokeWidth={1.8} />
                        ) : (
                          <Eye aria-hidden="true" size={13} strokeWidth={1.8} />
                        )}
                        <span>{previewing ? "Opening..." : "Preview"}</span>
                      </button>
                    ) : null}
                    {onCloseWorkspaceFile ? (
                      <button
                        aria-label={diffFile ? "Back to diff" : "Close file preview"}
                        className="diff-summary-toggle"
                        onClick={onCloseWorkspaceFile}
                        title={diffFile ? "Back to diff" : "Close file preview"}
                        type="button"
                      >
                        <ArrowLeft aria-hidden="true" size={13} strokeWidth={1.8} />
                        <span>{diffFile ? "Back to diff" : "Close"}</span>
                      </button>
                    ) : null}
                  </div>
                </div>
                {workspaceFile.isBinary ? (
                  <EmptyState
                    icon={<PackageX size={16} />}
                    message="Binary files are detected correctly, but inline preview is not supported in this version."
                    title="Binary file cannot be rendered"
                  />
                ) : workspaceFile.tooLarge ? (
                  <EmptyState
                    icon={<FileX2 size={16} />}
                    message="This file exceeds the current rendering limit, so the editor preview has been intentionally disabled."
                    title="File is too large to display"
                  />
                ) : (
                  <div className="diff-editor-shell" data-testid="workspace-editor-shell">
                    <Editor
                      beforeMount={(monaco) => {
                        monaco.languages.typescript.typescriptDefaults.setDiagnosticsOptions({
                          noSemanticValidation: true,
                          noSyntaxValidation: true,
                        });
                        monaco.languages.typescript.javascriptDefaults.setDiagnosticsOptions({
                          noSemanticValidation: true,
                          noSyntaxValidation: true,
                        });
                      }}
                      height="100%"
                      language={workspaceEditorLanguage}
                      options={{
                        automaticLayout: true,
                        domReadOnly: true,
                        fontFamily: 'Menlo, Consolas, "Courier New", monospace',
                        fontSize: 12,
                        minimap: { enabled: false },
                        readOnly: true,
                        scrollbar: { verticalScrollbarSize: 8, horizontalScrollbarSize: 8 },
                      }}
                      theme="vs"
                      value={workspaceFile.content}
                    />
                  </div>
                )}
              </>
            ) : null}
          </>
        ) : (
          <>
            {loading ? (
              <EmptyState
                message="Loading the selected file diff and editor state."
                title="Building diff preview"
              />
            ) : null}
            {!loading && !diffFile ? (
              <EmptyState
                message="Select any changed file from the left panel and the side-by-side diff will appear here."
                title="Diff preview is waiting for a selection"
                tone="gentle"
              />
            ) : null}
            {!loading && diffFile?.isBinary ? (
              <EmptyState
                icon={<PackageX size={16} />}
                message="Binary files are detected correctly, but inline preview is not supported in this version."
                title="Binary diff cannot be rendered"
              />
            ) : null}
            {!loading && diffFile?.tooLarge ? (
              <EmptyState
                icon={<FileX2 size={16} />}
                message="This file exceeds the current rendering limit, so the editor preview has been intentionally disabled."
                title="File is too large to display"
              />
            ) : null}
            {!loading && diffFile && !diffFile.isBinary && !diffFile.tooLarge ? (
              <>
                <div className="diff-meta">
                  <div className="diff-path">{diffFile.path}</div>
                  <div className="diff-meta-actions">
                    <div className={`pill pill-${diffFile.changeType}`}>{diffFile.changeType}</div>
                    {canCommentOnLines && selectionRange ? (
                      <button
                        className="diff-selection-comment-button"
                        onClick={() => openLineComposer(selectionRange.startLine, selectionRange.endLine)}
                        title={`Comment on ${formatLineRange(selectionRange.startLine, selectionRange.endLine)}`}
                        type="button"
                      >
                        <MessageSquarePlus aria-hidden="true" size={13} strokeWidth={1.8} />
                        <span>Comment {formatLineRange(selectionRange.startLine, selectionRange.endLine)}</span>
                      </button>
                    ) : null}
                    {onCreateComment ? (
                      <button
                        aria-label="Add file comment"
                        className="ghost-button ghost-button-icon ghost-button-plain"
                        onClick={openFileComposer}
                        title="Add file comment"
                        type="button"
                      >
                        <MessageSquarePlus aria-hidden="true" size={14} strokeWidth={1.8} />
                      </button>
                    ) : null}
                    <button
                      aria-label={showWholeFile ? "Collapse unchanged regions" : "Show all unchanged regions"}
                      className="ghost-button ghost-button-icon ghost-button-plain"
                      onClick={handleToggleShowWholeFile}
                      title={showWholeFile ? "Collapse unchanged regions" : "Show all unchanged regions"}
                      type="button"
                    >
                      {showWholeFile ? (
                        <ChevronsDownUp aria-hidden="true" size={14} strokeWidth={1.8} />
                      ) : (
                        <ChevronsUpDown aria-hidden="true" size={14} strokeWidth={1.8} />
                      )}
                    </button>
                    <button
                      aria-label="Previous change"
                      className="ghost-button ghost-button-icon ghost-button-plain"
                      onClick={goToPreviousChange}
                      title="Previous change"
                      type="button"
                    >
                      <ArrowUp aria-hidden="true" size={14} strokeWidth={1.8} />
                    </button>
                    <button
                      aria-label="Next change"
                      className="ghost-button ghost-button-icon ghost-button-plain"
                      onClick={goToNextChange}
                      title="Next change"
                      type="button"
                    >
                      <ArrowDown aria-hidden="true" size={14} strokeWidth={1.8} />
                    </button>
                    {onPreviewMarkdown && isMarkdownFile ? (
                      <button
                        aria-label="Preview Markdown"
                        className="diff-summary-toggle diff-preview-button"
                        disabled={previewing}
                        onClick={() => void handlePreviewMarkdown(diffFile.path)}
                        title="Preview Markdown (@xiefangqing/md-preview)"
                        type="button"
                      >
                        {previewing ? (
                          <Loader2 aria-hidden="true" className="diff-preview-spinner" size={13} strokeWidth={1.8} />
                        ) : (
                          <Eye aria-hidden="true" size={13} strokeWidth={1.8} />
                        )}
                        <span>{previewing ? "Opening..." : "Preview"}</span>
                      </button>
                    ) : null}
                    <button
                      aria-label="Toggle file change summary"
                      aria-pressed={summaryOpen}
                      className={`diff-summary-toggle${summaryOpen ? " diff-summary-toggle-active" : ""}${fileSummary ? " diff-summary-toggle-ready" : ""}`}
                      onClick={handleToggleSummary}
                      title="File change summary (Alt+S)"
                      type="button"
                    >
                      <FileText aria-hidden="true" size={13} strokeWidth={1.8} />
                      <span>Summary</span>
                      {fileSummary ? <span aria-hidden="true" className="diff-summary-dot" /> : null}
                    </button>
                  </div>
                </div>
            {summaryOpen ? (
              <div className="diff-summary-banner" role="region" aria-label="File change summary">
                <div className="diff-summary-banner-header">
                  <div className="diff-summary-banner-title">
                    <span>Change Summary</span>
                    <span className="diff-summary-shortcut">Alt+S</span>
                    {isSummaryOutdated ? (
                      <span className="comment-badge comment-badge-outdated">
                        outdated · file changed
                      </span>
                    ) : null}
                    {summaryCopyStatus === "copied" ? (
                      <span className="diff-summary-copy-notice">Prompt copied</span>
                    ) : null}
                    {summaryCopyStatus === "copiedAll" ? (
                      <span className="diff-summary-copy-notice">
                        Copied all ({pendingSummaryPaths.length})
                      </span>
                    ) : null}
                  </div>
                  <div className="diff-summary-banner-actions">
                    <button
                      aria-label={`Copy prompt for all unsummarized files (${pendingSummaryPaths.length})`}
                      className="diff-summary-batch-button"
                      disabled={pendingSummaryPaths.length === 0}
                      onClick={handleCopyAllPendingSummaries}
                      title={
                        pendingSummaryPaths.length > 0
                          ? `Copy AI prompt for all ${pendingSummaryPaths.length} unsummarized/outdated files`
                          : "All changed files already have up-to-date summaries"
                      }
                      type="button"
                    >
                      {summaryCopyStatus === "copiedAll" ? (
                        <Check aria-hidden="true" size={12} strokeWidth={2} />
                      ) : (
                        <Copy aria-hidden="true" size={12} strokeWidth={1.8} />
                      )}
                      <span>Copy all ({pendingSummaryPaths.length})</span>
                    </button>
                    <button
                      aria-label="Copy summary prompt"
                      className="ghost-button ghost-button-icon ghost-button-plain"
                      onClick={() => void copySummaryPrompt(summaryPromptText, "single")}
                      title="Copy AI prompt to generate or update this summary"
                      type="button"
                    >
                      {summaryCopyStatus === "copied" ? (
                        <Check aria-hidden="true" size={13} strokeWidth={2} />
                      ) : (
                        <Copy aria-hidden="true" size={13} strokeWidth={1.8} />
                      )}
                    </button>
                    {onRefreshSummaries ? (
                      <button
                        aria-label="Refresh file summary"
                        className={`ghost-button ghost-button-icon ghost-button-plain${summariesRefreshing ? " ghost-button-spinning" : ""}`}
                        disabled={summariesRefreshing}
                        onClick={() => void onRefreshSummaries()}
                        title="Refresh cached summary"
                        type="button"
                      >
                        <RefreshCw aria-hidden="true" size={13} strokeWidth={1.8} />
                      </button>
                    ) : null}
                    <button
                      aria-label="Close file change summary"
                      className="ghost-button ghost-button-icon ghost-button-plain"
                      onClick={() => setSummaryOpen(false)}
                      type="button"
                    >
                      <X size={13} strokeWidth={1.8} />
                    </button>
                  </div>
                </div>
                {fileSummary ? (
                  <>
                    <div className="diff-summary-body">{fileSummary.summary}</div>
                    {summaryCopyStatus === "failed" && fallbackSummaryPrompt ? (
                      <pre className="diff-summary-cli-hint">{fallbackSummaryPrompt}</pre>
                    ) : null}
                  </>
                ) : (
                  <div className="diff-summary-empty">
                    <span>{getSummaryEmptyMessage(summaryCopyStatus)}</span>
                    <pre className="diff-summary-cli-hint">
                      {fallbackSummaryPrompt ?? summaryPromptText}
                    </pre>
                  </div>
                )}
              </div>
            ) : null}
            {composer ? (
              <div className="inline-comment-composer" role="dialog" aria-label="Add review comment">
                <div className="inline-comment-composer-header">
                  <span className="inline-comment-composer-title">
                    {composer.scope === "file"
                      ? `File comment · ${diffFile.path}`
                      : `${diffFile.path} · ${formatLineRange(composer.startLine, composer.endLine)}`}
                  </span>
                  <button
                    aria-label="Cancel comment"
                    className="ghost-button ghost-button-icon ghost-button-plain"
                    onClick={() => setComposer(null)}
                    type="button"
                  >
                    <X size={13} strokeWidth={1.8} />
                  </button>
                </div>
                {composer.anchor ? (
                  <pre className="inline-comment-anchor">{composer.anchor}</pre>
                ) : null}
                <textarea
                  aria-label="Comment content"
                  autoFocus
                  className="comment-textarea"
                  onChange={(event) => setComposerBody(event.target.value)}
                  onKeyDown={(event) => {
                    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
                      event.preventDefault();
                      void handleSubmitComposer();
                    } else if (event.key === "Escape") {
                      setComposer(null);
                    }
                  }}
                  placeholder="Write your comment... (Ctrl+Enter to save)"
                  ref={inlineComposerInputRef}
                  rows={3}
                  value={composerBody}
                />
                <div className="comment-composer-actions">
                  <button
                    className="comment-secondary-button"
                    onClick={() => setComposer(null)}
                    type="button"
                  >
                    Cancel
                  </button>
                  <button
                    className="comment-primary-button"
                    disabled={!composerBody.trim() || composerSubmitting}
                    onClick={() => void handleSubmitComposer()}
                    type="button"
                  >
                    Add comment
                  </button>
                </div>
              </div>
            ) : null}
            <div className="diff-editor-shell" data-testid="diff-editor-shell">
              <DiffEditor
                beforeMount={(monaco) => {
                  monaco.languages.typescript.typescriptDefaults.setDiagnosticsOptions({
                    noSemanticValidation: true,
                    noSyntaxValidation: true,
                  });
                  monaco.languages.typescript.javascriptDefaults.setDiagnosticsOptions({
                    noSemanticValidation: true,
                    noSyntaxValidation: true,
                  });
                }}
                height="100%"
                language={editorLanguage}
                modified={draftContent}
                options={{
                  automaticLayout: true,
                  fontFamily: 'Menlo, Consolas, "Courier New", monospace',
                  fontSize: 12,
                  glyphMargin: true,
                  minimap: { enabled: false },
                  readOnly: isReadOnly,
                  hideUnchangedRegions: {
                    enabled: !showWholeFile,
                    contextLineCount: 3,
                    minimumLineCount: 3,
                    revealLineCount: 20,
                  },
                  scrollbar: { verticalScrollbarSize: 8, horizontalScrollbarSize: 8 },
                }}
                onMount={(editor, monaco) => {
                  const modified = editor.getModifiedEditor();
                  diffEditorRef.current = editor;
                  monacoRef.current = monaco ?? null;
                  mountedFilePathRef.current = diffFile.path;
                  commentDecorationsRef.current = [];
                  hoverDecorationsRef.current = [];
                  disposablesRef.current.forEach((disposable) => disposable.dispose());

                  const glyphMarginType =
                    monaco?.editor?.MouseTargetType?.GUTTER_GLYPH_MARGIN ?? MONACO_GUTTER_GLYPH_MARGIN;
                  const lineNumbersType =
                    monaco?.editor?.MouseTargetType?.GUTTER_LINE_NUMBERS ?? MONACO_GUTTER_LINE_NUMBERS;

                  const nextDisposables: { dispose: () => void }[] = [
                    modified.onDidChangeModelContent(() => {
                      if (isReadOnly) {
                        return;
                      }

                      onDraftChange(modified.getValue());
                    }),
                    // The diff is computed asynchronously, so a restore has to wait for it: measuring
                    // straight after mount would read the layout before the unchanged regions fold.
                    editor.onDidUpdateDiff(() => applyPendingRestore(editor)),
                    modified.onDidScrollChange(() => {
                      const activeFile = activeFileRef.current;

                      if (!activeFile) {
                        return;
                      }

                      // Re-inserting moves the path to the end of the map's insertion order, so the
                      // eviction below drops whichever file was scrolled longest ago.
                      const viewStates = fileViewStatesRef.current;
                      viewStates.delete(activeFile.path);
                      viewStates.set(activeFile.path, {
                        ...captureAnchor(editor, topVisibleLine(editor)),
                        contentHash: activeFile.contentHash,
                      });

                      if (viewStates.size > MAX_REMEMBERED_FILES) {
                        viewStates.delete(viewStates.keys().next().value!);
                      }
                    }),
                  ];

                  if (typeof modified.onMouseMove === "function") {
                    nextDisposables.push(
                      modified.onMouseMove((event) => {
                        if (!canCommentOnLinesRef.current) {
                          setHoveredLine(null);
                          return;
                        }
                        const isGutter =
                          event.target.type === glyphMarginType || event.target.type === lineNumbersType;
                        const line = event.target.position?.lineNumber ?? null;
                        setHoveredLine(isGutter && line !== null ? line : null);
                      }),
                    );
                  }

                  if (typeof modified.onMouseLeave === "function") {
                    nextDisposables.push(
                      modified.onMouseLeave(() => {
                        setHoveredLine(null);
                      }),
                    );
                  }

                  if (typeof modified.onMouseDown === "function") {
                    nextDisposables.push(
                      modified.onMouseDown((event) => {
                        const isGutter =
                          event.target.type === glyphMarginType || event.target.type === lineNumbersType;
                        const line = event.target.position?.lineNumber;
                        if (!isGutter || !line) {
                          return;
                        }

                        const existing = fileLineCommentsRef.current.find(({ location }) => {
                          if (location.outdated || location.startLine === undefined) {
                            return false;
                          }
                          const endLine = location.endLine ?? location.startLine;
                          return line >= location.startLine && line <= endLine;
                        });
                        if (existing && event.target.type === glyphMarginType) {
                          onFocusCommentRef.current?.(existing.comment.id);
                          return;
                        }

                        if (!canCommentOnLinesRef.current) {
                          return;
                        }

                        openLineComposer(line, line);
                      }),
                    );
                  }

                  if (typeof modified.onDidChangeCursorSelection === "function") {
                    nextDisposables.push(
                      modified.onDidChangeCursorSelection((event) => {
                        const sel = event.selection;
                        if (sel.isEmpty()) {
                          setSelectionRange(null);
                          return;
                        }

                        const endLine =
                          sel.endColumn === 1 && sel.endLineNumber > sel.startLineNumber
                            ? sel.endLineNumber - 1
                            : sel.endLineNumber;
                        setSelectionRange({
                          startLine: sel.startLineNumber,
                          endLine: Math.max(sel.startLineNumber, endLine),
                        });
                      }),
                    );
                  }

                  disposablesRef.current = nextDisposables;
                  // onMount runs after the models were set, so a diff that needed no worker round trip is
                  // already available and its update event is gone.
                  applyPendingRestore(editor);
                  setEditorMountNonce((current) => current + 1);
                }}
                original={diffFile.left}
                theme="vs"
              />
            </div>
          </>
        ) : null}
          </>
        )}
      </div>
    </section>
  );
}
