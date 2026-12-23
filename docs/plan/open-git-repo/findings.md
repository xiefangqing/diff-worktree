# 调研结论与关键约束

## 架构现状
- `src/server/createServer.ts` 原本将 `context.repoRoot: string` 静态传入 12 个 `register*Route(app, context.repoRoot)`。
- 底层所有服务（`gitService`、`diffService`、`workspaceFileService`、`reviewService`、`commentService`、`summaryService`）均为纯函数，按 `repoRoot` 参数工作，持久化文件放在 `~/.config/diff-workspace/` 下且按 `repoRoot` 分桶。
- 唯一进程级副作用：`markdownPreviewService.ts` 中的 `activePreviewProcess`（切仓时后端或显式清理，或暴露关闭接口）。
- `src/cli/commands/start.ts` 原为 `app.listen(port, ...)`，需改为 `app.listen(port, "127.0.0.1", ...)` 锁死本地回环。

## 前端状态与样式规范
- 现有 `QuickOpenModal.tsx` 使用 `quick-open-*` 样式体系与 `lucide-react` 图标；`App.tsx` 用 `window.addEventListener("keydown", ...)` 拦截 `Ctrl+P` / `Cmd+P`。
- `DiffTreePane` 持有 `collapsedPaths`、`reviewOverrides`；`DiffViewerPane` 持有 `fileViewStatesRef`、`composer`、`summaryOpen`。给二者加 `key={activeRepoRoot}` 可在切仓时彻底重置。
- `App.tsx` 有 500ms debounce 自动保存（`draftContent !== persistedContent`），切仓前需先 flush 当前草稿，再切换 `activeRepoRoot`，同时用 `X-Repo-Root` 防止在途请求跨仓串写。
- `sessionStorage` 里 `diff-worktree:selected-branch` / `diff-worktree:selected-file` 需按 `repoRoot` 隔离或在切仓时清理，防止带着旧仓库分支名加载新仓库。

## 跨平台原生文件夹选择
- Windows：PowerShell + C# `Add-Type` 调用 `IFileOpenDialog`（`FOS_PICKFOLDERS`），带前景窗口句柄避免对话框沉在浏览器背后；取消时返回 `cancelled: true` 而非报错。
- macOS：`osascript -e 'POSIX path of (choose folder with prompt "Select a Git repository")'`，退出码 1 且 stderr 含 `-128` 视作取消。
- Linux：依次尝试 `zenity --file-selection --directory` 和 `kdialog --getexistingdirectory`，未安装时返回明确提示。
