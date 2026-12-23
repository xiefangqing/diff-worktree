# diff-worktree

[English](README.md)

`diff-worktree` 是一个从命令行启动的本地 Git 工作区审阅工具。它会在当前仓库启动一个本地 Web UI，把工作区与选定的本地分支做并排 diff，支持直接编辑落盘、记录审阅评论、缓存单文件变更摘要，以及随时只读查看仓库内的任意文件。

![diff-worktree UI](docs/images/diff-worktree-ui.png)

## 功能

- **可折叠分支面板**：展示本地分支、当前分支、upstream 状态与 ahead/behind 计数；支持刷新仓库、快进更新可更新的本地分支、删除非当前分支。默认收起，可从变更树顶栏按需展开。
- **工作区变更树**：按目录分组展示新增、修改、删除、重命名文件，显示各文件未解决评论数；右键支持复制绝对路径或通过 `Use Remote` 还原为目标分支版本。
- **并排 diff 与直接编辑**：左侧为目标分支、右侧为本地工作区（Monaco Editor 渲染），支持变更跳转、展开/折叠未变更区域，右侧编辑会自动写回本地文件。
- **审阅进度追踪**：可勾选文件标记为 `reviewed`，文件内容变动后审阅状态自动失效。
- **文件高亮规则**：支持 glob 与目录路径规则高亮重点文件（默认 `CLAUDE.md`、`AGENTS.md`、`docs/`），兼容 `./` 前缀与仓库绝对路径自动裁剪。
- **快速打开任意文件（`Ctrl+P` / `Cmd+P`）**：支持多关键字搜索仓库内所有未被忽略的文件；未修改文件以只读单栏编辑器打开，已修改文件直接跳到对应 diff。
- **切换 Git 仓库（`Ctrl+O` / `Cmd+O`）**：无需重启命令即可在页面内切换其他本地 Git 仓库，支持最近打开历史、路径输入与子目录自动补全、系统原生文件夹选择器，并同步到 URL `?repo=` 参数，多标签页互不干扰。
- **结构化审阅评论**：支持行级、多行选区、文件级与整体评论；代码编辑后基于锚点自动重定位行号，支持标记已解决/重开，并可一键 `Copy Prompt` 导出 Markdown 提示词给 AI 处理。评论按仓库和当前分支持久化保存。
- **文件变更摘要缓存（`Alt+S`）**：查看当前文件的缓存变更摘要，通过 reviewHash 自动检测摘要是否过期；支持一键复制单文件或批量 AI 总结提示词，通过 CLI 写回缓存并局部刷新。
- **Markdown 预览**：在非删除状态的 `.md` 文件（diff 视图与只读视图均可）点击 `Preview`，先保存未落盘草稿再调用 `@xiefangqing/md-preview` 本地预览，服务退出时自动关闭预览进程。

## 使用

在 Git 仓库目录中启动本地 Web UI：

```sh
npx @xiefangqing/diff-worktree
```

启动后会输出本地访问地址，并默认打开浏览器。也可以指定仓库路径或参数：

```sh
npx @xiefangqing/diff-worktree /path/to/repo
npx @xiefangqing/diff-worktree --port 3000
npx @xiefangqing/diff-worktree --no-open
```

### 启动参数

| 参数 | 说明 |
| --- | --- |
| `[cwd]` | 要打开的 Git 仓库路径，默认是当前目录 |
| `--port <port>` | 指定本地 Web 服务端口，默认自动选择可用端口 |
| `--no-open` | 启动后不自动打开浏览器 |

### CLI 子命令

查看当前分支保存的审阅评论：

```sh
diff-worktree comments [cwd]
diff-worktree comments --all
diff-worktree comments --json
```

| 参数 | 说明 |
| --- | --- |
| `--all` | 包含已解决评论（默认仅输出未解决评论） |
| `--json` | 以 JSON 格式输出 |

读取、写入、批量导入或清理当前分支的文件变更摘要缓存：

```sh
diff-worktree summary [cwd]
diff-worktree summary --set "src/app.ts" --base "main" --text "改动摘要"
diff-worktree summary --file summaries.json --base "main"
diff-worktree summary --clear "src/app.ts"
diff-worktree summary --clear
```

| 参数 | 说明 |
| --- | --- |
| `--set <path>` | 指定要写入摘要的文件路径（配合 `--text` 使用） |
| `--text <summary>` | 与 `--set` 搭配使用的摘要正文 |
| `--file <jsonPath>` | 从 JSON 文件批量导入，支持对象（`{ "<path>": "<summary>" }`）或数组（`[{ path, summary, baseBranch? }]`）格式 |
| `--base <branch>` | 计算 `reviewHash` 所用的基准分支（默认使用当前分支） |
| `--clear [path]` | 清理单个文件的摘要；不传路径时清理当前分支全部摘要 |
| `--json` | 以 JSON 格式输出 |

> 评论、摘要与审阅勾选状态保存在 `$XDG_CONFIG_HOME/diff-workspace/`（未设置时为 `~/.config/diff-workspace/`）。

## 快捷键

| 快捷键 | 作用 |
| --- | --- |
| `Ctrl+O` / `Cmd+O` | 打开或切换本地 Git 仓库 |
| `Ctrl+P` / `Cmd+P` | 打开仓库文件快搜 |
| `Alt+S` | 展开/收起当前 diff 文件的变更摘要 |
| `Ctrl+Enter` / `Cmd+Enter` | 提交新建或编辑中的评论 |
| `Esc` | 关闭弹窗或取消评论输入 |

## 工作方式

1. 需要切换目标分支时，点击变更树左上角按钮展开 `Target` 分支面板。
2. 在变更树中浏览改动文件，或按 `Ctrl+P` / `Cmd+P` 只读查看任意未修改文件。
3. 在右侧并排 diff 视图中检查改动、直接编辑落盘，或对 Markdown 文件点击 `Preview` 实时预览。
4. 点击行号或框选多行添加评论，审阅结束后点击 `Copy Prompt` 或运行 `diff-worktree comments` 把未解决意见交给 AI 处理。
5. 按 `Alt+S` 查看或生成文件变更摘要，并在变更树中勾选完成审阅的文件。

## 本地开发

```sh
pnpm install
pnpm run build
pnpm run dev
```

构建发布包：

```sh
pnpm run build
```

## 发布到 npm

npm 包名为 `@xiefangqing/diff-worktree`，安装后的命令名为 `diff-worktree`。

在仓库根目录执行发布前检查：

```sh
pnpm test
pnpm run build
npm pack --dry-run
npm publish --dry-run
```

确认打包清单包含 `dist/main.js`、`dist/frontend/index.html` 和前端资源。在临时目录安装打包后的 tarball，检查 `diff-worktree --help`、`diff-worktree --version`，并用 `--no-open` 指定 Git 仓库验证启动。打开输出的地址，手动确认分支列表和文件差异正常显示。

发布前先在 npm 账号设置中启用双因素认证（2FA）。登录 npm 官方源，确认账号为 `xiefangqing`，再发布：

```sh
npm login --registry=https://registry.npmjs.org/
npm whoami --registry=https://registry.npmjs.org/
npm publish
npm view @xiefangqing/diff-worktree name version dist-tags --registry=https://registry.npmjs.org/
npx --registry=https://registry.npmjs.org/ @xiefangqing/diff-worktree --help
```

`publishConfig` 已指定官方源和公开访问。发布时会通过 `prepublishOnly` 自动构建。仅登录账号还不够：未启用 2FA、也未使用允许绕过 2FA 的细粒度令牌时，npm 会拒绝直接发布。手动发布使用 2FA，并按提示完成认证即可。

后续发布前，同步更新 `package.json` 和 `src/cli/main.ts` 中的版本号。已发布的包名与版本组合不能重复使用；发布出错时应修复后发布新版本，必要时将问题版本标记为弃用。
