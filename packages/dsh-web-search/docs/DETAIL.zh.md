## 功能

注册官方网页能力提供方 `dsh-web-search`，替换内置 `web_search` / `web_fetch` 的后端；工具名、参数、提示词与结果卡片全部保持不变，Agent 无感。

## 后端

- Exa：填 API Key 走原生 API；不填 Key 自动走免 Key 的 Exa MCP。
- Tavily：填 API Key 走正式接口；不填 Key 走 keyless 模式。
- TinyFish：TinySearch 搜索 + TinyFetch 获取（需免费注册获取 API Key）。
- Jina：Reader 获取（免 Key 或填 Key）、Search 搜索（需 Key）。
- Firecrawl：Search + Scrape（需 API Key）。
- Brave：Web Search（需 API Key，仅搜索）。

## 路由与额度

后端按优先级数字从小到大尝试，只选择支持当前能力（搜索/获取）的后端。鉴权失败、额度耗尽、限流或服务端错误后进入冷却并自动切换到下一个后端。支持本地额度记账（每天 / 每月 / 一次性）以及远程用量查询（Tavily、Firecrawl），额度用尽时提前跳过。

## 配置

打开侧栏「插件 → 网页搜索与获取」，可添加、编辑、启停、删除后端，填写 API Key、设置额度并查看实时状态。默认预置三个免 Key 后端，安装即可使用搜索与获取；页面内附六家服务的注册链接与免费额度提示。
