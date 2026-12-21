// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ReviewComment } from "../types";
import { CommentPanel } from "./CommentPanel";

const sampleComments: ReviewComment[] = [
  {
    id: "c_review",
    scope: "review",
    body: "Overall architecture looks good",
    resolved: false,
    createdAt: "2026-12-21T00:00:00.000Z",
    updatedAt: "2026-12-21T00:00:00.000Z",
  },
  {
    id: "c_line",
    scope: "line",
    path: "src/a.ts",
    startLine: 4,
    endLine: 5,
    anchor: "const x = 1;",
    body: "Rename x to count",
    resolved: false,
    createdAt: "2026-12-21T00:01:00.000Z",
    updatedAt: "2026-12-21T00:01:00.000Z",
  },
  {
    id: "c_resolved",
    scope: "file",
    path: "src/b.ts",
    body: "Done item",
    resolved: true,
    createdAt: "2026-12-21T00:02:00.000Z",
    updatedAt: "2026-12-21T00:02:00.000Z",
  },
];

describe("CommentPanel", () => {
  afterEach(() => {
    cleanup();
  });

  it("filters comments by status and scope, and supports creating/editing/resolving/deleting", async () => {
    const onCreateComment = vi.fn().mockResolvedValue(undefined);
    const onUpdateComment = vi.fn().mockResolvedValue(undefined);
    const onToggleResolved = vi.fn().mockResolvedValue(undefined);
    const onDeleteComment = vi.fn().mockResolvedValue(undefined);
    const onJumpToComment = vi.fn();

    render(
      <CommentPanel
        comments={sampleComments}
        currentBranch="feat/comments"
        currentFileContent={"a\nb\nc\nconst x = 1;\n"}
        onClose={vi.fn()}
        onCopyPrompt={vi.fn().mockResolvedValue(true)}
        onCreateComment={onCreateComment}
        onDeleteComment={onDeleteComment}
        onJumpToComment={onJumpToComment}
        onToggleResolved={onToggleResolved}
        onUpdateComment={onUpdateComment}
        selectedFilePath="src/a.ts"
      />,
    );

    expect(screen.getByText("Overall architecture looks good")).toBeInTheDocument();
    expect(screen.getByText("Rename x to count")).toBeInTheDocument();
    expect(screen.queryByText("Done item")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "All (2)" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Current file (1)" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Current file (1)" }));
    expect(screen.queryByText("Overall architecture looks good")).not.toBeInTheDocument();
    expect(screen.getByText("Rename x to count")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "L4 · src/a.ts" }));
    expect(onJumpToComment).toHaveBeenCalledWith(sampleComments[1], 4);

    fireEvent.click(screen.getByRole("button", { name: "Overall review" }));
    fireEvent.change(screen.getByRole("textbox", { name: "New comment text" }), {
      target: { value: "Check edge cases" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add comment" }));

    await waitFor(() => {
      expect(onCreateComment).toHaveBeenCalledWith({
        scope: "review",
        path: undefined,
        body: "Check edge cases",
      });
    });

    fireEvent.click(screen.getByRole("button", { name: "Resolve" }));
    expect(onToggleResolved).toHaveBeenCalledWith(sampleComments[1]);

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Edit comment text" }), {
      target: { value: "Updated body" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(onUpdateComment).toHaveBeenCalledWith("c_line", "Updated body");
    });

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(onDeleteComment).toHaveBeenCalledWith("c_line");
  });

  it("falls back to a manual prompt textarea when clipboard copy fails", async () => {
    const onCopyPrompt = vi.fn().mockResolvedValue(false);

    render(
      <CommentPanel
        comments={sampleComments}
        currentBranch="feat/comments"
        onClose={vi.fn()}
        onCopyPrompt={onCopyPrompt}
        onCreateComment={vi.fn().mockResolvedValue(undefined)}
        onDeleteComment={vi.fn().mockResolvedValue(undefined)}
        onJumpToComment={vi.fn()}
        onToggleResolved={vi.fn().mockResolvedValue(undefined)}
        onUpdateComment={vi.fn().mockResolvedValue(undefined)}
        selectedFilePath="src/a.ts"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Copy Prompt" }));

    const fallback = (await screen.findByRole("textbox", {
      name: "Generated review prompt",
    })) as HTMLTextAreaElement;
    expect(fallback.value).toContain("Rename x to count");
  });

  it("focuses the textarea when clicking Overall review, File comment, or Edit and submits with Ctrl+Enter", async () => {
    const onCreateComment = vi.fn().mockResolvedValue(undefined);
    const onUpdateComment = vi.fn().mockResolvedValue(undefined);

    render(
      <CommentPanel
        comments={sampleComments}
        currentBranch="feat/comments"
        onClose={vi.fn()}
        onCopyPrompt={vi.fn().mockResolvedValue(true)}
        onCreateComment={onCreateComment}
        onDeleteComment={vi.fn().mockResolvedValue(undefined)}
        onJumpToComment={vi.fn()}
        onToggleResolved={vi.fn().mockResolvedValue(undefined)}
        onUpdateComment={onUpdateComment}
        selectedFilePath="src/a.ts"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Overall review" }));
    const composerInput = screen.getByRole("textbox", { name: "New comment text" });
    expect(composerInput).toHaveFocus();

    fireEvent.click(screen.getByRole("button", { name: "File comment" }));
    expect(screen.getByRole("textbox", { name: "New comment text" })).toHaveFocus();

    fireEvent.change(composerInput, { target: { value: "File feedback" } });
    fireEvent.keyDown(composerInput, { key: "Enter", ctrlKey: true });

    await waitFor(() => {
      expect(onCreateComment).toHaveBeenCalledWith({
        scope: "file",
        path: "src/a.ts",
        body: "File feedback",
      });
    });

    fireEvent.click(screen.getAllByRole("button", { name: "Edit" })[0]);
    const editInput = screen.getByRole("textbox", { name: "Edit comment text" }) as HTMLTextAreaElement;
    expect(editInput).toHaveFocus();
    expect(editInput.selectionStart).toBe(editInput.value.length);

    fireEvent.change(editInput, { target: { value: "Edited via shortcut" } });
    fireEvent.keyDown(editInput, { key: "Enter", ctrlKey: true });

    await waitFor(() => {
      expect(onUpdateComment).toHaveBeenCalledWith("c_review", "Edited via shortcut");
    });
  });

  it("triggers onClearComments from the header button and disables it when empty", async () => {
    const onClearComments = vi.fn().mockResolvedValue(undefined);
    const { rerender } = render(
      <CommentPanel
        comments={sampleComments}
        currentBranch="feat/comments"
        onClearComments={onClearComments}
        onClose={vi.fn()}
        onCopyPrompt={vi.fn().mockResolvedValue(true)}
        onCreateComment={vi.fn().mockResolvedValue(undefined)}
        onDeleteComment={vi.fn().mockResolvedValue(undefined)}
        onJumpToComment={vi.fn()}
        onToggleResolved={vi.fn().mockResolvedValue(undefined)}
        onUpdateComment={vi.fn().mockResolvedValue(undefined)}
        selectedFilePath="src/a.ts"
      />,
    );

    const clearButton = screen.getByRole("button", { name: "Clear all comments" });
    expect(clearButton).toBeEnabled();
    fireEvent.click(clearButton);

    await waitFor(() => {
      expect(onClearComments).toHaveBeenCalledTimes(1);
    });

    rerender(
      <CommentPanel
        comments={[]}
        currentBranch="feat/comments"
        onClearComments={onClearComments}
        onClose={vi.fn()}
        onCopyPrompt={vi.fn().mockResolvedValue(true)}
        onCreateComment={vi.fn().mockResolvedValue(undefined)}
        onDeleteComment={vi.fn().mockResolvedValue(undefined)}
        onJumpToComment={vi.fn()}
        onToggleResolved={vi.fn().mockResolvedValue(undefined)}
        onUpdateComment={vi.fn().mockResolvedValue(undefined)}
        selectedFilePath="src/a.ts"
      />,
    );

    expect(screen.getByRole("button", { name: "Clear all comments" })).toBeDisabled();
  });

  it("updates scope counts with Open/All status filter, excludes review and other-file comments from Current file, and hides zero counts", () => {
    const { container, rerender } = render(
      <CommentPanel
        comments={[
          ...sampleComments,
          {
            id: "c_current_file",
            scope: "file",
            path: "src/a.ts",
            body: "Current file note",
            resolved: false,
            createdAt: "2026-12-21T00:03:00.000Z",
            updatedAt: "2026-12-21T00:03:00.000Z",
          },
          {
            id: "c_other_file",
            scope: "file",
            path: "src/c.ts",
            body: "Other file note",
            resolved: false,
            createdAt: "2026-12-21T00:04:00.000Z",
            updatedAt: "2026-12-21T00:04:00.000Z",
          },
        ]}
        currentBranch="feat/comments"
        onClose={vi.fn()}
        onCopyPrompt={vi.fn().mockResolvedValue(true)}
        onCreateComment={vi.fn().mockResolvedValue(undefined)}
        onDeleteComment={vi.fn().mockResolvedValue(undefined)}
        onJumpToComment={vi.fn()}
        onToggleResolved={vi.fn().mockResolvedValue(undefined)}
        onUpdateComment={vi.fn().mockResolvedValue(undefined)}
        selectedFilePath="src/a.ts"
      />,
    );

    expect(container.querySelector(".comment-count-pill")).not.toBeInTheDocument();
    // Open filter: 4 unresolved total (review + src/a.ts line + src/a.ts file + src/c.ts file);
    // Current file (src/a.ts) includes line + file comments on src/a.ts only (2).
    expect(screen.getByRole("button", { name: "All (4)" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Current file (2)" })).toBeInTheDocument();

    // Switch status filter to All: includes the resolved comment on src/b.ts -> All (5), Current file still (2).
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    expect(screen.getByRole("button", { name: "All (5)" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Current file (2)" })).toBeInTheDocument();

    // Switch selected file to src/b.ts: under All status it has 1 resolved comment; under Open status it has 0 -> hides (0).
    rerender(
      <CommentPanel
        comments={sampleComments}
        currentBranch="feat/comments"
        onClose={vi.fn()}
        onCopyPrompt={vi.fn().mockResolvedValue(true)}
        onCreateComment={vi.fn().mockResolvedValue(undefined)}
        onDeleteComment={vi.fn().mockResolvedValue(undefined)}
        onJumpToComment={vi.fn()}
        onToggleResolved={vi.fn().mockResolvedValue(undefined)}
        onUpdateComment={vi.fn().mockResolvedValue(undefined)}
        selectedFilePath="src/b.ts"
      />,
    );
    expect(screen.getByRole("button", { name: "All (3)" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Current file (1)" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    expect(screen.getByRole("button", { name: "All (2)" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Current file" })).toBeInTheDocument();

    // When all counts are 0, neither tab shows (0).
    rerender(
      <CommentPanel
        comments={[]}
        currentBranch="feat/comments"
        onClose={vi.fn()}
        onCopyPrompt={vi.fn().mockResolvedValue(true)}
        onCreateComment={vi.fn().mockResolvedValue(undefined)}
        onDeleteComment={vi.fn().mockResolvedValue(undefined)}
        onJumpToComment={vi.fn()}
        onToggleResolved={vi.fn().mockResolvedValue(undefined)}
        onUpdateComment={vi.fn().mockResolvedValue(undefined)}
        selectedFilePath="src/b.ts"
      />,
    );
    expect(screen.getAllByRole("button", { name: "All" })).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Current file" })).toBeInTheDocument();
  });

  it("resets scope filter to All when selectedFilePath becomes undefined and handles submit failures gracefully", async () => {
    const onCreateComment = vi.fn().mockRejectedValue(new Error("network failed"));
    const { rerender } = render(
      <CommentPanel
        comments={sampleComments}
        currentBranch="feat/comments"
        onClose={vi.fn()}
        onCopyPrompt={vi.fn().mockResolvedValue(true)}
        onCreateComment={onCreateComment}
        onDeleteComment={vi.fn().mockResolvedValue(undefined)}
        onJumpToComment={vi.fn()}
        onToggleResolved={vi.fn().mockResolvedValue(undefined)}
        onUpdateComment={vi.fn().mockResolvedValue(undefined)}
        selectedFilePath="src/a.ts"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Current file (1)" }));
    expect(screen.queryByText("Overall architecture looks good")).not.toBeInTheDocument();

    rerender(
      <CommentPanel
        comments={sampleComments}
        currentBranch="feat/comments"
        onClose={vi.fn()}
        onCopyPrompt={vi.fn().mockResolvedValue(true)}
        onCreateComment={onCreateComment}
        onDeleteComment={vi.fn().mockResolvedValue(undefined)}
        onJumpToComment={vi.fn()}
        onToggleResolved={vi.fn().mockResolvedValue(undefined)}
        onUpdateComment={vi.fn().mockResolvedValue(undefined)}
        selectedFilePath={undefined}
      />,
    );

    expect(screen.getByText("Overall architecture looks good")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Overall review" }));
    fireEvent.change(screen.getByLabelText("New comment text"), {
      target: { value: "Keep draft on error" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add comment" }));

    await waitFor(() => {
      expect(onCreateComment).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByLabelText("New comment text")).toHaveValue("Keep draft on error");
  });
});
