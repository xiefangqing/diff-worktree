// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { OpenRepoModal } from "./OpenRepoModal";

afterEach(() => {
  cleanup();
});

describe("OpenRepoModal", () => {
  const recentRepos = [
    {
      path: "/Users/dev/work/alpha",
      name: "alpha",
      lastOpenedAt: "2026-12-23T01:00:00.000Z",
      exists: true,
    },
    {
      path: "/Users/dev/work/beta",
      name: "beta",
      lastOpenedAt: "2026-12-22T01:00:00.000Z",
      exists: true,
    },
    {
      path: "/Users/dev/work/gone",
      name: "gone",
      lastOpenedAt: "2026-12-21T01:00:00.000Z",
      exists: false,
    },
  ];

  it("filters recent repositories, opens the selected one with Enter, and removes entries", () => {
    const onOpenPath = vi.fn();
    const onRemoveRecent = vi.fn();
    const onClose = vi.fn();

    render(
      <OpenRepoModal
        currentRepoRoot="/Users/dev/work/alpha"
        homeDir="/Users/dev"
        onClose={onClose}
        onListDirectories={vi.fn()}
        onOpenPath={onOpenPath}
        onPickFolder={vi.fn()}
        onRemoveRecent={onRemoveRecent}
        open
        opening={false}
        picking={false}
        recentLoading={false}
        recentRepos={recentRepos}
      />,
    );

    expect(screen.getByText("current")).toBeInTheDocument();
    expect(screen.getByText("missing")).toBeInTheDocument();

    const input = screen.getByLabelText("输入或搜索 Git 仓库路径");
    fireEvent.change(input, { target: { value: "beta" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onOpenPath).toHaveBeenCalledWith("/Users/dev/work/beta");

    fireEvent.change(input, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "移除最近仓库 gone" }));
    expect(onRemoveRecent).toHaveBeenCalledWith("/Users/dev/work/gone");

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("switches to directory completion when typing a path and supports drilling into folders", async () => {
    const onOpenPath = vi.fn();
    const onListDirectories = vi.fn().mockResolvedValue({
      baseDir: "/Users/dev/work",
      entries: [
        { name: "nested", path: "/Users/dev/work/nested", isGitRepo: false },
        { name: "service-api", path: "/Users/dev/work/service-api", isGitRepo: true },
      ],
    });

    render(
      <OpenRepoModal
        homeDir="/Users/dev"
        onClose={vi.fn()}
        onListDirectories={onListDirectories}
        onOpenPath={onOpenPath}
        onPickFolder={vi.fn()}
        onRemoveRecent={vi.fn()}
        open
        opening={false}
        picking={false}
        recentLoading={false}
        recentRepos={[]}
      />,
    );

    const input = screen.getByLabelText("输入或搜索 Git 仓库路径");
    fireEvent.change(input, { target: { value: "/Users/dev/work/" } });

    await waitFor(() => {
      expect(onListDirectories).toHaveBeenCalledWith("/Users/dev/work/");
    });
    expect(await screen.findByText("service-api")).toBeInTheDocument();
    expect(screen.getByText("git")).toBeInTheDocument();

    // First entry is a plain folder: Enter drills into it instead of opening as a Git repo.
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onOpenPath).not.toHaveBeenCalled();
    expect(input).toHaveValue("/Users/dev/work/nested/");

    await waitFor(() => {
      expect(onListDirectories).toHaveBeenCalledWith("/Users/dev/work/nested/");
    });

    // Clicking a git repo opens it directly.
    fireEvent.click(await screen.findByText("service-api"));
    expect(onOpenPath).toHaveBeenCalledWith("/Users/dev/work/service-api");
  });

  it("prefills the input with selectedPath when native picker returns a non-git parent directory", async () => {
    const onPickFolder = vi.fn().mockResolvedValue({ selectedPath: "C:\\work\\projects" });
    const onListDirectories = vi.fn().mockResolvedValue({
      baseDir: "C:\\work\\projects",
      entries: [],
    });

    render(
      <OpenRepoModal
        onClose={vi.fn()}
        onListDirectories={onListDirectories}
        onOpenPath={vi.fn()}
        onPickFolder={onPickFolder}
        onRemoveRecent={vi.fn()}
        open
        opening={false}
        picking={false}
        recentLoading={false}
        recentRepos={[]}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "浏览本地文件夹" }));

    const input = screen.getByLabelText("输入或搜索 Git 仓库路径");
    await waitFor(() => {
      expect(input).toHaveValue("C:\\work\\projects\\");
    });
  });

  it("opens the newly pasted path instead of stale directory entries when Enter is pressed during debounce", async () => {
    const onOpenPath = vi.fn();
    const onListDirectories = vi
      .fn()
      .mockResolvedValueOnce({
        baseDir: "/Users/dev/work",
        entries: [
          { name: "stale-repo", path: "/Users/dev/work/stale-repo", isGitRepo: true },
        ],
      })
      .mockImplementationOnce(() => new Promise(() => {}));

    render(
      <OpenRepoModal
        onClose={vi.fn()}
        onListDirectories={onListDirectories}
        onOpenPath={onOpenPath}
        onPickFolder={vi.fn()}
        onRemoveRecent={vi.fn()}
        open
        opening={false}
        picking={false}
        recentLoading={false}
        recentRepos={[]}
      />,
    );

    const input = screen.getByLabelText("输入或搜索 Git 仓库路径");
    fireEvent.change(input, { target: { value: "/Users/dev/work/" } });
    expect(await screen.findByText("stale-repo")).toBeInTheDocument();

    // User immediately pastes another path and hits Enter before the 120ms debounce finishes.
    fireEvent.change(input, { target: { value: "/Users/dev/other/fresh-repo" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onOpenPath).toHaveBeenCalledTimes(1);
    expect(onOpenPath).toHaveBeenCalledWith("/Users/dev/other/fresh-repo");
  });
});
