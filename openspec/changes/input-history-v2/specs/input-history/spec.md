## Purpose

提供 DSH Web 输入框的键盘上下键输入历史切换能力：以 host 会话日志派生的权威输入列表为数据源（窗口/虚拟滚动无关、完整文本、有限容量可配置），实现 Claude Code 式近端历史游走与视觉行边界守卫。

## ADDED Requirements

### Requirement: 会话输入历史的来源与覆盖

插件 SHALL 从 host 侧会话日志（live 会话内存日志，append-only）派生用户输入历史，MUST 不依赖客户端事件窗口（follow 尾页/loadOlder 分页）、chat 视图快照或任何渲染可见性；条目 MUST 携带完整文本（多 text 块换行拼接、不截断）并以旧→新排序。历史范围 SHALL 限于当前会话。历史深度 SHALL 受可配置上限 maxEntries（默认 256，有效范围 16..1024）约束：键盘导航可到达的条目不超过该上限，超出部分 SHALL NOT 提供。

#### Scenario: 长会话窗口裁切下仍返回完整文本

- **WHEN** 会话消息数超过单页（50 条）且客户端仅持有尾页窗口
- **THEN** 插件返回的输入历史仍包含会话日志中最近的 maxEntries 条用户输入的完整文本，与窗口裁切无关

#### Scenario: 容量裁剪

- **WHEN** 会话的用户输入条目数大于 maxEntries
- **THEN** 仅返回最近的 maxEntries 条（旧→新），且响应标记 hasMore 为 false

#### Scenario: 会话切换隔离

- **WHEN** 用户切换当前会话
- **THEN** 历史导航数据面切换到新会话，旧会话数据不泄漏到新会话

### Requirement: 收录口径与保留语义

插件 SHALL 仅收录 append-origin 的 user/message 事件且 source.kind === 'user'（正常发送与 steering 同口径）；context/plugin/tool 注入 SHALL NOT 收录；模型面重放/重排（surfaceOp=replace，含 rewind 与 compaction 的 checkpoint 副本）SHALL NOT 触发收录；已收录条目 SHALL NOT 因后续模型面替换/压缩被移除（历史以用户实际发送记录为准）。纯图片/空文本条目 SHALL 被跳过；连续重复条目 SHALL 去重为一条。

#### Scenario: 压缩后早期输入仍可回忆

- **WHEN** 会话发生 compaction（旧片段被摘要替换）
- **THEN** 早期已收录的用户输入仍保留在历史中，摘要占位消息不被当作历史条目

### Requirement: 键盘历史导航与边界守卫

插件 SHALL 支持输入框 ↑/↓ 切换历史输入：↑ 回忆更早一条、↓ 前进到更新一条、↓ 越过最新恢复进入导航前的草稿并退出导航。导航边界 SHALL 按 Claude Code 语义的视觉行判定——仅当光标位于输入框第一视觉行时才拦截 ↑（启动历史回忆），仅当光标位于最后视觉行时才拦截 ↓；光标位于中间视觉行时 SHALL 放行让光标正常移动。导航在用户编辑草稿（input 事件）、发送、切换会话时 SHALL 退出或重置。Shift/Alt/Ctrl/Meta 修饰组合、IME 组合输入、@ 候选菜单打开、只读/禁用态 SHALL 一律放行。

#### Scenario: 首行拦截

- **WHEN** 单行草稿、光标在该行、按 ↑
- **THEN** 加载最近一条历史输入替代草稿且按键被消费

#### Scenario: 中间视觉行放行

- **WHEN** 草稿为多行且光标不在首/末视觉行、按 ↑ 或 ↓
- **THEN** 按键放行，光标正常移动，历史不切换

#### Scenario: 空行中间行

- **WHEN** 草稿三行、第 2 行为空行、光标位于该空行、按 ↑
- **THEN** 按键放行，光标移动到第一行，历史不切换

#### Scenario: 越过最新恢复草稿

- **WHEN** 导航已至最新一条后按 ↓
- **THEN** 恢复进入导航前的草稿并退出导航

#### Scenario: 连续重复条目

- **WHEN** 同一条输入连续出现两次
- **THEN** 历史中仅保留一条，↑ 一次跨过重复

### Requirement: 发送后立即可回忆

用户发送一条新消息后，插件 SHALL 立即（无需用户刷新、无需等待额外网络/推送帧）在其历史导航中包含该条输入。

#### Scenario: 发送后立即按 ↑

- **WHEN** 用户刚发送一条消息后立即按 ↑
- **THEN** 回忆到的就是刚发送的那条完整文本

### Requirement: 降级与容错

当插件数据通道不可用（host 索引服务缺席、查询失败）时，插件 SHALL 降级为从客户端事件窗口节点派生历史（仅窗口内条目），SHALL NOT 破坏官方输入框行为：任何插件异常 SHALL 按放行按键处理。插件未装配 host 半（如 headless）时，键盘导航 SHALL 保持失效而非干扰官方输入。

#### Scenario: 查询失败降级

- **WHEN** 输入历史查询请求失败或超时
- **THEN** 键盘导航使用窗口节点派生结果（可为空），官方输入行为不受影响

#### Scenario: 插件异常放行

- **WHEN** 历史导航处理过程中抛出任何异常
- **THEN** 按键按官方默认行为继续（不拦截、不修改草稿）

### Requirement: 设置项

插件 SHALL 提供设置项 maxEntries（默认 256，整数，范围 16..1024），经官方插件设置卡片呈现，修改后 SHALL 对下一次历史数据拉取生效；设置服务缺席时 SHALL 使用默认值且不影响其他功能。

#### Scenario: 修改容量生效

- **WHEN** 用户在设置卡片将 maxEntries 改为 64
- **THEN** 后续历史数据拉取最多返回最近 64 条，键盘导航深度相应为 64 条以内

#### Scenario: 设置服务缺席

- **WHEN** 装配中不存在设置服务
- **THEN** 插件使用默认容量 256 正常工作，不报错
