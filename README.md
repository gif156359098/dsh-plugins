# dsh-plugins

DeepSeek Harness（DSH）插件集合。一个功能一个包，全部发布在同一个 npm scope 下：

```text
@sb156359098/dsh-input-history
@sb156359098/dsh-turn-status
...
```

一个仓库容纳全部插件（monorepo，pnpm workspace），不按插件拆仓库。

## 安装插件

```bash
dsh plugin --profile web add @sb156359098/dsh-turn-status
dsh plugin --profile desktop add @sb156359098/dsh-turn-status
```

> 如果你的 npm 用的是镜像源（如 npmmirror），新发布的 scoped 包可能尚未同步，
> 安装时可临时指定官方源：`dsh plugin --profile web add @sb156359098/dsh-turn-status --registry=https://registry.npmjs.org`。

## 插件清单

| 包                                                                                                         | 说明                                                             | 文档                                                |
| ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | --------------------------------------------------- |
| [`@sb156359098/dsh-input-history`](https://www.npmjs.com/package/@sb156359098/dsh-input-history)           | 输入历史：↑/↓ 回忆并复用历史输入（「历史 n/m」徽标）             | [文档](./packages/dsh-input-history/README.md)      |
| [`@sb156359098/dsh-turn-status`](https://www.npmjs.com/package/@sb156359098/dsh-turn-status)               | 状态短语：把 AI 工作状态文案换成随机趣味短语，可自定义           | [文档](./packages/dsh-turn-status/README.md)        |
| [`@sb156359098/dsh-model-seat`](https://www.npmjs.com/package/@sb156359098/dsh-model-seat)                 | 模型工具行：模型 / 推理等级 / 团队协作三控件常驻输入框           | [文档](./packages/dsh-model-seat/README.md)         |
| [`@sb156359098/dsh-quick-phrases`](https://www.npmjs.com/package/@sb156359098/dsh-quick-phrases)           | 快捷短语：一键插入或发送常用回复，可从最近输入提炼               | [文档](./packages/dsh-quick-phrases/README.md)      |
| [`@sb156359098/dsh-session-navigation`](https://www.npmjs.com/package/@sb156359098/dsh-session-navigation) | 会话导航：会话行标签与分支徽标 + 会话地图 + 命令面板             | [文档](./packages/dsh-session-navigation/README.md) |
| [`@sb156359098/dsh-subagent-info`](https://www.npmjs.com/package/@sb156359098/dsh-subagent-info)           | 子智能体信息：在环境面板 / 顶部浮窗 / 只读底栏显示模型与推理等级 | [文档](./packages/dsh-subagent-info/README.md)      |
| [`@sb156359098/dsh-subagent-models`](https://www.npmjs.com/package/@sb156359098/dsh-subagent-models)       | 子代理模型：让旧会话的子代理模型列表跟上最新配置                 | [文档](./packages/dsh-subagent-models/README.md)    |

每个包都是**双面包**：host 侧（`src/index.ts`，node ESM，注册设置 / 路由 / 服务）+ 浏览器侧（`src/client/`，构建后经 `/plugins/<id>/client.js` 运行时加载）。依赖对齐运行环境：`@deepseek-ai/*` **0.2.2-rc.5**、cordis 4.1.0、schemastery 3.19.0。

## 开发

```bash
pnpm install                  # 一次性安装全部依赖（prepare 自动构建各插件 lib/）
pnpm build && pnpm typecheck  # 全部插件构建 + 类型检查
pnpm lint && pnpm format      # ESLint + Prettier
pnpm test                     # vitest（需在普通终端运行，DSH 沙箱内 fork/exec 受限）
```

单个插件：`pnpm --filter @sb156359098/dsh-turn-status build`。

```text
packages/          活跃插件
docs/              设计文档、教训索引、专项调研
scripts/           打包、安装、发布、浏览器探针脚本
```

开发规则、UI 一致性要求、浏览器探针工装一律以 [`AGENTS.md`](./AGENTS.md) 为准。

## 发布

### 发布到 npm

```bash
npm login --registry=https://registry.npmjs.org
npm whoami                                    # 必须是 sb156359098（scope 同名）

pnpm publish:npm -- --dry-run                  # 预览：会发哪些包、tarball 装了什么
pnpm publish:npm                              # 按依赖拓扑顺序发布
```

脚本 `scripts/publish-npm.mjs` 负责：按拓扑顺序发布、跳过 `private` / 已退役包、跳过 registry 上已存在的版本、
断言 registry 是官方源、断言 `lib/` 已构建且不比 `src/` 旧。

选项：`--dry-run`、`--no-build`、`--otp <码>`（账号开了发布 2FA 时）、`--tag <dist-tag>`、`--filter <包目录名>`。

### 发布 git 直装分支

```bash
pnpm publish:git                 # 生成 release/<pkg> 分支并推送
```

安装端：`dsh plugin --profile web add github:gif156359098/dsh-plugins#release/<pkg>`。

### 本地开发期同步

```bash
pnpm pack:local && pnpm install:local            # tarball 装进 web profile
pnpm install:local:desktop                       # 桌面客户端 profile
```

细节与坑（profile 被 Electron 独占、pnpm 硬链接、残留自愈等）见 [`AGENTS.md`](./AGENTS.md)。

## 文档维护

- 本 README 只做「仓库地图 + 上手路径」；开发规则、UI 一致性、探针铁律一律以 [`AGENTS.md`](./AGENTS.md) 为准。
- 教训速查（症状 → 规则）在 [`docs/lessons-index.md`](./docs/lessons-index.md)，完整现场在 [`docs/lessons-history.md`](./docs/lessons-history.md)。
- 新增 / 退役插件、依赖大版本、安装方式变化时，同步更新本文件与 `AGENTS.md`。

## License

[MIT](./LICENSE)
