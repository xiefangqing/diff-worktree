import { useEffect, useRef, useState } from "react";
import { Check, CheckCircle2, Copy, Pencil, Plus, RotateCcw, Trash2, X } from "lucide-react";

import type { CommentScope, ReviewComment } from "../types";
import {
  buildCommentsPrompt,
  formatLineRange,
  resolveCommentLocation,
} from "../utils/comments";

type ScopeFilter = "all" | "current";
type StatusFilter = "unresolved" | "all";

interface CommentPanelProps {
  comments: ReviewComment[];
  currentBranch?: string;
  currentFileContent?: string;
  focusedCommentId?: string;
  selectedFilePath?: string;
  onClearComments?: () => Promise<void>;
  onClose: () => void;
  onCopyPrompt: (promptText: string) => Promise<boolean>;
  onCreateComment: (payload: { scope: Extract<CommentScope, "file" | "review">; path?: string; body: string }) => Promise<void>;
  onDeleteComment: (id: string) => Promise<void>;
  onJumpToComment: (comment: ReviewComment, resolvedStartLine?: number) => void;
  onToggleResolved: (comment: ReviewComment) => Promise<void>;
  onUpdateComment: (id: string, body: string) => Promise<void>;
}

function previewAnchor(anchor: string): string {
  const lines = anchor.split(/\r?\n/);
  const firstNonEmpty = lines.findIndex((line) => line.trim() !== "");
  const displayLines = firstNonEmpty > 0 ? lines.slice(firstNonEmpty) : lines;
  if (displayLines.length <= 2) {
    return displayLines.join("\n");
  }

  return `${displayLines.slice(0, 2).join("\n")}\n...`;
}

function splitFilePath(filePath: string): { dir: string; fileName: string } {
  const lastSlash = filePath.lastIndexOf("/");
  if (lastSlash === -1) {
    return { dir: "", fileName: filePath };
  }

  return {
    dir: filePath.slice(0, lastSlash),
    fileName: filePath.slice(lastSlash + 1),
  };
}

function getCommentTypeLabel(
  comment: ReviewComment,
  startLine?: number,
  endLine?: number,
): string {
  if (comment.scope === "review") {
    return "Overall";
  }

  if (comment.scope === "file") {
    return "File";
  }

  return formatLineRange(startLine, endLine);
}

export function CommentPanel({
  comments,
  currentBranch,
  currentFileContent,
  focusedCommentId,
  selectedFilePath,
  onClearComments,
  onClose,
  onCopyPrompt,
  onCreateComment,
  onDeleteComment,
  onJumpToComment,
  onToggleResolved,
  onUpdateComment,
}: CommentPanelProps) {
  const [scopeFilter, setScopeFilter] = useState<ScopeFilter>("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("unresolved");
  const [composerScope, setComposerScope] = useState<"review" | "file" | null>(null);
  const [composerBody, setComposerBody] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingBody, setEditingBody] = useState("");
  const [copied, setCopied] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [fallbackPrompt, setFallbackPrompt] = useState<string | null>(null);
  const composerInputRef = useRef<HTMLTextAreaElement | null>(null);
  const editInputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (composerScope) {
      composerInputRef.current?.focus();
    }
  }, [composerScope]);

  useEffect(() => {
    if (!editingId) {
      return;
    }

    const input = editInputRef.current;
    if (input) {
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    }
  }, [editingId]);

  useEffect(() => {
    if (!copied) {
      return;
    }

    const timer = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(timer);
  }, [copied]);

  useEffect(() => {
    if (editingId && !comments.some((item) => item.id === editingId)) {
      setEditingId(null);
      setEditingBody("");
    }
    if (comments.length === 0) {
      setFallbackPrompt(null);
    }
  }, [comments, editingId]);

  useEffect(() => {
    if (!selectedFilePath && scopeFilter === "current") {
      setScopeFilter("all");
    }
  }, [selectedFilePath, scopeFilter]);

  const effectiveScopeFilter: ScopeFilter = selectedFilePath ? scopeFilter : "all";
  const unresolvedCount = comments.filter((item) => !item.resolved).length;
  const statusFilteredComments =
    statusFilter === "unresolved" ? comments.filter((item) => !item.resolved) : comments;
  const allCount = statusFilteredComments.length;
  const currentFileCount = selectedFilePath
    ? statusFilteredComments.filter(
        (item) => item.scope !== "review" && item.path === selectedFilePath,
      ).length
    : 0;
  const visibleComments = statusFilteredComments.filter((item) => {
    if (effectiveScopeFilter === "current") {
      return Boolean(selectedFilePath) && item.scope !== "review" && item.path === selectedFilePath;
    }

    return true;
  });

  async function handleCopy() {
    const prompt = buildCommentsPrompt(comments, { currentBranch });
    if (!prompt) {
      return;
    }

    const ok = await onCopyPrompt(prompt);
    if (ok) {
      setCopied(true);
      setFallbackPrompt(null);
    } else {
      setFallbackPrompt(prompt);
    }
  }

  async function handleSubmitComposer() {
    const trimmed = composerBody.trim();
    if (!composerScope || !trimmed || submitting) {
      return;
    }

    if (composerScope === "file" && !selectedFilePath) {
      return;
    }

    setSubmitting(true);
    try {
      await onCreateComment({
        scope: composerScope,
        path: composerScope === "file" ? selectedFilePath : undefined,
        body: trimmed,
      });
      setComposerBody("");
      setComposerScope(null);
    } catch {
      // Error feedback is surfaced by the parent; keep draft text so the user can retry.
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSaveEdit(id: string) {
    const trimmed = editingBody.trim();
    if (!trimmed || submitting) {
      return;
    }

    setSubmitting(true);
    try {
      await onUpdateComment(id, trimmed);
      setEditingId(null);
      setEditingBody("");
    } catch {
      // Error feedback is surfaced by the parent; keep edit text so the user can retry.
    } finally {
      setSubmitting(false);
    }
  }

  async function handleClearAll() {
    if (!onClearComments || comments.length === 0 || clearing) {
      return;
    }

    setClearing(true);
    try {
      await onClearComments();
    } finally {
      setClearing(false);
    }
  }

  return (
    <aside aria-label="Review comments panel" className="pane comment-panel">
      <header className="pane-header">
        <span className="comment-panel-title">Comments</span>
        <div className="comment-panel-header-actions">
          <button
            className="comment-copy-button"
            disabled={unresolvedCount === 0}
            onClick={() => void handleCopy()}
            title="Copy all unresolved comments as Markdown prompt"
            type="button"
          >
            {copied ? <Check size={13} strokeWidth={2} /> : <Copy size={13} strokeWidth={1.8} />}
            <span>{copied ? "Copied" : "Copy Prompt"}</span>
          </button>
          {onClearComments ? (
            <button
              aria-label="Clear all comments"
              className="ghost-button ghost-button-icon ghost-button-plain comment-clear-button"
              disabled={comments.length === 0 || clearing}
              onClick={() => void handleClearAll()}
              title="Clear all comments"
              type="button"
            >
              <Trash2 size={14} strokeWidth={1.8} />
            </button>
          ) : null}
          <button
            aria-label="Close comments panel"
            className="ghost-button ghost-button-icon ghost-button-plain"
            onClick={onClose}
            title="Close comments panel"
            type="button"
          >
            <X size={14} strokeWidth={1.8} />
          </button>
        </div>
      </header>

      <div className="comment-panel-toolbar">
        <div className="comment-filter-group" role="group" aria-label="Comment scope filter">
          <button
            className={`comment-filter-tab${effectiveScopeFilter === "all" ? " comment-filter-tab-active" : ""}`}
            onClick={() => setScopeFilter("all")}
            type="button"
          >
            {allCount > 0 ? `All (${allCount})` : "All"}
          </button>
          <button
            className={`comment-filter-tab${effectiveScopeFilter === "current" ? " comment-filter-tab-active" : ""}`}
            disabled={!selectedFilePath}
            onClick={() => setScopeFilter("current")}
            type="button"
          >
            {currentFileCount > 0 ? `Current file (${currentFileCount})` : "Current file"}
          </button>
        </div>
        <div className="comment-filter-group" role="group" aria-label="Comment status filter">
          <button
            className={`comment-filter-tab${statusFilter === "unresolved" ? " comment-filter-tab-active" : ""}`}
            onClick={() => setStatusFilter("unresolved")}
            type="button"
          >
            Open
          </button>
          <button
            className={`comment-filter-tab${statusFilter === "all" ? " comment-filter-tab-active" : ""}`}
            onClick={() => setStatusFilter("all")}
            type="button"
          >
            All
          </button>
        </div>
      </div>

      <div className="comment-panel-quick-add">
        <button
          className="comment-quick-button"
          onClick={() => {
            setComposerScope(composerScope === "review" ? null : "review");
            setComposerBody("");
          }}
          type="button"
        >
          <Plus size={12} strokeWidth={2} />
          <span>Overall review</span>
        </button>
        <button
          className="comment-quick-button"
          disabled={!selectedFilePath}
          onClick={() => {
            setComposerScope(composerScope === "file" ? null : "file");
            setComposerBody("");
          }}
          type="button"
        >
          <Plus size={12} strokeWidth={2} />
          <span>File comment</span>
        </button>
      </div>

      {composerScope ? (
        <div className="comment-composer">
          <div className="comment-composer-label">
            {composerScope === "review"
              ? "Overall review comment"
              : `File comment · ${selectedFilePath}`}
          </div>
          <textarea
            aria-label="New comment text"
            className="comment-textarea"
            onChange={(event) => setComposerBody(event.target.value)}
            onKeyDown={(event) => {
              if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
                event.preventDefault();
                void handleSubmitComposer();
              } else if (event.key === "Escape") {
                setComposerScope(null);
              }
            }}
            placeholder="Write review feedback... (Ctrl+Enter to submit)"
            ref={composerInputRef}
            rows={3}
            value={composerBody}
          />
          <div className="comment-composer-actions">
            <button
              className="comment-secondary-button"
              onClick={() => setComposerScope(null)}
              type="button"
            >
              Cancel
            </button>
            <button
              className="comment-primary-button"
              disabled={!composerBody.trim() || submitting}
              onClick={() => void handleSubmitComposer()}
              type="button"
            >
              Add comment
            </button>
          </div>
        </div>
      ) : null}

      {fallbackPrompt ? (
        <div className="comment-fallback-prompt">
          <div className="comment-fallback-header">
            <span>Clipboard unavailable — copy manually:</span>
            <button
              aria-label="Dismiss manual prompt copy"
              className="ghost-button ghost-button-icon ghost-button-plain"
              onClick={() => setFallbackPrompt(null)}
              type="button"
            >
              <X size={12} />
            </button>
          </div>
          <textarea
            aria-label="Generated review prompt"
            className="comment-textarea"
            readOnly
            rows={5}
            value={fallbackPrompt}
          />
        </div>
      ) : null}

      <div className="pane-body comment-list-body">
        {visibleComments.length === 0 ? (
          <div className="comment-empty-state">
            {comments.length === 0
              ? "No comments yet. Hover a line number in the right editor to add an inline comment, or add a file/overall comment above."
              : "No comments match the current filter."}
          </div>
        ) : (
          <div className="comment-list">
            {visibleComments.map((comment) => {
              const isCurrentFile = Boolean(selectedFilePath) && comment.path === selectedFilePath;
              const resolvedLoc = isCurrentFile
                ? resolveCommentLocation(comment, currentFileContent)
                : {
                    startLine: comment.startLine,
                    endLine: comment.endLine,
                    relocated: false,
                    outdated: false,
                  };
              const isEditing = editingId === comment.id;
              const isFocused = focusedCommentId === comment.id;
              const typeLabel = getCommentTypeLabel(
                comment,
                resolvedLoc.startLine,
                resolvedLoc.endLine,
              );
              const fullLocationTitle = comment.path ? `${typeLabel} · ${comment.path}` : typeLabel;
              const pathParts = comment.path ? splitFilePath(comment.path) : null;

              return (
                <article
                  className={`comment-card${comment.resolved ? " comment-card-resolved" : ""}${isFocused ? " comment-card-focused" : ""}`}
                  key={comment.id}
                >
                  <div className="comment-card-header">
                    <button
                      aria-label={fullLocationTitle}
                      className="comment-card-location"
                      disabled={comment.scope === "review"}
                      onClick={() => onJumpToComment(comment, resolvedLoc.startLine)}
                      title={fullLocationTitle}
                      type="button"
                    >
                      <span className="comment-card-top-row">
                        <span className="comment-card-title-group">
                          <span className={`comment-type-tag comment-type-tag-${comment.scope}`}>
                            {typeLabel}
                          </span>
                          {pathParts ? (
                            <span className="comment-card-filename">{pathParts.fileName}</span>
                          ) : null}
                        </span>
                        <span className="comment-card-badges">
                          {resolvedLoc.relocated ? (
                            <span className="comment-badge comment-badge-moved" title="Line moved after edits">
                              moved
                            </span>
                          ) : null}
                          {resolvedLoc.outdated ? (
                            <span className="comment-badge comment-badge-outdated" title="Original code lines changed">
                              outdated
                            </span>
                          ) : null}
                          {comment.resolved ? (
                            <span className="comment-badge comment-badge-resolved">resolved</span>
                          ) : null}
                        </span>
                      </span>
                      {pathParts?.dir ? (
                        <span className="comment-card-dir">{pathParts.dir}</span>
                      ) : null}
                    </button>
                  </div>

                  {comment.anchor ? (
                    <pre className="comment-card-anchor">{previewAnchor(comment.anchor)}</pre>
                  ) : null}

                  {isEditing ? (
                    <div className="comment-edit-box">
                      <textarea
                        aria-label="Edit comment text"
                        className="comment-textarea"
                        onChange={(event) => setEditingBody(event.target.value)}
                        onKeyDown={(event) => {
                          if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
                            event.preventDefault();
                            void handleSaveEdit(comment.id);
                          } else if (event.key === "Escape") {
                            setEditingId(null);
                          }
                        }}
                        ref={editInputRef}
                        rows={3}
                        value={editingBody}
                      />
                      <div className="comment-composer-actions">
                        <button
                          className="comment-secondary-button"
                          onClick={() => setEditingId(null)}
                          type="button"
                        >
                          Cancel
                        </button>
                        <button
                          className="comment-primary-button"
                          disabled={!editingBody.trim() || submitting}
                          onClick={() => void handleSaveEdit(comment.id)}
                          type="button"
                        >
                          Save
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="comment-card-body">{comment.body}</div>
                  )}

                  <div className="comment-card-actions">
                    <button
                      className="comment-action-button"
                      onClick={() => void onToggleResolved(comment)}
                      title={comment.resolved ? "Reopen comment" : "Mark as resolved"}
                      type="button"
                    >
                      {comment.resolved ? (
                        <>
                          <RotateCcw size={12} strokeWidth={1.8} />
                          <span>Reopen</span>
                        </>
                      ) : (
                        <>
                          <CheckCircle2 size={12} strokeWidth={1.8} />
                          <span>Resolve</span>
                        </>
                      )}
                    </button>
                    {!isEditing ? (
                      <button
                        className="comment-action-button"
                        onClick={() => {
                          setEditingId(comment.id);
                          setEditingBody(comment.body);
                        }}
                        title="Edit comment"
                        type="button"
                      >
                        <Pencil size={12} strokeWidth={1.8} />
                        <span>Edit</span>
                      </button>
                    ) : null}
                    <button
                      className="comment-action-button comment-action-button-danger"
                      onClick={() => void onDeleteComment(comment.id)}
                      title="Delete comment"
                      type="button"
                    >
                      <Trash2 size={12} strokeWidth={1.8} />
                      <span>Delete</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </aside>
  );
}
