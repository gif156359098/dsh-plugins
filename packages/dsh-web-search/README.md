# 网页搜索与获取（多后端）· dsh-web-search

用官方插件接口无侵入地替换内置 `web_search` / `web_fetch` 的后端：工具名、参数、提示词与结果卡片全部保持官方原样，Agent 继续调用现有工具，无感切换到 Exa、Tavily、TinyFish、Jina、Firecrawl、Brave 等第三方服务，并支持多后端自动路由、额度识别与故障切换。

## 它解决什么问题

DSH 官方默认的「网页搜索与获取」在需要专用搜索 API 凭据（按量计费）或账号登录时才可用；而很多用户手里只有模型中转站 API。本插件注册自己的官方 Web provider（`id: dsh-web-search`），在插件配置里维护一组第三方搜索/获取后端：

- 默认预置三个**免 Key** 后端（Exa MCP、Tavily、Jina Reader），装好即可搜索与获取；
- 推荐自行注册免费账号并填写 API Key，获得更稳定的免费额度；
- 多个后端按优先级自动尝试，额度用尽、冷却中或调用失败时自动切换到下一个可用后端。

## 功能

- **搜索 + 获取都替换**：同时注册 search / fetch provider；插件补丁默认把 `web.searchProvider` 与 `web.fetchProvider` 指向 `dsh-web-search`。
- **六家后端**：Exa（免 Key MCP / 原生 API）、Tavily、TinyFish、Jina、Firecrawl、Brave（仅搜索）。
- **额度识别**：本地按天 / 按月 / 一次性额度记账（可设每次成本）；Tavily、Firecrawl 额外查询服务商远程用量，额度不足时提前跳过。
- **故障切换**：鉴权、额度、限流（尊重 `Retry-After`）、服务端错误后进入冷却并自动换下一个后端；每次搜索/获取受单后端超时与总超时预算约束。
- **图形化配置**：侧栏「插件 → 网页搜索与获取」使用官方 `SettingsForm`，后端以手风琴折叠卡片管理（同一时间只展开一个，收起时显示名称、厂家、优先级与能力），支持拖拽排序（也可聚焦手柄后按 ↑/↓）设置优先级、添加/删除/启停后端、API Key（只写不回显）、额度与实时状态；附六家服务注册链接与免费额度 Tips。
- **运行状态**：配置页下方展示搜索/获取可用性、各后端额度剩余、冷却与最近错误，可手动刷新远程用量。

## 免费额度速览

| 服务         | 免费额度                                          | 默认能力                |
| ------------ | ------------------------------------------------- | ----------------------- |
| Exa          | Starter 每月 $10 credits                          | 搜索 + 获取（可免 Key） |
| Tavily       | Researcher 每月 1000 credits                      | 搜索 + 获取（可免 Key） |
| TinyFish     | Hobby 每小时 500 次搜索 / 每天 1000 次获取        | 搜索 + 获取（需 Key）   |
| Jina         | Reader 可免 Key（20 RPM）；免费 Key 含 10M tokens | 获取免 Key；搜索需 Key  |
| Firecrawl    | 免费每月 1000 credits                             | 搜索 + 获取（需 Key）   |
| Brave Search | 每月 $5 免费 credits（约 1000 次）                | 仅搜索（需 Key）        |

额度与计费以各服务商当前政策为准；免 Key 后端额度与稳定性有限，建议注册后填写自己的 API Key。

## 配置

打开侧栏「插件 → 网页搜索与获取」：

1. 顶部可开关插件、调整单后端超时 / 总超时 / 失败冷却；
2. 后端列表按优先级从小到大尝试；点击卡片标题展开编辑（同一时间只展开一个），拖动左侧手柄或聚焦手柄后按 ↑/↓ 调整优先级；展开后可编辑显示名称、API Key、用途（搜索/获取）、额度周期与成本；
3. 页面下方「运行状态」可查看实时可用性与额度并刷新；「免费额度与注册引导」可直接把某家服务添加为后端并跳转注册。

API Key 字段使用 `role('secret')`，客户端不会读回明文；留空保存保持原 Key 不变。

## 安装

本插件是 DSH 的 profile bundle。把包加入你的 profile 后刷新/重启客户端即可：

```bash
# 本仓库开发环境：打包并安装到 desktop profile
pnpm pack:local && pnpm install:local:desktop
```

## 开发

```bash
pnpm --filter @sb156359098/dsh-web-search build
pnpm --filter @sb156359098/dsh-web-search typecheck
pnpm --filter @sb156359098/dsh-web-search test
```

状态文件保存在 `$DSH_HOME/plugins/dsh-web-search/state.json`（本地额度计数、冷却与远程用量快照）。
