# Open Git Repo (`Ctrl+O`) 任务计划

## 目标
在本地 Web UI 中支持不重启命令即可随时打开或切换任意 Git 仓库目录（支持快捷键 `Ctrl+O` / `Cmd+O`、最近打开历史、路径输入与子目录自动补全、系统原生文件夹选择器），并通过请求级 `X-Repo-Root` + URL `?repo=` 实现多标签页隔离与切仓防串写。

## 已拍板约束
- 采用主推方案：统一「打开仓库」弹窗（最近打开列表 + 路径输入/子目录补全 + 「浏览文件夹」系统原生选择器）
- 绑定 `127.0.0.1` 本地回环，不支持局域网其他设备访问
- 非 Git 目录运行 `diff-worktree` 启动行为维持现状（直接报错退出）
- 交付后提供手动验收清单，不自行拉起浏览器工具

## 阶段清单
- [x] 阶段 1：核对仓库现状、测试基线与样式风格，建立规划文档
- [x] 阶段 2：后端请求级 `repoRoot` 中间件 + 12 个既有路由适配 + `127.0.0.1` 绑定
- [x] 阶段 3：后端仓库管理服务（`repoManagerService.ts`）与路由（`repos.ts`）：最近历史持久化、目录枚举补全、跨平台原生文件夹选择
- [x] 阶段 4：前端 `api/client.ts`、`OpenRepoModal.tsx`、`App.tsx`、`DiffTreePane.tsx`、`BranchPane.tsx`、`styles.css`（`Ctrl+O` / URL 同步 / 草稿 flush / 切仓重置）
- [x] 阶段 5：补充前后端单元测试与 README / README.zh-CN 文档更新，跑通测试与构建
