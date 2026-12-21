// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { QuickOpenModal } from "./QuickOpenModal";

afterEach(() => {
  cleanup();
});

describe("QuickOpenModal", () => {
  const sampleFiles = [
    "docs/guide.md",
    "src/frontend/src/App.tsx",
    "src/server/services/diffService.ts",
    "src/server/services/workspaceFileService.ts",
  ];

  it("prioritizes filename matches and supports multi-token filtering", () => {
    const onSelectFile = vi.fn();

    render(
      <QuickOpenModal
        changedPaths={new Set(["src/frontend/src/App.tsx"])}
        files={sampleFiles}
        loading={false}
        onClose={vi.fn()}
        onSelectFile={onSelectFile}
        open
      />,
    );

    const input = screen.getByLabelText("搜索仓库文件");
    fireEvent.change(input, { target: { value: "service diff" } });

    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(1);
    expect(options[0]).toHaveAttribute("title", "src/server/services/diffService.ts");

    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSelectFile).toHaveBeenCalledWith("src/server/services/diffService.ts");
  });

  it("navigates results with arrow keys and closes on Escape", () => {
    const onClose = vi.fn();
    const onSelectFile = vi.fn();

    render(
      <QuickOpenModal
        changedPaths={new Set(["src/frontend/src/App.tsx"])}
        files={sampleFiles}
        loading={false}
        onClose={onClose}
        onSelectFile={onSelectFile}
        open
      />,
    );

    const input = screen.getByLabelText("搜索仓库文件");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onSelectFile).toHaveBeenCalledWith("src/frontend/src/App.tsx");

    fireEvent.keyDown(input, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);

    input.blur();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("marks changed files and renders loading/error states", () => {
    const { rerender } = render(
      <QuickOpenModal
        changedPaths={new Set(["src/frontend/src/App.tsx"])}
        files={sampleFiles}
        loading={false}
        onClose={vi.fn()}
        onSelectFile={vi.fn()}
        open
      />,
    );

    expect(screen.getByText("changed")).toBeInTheDocument();

    rerender(
      <QuickOpenModal
        files={[]}
        loading
        onClose={vi.fn()}
        onSelectFile={vi.fn()}
        open
      />,
    );
    expect(screen.getByText("正在加载仓库文件列表...")).toBeInTheDocument();

    rerender(
      <QuickOpenModal
        error="Failed to list files"
        files={[]}
        loading={false}
        onClose={vi.fn()}
        onSelectFile={vi.fn()}
        open
      />,
    );
    expect(screen.getByText("Failed to list files")).toBeInTheDocument();
  });
});
