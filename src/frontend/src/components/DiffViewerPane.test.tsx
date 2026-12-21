// @vitest-environment jsdom

import { useEffect, useState } from "react";
import "@testing-library/jest-dom/vitest";

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DiffViewerPane } from "./DiffViewerPane";

const diffEditorSpy = vi.fn();
const singleEditorSpy = vi.fn();
const disposeSpy = vi.fn();

let scrollListener: (() => void) | undefined;
let diffUpdateListener: (() => void) | undefined;
let mouseDownListener: ((event: { target: { type: number; position?: { lineNumber: number } } }) => void) | undefined;

// These shared spies carry the call history the assertions read, while every mount below also gets its own
// editor pair: that way a call landing on an editor the pane no longer holds stays visible, which the
// previous single shared instance could not show.
const fakeModifiedEditor = {
  deltaDecorations: vi.fn((_oldIds: string[], nextDecorations: unknown[]) =>
    nextDecorations.map((_, index) => `dec-${index}`),
  ),
  getScrollTop: vi.fn(() => 0),
  getTopForLineNumber: vi.fn(() => 0),
  getValue: vi.fn(() => ""),
  getVisibleRanges: vi.fn((): { startLineNumber: number }[] => []),
  onDidChangeModelContent: vi.fn(() => ({
    dispose: disposeSpy,
  })),
  onDidScrollChange: vi.fn((listener: () => void) => {
    scrollListener = listener;
    return { dispose: disposeSpy };
  }),
  onMouseDown: vi.fn(
    (listener: (event: { target: { type: number; position?: { lineNumber: number } } }) => void) => {
      mouseDownListener = listener;
      return { dispose: disposeSpy };
    },
  ),
  revealLineInCenter: vi.fn(),
  setScrollTop: vi.fn(),
};

const fakeMonaco = {
  Range: class FakeRange {
    constructor(
      public startLineNumber: number,
      public startColumn: number,
      public endLineNumber: number,
      public endColumn: number,
    ) {}
  },
};

const fakeDiffEditor = {
  getLineChanges: vi.fn(
    (): { modifiedStartLineNumber: number; modifiedEndLineNumber: number }[] | null => [],
  ),
  getModifiedEditor: vi.fn(() => fakeModifiedEditor),
  goToDiff: vi.fn(),
  onDidUpdateDiff: vi.fn((listener: () => void) => {
    diffUpdateListener = listener;
    return { dispose: disposeSpy };
  }),
};

interface FakeMount {
  editor: typeof fakeDiffEditor;
  modified: typeof fakeModifiedEditor;
}

const mounts: FakeMount[] = [];

function createFakeMount(): FakeMount {
  const modified: typeof fakeModifiedEditor = {
    deltaDecorations: vi.fn((oldIds: string[], nextDecorations: unknown[]) =>
      fakeModifiedEditor.deltaDecorations(oldIds, nextDecorations),
    ),
    getScrollTop: vi.fn(fakeModifiedEditor.getScrollTop),
    getTopForLineNumber: vi.fn(fakeModifiedEditor.getTopForLineNumber),
    getValue: vi.fn(fakeModifiedEditor.getValue),
    getVisibleRanges: vi.fn(fakeModifiedEditor.getVisibleRanges),
    onDidChangeModelContent: vi.fn(fakeModifiedEditor.onDidChangeModelContent),
    onDidScrollChange: vi.fn(fakeModifiedEditor.onDidScrollChange),
    onMouseDown: vi.fn(fakeModifiedEditor.onMouseDown),
    revealLineInCenter: vi.fn(fakeModifiedEditor.revealLineInCenter),
    setScrollTop: vi.fn(fakeModifiedEditor.setScrollTop),
  };

  const editor: typeof fakeDiffEditor = {
    getLineChanges: vi.fn(fakeDiffEditor.getLineChanges),
    getModifiedEditor: vi.fn(() => {
      // Still recorded on the shared spy so the "editor mounted" barriers keep working.
      fakeDiffEditor.getModifiedEditor();
      return modified;
    }),
    goToDiff: vi.fn(fakeDiffEditor.goToDiff),
    onDidUpdateDiff: vi.fn(fakeDiffEditor.onDidUpdateDiff),
  };

  return { editor, modified };
}

vi.mock("@monaco-editor/react", () => ({
  default: (props: {
    language?: string;
    value?: string;
    options?: { readOnly?: boolean; domReadOnly?: boolean };
  }) => {
    singleEditorSpy(props);
    return <div data-testid="mock-single-editor">{props.value}</div>;
  },
  DiffEditor: (props: {
    language?: string;
    theme?: string;
    onMount?: (editor: typeof fakeDiffEditor, monaco: typeof fakeMonaco) => void;
  }) => {
    diffEditorSpy(props);
    // One mount per instance, like the real wrapper, but reported from a queued microtask: the real one
    // reports after creating the editor, i.e. later than the parent's effects in the same commit.
    useEffect(() => {
      queueMicrotask(() => {
        const mount = createFakeMount();
        mounts.push(mount);
        props.onMount?.(mount.editor, fakeMonaco);
      });
    }, []);
    return <div>mock diff editor</div>;
  },
}));

describe("DiffViewerPane", () => {
  const modifiedFile = {
    path: "src/example.ts",
    changeType: "modified" as const,
    language: "ts",
    left: "before",
    right: "after",
    isBinary: false,
    tooLarge: false,
  };

  const deletedFile = {
    path: "src/deleted.ts",
    changeType: "deleted" as const,
    language: "ts",
    left: "before",
    right: "",
    isBinary: false,
    tooLarge: false,
  };

  afterEach(() => {
    cleanup();
    mounts.length = 0;
    scrollListener = undefined;
    diffUpdateListener = undefined;
    // A full reset, not mockClear: a mockReturnValueOnce a test did not consume would otherwise shift the
    // whole sequence of stub values for the next test.
    vi.resetAllMocks();
  });

  function renderPane(diffFile: typeof modifiedFile | null) {
    return (
      <DiffViewerPane
        diffFile={diffFile}
        draftContent="draft after"
        loading={false}
        onDraftChange={vi.fn()}
        onToggleShowWholeFile={vi.fn()}
        selectedBranch="main"
        showWholeFile={false}
      />
    );
  }

  // The mocked editor reports its mount from a queued microtask, so a render is not enough to know the
  // subscriptions exist yet.
  async function flushEditorMount() {
    await act(async () => {});
  }

  // Folding is driven by a prop, so a real click needs a harness that owns the state.
  function FoldHarness() {
    const [showWholeFile, setShowWholeFile] = useState(false);

    return (
      <DiffViewerPane
        diffFile={modifiedFile}
        draftContent="draft after"
        loading={false}
        onDraftChange={vi.fn()}
        onToggleShowWholeFile={() => setShowWholeFile((current) => !current)}
        selectedBranch="main"
        showWholeFile={showWholeFile}
      />
    );
  }

  it("normalizes Monaco language ids and uses the light editor theme", () => {
    render(
      <DiffViewerPane
        diffFile={modifiedFile}
        draftContent="draft after"
        loading={false}
        onDraftChange={vi.fn()}
        onToggleShowWholeFile={vi.fn()}
        selectedBranch="main"
        showWholeFile={false}
      />,
    );

    expect(diffEditorSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        language: "typescript",
        modified: "draft after",
        options: expect.objectContaining({
          hideUnchangedRegions: expect.objectContaining({ enabled: true }),
          readOnly: false,
        }),
        theme: "vs",
      }),
    );
  });

  it("renders a dedicated stretch container for the diff editor", () => {
    render(
      <DiffViewerPane
        diffFile={modifiedFile}
        draftContent="draft after"
        loading={false}
        onDraftChange={vi.fn()}
        onToggleShowWholeFile={vi.fn()}
        selectedBranch="main"
        showWholeFile={false}
      />,
    );

    expect(screen.getByTestId("diff-editor-shell")).toBeInTheDocument();
  });

  it("renders the branch comparison header preserving branch casing with uppercase VS and without the Local label", () => {
    render(
      <DiffViewerPane
        diffFile={modifiedFile}
        draftContent="draft after"
        loading={false}
        onDraftChange={vi.fn()}
        onToggleCommentPanel={vi.fn()}
        onToggleShowWholeFile={vi.fn()}
        selectedBranch="feature/MyBranch"
        showWholeFile={false}
      />,
    );

    const label = screen.getByTitle("feature/MyBranch VS workspace");
    expect(label).toHaveTextContent("feature/MyBranch VS workspace");
    expect(label).toHaveClass("pane-meta-truncate", "pane-branch-label");
    expect(screen.queryByText("Local")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Toggle comments panel" })).toHaveTextContent(/^Comments$/);
  });

  it("renders the richer empty state when no file is selected", () => {
    render(
      <DiffViewerPane
        diffFile={null}
        draftContent=""
        loading={false}
        onDraftChange={vi.fn()}
        onToggleShowWholeFile={vi.fn()}
        selectedBranch="main"
        showWholeFile={false}
      />,
    );

    expect(screen.getByText("Diff preview is waiting for a selection")).toBeInTheDocument();
    expect(
      screen.getByText("Select any changed file from the left panel and the side-by-side diff will appear here."),
    ).toBeInTheDocument();
  });

  it("keeps deleted files read-only on the local side", () => {
    render(
      <DiffViewerPane
        diffFile={deletedFile}
        draftContent=""
        loading={false}
        onDraftChange={vi.fn()}
        onToggleShowWholeFile={vi.fn()}
        selectedBranch="main"
        showWholeFile={false}
      />,
    );

    expect(diffEditorSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        modified: "",
        options: expect.objectContaining({
          readOnly: true,
        }),
      }),
    );
  });

  it("moves to the previous or next change through the diff navigation buttons", async () => {
    render(
      <DiffViewerPane
        diffFile={modifiedFile}
        draftContent="draft after"
        loading={false}
        onDraftChange={vi.fn()}
        onToggleShowWholeFile={vi.fn()}
        selectedBranch="main"
        showWholeFile={false}
      />,
    );

    await waitFor(() => {
      expect(fakeDiffEditor.getModifiedEditor).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(screen.getByRole("button", { name: "Next change" }));
    fireEvent.click(screen.getByRole("button", { name: "Previous change" }));

    expect(fakeDiffEditor.goToDiff.mock.calls).toEqual([["next"], ["previous"]]);
  });

  it("stops folding unchanged regions while whole-file mode is on", () => {
    render(
      <DiffViewerPane
        diffFile={modifiedFile}
        draftContent="draft after"
        loading={false}
        onDraftChange={vi.fn()}
        onToggleShowWholeFile={vi.fn()}
        selectedBranch="main"
        showWholeFile
      />,
    );

    expect(diffEditorSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        options: expect.objectContaining({
          hideUnchangedRegions: expect.objectContaining({ enabled: false }),
        }),
      }),
    );
  });

  it("asks the app to toggle whole-file mode when the toolbar button is used", () => {
    const onToggleShowWholeFile = vi.fn();

    render(
      <DiffViewerPane
        diffFile={modifiedFile}
        draftContent="draft after"
        loading={false}
        onDraftChange={vi.fn()}
        onToggleShowWholeFile={onToggleShowWholeFile}
        selectedBranch="main"
        showWholeFile={false}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Show all unchanged regions" }));

    expect(onToggleShowWholeFile).toHaveBeenCalledTimes(1);
  });

  it("swaps the fold icon and keeps the change the reviewer sits on inside the viewport", async () => {
    fakeDiffEditor.getLineChanges.mockReturnValueOnce([{ modifiedStartLineNumber: 40, modifiedEndLineNumber: 45 }]);
    fakeModifiedEditor.getVisibleRanges.mockReturnValueOnce([{ startLineNumber: 30 }]);
    fakeModifiedEditor.getScrollTop.mockReturnValueOnce(350);
    fakeModifiedEditor.getTopForLineNumber.mockReturnValueOnce(400).mockReturnValueOnce(200);
    const { container } = render(<FoldHarness />);

    expect(container.querySelector(".lucide-chevrons-up-down")).toBeInTheDocument();

    await waitFor(() => {
      expect(fakeDiffEditor.getModifiedEditor).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(screen.getByRole("button", { name: "Show all unchanged regions" }));

    expect(container.querySelector(".lucide-chevrons-down-up")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Collapse unchanged regions" })).toBeInTheDocument();
    expect(fakeModifiedEditor.getTopForLineNumber).toHaveBeenCalledWith(40, true);
    expect(mounts[mounts.length - 1].modified.setScrollTop).toHaveBeenCalledWith(150);
  });

  it("anchors on a pure deletion when that is the change sitting at the viewport top", async () => {
    // Monaco reports a deletion as modifiedStartLineNumber 9 / modifiedEndLineNumber 0, so the lines it
    // occupies are 10..10; the later change at 200 must not win the anchor.
    fakeDiffEditor.getLineChanges.mockReturnValueOnce([
      { modifiedStartLineNumber: 9, modifiedEndLineNumber: 0 },
      { modifiedStartLineNumber: 200, modifiedEndLineNumber: 205 },
    ]);
    fakeModifiedEditor.getVisibleRanges.mockReturnValueOnce([{ startLineNumber: 5 }]);
    fakeModifiedEditor.getScrollTop.mockReturnValueOnce(350);
    fakeModifiedEditor.getTopForLineNumber.mockReturnValueOnce(400).mockReturnValueOnce(200);

    render(<FoldHarness />);

    await flushEditorMount();

    fireEvent.click(screen.getByRole("button", { name: "Show all unchanged regions" }));

    expect(fakeModifiedEditor.getTopForLineNumber).toHaveBeenCalledWith(10, true);
    expect(mounts[mounts.length - 1].modified.setScrollTop).toHaveBeenCalledWith(150);
  });

  it("returns to the place it was left at when the file comes back unchanged", async () => {
    const otherFile = { ...modifiedFile, path: "src/other.ts" };
    // A modified file resolves its diff through the worker, so the diff is still missing when the editor
    // reports its mount.
    fakeDiffEditor.getLineChanges.mockReturnValueOnce(null).mockReturnValueOnce([
      { modifiedStartLineNumber: 30, modifiedEndLineNumber: 30 },
    ]);
    fakeModifiedEditor.getVisibleRanges.mockReturnValueOnce([{ startLineNumber: 30 }]);
    fakeModifiedEditor.getTopForLineNumber.mockReturnValueOnce(400).mockReturnValueOnce(200);
    fakeModifiedEditor.getScrollTop.mockReturnValueOnce(350);

    const { rerender } = render(renderPane(modifiedFile));

    await flushEditorMount();

    scrollListener?.();

    rerender(renderPane(null));
    rerender(renderPane(otherFile));

    await flushEditorMount();

    diffUpdateListener?.();

    rerender(renderPane(null));
    rerender(renderPane(modifiedFile));

    await flushEditorMount();

    diffUpdateListener?.();

    expect(fakeModifiedEditor.getTopForLineNumber).toHaveBeenCalledWith(30, true);
    // The restore has to land on the editor the pane holds now, not on the one it held before the switch.
    expect(mounts[mounts.length - 1].modified.setScrollTop).toHaveBeenCalledWith(150);
  });

  it("returns to the place it was left at even when the diff was ready before the editor mounted", async () => {
    const otherFile = { ...modifiedFile, path: "src/other.ts" };
    fakeModifiedEditor.getVisibleRanges.mockReturnValueOnce([{ startLineNumber: 30 }]);
    fakeModifiedEditor.getTopForLineNumber.mockReturnValueOnce(400).mockReturnValueOnce(200);
    fakeModifiedEditor.getScrollTop.mockReturnValueOnce(350);

    const { rerender } = render(renderPane(modifiedFile));

    await flushEditorMount();

    scrollListener?.();

    rerender(renderPane(null));
    rerender(renderPane(otherFile));

    await flushEditorMount();

    rerender(renderPane(null));
    rerender(renderPane(modifiedFile));

    // An added file resolves its diff without a worker round trip, so onDidUpdateDiff has already fired
    // before the pane could subscribe. No diff update is delivered here on purpose.
    await flushEditorMount();

    expect(mounts[mounts.length - 1].modified.setScrollTop).toHaveBeenCalledWith(150);
  });

  it("leaves the view at the top when the file changed since the last visit", async () => {
    const editedFile = { ...modifiedFile, right: "after an edit" };
    fakeModifiedEditor.getVisibleRanges.mockReturnValueOnce([{ startLineNumber: 30 }]);
    fakeModifiedEditor.getTopForLineNumber.mockReturnValueOnce(400);
    fakeModifiedEditor.getScrollTop.mockReturnValueOnce(350);

    const { rerender } = render(renderPane(modifiedFile));

    await flushEditorMount();

    scrollListener?.();

    rerender(renderPane(null));
    rerender(renderPane(editedFile));

    await flushEditorMount();

    diffUpdateListener?.();

    expect(fakeModifiedEditor.setScrollTop).not.toHaveBeenCalled();
  });

  it("toggles the cached file change summary with the toolbar button and Alt+S shortcut", () => {
    render(
      <DiffViewerPane
        currentReviewHash="hash-latest"
        diffFile={modifiedFile}
        draftContent="draft after"
        fileSummary={{
          path: "src/example.ts",
          summary: "Adds validation before saving the workspace file.",
          reviewHash: "hash-stale",
          updatedAt: "2026-12-21T00:00:00.000Z",
        }}
        loading={false}
        onDraftChange={vi.fn()}
        onToggleShowWholeFile={vi.fn()}
        selectedBranch="main"
        showWholeFile={false}
      />,
    );

    expect(screen.queryByRole("region", { name: "File change summary" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Toggle file change summary" }));
    expect(screen.getByText("Adds validation before saving the workspace file.")).toBeInTheDocument();
    expect(screen.getByText("outdated · file changed")).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "s", altKey: true });
    expect(screen.queryByRole("region", { name: "File change summary" })).not.toBeInTheDocument();
  });

  it("opens and submits an inline file comment composer from the diff toolbar", async () => {
    const onCreateComment = vi.fn().mockResolvedValue(undefined);

    render(
      <DiffViewerPane
        diffFile={modifiedFile}
        draftContent="draft after"
        loading={false}
        onCreateComment={onCreateComment}
        onDraftChange={vi.fn()}
        onToggleShowWholeFile={vi.fn()}
        selectedBranch="main"
        showWholeFile={false}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Add file comment" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Comment content" }), {
      target: { value: "Consider splitting this module" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add comment" }));

    await waitFor(() => {
      expect(onCreateComment).toHaveBeenCalledWith({
        scope: "file",
        path: "src/example.ts",
        startLine: undefined,
        endLine: undefined,
        anchor: undefined,
        body: "Consider splitting this module",
      });
    });
  });

  it("re-applies glyph dot markers without line background highlight after switching files", async () => {
    const otherFile = { ...modifiedFile, path: "src/other.ts" };
    const comments = [
      {
        id: "c_1",
        scope: "line" as const,
        path: "src/example.ts",
        startLine: 1,
        endLine: 1,
        anchor: "draft after",
        body: "Check naming",
        resolved: false,
        createdAt: "2026-12-21T00:00:00.000Z",
        updatedAt: "2026-12-21T00:00:00.000Z",
      },
    ];

    const renderWithComments = (file: typeof modifiedFile | null) => (
      <DiffViewerPane
        comments={comments}
        diffFile={file}
        draftContent="draft after"
        loading={false}
        onDraftChange={vi.fn()}
        onToggleShowWholeFile={vi.fn()}
        selectedBranch="main"
        showWholeFile={false}
      />
    );

    const { rerender } = render(renderWithComments(modifiedFile));
    await flushEditorMount();

    rerender(renderWithComments(null));
    rerender(renderWithComments(otherFile));
    await flushEditorMount();

    rerender(renderWithComments(null));
    rerender(renderWithComments(modifiedFile));
    await flushEditorMount();

    const latestMount = mounts[mounts.length - 1];
    const commentDecorationCalls = latestMount.modified.deltaDecorations.mock.calls.filter(
      ([, nextDecorations]) => Array.isArray(nextDecorations) && nextDecorations.length > 0,
    );
    expect(commentDecorationCalls).toHaveLength(1);
    const [marker] = commentDecorationCalls[0][1] as {
      options: { className?: string; glyphMarginClassName?: string };
    }[];
    expect(marker.options.glyphMarginClassName).toBe(
      "comment-glyph-marker comment-glyph-unresolved",
    );
    expect(marker.options.className).toBeUndefined();
  });

  it("renders start/middle/end range rail decorations and focused highlight for multi-line comments", async () => {
    const multiLineContent = "line 1\nline 2\nline 3\nline 4\nline 5";
    const multiLineComments = [
      {
        id: "c_multi",
        scope: "line" as const,
        path: "src/example.ts",
        startLine: 2,
        endLine: 4,
        anchor: "line 2\nline 3\nline 4",
        body: "Refactor this block",
        resolved: false,
        createdAt: "2026-12-21T00:00:00.000Z",
        updatedAt: "2026-12-21T00:00:00.000Z",
      },
    ];

    render(
      <DiffViewerPane
        comments={multiLineComments}
        diffFile={modifiedFile}
        draftContent={multiLineContent}
        focusedCommentId="c_multi"
        loading={false}
        onDraftChange={vi.fn()}
        onToggleShowWholeFile={vi.fn()}
        selectedBranch="main"
        showWholeFile={false}
      />,
    );
    await flushEditorMount();

    const latestMount = mounts[mounts.length - 1];
    const commentCalls = latestMount.modified.deltaDecorations.mock.calls.filter(
      ([, nextDecorations]) => Array.isArray(nextDecorations) && nextDecorations.length > 0,
    );
    expect(commentCalls).toHaveLength(1);
    const decorations = commentCalls[0][1] as {
      range: { startLineNumber: number; endLineNumber: number };
      options: { className?: string; glyphMarginClassName?: string };
    }[];
    expect(decorations.map((item) => item.options.glyphMarginClassName)).toEqual([
      "comment-glyph-range-start comment-glyph-unresolved comment-glyph-focused",
      "comment-glyph-range-middle comment-glyph-unresolved comment-glyph-focused",
      "comment-glyph-range-end comment-glyph-unresolved comment-glyph-focused",
    ]);
    expect(decorations.map((item) => [item.range.startLineNumber, item.range.endLineNumber])).toEqual([
      [2, 2],
      [3, 3],
      [4, 4],
    ]);
    expect(decorations.every((item) => item.options.className === undefined)).toBe(true);
  });

  it("defers cross-file comment line jump until the target file editor mounts", async () => {
    const otherFile = { ...modifiedFile, path: "src/other.ts" };
    const jumpTarget = { path: "src/other.ts", lineNumber: 12, nonce: 1 };

    const { rerender } = render(
      <DiffViewerPane
        diffFile={modifiedFile}
        draftContent="draft after"
        loading={false}
        onDraftChange={vi.fn()}
        onToggleShowWholeFile={vi.fn()}
        selectedBranch="main"
        showWholeFile={false}
      />,
    );
    await flushEditorMount();
    const previousMount = mounts[mounts.length - 1];

    rerender(
      <DiffViewerPane
        diffFile={null}
        draftContent=""
        jumpTarget={jumpTarget}
        loading={true}
        onDraftChange={vi.fn()}
        onToggleShowWholeFile={vi.fn()}
        selectedBranch="main"
        showWholeFile={false}
      />,
    );
    expect(previousMount.modified.revealLineInCenter).not.toHaveBeenCalled();

    rerender(
      <DiffViewerPane
        diffFile={otherFile}
        draftContent="draft after"
        jumpTarget={jumpTarget}
        loading={false}
        onDraftChange={vi.fn()}
        onToggleShowWholeFile={vi.fn()}
        selectedBranch="main"
        showWholeFile={false}
      />,
    );
    await flushEditorMount();

    expect(mounts[mounts.length - 1].modified.revealLineInCenter).toHaveBeenCalledWith(12);
  });

  it("auto-copies the summary prompt when opening an empty summary and triggers local refresh", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    const onRefreshSummaries = vi.fn().mockResolvedValue(undefined);

    render(
      <DiffViewerPane
        diffFile={modifiedFile}
        draftContent="draft after"
        loading={false}
        onDraftChange={vi.fn()}
        onRefreshSummaries={onRefreshSummaries}
        onToggleShowWholeFile={vi.fn()}
        selectedBranch="main"
        showWholeFile={false}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Toggle file change summary" }));

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(
        expect.stringContaining('diff-worktree summary --set "src/example.ts" --base "main"'),
      );
    });
    expect(screen.getByText("Prompt copied")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Refresh file summary" }));
    expect(onRefreshSummaries).toHaveBeenCalledTimes(1);
  });

  it("does not overwrite the clipboard when opening a fresh cached summary", () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });

    render(
      <DiffViewerPane
        currentReviewHash="hash-fresh"
        diffFile={modifiedFile}
        draftContent="draft after"
        fileSummary={{
          path: "src/example.ts",
          summary: "Fresh summary text",
          reviewHash: "hash-fresh",
          updatedAt: "2026-12-21T00:00:00.000Z",
        }}
        loading={false}
        onDraftChange={vi.fn()}
        onToggleShowWholeFile={vi.fn()}
        selectedBranch="main"
        showWholeFile={false}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Toggle file change summary" }));

    expect(screen.getByText("Fresh summary text")).toBeInTheDocument();
    expect(writeText).not.toHaveBeenCalled();
  });

  it("copies a batch prompt for all unsummarized files from the summary banner", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });

    render(
      <DiffViewerPane
        currentReviewHash="hash-fresh"
        diffFile={modifiedFile}
        draftContent="draft after"
        fileSummary={{
          path: "src/example.ts",
          summary: "Fresh summary text",
          reviewHash: "hash-fresh",
          updatedAt: "2026-12-21T00:00:00.000Z",
        }}
        loading={false}
        onDraftChange={vi.fn()}
        onToggleShowWholeFile={vi.fn()}
        pendingSummaryPaths={["src/a.ts", "src/b.ts"]}
        selectedBranch="main"
        showWholeFile={false}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Toggle file change summary" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Copy prompt for all unsummarized files (2)" }),
    );

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(
        expect.stringContaining('diff-worktree summary --file "<jsonPath>" --base "main"'),
      );
      expect(writeText).toHaveBeenCalledWith(expect.stringContaining("- src/a.ts\n- src/b.ts"));
    });
    expect(screen.getByText("Copied all (2)")).toBeInTheDocument();
  });

  it("shows a Preview button only for non-deleted .md files and invokes onPreviewMarkdown", async () => {
    const onPreviewMarkdown = vi.fn().mockResolvedValue(undefined);
    const markdownFile = {
      ...modifiedFile,
      path: "docs/guide.md",
      language: "markdown",
    };

    const { rerender } = render(
      <DiffViewerPane
        diffFile={markdownFile}
        draftContent="# Guide"
        loading={false}
        onDraftChange={vi.fn()}
        onPreviewMarkdown={onPreviewMarkdown}
        onToggleShowWholeFile={vi.fn()}
        selectedBranch="main"
        showWholeFile={false}
      />,
    );

    const previewButton = screen.getByRole("button", { name: "Preview Markdown" });
    fireEvent.click(previewButton);

    await waitFor(() => {
      expect(onPreviewMarkdown).toHaveBeenCalledWith("docs/guide.md");
    });

    rerender(
      <DiffViewerPane
        diffFile={modifiedFile}
        draftContent="draft after"
        loading={false}
        onDraftChange={vi.fn()}
        onPreviewMarkdown={onPreviewMarkdown}
        onToggleShowWholeFile={vi.fn()}
        selectedBranch="main"
        showWholeFile={false}
      />,
    );
    expect(screen.queryByRole("button", { name: "Preview Markdown" })).not.toBeInTheDocument();

    rerender(
      <DiffViewerPane
        diffFile={{ ...markdownFile, changeType: "deleted" }}
        draftContent=""
        loading={false}
        onDraftChange={vi.fn()}
        onPreviewMarkdown={onPreviewMarkdown}
        onToggleShowWholeFile={vi.fn()}
        selectedBranch="main"
        showWholeFile={false}
      />,
    );
    expect(screen.queryByRole("button", { name: "Preview Markdown" })).not.toBeInTheDocument();
  });

  it("renders a read-only single editor for unchanged workspace files and returns to diff", async () => {
    const onCloseWorkspaceFile = vi.fn();
    const onCopyAbsolutePath = vi.fn();
    const onPreviewMarkdown = vi.fn().mockResolvedValue(undefined);
    singleEditorSpy.mockClear();

    const { rerender } = render(
      <DiffViewerPane
        diffFile={modifiedFile}
        draftContent="draft after"
        loading={false}
        onCloseWorkspaceFile={onCloseWorkspaceFile}
        onCopyAbsolutePath={onCopyAbsolutePath}
        onDraftChange={vi.fn()}
        onPreviewMarkdown={onPreviewMarkdown}
        onToggleShowWholeFile={vi.fn()}
        selectedBranch="main"
        showWholeFile={false}
        workspaceFile={{
          path: "docs/notes.md",
          language: "md",
          content: "# Notes\n",
          isBinary: false,
          tooLarge: false,
        }}
      />,
    );

    expect(screen.getByText("docs/notes.md")).toBeInTheDocument();
    expect(screen.getByText("read-only")).toBeInTheDocument();
    expect(screen.getByTestId("mock-single-editor")).toHaveTextContent("# Notes");
    expect(singleEditorSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        language: "markdown",
        options: expect.objectContaining({ readOnly: true, domReadOnly: true }),
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Copy absolute path" }));
    expect(onCopyAbsolutePath).toHaveBeenCalledWith("docs/notes.md");

    fireEvent.click(screen.getByRole("button", { name: "Preview Markdown" }));
    await waitFor(() => {
      expect(onPreviewMarkdown).toHaveBeenCalledWith("docs/notes.md");
    });

    fireEvent.click(screen.getByRole("button", { name: "Back to diff" }));
    expect(onCloseWorkspaceFile).toHaveBeenCalledTimes(1);

    rerender(
      <DiffViewerPane
        diffFile={null}
        draftContent=""
        loading={false}
        onCloseWorkspaceFile={onCloseWorkspaceFile}
        onDraftChange={vi.fn()}
        onToggleShowWholeFile={vi.fn()}
        selectedBranch="main"
        showWholeFile={false}
        workspaceFile={{
          path: "assets/logo.png",
          language: "png",
          content: "",
          isBinary: true,
          tooLarge: false,
        }}
      />,
    );

    expect(screen.getByText("Binary file cannot be rendered")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Close file preview" })).toBeInTheDocument();
  });

  it("does not open an inline line composer on deleted files or trigger Alt+S while typing in inputs", async () => {
    const onCreateComment = vi.fn().mockResolvedValue(undefined);
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });

    render(
      <DiffViewerPane
        diffFile={{ ...modifiedFile, changeType: "deleted", right: "" }}
        draftContent=""
        loading={false}
        onCreateComment={onCreateComment}
        onDraftChange={vi.fn()}
        onToggleShowWholeFile={vi.fn()}
        selectedBranch="main"
        showWholeFile={false}
      />,
    );
    await flushEditorMount();

    act(() => {
      mouseDownListener?.({ target: { type: 3, position: { lineNumber: 1 } } });
    });
    expect(screen.queryByRole("dialog", { name: "Add review comment" })).not.toBeInTheDocument();

    const input = document.createElement("input");
    document.body.appendChild(input);
    input.focus();
    fireEvent.keyDown(input, { key: "s", altKey: true });
    expect(screen.queryByRole("region", { name: "File change summary" })).not.toBeInTheDocument();
    expect(writeText).not.toHaveBeenCalled();
    input.remove();
  });
});
