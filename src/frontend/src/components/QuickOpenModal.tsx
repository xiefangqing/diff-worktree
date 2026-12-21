import { useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { File, Search, X } from "lucide-react";

const MAX_VISIBLE_RESULTS = 50;

interface QuickOpenModalProps {
  changedPaths?: Set<string>;
  error?: string;
  files: string[];
  loading: boolean;
  open: boolean;
  onClose: () => void;
  onSelectFile: (filePath: string) => void;
}

interface MatchedFile {
  path: string;
  name: string;
  directory: string;
  score: number;
}

function splitFilePath(filePath: string) {
  const slashIndex = filePath.lastIndexOf("/");
  if (slashIndex === -1) {
    return { name: filePath, directory: "" };
  }

  return {
    name: filePath.slice(slashIndex + 1),
    directory: filePath.slice(0, slashIndex),
  };
}

function filterAndRankFiles(files: string[], query: string): { items: MatchedFile[]; total: number } {
  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) {
    const items = files.slice(0, MAX_VISIBLE_RESULTS).map((filePath) => ({
      path: filePath,
      ...splitFilePath(filePath),
      score: 0,
    }));
    return { items, total: files.length };
  }

  const tokens = normalizedQuery.split(/\s+/).filter(Boolean);
  const matched: MatchedFile[] = [];

  for (const filePath of files) {
    const lowerPath = filePath.toLowerCase();
    if (!tokens.every((token) => lowerPath.includes(token))) {
      continue;
    }

    const { name, directory } = splitFilePath(filePath);
    const lowerName = name.toLowerCase();

    let score = 2;
    if (lowerName.startsWith(normalizedQuery) || lowerName.startsWith(tokens[0])) {
      score = 0;
    } else if (tokens.every((token) => lowerName.includes(token))) {
      score = 1;
    }

    matched.push({ path: filePath, name, directory, score });
  }

  matched.sort((left, right) => {
    if (left.score !== right.score) {
      return left.score - right.score;
    }

    if (left.path.length !== right.path.length) {
      return left.path.length - right.path.length;
    }

    return left.path.localeCompare(right.path);
  });

  return {
    items: matched.slice(0, MAX_VISIBLE_RESULTS),
    total: matched.length,
  };
}

export function QuickOpenModal({
  changedPaths,
  error,
  files,
  loading,
  open,
  onClose,
  onSelectFile,
}: QuickOpenModalProps) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const { items, total } = useMemo(() => filterAndRankFiles(files, query), [files, query]);

  useEffect(() => {
    if (!open) {
      return;
    }

    setQuery("");
    setActiveIndex(0);
    inputRef.current?.focus();
  }, [open]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, files]);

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
    return () => {
      window.removeEventListener("keydown", handleWindowKeyDown);
    };
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  function renderResults() {
    if (loading) {
      return <div className="quick-open-empty">正在加载仓库文件列表...</div>;
    }

    if (error) {
      return <div className="quick-open-empty quick-open-error">{error}</div>;
    }

    if (items.length === 0) {
      return <div className="quick-open-empty">没有匹配的仓库文件</div>;
    }

    return items.map((item, index) => {
      const active = index === activeIndex;
      const isChanged = changedPaths?.has(item.path) ?? false;

      return (
        <button
          aria-selected={active}
          className={`quick-open-item${active ? " quick-open-item-active" : ""}`}
          key={item.path}
          onClick={() => onSelectFile(item.path)}
          onMouseEnter={() => setActiveIndex(index)}
          ref={(element) => {
            itemRefs.current[index] = element;
          }}
          role="option"
          title={item.path}
          type="button"
        >
          <File aria-hidden="true" className="quick-open-item-icon" size={14} strokeWidth={1.8} />
          <span className="quick-open-item-main">
            <span className="quick-open-item-name">{item.name}</span>
            {item.directory ? (
              <span className="quick-open-item-dir">{item.directory}</span>
            ) : null}
          </span>
          {isChanged ? <span className="quick-open-item-badge">changed</span> : null}
        </button>
      );
    });
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (items.length === 0) {
      return;
    }

    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((current) => (current + 1) % items.length);
      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((current) => (current - 1 + items.length) % items.length);
      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      const target = items[activeIndex];
      if (target) {
        onSelectFile(target.path);
      }
    }
  }

  return (
    <div
      className="quick-open-overlay"
      onClick={onClose}
      role="presentation"
    >
      <div
        aria-label="打开仓库文件"
        className="quick-open-modal"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
      >
        <div className="quick-open-searchbar">
          <Search aria-hidden="true" className="quick-open-search-icon" size={14} strokeWidth={1.8} />
          <input
            aria-label="搜索仓库文件"
            autoComplete="off"
            className="quick-open-input"
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="输入文件名或路径关键字，按 Enter 打开..."
            ref={inputRef}
            spellCheck={false}
            type="text"
            value={query}
          />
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
        <div className="quick-open-results" role="listbox">
          {renderResults()}
        </div>
        <div className="quick-open-footer">
          <span className="quick-open-hint">
            {total > MAX_VISIBLE_RESULTS
              ? `显示前 ${MAX_VISIBLE_RESULTS} / 共 ${total} 个文件`
              : `共 ${total} 个文件`}
          </span>
          <span className="quick-open-hint">↑↓ 选择 · Enter 打开 · Esc 关闭</span>
        </div>
      </div>
    </div>
  );
}
