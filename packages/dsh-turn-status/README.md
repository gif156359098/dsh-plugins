# 状态短语 · dsh-turn-status

[English](./README.en.md) | 简体中文

把 AI 工作时一本正经的「处理中」换成随机趣味短语，让等待不再枯燥。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/images/status-dark.png">
  <img src="./docs/images/status-light.png" alt="输入框上方的运行状态显示着一行趣味短语「先吃饭后干活，边吃边干」，后面跟着官方计时" width="720">
</picture>

## 它解决什么问题

AI 干活时，状态栏总是那句一本正经的「处理中」，一等就是十几秒甚至几分钟，看着又枯燥又漫长。本插件把这句话换成一条随机趣味短语——「烧 CPU 中」「正在疯狂敲键盘」「偷学隔壁模型」之类，让等待多一点轻松。官方那句「用时 1 秒」的计时保持不变，你不必担心它被藏起来。

## 功能

- 运行时随机替换状态短语：AI 每轮工作时自动换成一条趣味短语，轮换时尽量不与上一条重复。
- 自定义短语：在设置卡片里按「每行一条」填写自己的短语，想写多少写多少。
- AI 生成：点一下「✨ AI 生成」，批量想出一批新短语，预览确认后再填进列表。
- 定时刷新：设定每隔 N 秒换一条（0 表示只在一轮任务开始时换一次），等得再久也不会看腻。
- 一键开关：不想玩时关掉即可，立刻恢复官方原文。
- 保留官方计时与回合结束文案，不改变 DSH 原有行为。

## 趣味短语随任务刷新

AI 开始干活的那一刻，输入区上方原本的「处理中」就换成一条趣味短语，后面照旧跟着官方计时。等待期间短语会按你设定的间隔自动换新，一轮任务看下来也不会重复。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/images/phrase-dark.png">
  <img src="./docs/images/phrase-light.png" alt="运行状态特写：一条趣味短语「烧 CPU 中」，后面跟着官方的用时计时" width="720">
</picture>

## 在设置里自定义

打开侧栏「插件 → 状态短语」。启用开关、多行短语框、AI 生成按钮、定时刷新间隔和保存按钮集中在一张卡片里，改完保存即生效。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/images/settings-dark.png">
  <img src="./docs/images/settings-light.png" alt="插件设置卡片：启用开关、自定义提示语多行输入框、AI 生成按钮、定时刷新间隔与保存按钮" width="720">
</picture>

## 使用

- 插件默认开启，AI 工作时状态栏会自动显示趣味短语。
- 想用自己的句子：在设置卡片的多行框里每行写一条，保存即可。
- 懒得多想：点「AI 生成」批量来一批，确认后填入。
- 觉得换得太勤或太慢：调整「定时刷新间隔（秒）」，0 表示每轮只换一次。
- 想恢复官方原文：关掉启用开关即可。

### AI 生成：素材从哪里来？

在侧栏打开「插件 → 状态短语」，点「AI 生成」。插件先用当前 profile 已配置的远程网页搜索 MCP 查找 DeepSeek 相关素材；候选工具失败或没有可用素材时，会尝试其他候选，再尝试宿主的网页搜索。MCP 素材会短时复用；「换一批」会重新请求模型生成短语，不一定再次访问搜索服务。

- **推荐但不必安装：** 在当前 profile 的 MCP 配置里添加 Exa 的远程 **Streamable HTTP** 端点，例如 `https://mcp.exa.ai/mcp?tools=web_search_exa`。在该 MCP 配置里按服务要求设置认证；本插件没有单独的密钥输入框。
- **已有 Tavily？** 远程 MCP 暴露兼容的 `tavily_search` 或 `tavily-search` 工具时也可使用。插件不直接调用 Tavily REST API，也不会启动本地 stdio MCP 进程。仅有 stdio 配置不等于有可直连的搜索服务。
- **快搜没有结果？** 若宿主支持后台 Agent，弹窗会提供「深度搜索」。只有点击后才会启动 Agent 并使用其可用工具，耗时和模型调用可能增加。
- **如何核对？** 预览中的参考链接指向这一批短语使用的素材，不是每句的出处。没有可核对的网页链接时，预览会明确标为 AI 创作。点「使用」只填入编辑框；点「保存」才会替换当前配置。

以上说明是插件的协议兼容范围；未使用真实 Exa 或 Tavily 账号进行端到端验证。内置短语和手动编辑不需要搜索服务。

## 安装

本插件是 DSH 的 profile bundle。把包加入你的 profile 后重启即可：

```bash
# 本地开发（替换为你的仓库路径）
dsh plugin --profile web add link:/path/to/dsh-turn-status
# 发布后
dsh plugin --profile web add @gif156359098/dsh-turn-status
```

## 兼容性

- DSH 0.2.x（0.2.3 桌面版实测）。
- 无第三方运行时依赖。

## 许可证

随仓库发布，见仓库 LICENSE。
