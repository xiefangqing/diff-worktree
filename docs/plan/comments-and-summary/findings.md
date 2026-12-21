# 调研与技术发现

## 项目架构要点
- 前后端共享类型同时存在于 `src/shared/types.ts`（后端使用）和 `src/frontend/src/types.ts`（前端独立 tsconfig，需保持同步）。
- 后端配置持久化集中在 `XDG_CONFIG_HOME || ~/.config` 下的 `diff-workspace/` 目录（参考 `src/server/services/reviewService.ts`）。
- `getCurrentBranch(repoRoot)` 调用 `git branch --show-current`，detached HEAD 下返回空字符串，用作存储 key 时需规范化为 `"HEAD"`。
- `DiffFilePayload` 目前不含 `reviewHash`，若摘要需按 `reviewHash` 判定是否最新，前端已可在 `diffTree` 节点上拿到 `reviewHash`（或在 `getDiffFile` 响应里补充 `reviewHash` 字段，两者结合更直接可靠）。
- `App.test.tsx` mock 了 `./api/client` 与 `./components/DiffViewerPane`，新增 API 函数后必须同步补到 `App.test.tsx` 的 `api` mock 中（给默认 resolved value），防止既有测试回归失败。
- `DiffViewerPane.test.tsx` mock 了 `@monaco-editor/react` 的 `DiffEditor`，其中 `fakeModifiedEditor` 需要兼容新增调用的方法（或组件里用可选调用 / 同步补到测试 mock）。

## 设计细节
- **行号漂移重定位（F11）**：
  - 创建行内评论时记录 `startLine`、`endLine` 和原始代码片段 `anchor`（目标起止行的原文）。
  - 每次读取当前文件或渲染评论时，将当前文件内容按行切分，若原 `[startLine, endLine]` 行内容与 `anchor` 一致则正常定位；若不一致，在全文里搜索与 `anchor` 完整匹配的行段（优先取离原 `startLine` 最近的匹配），命中则更新展示行号（`resolvedStartLine`/`resolvedEndLine` + `relocated: true`），完全找不到则标记 `outdated: true`。
- **单文件改动说明（阶段 2，来源 C）**：
  - 存储在 `~/.config/diff-workspace/summaries.json`，结构按 `{ [repoRoot]: { [branchKey]: { [filePath]: FileSummaryEntry } } }` 组织，每条包含 `path`、`summary`、`updatedAt`、`reviewHash?`、`baseBranch?`。
  - CLI `diff-worktree summary` 支持：
    - `--set <file> --text <summary>`（或 `--stdin` / `--file <jsonPath>` 批量写入），可选 `--base <branch>`，CLI 会自动为当前 repo 算 `reviewHash` 存入。
    - 不带 `--set` 时列出当前仓库当前分支已缓存的摘要（支持 `--json`）。
    - `--clear [file]` 清理单个文件或当前分支全部摘要。
  - 前端点右上角按钮或按 `Alt+S` 展开顶部可折叠摘要条；如果当前文件有摘要且 `reviewHash` 与当前文件一致直接显示，不一致则同时展示原摘要和「文件内容已变化，摘要可能过期」提示；无摘要时显示简短提示和一条可复制的 CLI 写入示例命令。
