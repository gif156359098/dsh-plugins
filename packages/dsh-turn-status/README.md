# dsh-turn-status

DSH web：AI 工作时把官方状态提示 "Deep diving..." 替换为随机趣味提示语
（如「深度睡眠中」「摸鱼中」），保留运行时长时钟；可在
**设置 → 插件 → 插件配置 → 状态提示语** 自定义提示词列表。

## 配置

| 字段              | 默认   | 说明                                                                                                                                               |
| ----------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `enabled`         | `true` | 总开关；关闭后恢复官方原文                                                                                                                         |
| `phrases`         | `[]`   | 自定义提示语；留空使用内置列表（zh 24 条 / en 24 条，含 DeepSeek 热梗）。设置卡片中输入框为空时自动显示内置列表，未改动直接保存仍保持「空 = 内置」 |
| `refreshInterval` | `30`   | 任务进行中的定时刷新间隔（秒，0–3600）；`0` = 仅每轮任务开始时刷新                                                                                 |

切换策略：每轮 AI 工作开始随机取一条，避免与上一条重复；任务进行中每
`refreshInterval` 秒再换一条（时钟每 1 秒 tick 比对，设置改动即时生效 live）。

## AI 生成提示语

设置卡片提示语输入框旁有 **✨ AI 生成** 按钮：宿主联网检索网络上关于
DeepSeek 的热梗（`ctx.web`，复用现有 DeepSeek API key），再由模型
（deepseek-v4-flash）提炼为提示语列表，弹窗预览确认后填入输入框（仍可
手动编辑，再点保存）。每次生成消耗少量 API 额度（1 次检索 + 1 次模型调用）；
宿主未启用联网检索或未配置模型时按钮会直接报错提示，不会降级生成。

## 降级

- 上游改版导致锚点/原文不匹配 → 静默不替换，官方原样。
- 设置 namespace 不可用 → 按内置默认行为运行。
- 任何修补异常只跳过本次，不影响其他功能。

## 构建与测试

```bash
pnpm install
pnpm build && pnpm typecheck && pnpm test
```

## 环境依赖（重要）

DSH 的 Web 设置 API（settings.describe / mutate）只暴露服务端 dsh-host-apiproxy 内
WEB_SETTINGS_NAMESPACES 白名单中的 namespace；不在名单内的 namespace 即使已注册
也会返回 settings-not-exposed，设置卡片不会出现。本插件（以及 dsh-at-file）已在
已安装 CLI 的白名单中打过补丁（at-file、turn-status）。升级/重装 dsh CLI 后需重打补丁：

```bash
node scripts/patch-cli-settings-allowlist.mjs
```

（脚本幂等；打补丁后需重启 dsh web。）
