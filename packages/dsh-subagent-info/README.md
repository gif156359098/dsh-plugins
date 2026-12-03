# @gif156359098/dsh-subagent-info

在会话里直接看到每个子智能体**当前用的模型与推理等级**，显示格式为 `模型名 · 推理等级`。

## 增强的三个位置

| 位置                              | 官方槽位                              | 呈现                                                                                    |
| --------------------------------- | ------------------------------------- | --------------------------------------------------------------------------------------- |
| 右侧环境面板的「子智能体」列表    | `conversation.session.panel.section`  | 行内第二行追加模型；悬停卡（`conversation.session.panel.details`）里再列一行「模型：…」 |
| 子会话顶部标题旁的兄弟切换树      | `conversation.session.header.lineage` | 下拉树每行第二行追加模型                                                                |
| 一次性 / 未知模式子会话的只读底栏 | `conversation.composer`               | 在只读说明下独占一行「模型：…」                                                         |

## 遮蔽方式

三个触点都用 `priority: -20` 顶替官方注册（官方是 `0` / `-10`）：

- `conversation.session.panel.section` 与 `conversation.session.header.lineage` 是单格槽位，同一 cell 只渲染 priority 最低的一项；
- `conversation.composer` 是链式槽位，按 priority 升序逐个 `select`，本插件先当选。

顶替意味着自己提供官方那一节用到的业务面（打开子会话、在右侧栏打开、读取目录、折叠 store），
这些动作都是对同一批 `ctx` 服务的调用，逻辑照抄官方注册代码；官方插件本身不被修改。

## 数据来源

- 模型选择：会话投影 `modelSelection.next`（没有时才退回 `lastUsed`）；
- 友好模型名与推理等级名：`ctx.remote.session.modelCatalog()`；
- 子智能体目录：`ctx.sessions.refreshProjections` + `projectionsBySession`。

## 与 0.2.2 类型基线的关系

本仓库的官方依赖基线是 `0.2.2-rc.5`，而 `conversation.session.panel.*` 这组槽位是 0.2.3 才新增的
（`@deepseek-ai/dsh-client-ui-session-panel` 在 registry 上没有 0.2.2 版本）。因此本包在
`src/client/session-panel-slots.ts` 里按官方 0.2.3-alpha.3 的声明补了这三条槽位契约；
构建期官方包全部 external，运行时由宿主提供真实实现。
