// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { App } from "./App";

const api = vi.hoisted(() => ({
  getRepoSummary: vi.fn(),
  getBranches: vi.fn(),
  getDiffTree: vi.fn(),
  getDiffFile: vi.fn(),
  getWorkspaceFiles: vi.fn(),
  getWorkspaceFile: vi.fn(),
  getComments: vi.fn(),
  createComment: vi.fn(),
  updateComment: vi.fn(),
  deleteComment: vi.fn(),
  clearComments: vi.fn(),
  getSummaries: vi.fn(),
  previewMarkdown: vi.fn(),
  refreshRepo: vi.fn(),
  saveWorkspaceFile: vi.fn(),
  setReviewState: vi.fn(),
  updateLocalBranch: vi.fn(),
  deleteLocalBranch: vi.fn(),
  useRemoteVersion: vi.fn(),
  getRecentRepos: vi.fn(),
  openRepo: vi.fn(),
  removeRecentRepo: vi.fn(),
  pickRepo: vi.fn(),
  listDirectories: vi.fn(),
  setActiveRepoRoot: vi.fn(),
}));

vi.mock("./api/client", () => api);

function makeLocalBranch(name: string, overrides: Record<string, unknown> = {}) {
  return {
    name,
    displayName: name,
    isCurrent: name === "main",
    ahead: 0,
    behind: 0,
    syncStatus: "upToDate" as const,
    lastCommitOid: "abc",
    lastCommitMessage: "msg",
    lastCommitAuthorDate: "2026-03-20T00:00:00Z",
    canDelete: name !== "main",
    canUpdate: false,
    ...overrides,
  };
}

function makeBranchLists(localBranches = [makeLocalBranch("main")]) {
  return localBranches;
}

const diffViewerRenders = vi.hoisted(() => ({
  states: [] as { loading: boolean; hasDiff: boolean }[],
}));

// Drain the promise chain a fetch kicks off. A single act() pass only settles
// one microtask turn, so intermediate renders (and the effect they schedule)
// would otherwise be missed and an assertion could pass on a stale snapshot.
async function settle() {
  for (let pass = 0; pass < 8; pass += 1) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
  }
}

vi.mock("./components/DiffViewerPane", () => ({
  DiffViewerPane: ({
    diffFile,
    draftContent,
    fileSummary,
    loading,
    onCloseWorkspaceFile,
    onCreateComment,
    onDraftChange,
    onRefreshSummaries,
    onToggleShowWholeFile,
    showWholeFile,
    workspaceFile,
  }: {
    diffFile: { path?: string; left: string; changeType: string } | null;
    draftContent: string;
    fileSummary?: { summary: string };
    loading: boolean;
    onCloseWorkspaceFile?: () => void;
    onCreateComment?: (payload: { scope: "file"; path: string; body: string }) => Promise<void>;
    onDraftChange: (next: string) => void;
    onRefreshSummaries?: () => Promise<void> | void;
    onToggleShowWholeFile: () => void;
    showWholeFile: boolean;
    workspaceFile?: { path: string; content: string } | null;
  }) => {
    diffViewerRenders.states.push({ loading, hasDiff: diffFile !== null });

    return (
      <div>
        <div data-testid="diff-editor">{`${diffFile?.left ?? ""} => ${draftContent}`}</div>
        <div data-testid="workspace-file-proxy">
          {workspaceFile ? `${workspaceFile.path}:${workspaceFile.content}` : ""}
        </div>
        {workspaceFile && onCloseWorkspaceFile ? (
          <button
            data-testid="close-workspace-file-proxy"
            onClick={onCloseWorkspaceFile}
            type="button"
          >
            back to diff
          </button>
        ) : null}
        <div data-testid="file-summary-proxy">{fileSummary?.summary ?? ""}</div>
        <button
          data-show-whole-file={String(showWholeFile)}
          data-testid="whole-file-proxy"
          onClick={onToggleShowWholeFile}
          type="button"
        >
          whole file
        </button>
        <button
          data-testid="create-comment-proxy"
          onClick={() => void onCreateComment?.({ scope: "file", path: diffFile?.path ?? "src/a.ts", body: "First comment" })}
          type="button"
        >
          add comment
        </button>
        <button
          data-testid="refresh-summary-proxy"
          onClick={() => void onRefreshSummaries?.()}
          type="button"
        >
          reload summary
        </button>
        <input
          data-testid="draft-input-proxy"
          disabled={loading || diffFile?.changeType === "deleted"}
          value={draftContent}
          onChange={(event) => onDraftChange(event.target.value)}
        />
      </div>
    );
  },
}));

describe("App", () => {
  beforeEach(() => {
    diffViewerRenders.states.length = 0;
    api.getRepoSummary.mockResolvedValue({
      repoRoot: "/repo",
      homeDir: "/Users/diamondyuan",
      currentBranch: "main",
      defaultSelectedBranch: "main",
    });
    api.getBranches.mockResolvedValue(makeBranchLists());
    api.refreshRepo.mockResolvedValue(makeBranchLists());
    api.saveWorkspaceFile.mockResolvedValue({ path: "src/a.ts", saved: true, reviewHash: "hash-after-edit" });
    api.updateLocalBranch.mockResolvedValue(makeBranchLists());
    api.deleteLocalBranch.mockResolvedValue(makeBranchLists());
    api.useRemoteVersion.mockResolvedValue({ ok: true });
    api.setReviewState.mockResolvedValue({ ok: true });
    api.getComments.mockResolvedValue({ currentBranch: "main", comments: [] });
    api.getSummaries.mockResolvedValue({ currentBranch: "main", summaries: {} });
    api.getWorkspaceFiles.mockResolvedValue([]);
    api.getWorkspaceFile.mockResolvedValue({
      path: "README.md",
      language: "md",
      content: "# Readme\n",
      isBinary: false,
      tooLarge: false,
    });
    api.getRecentRepos.mockResolvedValue({
      defaultRepoRoot: "/repo",
      repos: [
        {
          path: "/repo",
          name: "repo",
          lastOpenedAt: "2026-12-23T00:00:00Z",
          exists: true,
        },
      ],
    });
    api.listDirectories.mockResolvedValue({ baseDir: "/", entries: [] });
    api.removeRecentRepo.mockResolvedValue({ repos: [] });
    api.pickRepo.mockResolvedValue({ cancelled: true });
    vi.spyOn(window, "confirm").mockReturnValue(true);
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    window.sessionStorage.clear();
    window.localStorage.clear();
    window.history.replaceState(null, "", "/");
    vi.restoreAllMocks();
    vi.resetAllMocks();
  });

  it("loads the initial diff once branches finish loading for a restored branch selection", async () => {
    const initialBranches = [makeLocalBranch("main")];

    api.getBranches.mockResolvedValue(makeBranchLists(initialBranches));
    api.getDiffTree.mockResolvedValue([
      {
        path: "111.md",
        name: "111.md",
        type: "file",
        changeType: "added",
      },
    ]);
    api.getDiffFile.mockResolvedValue({
      path: "111.md",
      changeType: "added",
      language: "md",
      left: "",
      right: "hello\n",
      isBinary: false,
      tooLarge: false,
    });

    window.sessionStorage.setItem("diff-worktree:selected-branch", "main");
    render(<App />);

    await waitFor(() => {
      expect(api.getBranches).toHaveBeenCalledTimes(1);
    });

    await waitFor(() => {
      expect(api.getDiffTree).toHaveBeenCalledWith("main");
    });
    await waitFor(() => {
      expect(screen.getByTestId("diff-editor")).toHaveTextContent("=> hello");
    });
  });

  it("does not reload branches, the diff tree, or the open diff when the poll interval elapses", async () => {
    api.getDiffTree.mockResolvedValue([
      {
        path: "src",
        name: "src",
        type: "directory",
        children: [{ path: "src/a.ts", name: "a.ts", type: "file", changeType: "modified" }],
      },
    ]);
    api.getDiffFile.mockResolvedValue({
      path: "src/a.ts",
      changeType: "modified",
      language: "ts",
      left: "old a",
      right: "new a",
      isBinary: false,
      tooLarge: false,
    });

    // The second branch load (the poll) must stay in flight across an act
    // boundary. A mock that resolves immediately would let React batch the
    // loading flip into a no-op, hiding the tear-down the browser really does.
    let releasePoll: (() => void) | undefined;
    api.getBranches
      .mockResolvedValueOnce(makeBranchLists())
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            releasePoll = () => resolve(makeBranchLists());
          }),
      );

    vi.useFakeTimers();
    render(<App />);
    await settle();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    await act(async () => {
      releasePoll?.();
    });
    await settle();
    vi.useRealTimers();

    // The reader-visible contract: once the diff is on screen, no later render
    // may send it back to a loading or empty state. Those states unmount the
    // Monaco editor, which is what throws the reader's scroll position away.
    const states = diffViewerRenders.states;
    const shownAt = states.findIndex((state) => state.hasDiff && !state.loading);
    expect(shownAt).toBeGreaterThanOrEqual(0);
    expect(states.slice(shownAt + 1).filter((state) => state.loading || !state.hasDiff)).toEqual([]);

    // And the underlying cause: no reload may be triggered behind the user.
    expect(api.getBranches).toHaveBeenCalledTimes(1);
    expect(api.getDiffTree).toHaveBeenCalledTimes(1);
    expect(api.getDiffFile).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("diff-editor")).toHaveTextContent("old a => new a");
  });

  it("keeps the selected file after a manual refresh when the file still exists", async () => {
    api.getDiffTree
      .mockResolvedValueOnce([
        {
          path: "src",
          name: "src",
          type: "directory",
          children: [
            { path: "src/a.ts", name: "a.ts", type: "file", changeType: "modified" },
            { path: "src/b.ts", name: "b.ts", type: "file", changeType: "renamed", oldPath: "src/old-b.ts" },
          ],
        },
      ])
      .mockResolvedValueOnce([
        {
          path: "src",
          name: "src",
          type: "directory",
          children: [
            { path: "src/a.ts", name: "a.ts", type: "file", changeType: "modified" },
            { path: "src/b.ts", name: "b.ts", type: "file", changeType: "renamed", oldPath: "src/old-b.ts" },
          ],
        },
      ]);
    api.getDiffFile
      .mockResolvedValueOnce({
        path: "src/a.ts",
        changeType: "modified",
        language: "ts",
        left: "old a",
        right: "new a",
        isBinary: false,
        tooLarge: false,
      })
      .mockResolvedValueOnce({
        path: "src/b.ts",
        changeType: "renamed",
        oldPath: "src/old-b.ts",
        language: "ts",
        left: "old b",
        right: "new b",
        isBinary: false,
        tooLarge: false,
      })
      .mockResolvedValueOnce({
        path: "src/b.ts",
        changeType: "renamed",
        oldPath: "src/old-b.ts",
        language: "ts",
        left: "old b refresh",
        right: "new b refresh",
        isBinary: false,
        tooLarge: false,
      });

    render(<App />);

    await userEvent.click(await screen.findByRole("button", { name: "b.ts (renamed from src/old-b.ts)" }));
    expect(screen.queryByText("renamed from src/old-b.ts")).toBeNull();
    await screen.findByText("old b => new b");

    await userEvent.click(screen.getByRole("button", { name: /refresh/i }));

    await waitFor(() => {
      expect(api.refreshRepo).toHaveBeenCalledTimes(1);
      expect(api.getDiffFile).toHaveBeenLastCalledWith("main", "src/b.ts");
    });
    await screen.findByText("old b refresh => new b refresh");
    expect(api.getDiffFile).toHaveBeenCalledTimes(3);
    const firstShownAt = diffViewerRenders.states.findIndex((state) => state.hasDiff && !state.loading);
    expect(firstShownAt).toBeGreaterThanOrEqual(0);
    expect(
      diffViewerRenders.states.slice(firstShownAt + 1).filter((state) => !state.loading && !state.hasDiff),
    ).toEqual([]);
  });

  it("falls back to the first available file after refresh when the selection disappears", async () => {
    api.getDiffTree
      .mockResolvedValueOnce([
        {
          path: "src",
          name: "src",
          type: "directory",
          children: [
            { path: "src/a.ts", name: "a.ts", type: "file", changeType: "modified" },
            { path: "src/b.ts", name: "b.ts", type: "file", changeType: "modified" },
          ],
        },
      ])
      .mockResolvedValueOnce([
        {
          path: "src",
          name: "src",
          type: "directory",
          children: [{ path: "src/a.ts", name: "a.ts", type: "file", changeType: "modified" }],
        },
      ]);
    api.getDiffFile
      .mockResolvedValueOnce({
        path: "src/a.ts",
        changeType: "modified",
        language: "ts",
        left: "old a",
        right: "new a",
        isBinary: false,
        tooLarge: false,
      })
      .mockResolvedValueOnce({
        path: "src/b.ts",
        changeType: "modified",
        language: "ts",
        left: "old b",
        right: "new b",
        isBinary: false,
        tooLarge: false,
      })
      .mockResolvedValueOnce({
        path: "src/a.ts",
        changeType: "modified",
        language: "ts",
        left: "old a refresh",
        right: "new a refresh",
        isBinary: false,
        tooLarge: false,
      });

    render(<App />);

    await screen.findByRole("button", { name: "b.ts" });
    await userEvent.click(screen.getByRole("button", { name: "b.ts" }));
    await screen.findByText("old b => new b");

    await userEvent.click(screen.getByRole("button", { name: /refresh/i }));

    await waitFor(() => {
      expect(api.getDiffFile).toHaveBeenLastCalledWith("main", "src/a.ts");
    });
    await screen.findByText("old a refresh => new a refresh");
  });

  it("keeps the current diff visible when selecting a directory", async () => {
    api.getDiffTree.mockResolvedValue([
      {
        path: "src",
        name: "src",
        type: "directory",
        children: [{ path: "src/a.ts", name: "a.ts", type: "file", changeType: "modified" }],
      },
    ]);
    api.getDiffFile.mockResolvedValue({
      path: "src/a.ts",
      changeType: "modified",
      language: "ts",
      left: "old a",
      right: "new a",
      isBinary: false,
      tooLarge: false,
    });

    render(<App />);

    await screen.findByText("old a => new a");
    await userEvent.click(screen.getByRole("button", { name: "src" }));

    expect(api.getDiffFile).toHaveBeenCalledTimes(1);
    expect(screen.getByText("old a => new a")).toBeInTheDocument();
  });

  it("renders the updated pane headers", async () => {
    api.getDiffTree.mockResolvedValue([
      {
        path: "src",
        name: "src",
        type: "directory",
        children: [{ path: "src/a.ts", name: "a.ts", type: "file", changeType: "modified" }],
      },
    ]);
    api.getDiffFile.mockResolvedValue({
      path: "src/a.ts",
      changeType: "modified",
      language: "ts",
      left: "old a",
      right: "new a",
      isBinary: false,
      tooLarge: false,
    });

    render(<App />);

    await screen.findByText("old a => new a");

    expect(screen.getByRole("button", { name: /refresh/i })).toHaveClass("ghost-button-plain");
    expect(screen.queryByText("Refresh")).not.toBeInTheDocument();
    expect(screen.queryByText("Target")).not.toBeInTheDocument();
    expect(screen.queryByText("1 local")).not.toBeInTheDocument();
    expect(screen.queryByText("Diff Tree")).not.toBeInTheDocument();
    expect(screen.queryByText("Diff Viewer")).not.toBeInTheDocument();
    expect(screen.queryByText(/vs workspace/i)).not.toBeInTheDocument();
  });

  it("collapses the target branch pane by default while keeping refresh visible, and persists toggle state", async () => {
    api.getDiffTree.mockResolvedValue([
      { path: "src/a.ts", name: "a.ts", type: "file", changeType: "modified" },
    ]);
    api.getDiffFile.mockResolvedValue({
      path: "src/a.ts",
      changeType: "modified",
      language: "ts",
      left: "old a",
      right: "new a",
      isBinary: false,
      tooLarge: false,
    });

    const { unmount } = render(<App />);

    await screen.findByText("old a => new a");
    expect(screen.queryByText("Target")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /refresh/i })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Show target branches" }));
    expect(screen.getByText("Target")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show target branches" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Hide target branches" })).toBeInTheDocument();
    await waitFor(() => {
      expect(window.localStorage.getItem("diff-worktree:branch-pane-open")).toBe("true");
    });

    unmount();

    render(<App />);
    await screen.findByText("old a => new a");
    expect(screen.getByText("Target")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show target branches" })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Hide target branches" }));
    expect(screen.queryByText("Target")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show target branches" })).toBeInTheDocument();
    await waitFor(() => {
      expect(window.localStorage.getItem("diff-worktree:branch-pane-open")).toBe("false");
    });
  });

  it("restores and persists the file highlight config from local storage", async () => {
    window.localStorage.setItem("diff-worktree:highlight-files-enabled", "true");
    window.localStorage.setItem("diff-worktree:highlight-file-patterns", JSON.stringify(["*.story.tsx"]));
    api.getDiffTree.mockResolvedValue([
      {
        path: "src",
        name: "src",
        type: "directory",
        children: [
          { path: "src/Button.story.tsx", name: "Button.story.tsx", type: "file", changeType: "modified" },
          { path: "src/a.spec.ts", name: "a.spec.ts", type: "file", changeType: "modified" },
          { path: "src/b.ts", name: "b.ts", type: "file", changeType: "modified" },
        ],
      },
    ]);
    api.getDiffFile.mockResolvedValue({
      path: "src/Button.story.tsx",
      changeType: "modified",
      language: "ts",
      left: "old story",
      right: "new story",
      isBinary: false,
      tooLarge: false,
    });

    render(<App />);

    await screen.findByText("old story => new story");
    expect(screen.getByRole("checkbox", { name: "高亮文件" })).toBeChecked();
    expect(screen.getByText("Button.story.tsx")).toHaveClass("tree-file-label-highlight");
    expect(screen.getByText("a.spec.ts")).not.toHaveClass("tree-file-label-highlight");
    expect(screen.getByText("b.ts")).not.toHaveClass("tree-file-label-highlight");

    await userEvent.click(screen.getByRole("button", { name: "配置高亮规则" }));
    fireEvent.change(screen.getByRole("textbox", { name: "高亮规则" }), { target: { value: "*.spec.ts" } });

    await waitFor(() => {
      expect(screen.getByText("Button.story.tsx")).not.toHaveClass("tree-file-label-highlight");
      expect(screen.getByText("a.spec.ts")).toHaveClass("tree-file-label-highlight");
      expect(window.localStorage.getItem("diff-worktree:highlight-file-patterns")).toBe(JSON.stringify(["*.spec.ts"]));
    });

    await userEvent.click(screen.getByRole("checkbox", { name: "高亮文件" }));

    expect(screen.getByRole("checkbox", { name: "高亮文件" })).not.toBeChecked();
    expect(screen.getByText("a.spec.ts")).not.toHaveClass("tree-file-label-highlight");
    await waitFor(() => {
      expect(window.localStorage.getItem("diff-worktree:highlight-files-enabled")).toBe("false");
    });
  });

  it("restores and persists the whole-file preference from local storage", async () => {
    window.localStorage.setItem("diff-worktree:show-whole-file", "true");
    api.getDiffTree.mockResolvedValue([
      {
        path: "src",
        name: "src",
        type: "directory",
        children: [{ path: "src/a.ts", name: "a.ts", type: "file", changeType: "modified" }],
      },
    ]);
    api.getDiffFile.mockResolvedValue({
      path: "src/a.ts",
      changeType: "modified",
      language: "ts",
      left: "old a",
      right: "new a",
      isBinary: false,
      tooLarge: false,
    });

    render(<App />);

    await screen.findByText("old a => new a");
    expect(screen.getByTestId("whole-file-proxy")).toHaveAttribute("data-show-whole-file", "true");

    await userEvent.click(screen.getByTestId("whole-file-proxy"));

    await waitFor(() => {
      expect(window.localStorage.getItem("diff-worktree:show-whole-file")).toBe("false");
    });
  });

  it("copies the absolute path of a tree entry using the repository's own separator", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    api.getRepoSummary.mockResolvedValue({
      repoRoot: "C:\\work\\repo",
      homeDir: "C:\\Users\\me",
      currentBranch: "main",
      defaultSelectedBranch: "main",
    });
    api.getDiffTree.mockResolvedValue([
      { path: "src/a.ts", name: "a.ts", type: "file", changeType: "modified" },
    ]);
    api.getDiffFile.mockResolvedValue({
      path: "src/a.ts",
      changeType: "modified",
      language: "ts",
      left: "old a",
      right: "new a",
      isBinary: false,
      tooLarge: false,
    });

    render(<App />);

    fireEvent.contextMenu(await screen.findByRole("button", { name: "a.ts" }));
    fireEvent.click(screen.getByText("Copy absolute path"));

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith("C:\\work\\repo\\src\\a.ts");
    });
  });

  it("titles the page with the repository being reviewed", async () => {
    document.title = "diff-worktree";
    api.getRepoSummary.mockResolvedValue({
      repoRoot: "C:\\work\\project\\tmu-mobile",
      homeDir: "C:\\Users\\me",
      currentBranch: "main",
      defaultSelectedBranch: "main",
    });
    api.getDiffTree.mockResolvedValue([]);

    render(<App />);

    await waitFor(() => {
      expect(document.title).toBe("审查：tmu-mobile");
    });
  });

  it("explains that copying needs a secure context when the clipboard is unavailable", async () => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
    api.getDiffTree.mockResolvedValue([
      { path: "src/a.ts", name: "a.ts", type: "file", changeType: "modified" },
    ]);
    api.getDiffFile.mockResolvedValue({
      path: "src/a.ts",
      changeType: "modified",
      language: "ts",
      left: "old a",
      right: "new a",
      isBinary: false,
      tooLarge: false,
    });

    render(<App />);

    fireEvent.contextMenu(await screen.findByRole("button", { name: "a.ts" }));
    fireEvent.click(screen.getByText("Copy absolute path"));

    expect(await screen.findByText(/secure context/i)).toBeInTheDocument();
  });

  it("autosaves only the latest draft after 500ms of idle time", async () => {
    api.getDiffTree.mockResolvedValue([
      {
        path: "src",
        name: "src",
        type: "directory",
        children: [{ path: "src/a.ts", name: "a.ts", type: "file", changeType: "modified" }],
      },
    ]);
    api.getDiffFile
      .mockResolvedValueOnce({
        path: "src/a.ts",
        changeType: "modified",
        language: "ts",
        left: "old a",
        right: "new a",
        isBinary: false,
        tooLarge: false,
      })
      .mockResolvedValueOnce({
        path: "src/a.ts",
        changeType: "modified",
        language: "ts",
        left: "old a",
        right: "new a!?",
        isBinary: false,
        tooLarge: false,
      });

    render(<App />);

    await screen.findByText("old a => new a");
    const input = await screen.findByTestId("draft-input-proxy");
    vi.useFakeTimers();
    fireEvent.change(input, { target: { value: "new a!?" } });
    expect(api.saveWorkspaceFile).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(500);
    vi.useRealTimers();

    await waitFor(() => {
      expect(api.saveWorkspaceFile).toHaveBeenCalledTimes(1);
      expect(api.saveWorkspaceFile).toHaveBeenCalledWith("main", "src/a.ts", "new a!?");
      expect(api.getDiffFile).toHaveBeenLastCalledWith("main", "src/a.ts");
    });
  });

  it("drops a file's reviewed flag after its edit is autosaved, without rebuilding the tree", async () => {
    api.getDiffTree.mockResolvedValue([
      {
        path: "src",
        name: "src",
        type: "directory",
        children: [
          {
            path: "src/a.ts",
            name: "a.ts",
            type: "file",
            changeType: "modified",
            reviewHash: "hash-before-edit",
            reviewed: true,
          },
        ],
      },
    ]);
    api.getDiffFile.mockResolvedValue({
      path: "src/a.ts",
      changeType: "modified",
      language: "ts",
      left: "old a",
      right: "new a",
      isBinary: false,
      tooLarge: false,
    });

    render(<App />);

    await screen.findByText("old a => new a");
    expect(screen.getByRole("checkbox", { name: "Mark a.ts as reviewed" })).toBeChecked();
    expect(screen.getByText("1/1 reviewed")).toBeInTheDocument();

    const input = await screen.findByTestId("draft-input-proxy");
    vi.useFakeTimers();
    fireEvent.change(input, { target: { value: "new a edited" } });
    await vi.advanceTimersByTimeAsync(500);
    vi.useRealTimers();

    await waitFor(() => {
      expect(screen.getByRole("checkbox", { name: "Mark a.ts as reviewed" })).not.toBeChecked();
    });
    expect(screen.getByText("0/1 reviewed")).toBeInTheDocument();
    expect(api.saveWorkspaceFile).toHaveBeenCalledWith("main", "src/a.ts", "new a edited");
    // A full tree reload would blank the editor and throw the reader's scroll position away.
    expect(api.getDiffTree).toHaveBeenCalledTimes(1);
  });

  it("cancels a pending autosave when the user switches files before debounce fires", async () => {
    api.getDiffTree.mockResolvedValue([
      {
        path: "src",
        name: "src",
        type: "directory",
        children: [
          { path: "src/a.ts", name: "a.ts", type: "file", changeType: "modified" },
          { path: "src/b.ts", name: "b.ts", type: "file", changeType: "modified" },
        ],
      },
    ]);
    api.getDiffFile
      .mockResolvedValueOnce({
        path: "src/a.ts",
        changeType: "modified",
        language: "ts",
        left: "old a",
        right: "new a",
        isBinary: false,
        tooLarge: false,
      })
      .mockResolvedValueOnce({
        path: "src/b.ts",
        changeType: "modified",
        language: "ts",
        left: "old b",
        right: "new b",
        isBinary: false,
        tooLarge: false,
      });

    render(<App />);

    await screen.findByRole("button", { name: "b.ts" });
    await screen.findByText("old a => new a");
    const input = await screen.findByTestId("draft-input-proxy");
    vi.useFakeTimers();
    fireEvent.change(input, { target: { value: "new a!" } });
    fireEvent.click(screen.getByRole("button", { name: "b.ts" }));
    await vi.advanceTimersByTimeAsync(500);
    vi.useRealTimers();

    expect(api.saveWorkspaceFile).not.toHaveBeenCalled();
  });

  it("keeps the draft visible and surfaces an error when autosave fails", async () => {
    api.getDiffTree.mockResolvedValue([
      {
        path: "src",
        name: "src",
        type: "directory",
        children: [{ path: "src/a.ts", name: "a.ts", type: "file", changeType: "modified" }],
      },
    ]);
    api.getDiffFile.mockResolvedValue({
      path: "src/a.ts",
      changeType: "modified",
      language: "ts",
      left: "old a",
      right: "new a",
      isBinary: false,
      tooLarge: false,
    });
    api.saveWorkspaceFile.mockRejectedValueOnce(new Error("save failed"));

    render(<App />);

    await screen.findByText("old a => new a");
    const input = await screen.findByTestId("draft-input-proxy");
    vi.useFakeTimers();
    fireEvent.change(input, { target: { value: "new a!" } });
    await vi.advanceTimersByTimeAsync(500);
    vi.useRealTimers();

    await screen.findByText("save failed");
    expect(screen.getByTestId("draft-input-proxy")).toHaveValue("new a!");
  });

  it("restores the selected branch and file from session storage", async () => {
    window.sessionStorage.setItem("diff-worktree:selected-branch", "feature/test");
    window.sessionStorage.setItem("diff-worktree:selected-file", "src/b.ts");

    api.getBranches.mockResolvedValue(
      makeBranchLists([
        makeLocalBranch("main"),
        makeLocalBranch("feature/test", {
          isCurrent: false,
          canDelete: true,
          lastCommitOid: "def",
          lastCommitAuthorDate: "2026-03-21T00:00:00Z",
        }),
      ]),
    );
    api.getDiffTree.mockResolvedValue([
      {
        path: "src",
        name: "src",
        type: "directory",
        children: [
          { path: "src/a.ts", name: "a.ts", type: "file", changeType: "modified" },
          { path: "src/b.ts", name: "b.ts", type: "file", changeType: "modified" },
        ],
      },
    ]);
    api.getDiffFile.mockResolvedValue({
      path: "src/b.ts",
      changeType: "modified",
      language: "ts",
      left: "old b",
      right: "new b",
      isBinary: false,
      tooLarge: false,
    });

    render(<App />);

    await screen.findByText("old b => new b");
    await userEvent.click(screen.getByRole("button", { name: "Show target branches" }));
    expect(screen.getByRole("button", { name: "feature/test up to date" })).toHaveClass("branch-item-selected");
    await waitFor(() => {
      expect(window.sessionStorage.getItem("diff-worktree:selected-branch")).toBe("feature/test");
      expect(window.sessionStorage.getItem("diff-worktree:selected-file")).toBe("src/b.ts");
    });
    expect(api.getDiffTree).toHaveBeenCalledTimes(1);
    expect(api.getDiffFile).toHaveBeenCalledTimes(1);
    expect(api.getDiffFile).toHaveBeenCalledWith("feature/test", "src/b.ts");
  });

  it("falls back to a valid branch and clears a stale file selection from session storage", async () => {
    window.sessionStorage.setItem("diff-worktree:selected-branch", "missing-branch");
    window.sessionStorage.setItem("diff-worktree:selected-file", "src/missing.ts");

    api.getDiffTree.mockResolvedValue([
      {
        path: "src",
        name: "src",
        type: "directory",
        children: [{ path: "src/a.ts", name: "a.ts", type: "file", changeType: "modified" }],
      },
    ]);
    api.getDiffFile.mockResolvedValue({
      path: "src/a.ts",
      changeType: "modified",
      language: "ts",
      left: "old a",
      right: "new a",
      isBinary: false,
      tooLarge: false,
    });

    render(<App />);

    await screen.findByText("old a => new a");
    await waitFor(() => {
      expect(window.sessionStorage.getItem("diff-worktree:selected-branch")).toBe("main");
      expect(window.sessionStorage.getItem("diff-worktree:selected-file")).toBe("src/a.ts");
    });
    expect(api.getDiffTree).toHaveBeenCalledTimes(1);
    expect(api.getDiffTree).toHaveBeenCalledWith("main");
    expect(api.getDiffFile).toHaveBeenCalledTimes(1);
    expect(api.getDiffFile).toHaveBeenCalledWith("main", "src/a.ts");
  });

  it("loads the diff once when switching branches", async () => {
    api.getBranches.mockResolvedValue(
      makeBranchLists([
        makeLocalBranch("main"),
        makeLocalBranch("feature/other", {
          isCurrent: false,
          canDelete: true,
          lastCommitOid: "def",
          lastCommitAuthorDate: "2026-03-21T00:00:00Z",
        }),
      ]),
    );
    api.getDiffTree
      .mockResolvedValueOnce([
        { path: "src/a.ts", name: "a.ts", type: "file", changeType: "modified" },
      ])
      .mockResolvedValueOnce([
        { path: "src/b.ts", name: "b.ts", type: "file", changeType: "modified" },
      ]);
    api.getDiffFile
      .mockResolvedValueOnce({
        path: "src/a.ts",
        changeType: "modified",
        language: "ts",
        left: "old a",
        right: "new a",
        isBinary: false,
        tooLarge: false,
      })
      .mockResolvedValueOnce({
        path: "src/b.ts",
        changeType: "modified",
        language: "ts",
        left: "old b",
        right: "new b",
        isBinary: false,
        tooLarge: false,
      });

    render(<App />);

    await screen.findByText("old a => new a");
    await userEvent.click(screen.getByRole("button", { name: "Show target branches" }));
    await userEvent.click(screen.getByRole("button", { name: "feature/other up to date" }));
    await screen.findByText("old b => new b");

    expect(api.getDiffFile.mock.calls).toEqual([
      ["main", "src/a.ts"],
      ["feature/other", "src/b.ts"],
    ]);
  });

  it("loads the diff once after using the remote version of a file", async () => {
    api.getDiffTree.mockResolvedValue([
      { path: "src/a.ts", name: "a.ts", type: "file", changeType: "modified" },
    ]);
    api.getDiffFile
      .mockResolvedValueOnce({
        path: "src/a.ts",
        changeType: "modified",
        language: "ts",
        left: "old a",
        right: "new a",
        isBinary: false,
        tooLarge: false,
      })
      .mockResolvedValueOnce({
        path: "src/a.ts",
        changeType: "modified",
        language: "ts",
        left: "old a",
        right: "old a",
        isBinary: false,
        tooLarge: false,
      });

    render(<App />);

    await screen.findByText("old a => new a");
    fireEvent.contextMenu(screen.getByRole("button", { name: "a.ts" }));
    fireEvent.click(screen.getByText("Use Remote"));

    await screen.findByText("old a => old a");
    expect(api.useRemoteVersion).toHaveBeenCalledWith("main", "src/a.ts");
    expect(api.getDiffFile).toHaveBeenCalledTimes(2);
  });

  it("updates a behind local branch and reloads the selected diff once", async () => {
    api.getBranches.mockResolvedValue(
      makeBranchLists([
        makeLocalBranch("main", {
          behind: 1,
          syncStatus: "behind",
          canUpdate: true,
          disabledReason: undefined,
        }),
      ]),
    );
    api.updateLocalBranch.mockResolvedValue(makeBranchLists([makeLocalBranch("main")]));
    api.getDiffTree.mockResolvedValue([
      { path: "src/a.ts", name: "a.ts", type: "file", changeType: "modified" },
    ]);
    api.getDiffFile
      .mockResolvedValueOnce({
        path: "src/a.ts",
        changeType: "modified",
        language: "ts",
        left: "old a",
        right: "new a",
        isBinary: false,
        tooLarge: false,
      })
      .mockResolvedValueOnce({
        path: "src/a.ts",
        changeType: "modified",
        language: "ts",
        left: "updated a",
        right: "new a",
        isBinary: false,
        tooLarge: false,
      });

    render(<App />);

    await screen.findByText("old a => new a");
    await userEvent.click(screen.getByRole("button", { name: "Show target branches" }));
    await userEvent.click(await screen.findByRole("button", { name: "Update main" }));

    await screen.findByText("updated a => new a");
    expect(api.updateLocalBranch).toHaveBeenCalledWith("main");
    expect(api.getDiffFile).toHaveBeenCalledTimes(2);
  });

  it("deletes a selected local branch and falls back to the default branch", async () => {
    window.sessionStorage.setItem("diff-worktree:selected-branch", "feature/test");

    api.getBranches.mockResolvedValue(
      makeBranchLists([
        makeLocalBranch("main"),
        makeLocalBranch("feature/test", {
          isCurrent: false,
          canDelete: true,
          lastCommitOid: "def",
          lastCommitAuthorDate: "2026-03-21T00:00:00Z",
        }),
      ]),
    );
    api.deleteLocalBranch.mockResolvedValue(makeBranchLists([makeLocalBranch("main")]));
    api.getDiffTree.mockResolvedValue([]);

    render(<App />);

    await userEvent.click(screen.getByRole("button", { name: "Show target branches" }));
    await userEvent.click(await screen.findByRole("button", { name: "Delete feature/test" }));

    await waitFor(() => {
      expect(window.confirm).toHaveBeenCalled();
      expect(api.deleteLocalBranch).toHaveBeenCalledWith("feature/test");
      expect(window.sessionStorage.getItem("diff-worktree:selected-branch")).toBe("main");
    });
  });

  it("opens the comments panel on initial load with unresolved comments and stays closed after user dismissal on refresh", async () => {
    api.getDiffTree.mockResolvedValue([]);
    api.getComments.mockResolvedValue({
      currentBranch: "main",
      comments: [
        {
          id: "c_existing",
          scope: "review",
          body: "Existing note",
          resolved: false,
          createdAt: "2026-12-21T00:00:00.000Z",
          updatedAt: "2026-12-21T00:00:00.000Z",
        },
      ],
    });

    render(<App />);

    expect(await screen.findByRole("complementary", { name: "Review comments panel" })).toBeInTheDocument();
    expect(screen.getByText("Existing note")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Close comments panel" }));
    expect(screen.queryByRole("complementary", { name: "Review comments panel" })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: /refresh/i }));
    await waitFor(() => {
      expect(api.getComments).toHaveBeenCalledTimes(2);
    });
    expect(screen.queryByRole("complementary", { name: "Review comments panel" })).not.toBeInTheDocument();
  });

  it("opens non-diff comment targets in read-only workspace preview instead of requesting a missing diff entry", async () => {
    api.getDiffTree.mockResolvedValue([
      { path: "src/changed.ts", name: "changed.ts", type: "file", changeType: "modified" },
    ]);
    api.getDiffFile.mockResolvedValue({
      path: "src/changed.ts",
      changeType: "modified",
      language: "ts",
      left: "old",
      right: "new",
      isBinary: false,
      tooLarge: false,
    });
    api.getComments.mockResolvedValue({
      currentBranch: "main",
      comments: [
        {
          id: "c_reverted",
          scope: "file",
          path: "src/reverted.ts",
          body: "Check reverted file",
          resolved: false,
          createdAt: "2026-12-21T00:00:00.000Z",
          updatedAt: "2026-12-21T00:00:00.000Z",
        },
      ],
    });
    api.getWorkspaceFile.mockResolvedValue({
      path: "src/reverted.ts",
      language: "ts",
      content: "export const reverted = true;",
      isBinary: false,
      tooLarge: false,
    });

    render(<App />);

    await screen.findByText("Check reverted file");
    await userEvent.click(screen.getByRole("button", { name: "File · src/reverted.ts" }));

    await waitFor(() => {
      expect(screen.getByTestId("workspace-file-proxy")).toHaveTextContent(
        "src/reverted.ts:export const reverted = true;",
      );
    });
    expect(api.getWorkspaceFile).toHaveBeenCalledWith("src/reverted.ts");
    expect(api.getDiffFile).not.toHaveBeenCalledWith("main", "src/reverted.ts");
  });

  it("keeps the comments panel closed when empty and opens it when adding the first comment", async () => {
    api.getDiffTree.mockResolvedValue([
      { path: "src/a.ts", name: "a.ts", type: "file", changeType: "modified" },
    ]);
    api.getDiffFile.mockResolvedValue({
      path: "src/a.ts",
      changeType: "modified",
      language: "ts",
      left: "old",
      right: "new",
      isBinary: false,
      tooLarge: false,
    });
    api.createComment.mockResolvedValue({
      comment: {
        id: "c_first",
        scope: "file",
        path: "src/a.ts",
        body: "First comment",
        resolved: false,
        createdAt: "2026-12-21T00:00:00.000Z",
        updatedAt: "2026-12-21T00:00:00.000Z",
      },
    });

    render(<App />);

    await screen.findByText("old => new");
    expect(screen.queryByRole("complementary", { name: "Review comments panel" })).not.toBeInTheDocument();

    await userEvent.click(screen.getByTestId("create-comment-proxy"));

    expect(await screen.findByRole("complementary", { name: "Review comments panel" })).toBeInTheDocument();
    expect(screen.getByText("First comment")).toBeInTheDocument();
  });

  it("refreshes only cached file summaries without reloading branches, tree, or diff file", async () => {
    api.getDiffTree.mockResolvedValue([
      { path: "src/a.ts", name: "a.ts", type: "file", changeType: "modified" },
    ]);
    api.getDiffFile.mockResolvedValue({
      path: "src/a.ts",
      changeType: "modified",
      language: "ts",
      left: "old",
      right: "new",
      isBinary: false,
      tooLarge: false,
    });
    api.getSummaries
      .mockResolvedValueOnce({ currentBranch: "main", summaries: {} })
      .mockResolvedValueOnce({
        currentBranch: "main",
        summaries: {
          "src/a.ts": {
            path: "src/a.ts",
            summary: "Loaded via local refresh",
            updatedAt: "2026-12-21T00:00:00.000Z",
          },
        },
      });

    render(<App />);

    await screen.findByText("old => new");
    expect(screen.getByTestId("file-summary-proxy")).toHaveTextContent("");

    await userEvent.click(screen.getByTestId("refresh-summary-proxy"));

    await waitFor(() => {
      expect(screen.getByTestId("file-summary-proxy")).toHaveTextContent("Loaded via local refresh");
    });
    expect(api.getSummaries).toHaveBeenCalledTimes(2);
    expect(api.getBranches).toHaveBeenCalledTimes(1);
    expect(api.getDiffTree).toHaveBeenCalledTimes(1);
    expect(api.getDiffFile).toHaveBeenCalledTimes(1);
  });

  it("clears all comments only after confirmation", async () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    api.getDiffTree.mockResolvedValue([]);
    api.clearComments.mockResolvedValue({ ok: true, clearedCount: 2 });
    api.getComments.mockResolvedValue({
      currentBranch: "main",
      comments: [
        {
          id: "c_open",
          scope: "review",
          body: "Open note",
          resolved: false,
          createdAt: "2026-12-21T00:00:00.000Z",
          updatedAt: "2026-12-21T00:00:00.000Z",
        },
        {
          id: "c_done",
          scope: "file",
          path: "src/a.ts",
          body: "Resolved note",
          resolved: true,
          createdAt: "2026-12-21T00:01:00.000Z",
          updatedAt: "2026-12-21T00:01:00.000Z",
        },
      ],
    });

    try {
      render(<App />);

      expect(await screen.findByText("Open note")).toBeInTheDocument();

      await userEvent.click(screen.getByRole("button", { name: "Clear all comments" }));
      expect(confirmSpy).toHaveBeenCalledTimes(1);
      expect(api.clearComments).not.toHaveBeenCalled();
      expect(screen.getByText("Open note")).toBeInTheDocument();

      await userEvent.click(screen.getByRole("button", { name: "Clear all comments" }));
      await waitFor(() => {
        expect(api.clearComments).toHaveBeenCalledTimes(1);
      });
      expect(screen.queryByText("Open note")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Clear all comments" })).toBeDisabled();
    } finally {
      confirmSpy.mockRestore();
    }
  });

  it("opens unchanged files via Ctrl+P in read-only mode and switches back to diff", async () => {
    api.getDiffTree.mockResolvedValue([
      { path: "src/changed.ts", name: "changed.ts", type: "file", changeType: "modified" },
    ]);
    api.getDiffFile.mockResolvedValue({
      path: "src/changed.ts",
      changeType: "modified",
      language: "ts",
      left: "old",
      right: "new",
      isBinary: false,
      tooLarge: false,
    });
    api.getWorkspaceFiles.mockResolvedValue(["src/changed.ts", "src/unchanged.ts"]);
    api.getWorkspaceFile.mockResolvedValue({
      path: "src/unchanged.ts",
      language: "ts",
      content: "export const stable = true;",
      isBinary: false,
      tooLarge: false,
    });

    render(<App />);

    await waitFor(() => {
      expect(screen.getByTestId("diff-editor")).toHaveTextContent("old => new");
    });

    fireEvent.keyDown(window, { key: "p", ctrlKey: true });

    const searchInput = await screen.findByLabelText("搜索仓库文件");
    await waitFor(() => {
      expect(api.getWorkspaceFiles).toHaveBeenCalledTimes(1);
    });

    await userEvent.type(searchInput, "unchanged");
    fireEvent.keyDown(searchInput, { key: "Enter" });

    await waitFor(() => {
      expect(screen.getByTestId("workspace-file-proxy")).toHaveTextContent(
        "src/unchanged.ts:export const stable = true;",
      );
    });
    expect(api.getWorkspaceFile).toHaveBeenCalledWith("src/unchanged.ts");

    // Reopening quick open reuses the cached file list and jumps directly to diff for changed files.
    await userEvent.click(screen.getByRole("button", { name: "Open any file" }));
    const reopenedInput = await screen.findByLabelText("搜索仓库文件");
    expect(api.getWorkspaceFiles).toHaveBeenCalledTimes(1);

    await userEvent.type(reopenedInput, "changed");
    fireEvent.keyDown(reopenedInput, { key: "Enter" });

    await waitFor(() => {
      expect(screen.getByTestId("workspace-file-proxy")).toHaveTextContent("");
    });
    expect(api.getWorkspaceFile).toHaveBeenCalledTimes(1);

    // Refresh clears the cached file list so the next open fetches fresh repository files.
    await userEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await userEvent.click(screen.getByRole("button", { name: "Open any file" }));
    await waitFor(() => {
      expect(api.getWorkspaceFiles).toHaveBeenCalledTimes(2);
    });
  });

  it("opens another Git repository via Ctrl+O, flushes pending draft, and reloads repository state", async () => {
    api.getDiffTree
      .mockResolvedValueOnce([
        { path: "src/a.ts", name: "a.ts", type: "file", changeType: "modified" },
      ])
      .mockResolvedValueOnce([
        { path: "src/b.ts", name: "b.ts", type: "file", changeType: "added" },
      ]);
    api.getDiffFile
      .mockResolvedValueOnce({
        path: "src/a.ts",
        changeType: "modified",
        language: "ts",
        left: "old-a",
        right: "new-a",
        isBinary: false,
        tooLarge: false,
      })
      .mockResolvedValueOnce({
        path: "src/b.ts",
        changeType: "added",
        language: "ts",
        left: "",
        right: "repo-b-content",
        isBinary: false,
        tooLarge: false,
      });
    api.getRecentRepos.mockResolvedValue({
      defaultRepoRoot: "/repo",
      repos: [
        {
          path: "/repo",
          name: "repo",
          lastOpenedAt: "2026-12-23T01:00:00Z",
          exists: true,
        },
        {
          path: "/repo-b",
          name: "repo-b",
          lastOpenedAt: "2026-12-22T01:00:00Z",
          exists: true,
        },
      ],
    });
    api.openRepo.mockResolvedValue({
      summary: {
        repoRoot: "/repo-b",
        homeDir: "/Users/diamondyuan",
        currentBranch: "develop",
        defaultSelectedBranch: "develop",
      },
      repos: [
        {
          path: "/repo-b",
          name: "repo-b",
          lastOpenedAt: "2026-12-23T02:00:00Z",
          exists: true,
        },
      ],
    });
    api.getBranches
      .mockResolvedValueOnce(makeBranchLists([makeLocalBranch("main")]))
      .mockResolvedValueOnce(makeBranchLists([makeLocalBranch("develop", { isCurrent: true })]));

    render(<App />);

    await waitFor(() => {
      expect(screen.getByTestId("diff-editor")).toHaveTextContent("old-a => new-a");
    });

    // Edit the current file so there is an unsaved draft before switching repositories.
    fireEvent.change(screen.getByTestId("draft-input-proxy"), { target: { value: "unsaved-a" } });

    fireEvent.keyDown(window, { key: "o", ctrlKey: true });

    const repoInput = await screen.findByLabelText("输入或搜索 Git 仓库路径");
    await waitFor(() => {
      expect(api.getRecentRepos).toHaveBeenCalledTimes(1);
    });

    fireEvent.change(repoInput, { target: { value: "repo-b" } });
    fireEvent.keyDown(repoInput, { key: "Enter" });

    await waitFor(() => {
      expect(api.openRepo).toHaveBeenCalledWith({ path: "/repo-b" });
    });
    await waitFor(() => {
      expect(api.saveWorkspaceFile).toHaveBeenCalledWith("main", "src/a.ts", "unsaved-a");
    });
    expect(api.setActiveRepoRoot).toHaveBeenCalledWith("/repo-b");
    expect(new URLSearchParams(window.location.search).get("repo")).toBe("/repo-b");
    await waitFor(() => {
      expect(screen.getByTestId("diff-editor")).toHaveTextContent("=> repo-b-content");
    });
    expect(document.title).toBe("审查：repo-b");
  });

  it("falls back to the default repository when URL ?repo= is invalid without loading stale branches first", async () => {
    window.history.replaceState(null, "", "/?repo=%2Fdeleted-repo");

    api.getRepoSummary
      .mockRejectedValueOnce(new Error("Directory not found: /deleted-repo"))
      .mockResolvedValueOnce({
        repoRoot: "/default-repo",
        homeDir: "/Users/diamondyuan",
        currentBranch: "main",
        defaultSelectedBranch: "main",
      });
    api.getBranches.mockResolvedValueOnce(makeBranchLists([makeLocalBranch("main")]));
    api.getDiffTree.mockResolvedValueOnce([]);

    render(<App />);

    await waitFor(() => {
      expect(api.getRepoSummary).toHaveBeenCalledTimes(2);
    });
    await waitFor(() => {
      expect(api.getBranches).toHaveBeenCalledTimes(1);
    });
    expect(api.setActiveRepoRoot).toHaveBeenNthCalledWith(1, "/deleted-repo");
    expect(api.setActiveRepoRoot).toHaveBeenNthCalledWith(2, undefined);
    expect(window.location.search).toBe("");
    expect(screen.getByText("Directory not found: /deleted-repo")).toBeInTheDocument();
  });

  it("ignores out-of-order popstate responses and restores default repository when navigating back to bare URL", async () => {
    window.history.replaceState(null, "", "/?repo=%2Frepo-b");

    api.getRepoSummary
      .mockResolvedValueOnce({
        repoRoot: "/repo-b",
        homeDir: "/Users/diamondyuan",
        currentBranch: "develop",
        defaultSelectedBranch: "develop",
      })
      .mockResolvedValueOnce({
        repoRoot: "/repo-default",
        homeDir: "/Users/diamondyuan",
        currentBranch: "main",
        defaultSelectedBranch: "main",
      });
    api.getBranches
      .mockResolvedValueOnce(makeBranchLists([makeLocalBranch("develop", { isCurrent: true })]))
      .mockResolvedValueOnce(makeBranchLists([makeLocalBranch("main", { isCurrent: true })]));
    api.getDiffTree.mockResolvedValue([]);

    let resolveSlowRepoC: ((value: unknown) => void) | undefined;
    api.openRepo.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSlowRepoC = resolve;
        }),
    );

    render(<App />);

    await waitFor(() => {
      expect(document.title).toBe("审查：repo-b");
    });

    // Rapid back/forward: first popstate asks for /repo-c (slow), second navigates back to bare URL (default).
    window.history.replaceState(null, "", "/?repo=%2Frepo-c");
    fireEvent(window, new PopStateEvent("popstate"));

    window.history.replaceState(null, "", "/");
    fireEvent(window, new PopStateEvent("popstate"));

    await waitFor(() => {
      expect(document.title).toBe("审查：repo-default");
    });

    // Stale /repo-c response arrives late and must be ignored.
    resolveSlowRepoC?.({
      summary: {
        repoRoot: "/repo-c",
        homeDir: "/Users/diamondyuan",
        currentBranch: "stale",
        defaultSelectedBranch: "stale",
      },
      repos: [],
    });

    await waitFor(() => {
      expect(document.title).toBe("审查：repo-default");
    });
  });

});
