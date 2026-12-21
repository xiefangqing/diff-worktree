// @vitest-environment jsdom

import { useState } from "react";
import "@testing-library/jest-dom/vitest";

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DiffTreePane } from "./DiffTreePane";

describe("DiffTreePane", () => {
  afterEach(() => {
    cleanup();
  });

  function TreeHarness() {
    const [selectedPath, setSelectedPath] = useState("src/nested/deleted.ts");
    const [selectedFilePath, setSelectedFilePath] = useState("src/nested/deleted.ts");

    return (
      <DiffTreePane
        loading={false}
        nodes={[
          {
            path: "src",
            name: "src",
            type: "directory",
            children: [
              {
                path: "src/nested",
                name: "nested",
                type: "directory",
                children: [
                  {
                    path: "src/nested/deleted.ts",
                    name: "deleted.ts",
                    type: "file",
                    changeType: "deleted",
                  },
                ],
              },
            ],
          },
        ]}
        onSelectFile={(path) => {
          setSelectedPath(path);
          setSelectedFilePath(path);
        }}
        selectedBranch="main"
        selectedFilePath={selectedFilePath}
        {...({
          selectedPath,
          onSelectItem: (node: { path: string; type: string }) => {
            setSelectedPath(node.path);
            if (node.type === "file") {
              setSelectedFilePath(node.path);
            }
          },
        } as Record<string, unknown>)}
      />
    );
  }

  it("renders compact nested explorer rows with path context", () => {
    const onSelectFile = vi.fn();
    const { container } = render(
      <DiffTreePane
        loading={false}
        nodes={[
          {
            path: "src",
            name: "src",
            type: "directory",
            children: [
              {
                path: "src/nested",
                name: "nested",
                type: "directory",
                children: [
                  {
                    path: "src/nested/deleted.ts",
                    name: "deleted.ts",
                    type: "file",
                    changeType: "deleted",
                  },
                ],
              },
            ],
          },
        ]}
        onSelectFile={onSelectFile}
        selectedBranch="main"
        selectedFilePath="src/nested/deleted.ts"
      />,
    );

    const directoryRow = screen.getByRole("button", { name: "src/nested" });
    const fileButton = screen.getByRole("button", { name: "deleted.ts" });
    const fileRow = fileButton.closest(".tree-row");

    expect(directoryRow?.querySelector(".tree-entry-main")).toBeInTheDocument();
    expect(fileRow).toHaveAttribute("data-depth", "1");
    expect(fileButton.querySelector(".tree-entry-main")).toBeInTheDocument();
    expect(fileButton.querySelector(".tree-file-icon")).toBeInTheDocument();
    expect(within(fileRow as HTMLElement).getByText("D")).toHaveClass("tree-file-status");

    expect(container.querySelector(".tree-folder-icon")).not.toBeInTheDocument();
    expect(container.querySelector(".tree-directory-status")).not.toBeInTheDocument();
  });

  it("omits the branch comparison text from the diff tree header", () => {
    render(
      <DiffTreePane
        loading={false}
        nodes={[]}
        onSelectFile={vi.fn()}
        selectedBranch="codex/Prediction-Order"
        selectedFilePath=""
      />,
    );

    expect(screen.queryByText(/vs workspace/i)).not.toBeInTheDocument();
  });

  it("renders file entries as selectable plain text instead of native buttons and ignores clicks with an active selection", () => {
    const onSelectFile = vi.fn();
    render(
      <DiffTreePane
        loading={false}
        nodes={[{ path: "src/task_plan.md", name: "task_plan.md", type: "file", changeType: "added" }]}
        onSelectFile={onSelectFile}
        selectedBranch="main"
      />,
    );

    const entry = screen.getByRole("button", { name: "task_plan.md" });
    expect(entry.tagName).toBe("DIV");

    const getSelectionSpy = vi.spyOn(window, "getSelection").mockReturnValue({
      toString: () => "task_plan.md",
    } as Selection);

    try {
      fireEvent.click(entry);
      expect(onSelectFile).not.toHaveBeenCalled();
    } finally {
      getSelectionSpy.mockRestore();
    }

    fireEvent.click(entry);
    expect(onSelectFile).toHaveBeenCalledWith("src/task_plan.md");
  });

  it("does not reserve an empty file icon slot for directory rows", () => {
    render(
      <DiffTreePane
        loading={false}
        nodes={[
          {
            path: "src",
            name: "src",
            type: "directory",
            children: [],
          },
        ]}
        onSelectFile={vi.fn()}
        selectedBranch="main"
      />,
    );

    const directoryButton = screen.getByRole("button", { name: "src" });

    expect(directoryButton.querySelector(".tree-entry-icon")).not.toBeInTheDocument();
  });

  it("moves selection between visible rows with arrow keys", () => {
    render(<TreeHarness />);

    const fileButton = screen.getByRole("button", { name: "deleted.ts" });
    fileButton.focus();
    fireEvent.keyDown(fileButton, { key: "ArrowUp" });

    expect(screen.getByRole("button", { name: "src/nested" })).toHaveFocus();
  });

  it("toggles a review checkbox and reports the new state with the review progress", () => {
    const onToggleReview = vi.fn();
    render(
      <DiffTreePane
        loading={false}
        nodes={[
          { path: "a.ts", name: "a.ts", type: "file", changeType: "modified", reviewHash: "hash-a", reviewed: false },
          { path: "b.ts", name: "b.ts", type: "file", changeType: "modified", reviewHash: "hash-b", reviewed: true },
        ]}
        onSelectFile={vi.fn()}
        onToggleReview={onToggleReview}
        selectedBranch="main"
      />,
    );

    expect(screen.getByText("1/2 reviewed")).toBeInTheDocument();

    const checkbox = screen.getByRole("checkbox", { name: "Mark a.ts as reviewed" });
    expect(checkbox).not.toBeChecked();

    fireEvent.click(checkbox);

    expect(onToggleReview).toHaveBeenCalledWith(expect.objectContaining({ path: "a.ts" }), true);
    expect(checkbox).toBeChecked();
    expect(screen.getByText("2/2 reviewed")).toBeInTheDocument();
  });

  it("renders spec and test TypeScript filenames in red when enabled", () => {
    render(
      <DiffTreePane
        highlightFilePatterns={["*.spec.ts", "*.test.ts", "*.spec.tsx", "*.test.tsx", "src/**/*.snap"]}
        highlightFilesEnabled={true}
        loading={false}
        nodes={[
          { path: "src/a.spec.ts", name: "a.spec.ts", type: "file", changeType: "modified" },
          { path: "src/b.test.ts", name: "b.test.ts", type: "file", changeType: "modified" },
          { path: "src/c.spec.tsx", name: "c.spec.tsx", type: "file", changeType: "modified" },
          { path: "src/d.test.tsx", name: "d.test.tsx", type: "file", changeType: "modified" },
          { path: "src/__snapshots__/view.snap", name: "view.snap", type: "file", changeType: "modified" },
          { path: "src/c.ts", name: "c.ts", type: "file", changeType: "modified" },
        ]}
        onSelectFile={vi.fn()}
        selectedBranch="main"
      />,
    );

    expect(screen.getByText("a.spec.ts")).toHaveClass("tree-file-label-highlight");
    expect(screen.getByText("b.test.ts")).toHaveClass("tree-file-label-highlight");
    expect(screen.getByText("c.spec.tsx")).toHaveClass("tree-file-label-highlight");
    expect(screen.getByText("d.test.tsx")).toHaveClass("tree-file-label-highlight");
    expect(screen.getByText("view.snap")).toHaveClass("tree-file-label-highlight");
    expect(screen.getByText("c.ts")).not.toHaveClass("tree-file-label-highlight");
  });

  it("does not highlight test filenames when disabled", () => {
    render(
      <DiffTreePane
        highlightFilePatterns={["*.spec.ts"]}
        highlightFilesEnabled={false}
        loading={false}
        nodes={[{ path: "src/a.spec.ts", name: "a.spec.ts", type: "file", changeType: "modified" }]}
        onSelectFile={vi.fn()}
        selectedBranch="main"
      />,
    );

    expect(screen.getByText("a.spec.ts")).not.toHaveClass("tree-file-label-highlight");
  });

  it("renders the richer synced empty state when there are no changed files", () => {
    render(
      <DiffTreePane
        loading={false}
        nodes={[]}
        onSelectFile={vi.fn()}
        selectedBranch="main"
      />,
    );

    expect(screen.getByText("No file changes to review")).toBeInTheDocument();
    expect(
      screen.getByText("The workspace currently matches main. Switch branches or make edits to inspect a new diff."),
    ).toBeInTheDocument();
  });

  it("puts copy absolute path first in a file's context menu and keeps the remote action after it", () => {
    const onCopyAbsolutePath = vi.fn();
    const onUseRemote = vi.fn();
    const { container } = render(
      <DiffTreePane
        loading={false}
        nodes={[{ path: "src/a.ts", name: "a.ts", type: "file", changeType: "modified" }]}
        onCopyAbsolutePath={onCopyAbsolutePath}
        onSelectFile={vi.fn()}
        onUseRemote={onUseRemote}
        selectedBranch="main"
      />,
    );

    fireEvent.contextMenu(screen.getByRole("button", { name: "a.ts" }));

    const menu = container.querySelector(".context-menu") as HTMLElement;
    expect(Array.from(menu.querySelectorAll(".context-menu-item")).map((item) => item.textContent)).toEqual([
      "Copy absolute path",
      "Use Remote",
    ]);

    fireEvent.click(within(menu).getByText("Copy absolute path"));

    expect(onCopyAbsolutePath).toHaveBeenCalledWith("src/a.ts");
    expect(onUseRemote).not.toHaveBeenCalled();
    expect(container.querySelector(".context-menu")).not.toBeInTheDocument();
  });

  it("offers the copy action on directories too, without the file-only remote action", () => {
    const onCopyAbsolutePath = vi.fn();
    const { container } = render(
      <DiffTreePane
        loading={false}
        nodes={[{ path: "src", name: "src", type: "directory", children: [] }]}
        onCopyAbsolutePath={onCopyAbsolutePath}
        onSelectFile={vi.fn()}
        onUseRemote={vi.fn()}
        selectedBranch="main"
      />,
    );

    fireEvent.contextMenu(screen.getByRole("button", { name: "src" }));

    const menu = container.querySelector(".context-menu") as HTMLElement;
    expect(Array.from(menu.querySelectorAll(".context-menu-item")).map((item) => item.textContent)).toEqual([
      "Copy absolute path",
    ]);

    fireEvent.click(within(menu).getByText("Copy absolute path"));

    expect(onCopyAbsolutePath).toHaveBeenCalledWith("src");
  });

  it("flips the context menu above the cursor when it would overflow the viewport bottom", () => {
    const { container } = render(
      <DiffTreePane
        loading={false}
        nodes={[{ path: "src/a.ts", name: "a.ts", type: "file", changeType: "modified" }]}
        onCopyAbsolutePath={vi.fn()}
        onSelectFile={vi.fn()}
        onUseRemote={vi.fn()}
      />,
    );

    const previousInnerHeight = window.innerHeight;
    const previousInnerWidth = window.innerWidth;
    window.innerHeight = 720;
    window.innerWidth = 1280;
    // jsdom has no layout engine, so geometry comes from inline styles instead.
    const rectSpy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      const left = parseFloat(this.style.left) || 0;
      const top = parseFloat(this.style.top) || 0;

      return {
        x: left,
        y: top,
        top,
        right: left + 140,
        bottom: top + 56,
        left,
        width: 140,
        height: 56,
        toJSON: () => ({}),
      } as DOMRect;
    });

    try {
      fireEvent.contextMenu(screen.getByRole("button", { name: "a.ts" }), { clientX: 400, clientY: 700 });

      const menu = container.querySelector(".context-menu") as HTMLElement;
      // 700px cursor + 56px menu would end at 756px, past the 720px viewport:
      // the menu must flip above the cursor (700 - 56) instead.
      expect(menu.style.top).toBe("644px");
      expect(menu.style.left).toBe("400px");
    } finally {
      rectSpy.mockRestore();
      window.innerHeight = previousInnerHeight;
      window.innerWidth = previousInnerWidth;
    }
  });

  it("renders a footer toggle for highlighting files", () => {
    const onHighlightFilesEnabledChange = vi.fn();

    render(
      <DiffTreePane
        defaultHighlightFilePatterns={["*.spec.ts", "*.test.ts"]}
        highlightFilePatterns={["*.spec.ts", "*.test.ts"]}
        highlightFilesEnabled={true}
        loading={false}
        nodes={[]}
        onHighlightFilePatternsChange={vi.fn()}
        onHighlightFilesEnabledChange={onHighlightFilesEnabledChange}
        onSelectFile={vi.fn()}
      />,
    );

    const toggle = screen.getByRole("checkbox", { name: "高亮文件" });
    expect(toggle).toBeChecked();

    fireEvent.click(toggle);

    expect(onHighlightFilesEnabledChange).toHaveBeenCalledWith(false);
  });

  it("edits highlight patterns and restores defaults from the settings dialog", () => {
    const defaultPatterns = ["*.spec.ts", "*.test.ts"];
    const onHighlightFilePatternsChange = vi.fn();

    render(
      <DiffTreePane
        defaultHighlightFilePatterns={defaultPatterns}
        highlightFilePatterns={["*.spec.ts"]}
        highlightFilesEnabled={false}
        loading={false}
        nodes={[]}
        onHighlightFilePatternsChange={onHighlightFilePatternsChange}
        onHighlightFilesEnabledChange={vi.fn()}
        onSelectFile={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "配置高亮规则" }));

    const input = screen.getByRole("textbox", { name: "高亮规则" });
    expect(input).toHaveValue("*.spec.ts");

    fireEvent.change(input, { target: { value: "*.story.tsx, src/**/*.snap" } });

    expect(onHighlightFilePatternsChange).toHaveBeenCalledWith(["*.story.tsx", "src/**/*.snap"]);

    fireEvent.click(screen.getByRole("button", { name: "恢复默认" }));

    expect(onHighlightFilePatternsChange).toHaveBeenCalledWith(defaultPatterns);
  });

  it("keeps a just-typed trailing comma in the highlight pattern input while editing", () => {
    const defaultPatterns = ["*.spec.ts", "*.test.ts"];
    const onHighlightFilePatternsChange = vi.fn();

    const { rerender } = render(
      <DiffTreePane
        defaultHighlightFilePatterns={defaultPatterns}
        highlightFilePatterns={["*.spec.ts"]}
        highlightFilesEnabled={false}
        loading={false}
        nodes={[]}
        onHighlightFilePatternsChange={onHighlightFilePatternsChange}
        onHighlightFilesEnabledChange={vi.fn()}
        onSelectFile={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "配置高亮规则" }));

    const input = screen.getByRole("textbox", { name: "高亮规则" });
    fireEvent.change(input, { target: { value: "*.spec.ts," } });

    rerender(
      <DiffTreePane
        defaultHighlightFilePatterns={defaultPatterns}
        highlightFilePatterns={["*.spec.ts"]}
        highlightFilesEnabled={false}
        loading={false}
        nodes={[]}
        onHighlightFilePatternsChange={onHighlightFilePatternsChange}
        onHighlightFilesEnabledChange={vi.fn()}
        onSelectFile={vi.fn()}
      />,
    );

    expect(input).toHaveValue("*.spec.ts,");
  });

  it("reformats the highlight pattern input to canonical text on blur", () => {
    function Harness() {
      const [patterns, setPatterns] = useState<string[]>(["*.spec.ts"]);
      return (
        <DiffTreePane
          defaultHighlightFilePatterns={["*.spec.ts", "*.test.ts"]}
          highlightFilePatterns={patterns}
          highlightFilesEnabled={false}
          loading={false}
          nodes={[]}
          onHighlightFilePatternsChange={setPatterns}
          onHighlightFilesEnabledChange={vi.fn()}
          onSelectFile={vi.fn()}
        />
      );
    }

    render(<Harness />);

    fireEvent.click(screen.getByRole("button", { name: "配置高亮规则" }));

    const input = screen.getByRole("textbox", { name: "高亮规则" });
    fireEvent.change(input, { target: { value: "*.spec.ts,*.test.ts" } });
    fireEvent.blur(input);

    expect(input).toHaveValue("*.spec.ts, *.test.ts");
  });

  it("toggles directory expansion on double-clicking the directory row without double-toggling from the chevron button", () => {
    render(
      <DiffTreePane
        loading={false}
        nodes={[
          {
            path: "src",
            name: "src",
            type: "directory",
            children: [
              { path: "src/a.ts", name: "a.ts", type: "file", changeType: "modified" },
            ],
          },
        ]}
        onSelectFile={vi.fn()}
        selectedBranch="main"
      />,
    );

    const directoryEntry = screen.getByRole("button", { name: "src" });
    const directoryRow = directoryEntry.closest(".tree-row") as HTMLElement;
    expect(screen.getByRole("button", { name: "a.ts" })).toBeInTheDocument();

    fireEvent.doubleClick(directoryRow);
    expect(screen.queryByRole("button", { name: "a.ts" })).not.toBeInTheDocument();

    fireEvent.doubleClick(directoryEntry);
    expect(screen.getByRole("button", { name: "a.ts" })).toBeInTheDocument();

    const chevron = screen.getByRole("button", { name: "Collapse src" });
    fireEvent.doubleClick(chevron);
    expect(screen.getByRole("button", { name: "a.ts" })).toBeInTheDocument();
  });

  it("selects a file when clicking the trailing status area of its tree row", () => {
    const onSelectFile = vi.fn();
    render(
      <DiffTreePane
        loading={false}
        nodes={[{ path: "src/a.ts", name: "a.ts", type: "file", changeType: "modified" }]}
        onSelectFile={onSelectFile}
        selectedBranch="main"
      />,
    );

    fireEvent.click(screen.getByText("M"));
    expect(onSelectFile).toHaveBeenCalledWith("src/a.ts");
  });

  it("highlights files under directory patterns including copied absolute paths and renders reset button without icon", () => {
    render(
      <DiffTreePane
        defaultHighlightFilePatterns={["*.spec.ts"]}
        highlightFilePatterns={["C:\\repo\\src\\components", "generated/"]}
        highlightFilesEnabled={true}
        loading={false}
        nodes={[
          { path: "src/components/App.tsx", name: "App.tsx", type: "file", changeType: "modified" },
          { path: "packages/a/generated/out.ts", name: "out.ts", type: "file", changeType: "modified" },
          { path: "src/index.ts", name: "index.ts", type: "file", changeType: "modified" },
        ]}
        onHighlightFilePatternsChange={vi.fn()}
        onHighlightFilesEnabledChange={vi.fn()}
        onSelectFile={vi.fn()}
        repoRoot={"C:\\repo"}
      />,
    );

    expect(screen.getByText("App.tsx")).toHaveClass("tree-file-label-highlight");
    expect(screen.getByText("out.ts")).toHaveClass("tree-file-label-highlight");
    expect(screen.getByText("index.ts")).not.toHaveClass("tree-file-label-highlight");

    fireEvent.click(screen.getByRole("button", { name: "配置高亮规则" }));
    const resetButton = screen.getByRole("button", { name: "恢复默认" });
    expect(resetButton).toHaveClass("highlight-settings-reset");
    expect(resetButton).not.toHaveClass("ghost-button");
    expect(resetButton.querySelector("svg")).not.toBeInTheDocument();
  });
});
