# 任务计划：评论系统与单文件改动说明

## 目标
为 `diff-worktree` 新增参考 Crit 核心体验的本地行内评论功能（阶段 1）以及由外部 Agent 通过 CLI 预写入缓存的单文件改动说明功能（阶段 2）。

## 已拍板决策
- **评论功能集合**：F1（单行/多行评论）、F2（文件级评论）、F3（全局总评）、F5（行号 `+` 与行高亮/标记）、F6（行内浮窗 + 右侧可折叠评论面板）、F8（文件树未解决计数角标）、F9（CRUD + Resolve/Unresolve + 筛选）、F11（anchor 漂移重定位与 outdated 标记）、F12（本地持久化）、F13（一键复制 Markdown Prompt）、F14（CLI `diff-worktree comments` 读取命令）。
- **评论隔离维度**：按 `repoRoot + currentBranch`（当前工作区分支，detached HEAD 退化为 `HEAD`）隔离，每条评论附带记录 `baseBranch`。
- **单文件改动说明（阶段 2）**：来源 C（仅外部 Agent 通过 CLI 预写入缓存 + 界面右上角按钮 + `Alt+S` 快捷键 + 顶部可折叠摘要条），按 `reviewHash` 关联缓存并提示过期。

## 阶段清单
- [x] 调研现有代码、测试规范与样式体系，完成建档
- [x] 阶段 1A：类型定义 + 评论持久化/漂移重定位服务 + Express API + CLI `comments` 子命令
- [x] 阶段 1B：前端评论 API、编辑器行内交互、右侧可折叠评论面板、文件树计数角标与 Copy Prompt
- [x] 阶段 2：单文件改动说明服务（`summaries.json`）、Express API、CLI `summary` 子命令、Diff 右上角按钮 + `Alt+S` + 顶部可折叠摘要条
- [x] 阶段 3：补全前后端与 CLI 单测，运行 `pnpm test` 与 `pnpm run build` 验证，输出手动测试清单

## 约束条件
- 保持 `src/shared/types.ts` 与 `src/frontend/src/types.ts` 类型一致。
- 沿用 `XDG_CONFIG_HOME / ~/.config/diff-workspace/` 持久化路径规范，不改动 `reviews.json` 现有结构。
- 不拉起任何浏览器工具；所有验证通过 `pnpm test` 与 `pnpm run build`，交付时给用户手动验证清单。
- 严守全局编码规范与项目既有代码风格（一致性优先）。
