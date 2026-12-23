// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";

import { getRepoSummary, setActiveRepoRoot } from "./client";

describe("api client X-Repo-Root encoding", () => {
  afterEach(() => {
    setActiveRepoRoot(undefined);
    vi.restoreAllMocks();
  });

  it("URI-encodes non-ASCII repository paths in the X-Repo-Root header", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          repoRoot: "C:\\work\\中文目录\\demo",
          homeDir: "C:\\Users\\dev",
          currentBranch: "main",
          defaultSelectedBranch: "main",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );

    const chinesePath = "C:\\work\\中文目录\\demo";
    setActiveRepoRoot(chinesePath);
    await getRepoSummary();

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [, init] = fetchSpy.mock.calls[0];
    const headers = init?.headers as Headers;
    expect(headers.get("x-repo-root")).toBe(encodeURIComponent(chinesePath));
  });
});
