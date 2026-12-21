# 调研结论与关键发现

## 后端现状
- `src/server/services/workspaceFileService.ts` 已有 `resolveWorkspacePath`（防目录穿越）和 `writeWorkspaceFile`。
- `src/server/routes/workspaceFile.ts` 目前仅注册了 `POST /api/workspace-file`；新增 `GET /api/workspace-files` 和 `GET /api/workspace-file` 可直接挂在同一个路由注册函数下，无需改动 `createServer.ts`。
- `src/server/services/diffService.ts` 使用 `MAX_DIFF_FILE_BYTES = 256 * 1024`、`buffer.includes(0)` 检测二进制、`git -c core.quotePath=false` 避免中文路径被转义；只读读取保持相同口径。

## 前端现状
- `src/frontend/package.json` 已安装 `@monaco-editor/react@^4.7.0` 和 `lucide-react@^0.542.0`，默认导出的 `Editor` 可直接用于单栏只读视图。
- `src/shared/types.ts` 与 `src/frontend/src/types.ts` 为镜像定义，新增 `WorkspaceFilePayload` 需两处同步。
- `src/frontend/src/styles.css` 采用扁平类命名与 `#f8f8f8` / `#e5e5e5` / `#cce8ff` / `#005fb8` 色板，浮层可复用 `highlight-settings-overlay` / `highlight-settings-modal` 视觉体系。
- `tests/workspaceFileRoute.test.ts` 的 `createHandler` 仅 mock 了 `app.post`，新增 `app.get` 注册后需在测试 helper 中同步补充 `get` 方法收集。
