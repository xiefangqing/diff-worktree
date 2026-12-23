# 执行进度

- 当前阶段：全部完成，等待最终全量测试与构建确认
- 已完成：
  - 后端请求级 `X-Repo-Root` 解析中间件与 12 个路由适配
  - `src/server/services/repoManagerService.ts` 与 `src/server/routes/repos.ts`
  - `src/cli/commands/start.ts` 绑定 `127.0.0.1` 与记录初始最近仓库
  - 前端 `api/client.ts`、`OpenRepoModal.tsx`、`App.tsx`、`DiffTreePane.tsx`、`BranchPane.tsx`、`styles.css`
  - 补充后端测试 `tests/repoManagerService.test.ts` 与前端测试 `OpenRepoModal.test.tsx` / `App.test.tsx`
  - 更新 `README.md` 与 `README.zh-CN.md`
- 踩坑记录：
  - `DiffTreePane` 与 `DiffViewerPane` 不能共享同一 `summary.repoRoot` 作为 React `key`，已改为 `tree:${repoSwitchNonce}` 与 `viewer:${repoSwitchNonce}`，避免初始加载重挂载与重复 key 警告。
