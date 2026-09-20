# dsh-turn-fold

> 0.2.0 **重写版**（原 0.1.1 的 DOM 折叠实现已废弃并删除）。本版全部走 **DSH 官方 API**
> 与官方扩展点，不修改 DOM 结构、不注入样式、不包装官方对象方法。

DSH web 插件：长会话的**窗口策略**——自动续页 + 空闲回收。

## 解决什么问题

长会话（几百回合 / 上万条事件）下，官方前端有两条体验裂缝：

1. **「加载更早」需要手动点**：官方按页加载历史（默认 50 条消息一页），滚到顶要点按钮；
2. **已加载窗口只增不减**：翻过的历史一直留在内存与 DOM 里，单会话事件窗口实测可达
   43–58 MB。

此外官方的「过程折叠」在长会话里**会失效**——折叠门的判据包含整篇会话的 `hasMore`
（`&& !historyIncomplete`），只要还有更早历史未加载，折叠就整篇停用。该缺陷属于官方
代码，靠本插件无法干净修复（详见 `docs/dsh-local-perf-patches.md` 与
`scripts/dsh-local-patches.mjs` 的 `fold-gate` 补丁）；本插件负责另外两件事。

## 本版做什么（全部官方 API）

| 能力         | 实现                                                                                                                                                                                       |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 自动续页     | 滚动接近已加载内容顶部（默认 2 屏）→ **触发官方「加载更早」按钮**（等价用户点击，复用官方 key 锚定与滚动补偿）；按钮不可用时回退 `session.loadOlder()`                                     |
| 空闲回收     | 停留在最新内容且空闲（默认 90 秒）→ 调用 `session.resync()`，丢弃已加载事件窗口并从尾部重新打开（官方语义），把窗口收回尾部一页；向上滚动会自动补齐                                        |
| 当前会话识别 | 在官方 `conversation.session.header.corner` 槽位挂一个**渲染 null 的空组件**：官方文档保证 occupant 不渲染内容时布局不占位，由此拿到会话身份（`SessionStandardProps.sessionId`）与生命周期 |
| 配置         | 侧栏「插件」页组合包配置（`plugins.bundle.config`），官方 PluginConfigForm 同构                                                                                                            |

安全阀：只在「还有更早历史 / 不在加载中 / 不在流式输出 / 无文本选区 / 已在底部」时动作；
回收后把视口重新钉到底部，避免位置漂移。

## 配置项

| 字段                  | 默认 | 说明                               |
| --------------------- | ---- | ---------------------------------- |
| `enabled`             | true | 总开关（关闭后行为完全等同官方）   |
| `autoLoadOlder`       | true | 自动续页                           |
| `loadTriggerScreens`  | 2    | 距顶部不足该屏数时开始续页（1–20） |
| `recycle`             | true | 空闲回收                           |
| `recycleDelaySeconds` | 90   | 空闲多久后回收（10–3600 秒）       |

## 安装

```bash
pnpm pack:local          # 仓库根：打包插件 + 壳 → dist-tgz/
pnpm install:local       # 装进 $DSH_HOME/profiles/web
```

客户端 bundle 由 `dsh web` 按请求读取，安装后刷新页面即生效（无需重启服务）。

## 开发

```bash
pnpm build && pnpm typecheck && pnpm test    # 或仓库根 pnpm build / typecheck / test
```

- 纯逻辑（续页/回收判据）在 `src/client/window-policy.ts`，单测不接触 DOM；
- DOM 与官方服务接线在 `src/client/window-controller.ts`；
- 官方契约以 type-only import 引入（`SlotMap` / `SessionStandardProps` / `SessionFace`），
  字段或槽位改名即编译失败，不再有「编译通过但静默失效」。
