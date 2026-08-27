# dsh-memsearch

DSH 的持久跨 agent 记忆插件（基于 memsearch）：捕获完成轮次、每轮前注入相关记忆、
memory-recall 技能、后台维护任务与技能候选评审面板。UI 位于 设置 → 记忆中心。

## 功能

- **Capture** —— 每轮结束（`session/event` turn/end）渲染为共享 transcript 格式，
  摘要（可选）后追加到 `<project>/.memsearch/memory/YYYY-MM-DD.md`，与 Claude Code /
  Codex / OpenClaw / OpenCode 插件共享同一记忆库（anchor 格式字节兼容），写后立即后台索引。
- **Inject** —— 每轮第一步前检索 memsearch，仅在有相关结果时注入
  `[memsearch] Memory available.` 块（零上下文成本）。
- **Recall** —— 注册 `memory-recall` 运行时技能（search → expand → transcript）。
- **Maintenance** —— 会话结束 + 6h 兜底触发 PROJECT.md / USER.md 维护与
  memory-to-skill 蒸馏（memsearch config `[plugins.dsh.*]` 控制，默认关闭）。
- **Skill review** —— 设置中心「记忆中心」页 + 输入区 dock 条：评审（排队给 agent）/
  安装（后台 memsearch skills install）/ 忽略；只读浏览 .memsearch 文件。

## 前置

```bash
uv tool install "memsearch[onnx]"
```

## 安装

```bash
dsh plugin --profile web add /path/to/packages/dsh-memsearch
```

## 配置

设置 → 记忆中心（live 生效，写入 `~/.dsh/settings.yaml`）：

| 键                 | 默认   | 含义                                                                                             |
| ------------------ | ------ | ------------------------------------------------------------------------------------------------ |
| `captureEnabled`   | `true` | 捕获完成的轮次                                                                                   |
| `injectEnabled`    | `true` | 每轮前注入相关记忆                                                                               |
| `summarizeEnabled` | `true` | 写入前摘要（失败写 unavailable note）                                                            |
| `summarizeMode`    | `auto` | `auto`（memsearch 配了 provider → custom-llm，否则 dsh-headless）/ `dsh-headless` / `custom-llm` |

## 开发

`pnpm build`（client 热更）/ `pnpm typecheck`；`pnpm test` 在普通终端运行。
资源文件（prompts/skills/scripts）来自 zilliztech/memsearch（MIT）。
