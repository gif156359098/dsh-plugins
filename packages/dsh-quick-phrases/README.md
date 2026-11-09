# @gif156359098/dsh-quick-phrases

DSH 输入框的快捷短语插件：工具行星芒按钮一键插入常用短语，或按单条配置
直接发送；还能从历史输入中提炼高频短句，转为可复用短语。面板与对话框全部
由官方 primitives 组件构成，视觉与官方 Web UI 一致。

## 功能

- **工具行入口**：输入框左侧工具行的星芒按钮打开短语面板；运行中
  （`phase !== 'plain'`）自动禁用，避免与官方提交竞争。
- **面板**：`conversation.input.overlay` 内的浮层（portal 到 body，避开
  composer 裁剪），按「我的短语 / 从历史提炼」分组，支持搜索、↑↓ 循环
  高亮、Enter 插入、Ctrl/Cmd+Enter 立即发送、Esc 或点击外部关闭；IME
  组合输入不会误触。
- **插入 / 发送**：默认插入到当前光标；单条短语可覆盖为「即发」，或在
  设置里把全局默认动作改为发送。打开面板时先记录插入点，关闭后焦点回到
  输入框，原草稿与光标不被破坏。
- **快捷键**：注册命令 `quick-phrases.open`（别名 `quick-phrases`），
  **默认不绑定按键**；可在 设置 → 通用设置 → 快捷键 中自行录制。快捷键
  作用于最近获得焦点的会话。
- **历史提炼**：host 侧订阅会话事件，只统计成功提交的用户纯文本短句
  （长度不超过设置上限，500ms 去抖）；达到出现次数阈值的候选可在管理
  对话框中转为正式短语或忽略。
- **管理对话框**：面板底部齿轮打开官方 Modal，可增删改排序短语、切换
  单条「即发」、把候选转正/忽略、立即重新提炼候选，并调整默认动作与提炼开关。
- **设置表单**：侧栏「插件」页使用官方 `SettingsForm`，五项参数：
  | 设置项       | 默认值   | 说明                                  |
  | ------------ | -------- | ------------------------------------- |
  | 默认动作     | `insert` | `insert` 插入 / `send` 发送           |
  | 历史提炼     | 开启     | 是否统计用户短句                      |
  | 短语长度上限 | 20       | 提炼时只收不超过该长度的短句（1–200） |
  | 最少出现次数 | 5        | 达到次数才进入候选（1–100）           |
  | 候选数量上限 | 20       | 面板最多展示的候选数（1–100）         |

## 数据与隐私

数据保存在 `$DSH_HOME/plugins/dsh-quick-phrases/config.json`：

```json
{
  "version": 1,
  "phrases": [
    {
      "id": "p_...",
      "text": "常用短语",
      "action": "send",
      "order": 0,
      "createdAt": 0,
      "updatedAt": 0
    }
  ],
  "mining": {
    "counts": { "短句原文": { "count": 3, "lastAt": 0 } },
    "ignored": ["不再提示的候选"]
  }
}
```

- 写入使用临时文件 + rename 的原子方式；文件损坏会备份为
  `config.json.bak-<timestamp>` 后以空库启动。
- 历史提炼**只保存短句文本、出现次数与最后时间**，不保存会话 id、完整
  消息或任何用户身份信息。

## 使用

接入 profile（替换为你的仓库路径）：

```bash
dsh plugin --profile web add link:E:/tester/projects/dsh-plugins/packages/dsh-quick-phrases
```

重启 `dsh web` 后生效（host 改动需重启；仅 client 改动走 HMR）。官方
桌面客户端使用 `desktop` profile，安装本地 tarball 请用
`pnpm pack:local && pnpm install:local:desktop`，装完重启客户端。

## 开发

```bash
pnpm install
pnpm build        # lib/index.js + lib/client.js
pnpm typecheck
pnpm test         # host 数据层 / 存储 / 路由与面板状态单测
node scripts/browser-probe.mjs --script scripts/probes/quick-phrases.mjs
```

## 架构

| 层                                   | 职责                                                                                  |
| ------------------------------------ | ------------------------------------------------------------------------------------- |
| host `src/data.ts`                   | 数据模型与规范化：短语 trim/去重/排序、提炼计数上限淘汰、候选筛选排序                 |
| host `src/config-store.ts`           | `$DSH_HOME/plugins/dsh-quick-phrases/config.json` 读写、原子写、损坏备份              |
| host `src/routes.ts`                 | `GET/PUT /quick-phrases/config`、`POST /quick-phrases/mine` 的业务信封与 patch 校验   |
| host `src/index.ts`                  | 组装路由、`session/event` 短句统计、500ms 去抖与写盘串行队列；所有路由挂 `ctx.effect` |
| client `src/client/PhraseButton.tsx` | `conversation.input.left` 工具行入口                                                  |
| client `src/client/PhrasePanel.tsx`  | `conversation.input.overlay` 短语面板（portal + 官方 MenuSurface）                    |
| client `src/client/ManageDialog.tsx` | 官方 Modal 管理对话框：CRUD、候选转正/忽略、默认动作与开关                            |
| client `src/client/SettingsCard.tsx` | `plugins.bundle.config` 官方 SettingsForm 五项设置                                    |
| client `src/client/panel-bus.ts`     | 按会话共享的面板开合状态与最近焦点会话                                                |
