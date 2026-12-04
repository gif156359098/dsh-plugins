# dsh-plugins

DSH 私有插件 monorepo。一个功能一个插件包，均为**双面包**结构：host 侧（`src/index.ts`，node ESM，注册设置 / 路由 / 服务）+ 浏览器侧（`src/client/`，构建后经 `/plugins/<id>/client.js` 运行时加载）。依赖对齐运行环境：`@deepseek-ai/*` **0.2.2-rc.5**、cordis 4.1.0、schemastery 3.19.0。

## 活跃插件

每个插件的用途与用法见各自 README。

| 包                       | 说明                                                             | 文档                                              |
| ------------------------ | ---------------------------------------------------------------- | ------------------------------------------------- |
| `dsh-input-history`      | 输入历史：↑/↓ 回忆并复用历史输入（「历史 n/m」徽标）             | [文档](packages/dsh-input-history/README.md)      |
| `dsh-turn-status`        | 状态短语：把 AI 工作状态文案换成随机趣味短语，可自定义           | [文档](packages/dsh-turn-status/README.md)        |
| `dsh-model-seat`         | 模型工具行：模型 / 推理等级 / 团队协作三控件常驻输入框           | [文档](packages/dsh-model-seat/README.md)         |
| `dsh-quick-phrases`      | 快捷短语：一键插入或发送常用回复，可从最近输入提炼               | [文档](packages/dsh-quick-phrases/README.md)      |
| `dsh-session-navigation` | 会话导航：会话行标签与分支徽标 + 会话地图 + 命令面板             | [文档](packages/dsh-session-navigation/README.md) |
| `dsh-subagent-info`      | 子智能体信息：在环境面板 / 顶部浮窗 / 只读底栏显示模型与推理等级 | [文档](packages/dsh-subagent-info/README.md)      |
| `dsh-subagent-models`    | 子代理模型：让旧会话的子代理模型列表跟上最新配置                 | [文档](packages/dsh-subagent-models/README.md)    |
| `dsh-search-lib`         | 插件共享搜索库（非插件）：MCP 直连 + 算法预选                    | —                                                 |

## 目录结构

```text
packages/          活跃插件（双面包：host src/index.ts + 浏览器 src/client/）
docs/              设计文档、教训索引、专项调研
scripts/           打包、安装、发布、浏览器探针与本地补丁脚本
```

## 快速开始

```bash
pnpm install                  # 一次性安装全部依赖（prepare 自动构建各插件 lib/）
pnpm build && pnpm typecheck  # 全部插件构建 + 类型检查
pnpm lint && pnpm format      # ESLint + Prettier
pnpm test                     # vitest（需在普通终端运行，DSH 沙箱内 fork/exec 受限）
```

单个插件：`pnpm --filter @gif156359098/dsh-xxx build|typecheck|test`。

## 装进 profile

插件装在 `$DSH_HOME/profiles/<name>`（默认 `~/.dsh`）。三种方式：

- **开发期（tarball）**：`pnpm pack:local` → `pnpm install:local`（桌面客户端用 `pnpm install:local:desktop`）。
- **同机调试（link）**：`dsh plugin --profile web add link:<仓库绝对路径>/packages/<pkg>`。
- **跨电脑（git 直装）**：用 `scripts/publish-git.mjs` 生成 `release/<pkg>` 分支后安装。

桌面 `desktop` profile 被 Electron 应用独占，只走 tarball 直接模式。细节与坑见 `AGENTS.md`。

## 开发与验证

- 提交前 `pnpm build && pnpm typecheck`、`pnpm lint && pnpm format` 必须通过。
- 浏览器端行为用无头 Chrome + CDP 工装断言，例如 `node scripts/browser-probe.mjs --scenario conversation`；DOM 契约与铁律见 `AGENTS.md`「浏览器端自动验证」。
- 本地性能补丁（官方包直改）：`scripts/dsh-local-patches.mjs --apply|--revert`，根因见 `docs/dsh-local-perf-patches.md`。

## 分发与发布

插件**从未发布 npm**。当前分发方式只有三种：git 直装（`release/<pkg>` 分支）、本地 tarball、link 直连。计划待插件稳定且 DSH 官方出正式稳定版后再做 npm 上架。

## 文档维护

- 本 README 只做「仓库地图 + 上手路径」；开发规则、UI 一致性、探针铁律一律以 [`AGENTS.md`](AGENTS.md) 为准。
- 教训速查（82 条症状→规则）在 [`docs/lessons-index.md`](docs/lessons-index.md)，完整现场在 `docs/lessons-history.md`。
- 新增 / 退役插件、依赖大版本、profile 安装方式变化时，同步更新本文件与 `AGENTS.md`。
