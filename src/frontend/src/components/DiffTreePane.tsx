import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, MouseEvent, MutableRefObject } from "react";
import { ChevronRight, File, FolderOpen, PanelLeftOpen, RefreshCw, Search, Settings2, X } from "lucide-react";

import type { DiffTreeNode } from "../types";
import { formatPatternText, matchesHighlightPattern, parsePatternText } from "../utils/highlightPatterns";

interface DiffTreePaneProps {
  branchPaneOpen?: boolean;
  defaultHighlightFilePatterns?: string[];
  highlightFilePatterns?: string[];
  highlightFilesEnabled?: boolean;
  nodes: DiffTreeNode[];
  loading: boolean;
  refreshDisabled?: boolean;
  refreshing?: boolean;
  repoRoot?: string;
  selectedPath?: string;
  selectedFilePath?: string;
  selectedBranch?: string;
  unresolvedCommentCounts?: Record<string, number>;
  onCopyAbsolutePath?: (filePath: string) => void;
  onHighlightFilePatternsChange?: (patterns: string[]) => void;
  onHighlightFilesEnabledChange?: (highlight: boolean) => void;
  onOpenQuickOpen?: () => void;
  onOpenRepo?: () => void;
  onRefresh?: () => void;
  onSelectFile: (filePath: string) => void;
  onSelectItem?: (node: DiffTreeNode) => void;
  onToggleBranchPane?: () => void;
  onUseRemote?: (filePath: string) => void;
  onToggleReview?: (node: DiffTreeNode, reviewed: boolean) => void;
}

interface VisibleTreeNode {
  node: DiffTreeNode;
  depth: number;
  displayName: string;
  parentPath?: string;
}

interface ContextMenuState {
  x: number;
  y: number;
  node: DiffTreeNode;
}

function TreeEmptyState({ branchName }: { branchName?: string }) {
  return (
    <div className="empty-state-shell empty-state-shell-centered">
      <div className="empty-state-card empty-state-card-subtle">
        <h3 className="empty-state-title">No file changes to review</h3>
        <p className="empty-state-description">
          {branchName
            ? `The workspace currently matches ${branchName}. Switch branches or make edits to inspect a new diff.`
            : "The workspace currently matches the selected baseline. Switch branches or make edits to inspect a new diff."}
        </p>
      </div>
    </div>
  );
}

function statusLabel(node: DiffTreeNode) {
  switch (node.changeType) {
    case "added":
      return "A";
    case "modified":
      return "M";
    case "deleted":
      return "D";
    case "renamed":
      return "R";
    default:
      return "";
  }
}

function itemAriaLabel(node: DiffTreeNode) {
  if (node.type === "directory") {
    return node.name;
  }

  if (node.changeType === "renamed" && node.oldPath) {
    return `${node.name} (renamed from ${node.oldPath})`;
  }

  return node.name;
}

function compactDirectoryNode(
  node: DiffTreeNode,
  collapsedPaths: Set<string>,
): { node: DiffTreeNode; displayName: string } {
  const segments = [node.name];
  let current = node;

  while (current.type === "directory" && !collapsedPaths.has(current.path)) {
    const children = current.children ?? [];
    if (children.length !== 1) {
      break;
    }

    const [onlyChild] = children;
    if (onlyChild.type !== "directory") {
      break;
    }

    current = onlyChild;
    segments.push(current.name);
  }

  return {
    node: current,
    displayName: segments.join("/"),
  };
}

function rowStyle(depth: number): CSSProperties {
  return {
    "--tree-depth": depth,
  } as CSSProperties;
}

function collectDirectoryPaths(nodes: DiffTreeNode[]): string[] {
  const paths: string[] = [];

  for (const node of nodes) {
    if (node.type !== "directory") {
      continue;
    }

    paths.push(node.path, ...collectDirectoryPaths(node.children ?? []));
  }

  return paths;
}

function collectReviewableFiles(nodes: DiffTreeNode[], acc: DiffTreeNode[] = []): DiffTreeNode[] {
  for (const node of nodes) {
    if (node.type === "file") {
      if (node.reviewHash) {
        acc.push(node);
      }
    } else {
      collectReviewableFiles(node.children ?? [], acc);
    }
  }

  return acc;
}

function flattenVisibleNodes(
  nodes: DiffTreeNode[],
  collapsedPaths: Set<string>,
  depth = 0,
  parentPath?: string,
): VisibleTreeNode[] {
  const visibleNodes: VisibleTreeNode[] = [];

  for (const node of nodes) {
    const visibleNode =
      node.type === "directory"
        ? compactDirectoryNode(node, collapsedPaths)
        : { node, displayName: node.name };
    visibleNodes.push({ ...visibleNode, depth, parentPath });

    if (visibleNode.node.type === "directory" && !collapsedPaths.has(visibleNode.node.path)) {
      visibleNodes.push(
        ...flattenVisibleNodes(
          visibleNode.node.children ?? [],
          collapsedPaths,
          depth + 1,
          visibleNode.node.path,
        ),
      );
    }
  }

  return visibleNodes;
}

function focusItem(
  refs: MutableRefObject<Map<string, HTMLElement>>,
  path: string | undefined,
) {
  if (!path) {
    return;
  }

  const element = refs.current.get(path);
  if (element) {
    element.focus();
  }
}

export function DiffTreePane({
  branchPaneOpen = false,
  defaultHighlightFilePatterns = [],
  highlightFilePatterns = [],
  highlightFilesEnabled = false,
  nodes,
  loading,
  refreshDisabled = false,
  refreshing = false,
  repoRoot,
  selectedPath,
  selectedFilePath,
  selectedBranch,
  unresolvedCommentCounts = {},
  onCopyAbsolutePath,
  onHighlightFilePatternsChange,
  onHighlightFilesEnabledChange,
  onOpenQuickOpen,
  onOpenRepo,
  onRefresh,
  onSelectFile,
  onSelectItem,
  onToggleBranchPane,
  onUseRemote,
  onToggleReview,
}: DiffTreePaneProps) {
  const [collapsedPaths, setCollapsedPaths] = useState<Set<string>>(new Set());
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [highlightSettingsOpen, setHighlightSettingsOpen] = useState(false);
  const [patternText, setPatternText] = useState(() => formatPatternText(highlightFilePatterns));
  // Keyed by reviewHash so an optimistic toggle survives tree reloads, yet
  // stops applying once a file's content (and thus its hash) changes.
  const [reviewOverrides, setReviewOverrides] = useState<Map<string, boolean>>(new Map());
  const itemRefs = useRef(new Map<string, HTMLElement>());
  const contextMenuRef = useRef<HTMLDivElement | null>(null);
  const activePath = selectedPath ?? selectedFilePath;
  const visibleNodes = flattenVisibleNodes(nodes, collapsedPaths);
  const reviewableFiles = collectReviewableFiles(nodes);

  useEffect(() => {
    // Only resync from props on external changes (e.g. reset). Avoid reformatting
    // the textarea while the user is mid-edit, which would strip a just-typed
    // trailing comma before they can type the next pattern.
    setPatternText((current) => {
      const currentPatterns = parsePatternText(current);
      const sameAsProps =
        currentPatterns.length === highlightFilePatterns.length &&
        currentPatterns.every((pattern, index) => pattern === highlightFilePatterns[index]);
      return sameAsProps ? current : formatPatternText(highlightFilePatterns);
    });
  }, [highlightFilePatterns]);

  function isReviewed(node: DiffTreeNode) {
    if (!node.reviewHash) {
      return false;
    }

    const override = reviewOverrides.get(node.reviewHash);
    return override ?? Boolean(node.reviewed);
  }

  const reviewedCount = reviewableFiles.reduce((total, node) => total + (isReviewed(node) ? 1 : 0), 0);

  function handleToggleReview(node: DiffTreeNode) {
    if (!node.reviewHash) {
      return;
    }

    const next = !isReviewed(node);
    setReviewOverrides((current) => new Map(current).set(node.reviewHash as string, next));
    onToggleReview?.(node, next);
  }

  useEffect(() => {
    const validPaths = new Set(collectDirectoryPaths(nodes));
    setCollapsedPaths((current) => new Set([...current].filter((path) => validPaths.has(path))));
  }, [nodes]);

  useEffect(() => {
    focusItem(itemRefs, activePath);
  }, [activePath]);

  useEffect(() => {
    if (!contextMenu) {
      return;
    }

    const close = () => setContextMenu(null);
    window.addEventListener("click", close);
    window.addEventListener("contextmenu", close);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("contextmenu", close);
    };
  }, [contextMenu]);

  // The menu anchors at the cursor and grows downward; near the viewport's
  // bottom/right edge that pushes it off-screen, so flip it above/left of the
  // cursor once its real size is known.
  useLayoutEffect(() => {
    if (!contextMenu) {
      return;
    }

    const menu = contextMenuRef.current;
    if (!menu) {
      return;
    }

    const rect = menu.getBoundingClientRect();
    const overflowY = Math.max(0, rect.bottom - window.innerHeight);
    const overflowX = Math.max(0, rect.right - window.innerWidth);
    if (overflowY === 0 && overflowX === 0) {
      return;
    }

    setContextMenu({
      ...contextMenu,
      y: overflowY > 0 ? contextMenu.y - rect.height : contextMenu.y,
      x: overflowX > 0 ? contextMenu.x - rect.width : contextMenu.x,
    });
  }, [contextMenu]);

  function handleSelect(node: DiffTreeNode) {
    if (onSelectItem) {
      onSelectItem(node);
      return;
    }

    if (node.type === "file") {
      onSelectFile(node.path);
    }
  }

  function toggleDirectory(path: string) {
    setCollapsedPaths((current) => {
      const next = new Set(current);
      if (next.has(path)) {
        next.delete(path);
      } else {
        next.add(path);
      }
      return next;
    });
  }

  function handleContextMenu(event: MouseEvent<HTMLElement>, node: DiffTreeNode) {
    event.preventDefault();
    // Keep the window-level "contextmenu" closer from shutting the menu we are opening.
    event.stopPropagation();
    setContextMenu({ x: event.clientX, y: event.clientY, node });
  }

  function handleEntryClick(node: DiffTreeNode) {
    if (window.getSelection()?.toString()) {
      return;
    }

    handleSelect(node);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLElement>, item: VisibleTreeNode) {
    const currentIndex = visibleNodes.findIndex((entry) => entry.node.path === item.node.path);
    if (currentIndex === -1) {
      return;
    }

    if (event.key === "ArrowDown") {
      event.preventDefault();
      const nextItem = visibleNodes[currentIndex + 1];
      if (nextItem) {
        handleSelect(nextItem.node);
      }
      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      const previousItem = visibleNodes[currentIndex - 1];
      if (previousItem) {
        handleSelect(previousItem.node);
      }
      return;
    }

    if (item.node.type !== "directory") {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        handleSelect(item.node);
      }
      return;
    }

    if (event.key === "ArrowRight") {
      event.preventDefault();
      if (collapsedPaths.has(item.node.path)) {
        toggleDirectory(item.node.path);
      }
      return;
    }

    if (event.key === "ArrowLeft") {
      event.preventDefault();
      if (!collapsedPaths.has(item.node.path)) {
        toggleDirectory(item.node.path);
        return;
      }

      if (item.parentPath) {
        const parent = visibleNodes.find((entry) => entry.node.path === item.parentPath);
        if (parent) {
          handleSelect(parent.node);
        }
      }
      return;
    }

    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      toggleDirectory(item.node.path);
    }
  }

  return (
    <section className="pane">
      <header className="pane-header">
        <div className="pane-header-left">
          {onToggleBranchPane && !branchPaneOpen ? (
            <button
              aria-expanded={false}
              aria-label="Show target branches"
              className="ghost-button ghost-button-icon ghost-button-plain pane-header-icon-button"
              onClick={onToggleBranchPane}
              title="Show target branches"
              type="button"
            >
              <PanelLeftOpen aria-hidden="true" size={14} strokeWidth={1.8} />
            </button>
          ) : null}
          {onRefresh ? (
            <button
              aria-label={refreshing ? "Refreshing" : "Refresh"}
              className={`ghost-button ghost-button-icon ghost-button-plain pane-header-icon-button${refreshing ? " ghost-button-spinning" : ""}`}
              disabled={refreshDisabled || refreshing}
              onClick={onRefresh}
              title={refreshing ? "Refreshing" : "Refresh"}
              type="button"
            >
              <RefreshCw aria-hidden="true" size={14} strokeWidth={1.8} />
            </button>
          ) : null}
          {onOpenQuickOpen ? (
            <button
              aria-label="Open any file"
              className="ghost-button ghost-button-icon ghost-button-plain pane-header-icon-button"
              onClick={onOpenQuickOpen}
              title="Open any file (Ctrl+P)"
              type="button"
            >
              <Search aria-hidden="true" size={14} strokeWidth={1.8} />
            </button>
          ) : null}
          {onOpenRepo ? (
            <button
              aria-label="Open Git repository"
              className="ghost-button ghost-button-icon ghost-button-plain pane-header-icon-button"
              onClick={onOpenRepo}
              title="Open Git repository (Ctrl+O)"
              type="button"
            >
              <FolderOpen aria-hidden="true" size={14} strokeWidth={1.8} />
            </button>
          ) : null}
        </div>
        {reviewableFiles.length > 0 ? (
          <span className="pane-meta tree-review-progress">
            {reviewedCount}/{reviewableFiles.length} reviewed
          </span>
        ) : null}
      </header>
      <div className={`pane-body${!loading && nodes.length === 0 ? " pane-body-empty" : ""}`}>
        {loading ? <div className="empty-state">Loading diff tree...</div> : null}
        {!loading && nodes.length === 0 ? <TreeEmptyState branchName={selectedBranch} /> : null}
        {!loading && nodes.length > 0 ? (
          <div className="tree-list">
            {visibleNodes.map((item) => {
              const selected = activePath === item.node.path;
              const isDirectory = item.node.type === "directory";
              const expanded = isDirectory && !collapsedPaths.has(item.node.path);
              const canReview = !isDirectory && Boolean(item.node.reviewHash);
              const reviewed = canReview && isReviewed(item.node);
              const highlightFile =
                highlightFilesEnabled &&
                !isDirectory &&
                matchesHighlightPattern(item.node.path, highlightFilePatterns, { repoRoot });

              return (
                <div
                  className={`tree-row${selected ? " tree-row-selected" : ""}${reviewed ? " tree-row-reviewed" : ""}`}
                  data-depth={item.depth}
                  key={item.node.path}
                  onClick={() => handleEntryClick(item.node)}
                  onContextMenu={(event) => handleContextMenu(event, item.node)}
                  onDoubleClick={isDirectory ? () => toggleDirectory(item.node.path) : undefined}
                  onMouseDown={
                    isDirectory
                      ? (event) => {
                          if (event.detail > 1) {
                            event.preventDefault();
                          }
                        }
                      : undefined
                  }
                  style={rowStyle(item.depth)}
                >
                  {isDirectory ? (
                    <button
                      aria-label={expanded ? `Collapse ${item.displayName}` : `Expand ${item.displayName}`}
                      className="tree-toggle"
                      onClick={(event) => {
                        event.stopPropagation();
                        toggleDirectory(item.node.path);
                      }}
                      onDoubleClick={(event) => event.stopPropagation()}
                      type="button"
                    >
                      <ChevronRight className={`tree-directory-chevron${expanded ? " tree-directory-chevron-open" : ""}`} size={14} strokeWidth={1.8} />
                    </button>
                  ) : canReview ? (
                    <input
                      aria-label={`Mark ${item.node.name} as reviewed`}
                      checked={reviewed}
                      className="tree-review-checkbox"
                      onChange={() => handleToggleReview(item.node)}
                      onClick={(event) => event.stopPropagation()}
                      type="checkbox"
                    />
                  ) : (
                    <span aria-hidden="true" className="tree-toggle-spacer" />
                  )}
                  <div
                    aria-expanded={isDirectory ? expanded : undefined}
                    aria-label={isDirectory ? item.displayName : itemAriaLabel(item.node)}
                    className={`tree-entry${isDirectory ? " tree-entry-directory" : " tree-entry-file"}${selected ? " tree-entry-selected" : ""}`}
                    onKeyDown={(event) => handleKeyDown(event, item)}
                    ref={(element) => {
                      if (element) {
                        itemRefs.current.set(item.node.path, element);
                      } else {
                        itemRefs.current.delete(item.node.path);
                      }
                    }}
                    role="button"
                    tabIndex={0}
                    title={isDirectory ? item.displayName : item.node.path}
                  >
                    <span className={`tree-entry-main${isDirectory ? " tree-entry-main-directory" : ""}`}>
                      {!isDirectory ? (
                        <span aria-hidden="true" className="tree-entry-icon">
                          <File className="tree-file-icon" size={14} strokeWidth={1.8} />
                        </span>
                      ) : null}
                      <span className={isDirectory ? "tree-directory-label" : "tree-file-content"}>
                        <span className={`tree-file-label${highlightFile ? " tree-file-label-highlight" : ""}`}>
                          {isDirectory ? item.displayName : item.node.name}
                        </span>
                      </span>
                    </span>
                  </div>
                  {!isDirectory ? (
                    <span className="tree-file-trailing">
                      {(unresolvedCommentCounts[item.node.path] ?? 0) > 0 ? (
                        <span
                          aria-label={`${unresolvedCommentCounts[item.node.path]} unresolved comments`}
                          className="tree-file-comment-count"
                          title={`${unresolvedCommentCounts[item.node.path]} unresolved comments`}
                        >
                          {unresolvedCommentCounts[item.node.path]}
                        </span>
                      ) : null}
                      <span aria-hidden="true" className={`tree-file-status tree-file-status-${item.node.changeType}`}>
                        {statusLabel(item.node)}
                      </span>
                    </span>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : null}
      </div>
      {onHighlightFilesEnabledChange ? (
        <div className="pane-footer-toggle">
          <label className="pane-footer-toggle-main">
            <input
              checked={highlightFilesEnabled}
              onChange={(event) => onHighlightFilesEnabledChange(event.target.checked)}
              type="checkbox"
            />
            <span>高亮文件</span>
          </label>
          {onHighlightFilePatternsChange ? (
            <button
              aria-expanded={highlightSettingsOpen}
              aria-label="配置高亮规则"
              className="ghost-button ghost-button-icon ghost-button-plain pane-footer-settings-button"
              onClick={(event) => {
                event.preventDefault();
                setHighlightSettingsOpen((current) => !current);
              }}
              title="配置高亮规则"
              type="button"
            >
              <Settings2 aria-hidden="true" size={14} strokeWidth={1.8} />
            </button>
          ) : null}
        </div>
      ) : null}
      {highlightSettingsOpen && onHighlightFilePatternsChange ? (
        <div
          className="highlight-settings-overlay"
          onClick={() => setHighlightSettingsOpen(false)}
          role="presentation"
        >
          <div
            aria-label="高亮规则设置"
            className="highlight-settings-modal"
            onClick={(event) => event.stopPropagation()}
            role="dialog"
          >
            <div className="highlight-settings-titlebar">
              <span className="highlight-settings-title">
                <Settings2 aria-hidden="true" size={14} strokeWidth={1.8} />
                高亮规则
              </span>
              <button
                aria-label="关闭"
                className="ghost-button ghost-button-icon ghost-button-plain highlight-settings-close"
                onClick={() => setHighlightSettingsOpen(false)}
                title="关闭"
                type="button"
              >
                <X aria-hidden="true" size={16} strokeWidth={1.8} />
              </button>
            </div>
            <div className="highlight-settings-body">
              <textarea
                aria-label="高亮规则"
                className="highlight-settings-input"
                onBlur={() => setPatternText(formatPatternText(highlightFilePatterns))}
                onChange={(event) => {
                  const nextText = event.target.value;
                  setPatternText(nextText);
                  onHighlightFilePatternsChange(parsePatternText(nextText));
                }}
                placeholder="CLAUDE.md, AGENTS.md, docs/"
                value={patternText}
              />
              <div className="highlight-settings-footer">
                <span className="highlight-settings-hint">逗号分隔多个 glob 规则或目录路径</span>
                <button
                  className="highlight-settings-reset"
                  onClick={() => onHighlightFilePatternsChange(defaultHighlightFilePatterns)}
                  type="button"
                >
                  恢复默认
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
      {contextMenu ? (
        <div
          ref={contextMenuRef}
          className="context-menu"
          style={{ position: "fixed", left: contextMenu.x, top: contextMenu.y }}
        >
          {onCopyAbsolutePath ? (
            <button
              className="context-menu-item"
              onClick={() => {
                onCopyAbsolutePath(contextMenu.node.path);
                setContextMenu(null);
              }}
              type="button"
            >
              Copy absolute path
            </button>
          ) : null}
          {contextMenu.node.type === "file" && onUseRemote ? (
            <button
              className="context-menu-item"
              onClick={() => {
                onUseRemote(contextMenu.node.path);
                setContextMenu(null);
              }}
              type="button"
            >
              Use Remote
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
