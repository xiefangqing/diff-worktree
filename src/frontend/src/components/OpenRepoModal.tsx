import { useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { Folder, FolderGit2, FolderOpen, Loader2, X } from "lucide-react";

import type { DirectoryEntry, DirectoryListPayload, RecentRepoEntry } from "../types";
import { formatDisplayPath } from "../utils/displayPath";

interface OpenRepoModalProps {
  currentRepoRoot?: string;
  error?: string;
  homeDir?: string;
  open: boolean;
  opening: boolean;
  picking: boolean;
  recentLoading: boolean;
  recentRepos: RecentRepoEntry[];
  onClose: () => void;
  onListDirectories: (rawPath: string) => Promise<DirectoryListPayload>;
  onOpenPath: (targetPath: string) => Promise<void> | void;
  onPickFolder: () => Promise<{ selectedPath?: string } | void> | void;
  onRemoveRecent: (targetPath: string) => Promise<void> | void;
}

const DIRECTORY_DEBOUNCE_MS = 120;

function isPathQuery(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) {
    return false;
  }

  return (
    trimmed.startsWith("/") ||
    trimmed.startsWith("\\") ||
    trimmed.startsWith("~") ||
    trimmed.startsWith("./") ||
    trimmed.startsWith("../") ||
    trimmed.startsWith(".\\") ||
    trimmed.startsWith("..\\") ||
    /^[a-zA-Z]:/.test(trimmed) ||
    trimmed.includes("/") ||
    trimmed.includes("\\")
  );
}

function appendPathSeparator(targetPath: string): string {
  if (targetPath.endsWith("/") || targetPath.endsWith("\\")) {
    return targetPath;
  }

  return targetPath.includes("\\") ? `${targetPath}\\` : `${targetPath}/`;
}

function isSameRepoPath(left?: string, right?: string): boolean {
  if (!left || !right) {
    return false;
  }

  const normalize = (value: string) => value.replace(/[\\/]+$/, "");
  const a = normalize(left);
  const b = normalize(right);
  if (a.includes("\\") || b.includes("\\")) {
    return a.toLowerCase() === b.toLowerCase();
  }

  return a === b;
}

export function OpenRepoModal({
  currentRepoRoot,
  error,
  homeDir,
  open,
  opening,
  picking,
  recentLoading,
  recentRepos,
  onClose,
  onListDirectories,
  onOpenPath,
  onPickFolder,
  onRemoveRecent,
}: OpenRepoModalProps) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [directoryResult, setDirectoryResult] = useState<DirectoryListPayload | null>(null);
  const [directoryLoading, setDirectoryLoading] = useState(false);
  const [directoryError, setDirectoryError] = useState<string>();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const itemRefs = useRef<Array<HTMLDivElement | null>>([]);
  const listDirectoriesRef = useRef(onListDirectories);
  listDirectoriesRef.current = onListDirectories;

  const inDirectoryMode = isPathQuery(query);

  const filteredRecent = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    if (!normalized) {
      return recentRepos;
    }

    const tokens = normalized.split(/\s+/).filter(Boolean);
    return recentRepos.filter((repo) => {
      const target = `${repo.name} ${repo.path}`.toLowerCase();
      return tokens.every((token) => target.includes(token));
    });
  }, [query, recentRepos]);

  const directoryEntries: DirectoryEntry[] = directoryResult?.entries ?? [];
  const itemCount = inDirectoryMode ? directoryEntries.length : filteredRecent.length;
  const busy = opening || picking;

  useEffect(() => {
    if (!open) {
      return;
    }

    setQuery("");
    setActiveIndex(0);
    setDirectoryResult(null);
    setDirectoryError(undefined);
    inputRef.current?.focus();
  }, [open]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, inDirectoryMode, recentRepos.length, directoryEntries.length]);

  useEffect(() => {
    if (!open || !inDirectoryMode) {
      setDirectoryResult(null);
      setDirectoryLoading(false);
      setDirectoryError(undefined);
      return;
    }

    let cancelled = false;
    setDirectoryResult(null);
    setDirectoryLoading(true);
    setDirectoryError(undefined);

    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const payload = await listDirectoriesRef.current(query);
          if (!cancelled) {
            setDirectoryResult(payload);
            setDirectoryError(undefined);
          }
        } catch (loadError) {
          if (!cancelled) {
            setDirectoryResult(null);
            setDirectoryError(
              loadError instanceof Error ? loadError.message : "Failed to list directories.",
            );
          }
        } finally {
          if (!cancelled) {
            setDirectoryLoading(false);
          }
        }
      })();
    }, DIRECTORY_DEBOUNCE_MS);

    let footerStatusText = `最近仓库 (${filteredRecent.length})`;
  if (inDirectoryMode) {
    footerStatusText = directoryResult?.baseDir
      ? `目录：${formatDisplayPath(directoryResult.baseDir, homeDir)}`
      : "目录补全";
  }

  return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, inDirectoryMode, query]);

  useEffect(() => {
    if (!open) {
      return;
    }

    const activeElement = itemRefs.current[activeIndex];
    if (activeElement && typeof activeElement.scrollIntoView === "function") {
      activeElement.scrollIntoView({ block: "nearest" });
    }
  }, [activeIndex, open]);

  useEffect(() => {
    if (!open) {
      return;
    }

    function handleWindowKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    }

    window.addEventListener("keydown", handleWindowKeyDown);
    let footerStatusText = `最近仓库 (${filteredRecent.length})`;
  if (inDirectoryMode) {
    footerStatusText = directoryResult?.baseDir
      ? `目录：${formatDisplayPath(directoryResult.baseDir, homeDir)}`
      : "目录补全";
  }

  return () => {
      window.removeEventListener("keydown", handleWindowKeyDown);
    };
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  function drillIntoDirectory(dirPath: string) {
    setQuery(appendPathSeparator(dirPath));
    inputRef.current?.focus();
  }

  async function handlePickClick() {
    if (busy) {
      return;
    }

    const result = await onPickFolder();
    if (result?.selectedPath) {
      drillIntoDirectory(result.selectedPath);
    }
  }

  function handleDirectoryActivate(entry: DirectoryEntry) {
    if (busy) {
      return;
    }

    if (entry.isGitRepo) {
      void onOpenPath(entry.path);
      return;
    }

    drillIntoDirectory(entry.path);
  }

  function handleRecentActivate(entry: RecentRepoEntry) {
    if (busy || !entry.exists) {
      return;
    }

    void onOpenPath(entry.path);
  }

  function handleInputKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      if (itemCount > 0) {
        event.preventDefault();
        setActiveIndex((current) => (current + 1) % itemCount);
      }
      return;
    }

    if (event.key === "ArrowUp") {
      if (itemCount > 0) {
        event.preventDefault();
        setActiveIndex((current) => (current - 1 + itemCount) % itemCount);
      }
      return;
    }

    if (event.key === "Tab" && inDirectoryMode && directoryEntries.length > 0) {
      event.preventDefault();
      const target = directoryEntries[activeIndex];
      if (target) {
        drillIntoDirectory(target.path);
      }
      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      if (busy) {
        return;
      }

      if (inDirectoryMode) {
        if (directoryLoading) {
          if (query.trim()) {
            void onOpenPath(query.trim());
          }
          return;
        }
        const target = directoryEntries[activeIndex];
        if (target) {
          handleDirectoryActivate(target);
          return;
        }
        if (query.trim()) {
          void onOpenPath(query.trim());
        }
        return;
      }

      const target = filteredRecent[activeIndex];
      if (target && target.exists) {
        handleRecentActivate(target);
        return;
      }

      if (query.trim()) {
        void onOpenPath(query.trim());
      }
    }
  }

  function renderBody() {
    if (inDirectoryMode) {
      if (directoryLoading) {
        return <div className="quick-open-empty">正在读取目录...</div>;
      }

      if (directoryError) {
        return <div className="quick-open-empty quick-open-error">{directoryError}</div>;
      }

      if (directoryEntries.length === 0) {
        return (
          <div className="quick-open-empty">
            没有匹配的子目录，直接按 Enter 可尝试打开当前路径
          </div>
        );
      }

      return directoryEntries.map((entry, index) => {
        const active = index === activeIndex;

        return (
          <div
            aria-selected={active}
            className={`quick-open-item open-repo-item${active ? " quick-open-item-active" : ""}`}
            key={entry.path}
            onClick={() => handleDirectoryActivate(entry)}
            onMouseEnter={() => setActiveIndex(index)}
            ref={(element) => {
              itemRefs.current[index] = element;
            }}
            role="option"
            title={entry.path}
          >
            {entry.isGitRepo ? (
              <FolderGit2 aria-hidden="true" className="open-repo-icon-git" size={14} strokeWidth={1.8} />
            ) : (
              <Folder aria-hidden="true" className="quick-open-item-icon" size={14} strokeWidth={1.8} />
            )}
            <span className="quick-open-item-main">
              <span className="quick-open-item-name">{entry.name}</span>
              <span className="quick-open-item-dir">
                {formatDisplayPath(entry.path, homeDir)}
              </span>
            </span>
            {entry.isGitRepo ? (
              <span className="open-repo-badge open-repo-badge-git">git</span>
            ) : (
              <button
                aria-label={`进入 ${entry.name}`}
                className="open-repo-drill-button"
                onClick={(event) => {
                  event.stopPropagation();
                  drillIntoDirectory(entry.path);
                }}
                tabIndex={-1}
                type="button"
              >
                展开
              </button>
            )}
          </div>
        );
      });
    }

    if (recentLoading) {
      return <div className="quick-open-empty">正在加载最近打开的仓库...</div>;
    }

    if (filteredRecent.length === 0) {
      return (
        <div className="quick-open-empty">
          {recentRepos.length === 0
            ? "暂无最近仓库，输入本地路径或点击右侧「浏览」选择目录"
            : "没有匹配的最近仓库，输入完整路径可切换新仓库"}
        </div>
      );
    }

    return filteredRecent.map((entry, index) => {
      const active = index === activeIndex;
      const isCurrent = isSameRepoPath(entry.path, currentRepoRoot);

      return (
        <div
          aria-disabled={!entry.exists}
          aria-selected={active}
          className={`quick-open-item open-repo-item${active ? " quick-open-item-active" : ""}${!entry.exists ? " open-repo-item-missing" : ""}`}
          key={entry.path}
          onClick={() => handleRecentActivate(entry)}
          onMouseEnter={() => setActiveIndex(index)}
          ref={(element) => {
            itemRefs.current[index] = element;
          }}
          role="option"
          title={entry.path}
        >
          <FolderGit2
            aria-hidden="true"
            className={entry.exists ? "open-repo-icon-git" : "quick-open-item-icon"}
            size={14}
            strokeWidth={1.8}
          />
          <span className="quick-open-item-main">
            <span className="quick-open-item-name">{entry.name}</span>
            <span className="quick-open-item-dir">
              {formatDisplayPath(entry.path, homeDir)}
            </span>
          </span>
          {isCurrent ? <span className="pill pill-current">current</span> : null}
          {!entry.exists ? <span className="open-repo-badge open-repo-badge-missing">missing</span> : null}
          <button
            aria-label={`移除最近仓库 ${entry.name}`}
            className="ghost-button ghost-button-icon ghost-button-plain open-repo-remove-button"
            onClick={(event) => {
              event.stopPropagation();
              void onRemoveRecent(entry.path);
            }}
            tabIndex={-1}
            title="从最近列表移除"
            type="button"
          >
            <X aria-hidden="true" size={12} strokeWidth={1.8} />
          </button>
        </div>
      );
    });
  }

  let footerStatusText = `最近仓库 (${filteredRecent.length})`;
  if (inDirectoryMode) {
    footerStatusText = directoryResult?.baseDir
      ? `目录：${formatDisplayPath(directoryResult.baseDir, homeDir)}`
      : "目录补全";
  }

  return (
    <div
      className="quick-open-overlay"
      onClick={onClose}
      role="presentation"
    >
      <div
        aria-label="打开 Git 仓库"
        className="quick-open-modal open-repo-modal"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
      >
        <div className="quick-open-searchbar">
          <FolderGit2 aria-hidden="true" className="quick-open-search-icon" size={14} strokeWidth={1.8} />
          <input
            aria-label="输入或搜索 Git 仓库路径"
            autoComplete="off"
            className="quick-open-input"
            disabled={opening}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={handleInputKeyDown}
            placeholder="搜索最近仓库，或粘贴/输入本地目录路径..."
            ref={inputRef}
            spellCheck={false}
            type="text"
            value={query}
          />
          <button
            aria-label="浏览本地文件夹"
            className="open-repo-browse-button"
            disabled={busy}
            onClick={() => void handlePickClick()}
            title="打开系统文件夹选择器"
            type="button"
          >
            {picking ? (
              <Loader2 aria-hidden="true" className="diff-preview-spinner" size={13} strokeWidth={1.8} />
            ) : (
              <FolderOpen aria-hidden="true" size={13} strokeWidth={1.8} />
            )}
            <span>{picking ? "选择中..." : "浏览..."}</span>
          </button>
          <button
            aria-label="关闭"
            className="ghost-button ghost-button-icon ghost-button-plain highlight-settings-close"
            onClick={onClose}
            title="关闭 (Esc)"
            type="button"
          >
            <X aria-hidden="true" size={15} strokeWidth={1.8} />
          </button>
        </div>
        {error ? <div className="open-repo-error-banner">{error}</div> : null}
        <div className="quick-open-results" role="listbox">
          {renderBody()}
        </div>
        <div className="quick-open-footer">
          <span className="quick-open-hint">{footerStatusText}</span>
          <span className="quick-open-hint">
            {inDirectoryMode
              ? "↑↓ 选择 · Tab 展开目录 · Enter 打开 · Esc 关闭"
              : "↑↓ 选择 · Enter 打开 · Esc 关闭"}
          </span>
        </div>
      </div>
    </div>
  );
}
