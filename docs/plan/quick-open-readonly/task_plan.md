# Quick Open 只读查看未修改文件

## 目标
在不改动现有改动树结构、审阅进度和持久化格式的前提下，支持通过 Quick Open 搜索浮层（`Ctrl+P` / 树顶栏按钮）快速查找仓库内任意未修改文件，并在右侧以单栏只读 Monaco 编辑器查看。

## 已拍板方案决策
- 入口：主推方案（Quick Open 搜索浮层，`Ctrl+P` / `⌘P` + 树顶栏搜索图标）
- 编辑权限：纯只读（`readOnly: true`，不触发写盘、不联动评论与 `reviewHash`）
- 选中已修改文件时直接跳转现有 Diff 视图；选中未修改文件时在右侧单栏只读查看，点击左侧改动树或「Back to diff」即时切回原 Diff。

## 阶段清单
- [x] 阶段 1：核对仓库现状并建档
- [x] 阶段 2：后端新增工作区文件列表与只读读取接口（`GET /api/workspace-files`、`GET /api/workspace-file`）
- [x] 阶段 3：同步共享/前端类型与 API 封装
- [x] 阶段 4：新增 `QuickOpenModal` 并在 `DiffTreePane` 顶栏接入入口
- [x] 阶段 5：在 `DiffViewerPane` 与 `App` 接入单栏只读视图及状态联动、样式
- [x] 阶段 6：补齐后端与前端单测，运行 `pnpm test` 与 `pnpm run build` 验证

## 约束条件
- 严格遵循现有扁平 CSS 风格与色值，不引入新 npm 依赖。
- 仓库存在未提交的其他功能改动，只修改本需求相关文件，不触碰无关改动。
- 中文路径需使用 `git -c core.quotePath=false`，路径校验复用 `resolveWorkspacePath`。
