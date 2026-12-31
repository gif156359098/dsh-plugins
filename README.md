# dsh-plugins

DeepSeek Harness（DSH）插件集合。一个功能一个包，全部发布在同一个 npm scope 下：

```text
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

| 包                                                                                                             | 说明                                                                                  | 文档                                                  |
| -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| [`@sb156359098/dsh-turn-status`](https://www.npmjs.com/package/@sb156359098/dsh-turn-status)                   | 状态短语：把 AI 工作状态文案换成随机趣味短语，可自定义                                | [文档](./packages/dsh-turn-status/README.md)          |
| [`@sb156359098/dsh-model-seat`](https://www.npmjs.com/package/@sb156359098/dsh-model-seat)                     | 模型工具行：模型 / 推理等级 / 团队协作三控件常驻输入框                                | [文档](./packages/dsh-model-seat/README.md)           |
| [`@sb156359098/dsh-quick-phrases`](https://www.npmjs.com/package/@sb156359098/dsh-quick-phrases)               | 快捷短语：一键插入或发送常用回复，可从最近输入提炼                                    | [文档](./packages/dsh-quick-phrases/README.md)        |
| [`@sb156359098/dsh-session-navigation`](https://www.npmjs.com/package/@sb156359098/dsh-session-navigation)     | 会话导航：会话行标签与分支徽标 + 会话地图 + 命令面板                                  | [文档](./packages/dsh-session-navigation/README.md)   |
| [`@sb156359098/dsh-subagent-info`](https://www.npmjs.com/package/@sb156359098/dsh-subagent-info)               | 子智能体信息：在环境面板 / 顶部浮窗 / 只读底栏显示模型与推理等级                      | [文档](./packages/dsh-subagent-info/README.md)        |
| [`@sb156359098/dsh-subagent-models`](https://www.npmjs.com/package/@sb156359098/dsh-subagent-models)           | 子代理模型：让旧会话的子代理模型列表跟上最新配置                                      | [文档](./packages/dsh-subagent-models/README.md)      |
| [`@sb156359098/dsh-fastsh`](https://www.npmjs.com/package/@sb156359098/dsh-fastsh)                             | FastSH 工具：常驻 Shell / 批量 / 只读文件 / 结果引用，支持按需发现                    | [文档](./packages/dsh-fastsh/README.md)               |
| [`@sb156359098/dsh-shell-niu`](https://www.npmjs.com/package/@sb156359098/dsh-shell-niu)                       | Niubash Shell Provider：用 `niu.exe` 提供受 `ctx.sandbox` 约束的官方 `bash` 执行器    | [文档](./packages/dsh-shell-niu/README.md)            |
| [`@sb156359098/dsh-web-search`](https://www.npmjs.com/package/@sb156359098/dsh-web-search)                     | 网页搜索与获取：无侵入替换官方 `web_search` / `web_fetch` 后端，多后端自动切换        | [文档](./packages/dsh-web-search/README.md)           |
| [`@sb156359098/dsh-system-prompt-inject`](https://www.npmjs.com/package/@sb156359098/dsh-system-prompt-inject) | 系统提示词注入：无侵入地向 Agent 预设追加自定义系统提示词，可按预设与模型限定生效范围 | [文档](./packages/dsh-system-prompt-inject/README.md) |

带 UI 的包都是**双面包**：host 侧（`src/index.ts`，node ESM，注册设置 / 路由 / 服务）+ 浏览器侧（`src/client/`，构建后经 `/plugins/<id>/client.js` 运行时加载）；`dsh-shell-niu` 是 host-only 的 `ctx.shell` Provider（无 client）。依赖对齐运行环境：`@deepseek-ai/*` **0.4.0-rc.2**、cordis ~4.3.0、schemastery ~3.21.0、react/react-dom ^19.3。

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
scripts/           打包、安装、联调脚本
```

开发规则、UI 一致性要求、浏览器探针工装一律以 [`AGENTS.md`](./AGENTS.md) 为准。

## 本地联调

```bash
pnpm pack:local && pnpm install:local            # tarball 装进 web profile
pnpm install:local:desktop                       # 桌面客户端 profile
```

细节与坑（profile 被 Electron 独占、pnpm 硬链接、残留自愈等）见 [`AGENTS.md`](./AGENTS.md)。

## 文档维护

- 本 README 只做「仓库地图 + 上手路径」；开发规则、UI 一致性、探针铁律一律以 [`AGENTS.md`](./AGENTS.md) 为准。
- 开发期踩过的坑只把结论留在 [`AGENTS.md`](./AGENTS.md) 的规则小节，取证过程不随本仓库发布。
- 新增 / 退役插件、依赖大版本、安装方式变化时，同步更新本文件与 `AGENTS.md`。

## License

[MIT](./LICENSE)
