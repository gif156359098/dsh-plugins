# dsh-memsearch

DSH 的持久跨 agent 记忆插件（基于 memsearch）：捕获完成轮次、每轮前注入相关记忆、
memory-recall 技能、后台维护任务与技能候选评审面板。UI 位于 设置 → 记忆中心。

## 功能

- **Capture** —— 每轮结束（`session/event` turn/end）渲染为共享 transcript 格式，
  摘要（可选）后追加到 `<project>/.memsearch/memory/YYYY-MM-DD.md`，与 Claude Code /
  Codex / OpenClaw / OpenCode 插件共享同一记忆库（anchor 格式字节兼容），写后立即后台索引。
- **Inject** —— 会话首轮注入相关记忆（`[memsearch] Memory available.` 块，零上下文成本）；
  之后仅在记忆文件变化且超过冷却期（10 分钟）时刷新，不再逐轮追加，降低缓存 miss 与上下文膨胀。
- **Recall** —— 注册 `memory-recall` 运行时技能（search → expand → transcript）。
- **Maintenance** —— 会话结束 + 6h 兜底触发 PROJECT.md / USER.md 维护与
  memory-to-skill 蒸馏（memsearch config `[plugins.dsh.*]` 控制，默认关闭）。
- **Skill review** —— 设置中心「记忆中心」页候选卡：只读浏览 .memsearch 文件、
  候选技能信息与忽略；安装（后台 memsearch skills install）等操作保留在后端。
  输入区 dock 条已移除（切换会话时会闪现，且评审队列依赖 live session）。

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
| `injectEnabled`    | `true` | 注入相关记忆（首轮注入，记忆变化后按冷却期刷新）                                                 |
| `summarizeEnabled` | `true` | 写入前摘要（失败写 unavailable note）                                                            |
| `summarizeMode`    | `auto` | `auto`（memsearch 配了 provider → custom-llm，否则 dsh-headless）/ `dsh-headless` / `custom-llm` |

## 全局记忆（multi-scope，跨工作区）

memsearch 默认记忆是**工作区（项目）级**的（`<工作区>/.memsearch/memory/`）。官方 multi-scope
机制（PR #525）可叠加**全局/个人记忆**，跟随所有工作区：

在 `~/.memsearch/config.toml` 添加：

```toml
[[scopes]]
name       = "personal"
collection = "ms_personal"
paths      = ["~/.memsearch/personal"]
quota      = 2
```

- `paths` 可写 scope 的目录（`~` 自动展开）；无 `paths` 的 scope 是只读订阅（如团队共享 collection）
- 配置后 `memsearch search` 一次调用**自动跨全部 scope 混合检索**，结果带 scope 标记
  （`scope: project` / `scope: personal`），按 quota 分配、按 chunk_hash 去重
- 本插件检索走 CLI，**注入自动包含全局记忆**，无需额外配置；注入块内以 `[personal]` 等
  来源标记展示 scope（新版 CLI 输出 `scope` 字段时）
- **捕获仍写工作区记忆**（与官方一致：全局捕获是 opt-in 的手动/规则路由）

### UI 分工

| 位置                              | 作用域                  | 显示内容                                       |
| --------------------------------- | ----------------------- | ---------------------------------------------- |
| 会话页顶部「记忆」tab             | session（有会话上下文） | 当前工作区的 `.memsearch/memory/` 文件         |
| 设置 → 记忆中心「全局记忆文件」卡 | root（无会话上下文）    | `[[scopes]]` 可写目录（多个 scope 可下拉切换） |

## 开发

`pnpm build`（client 热更）/ `pnpm typecheck`；`pnpm test` 在普通终端运行。
资源文件（prompts/skills/scripts）来自 zilliztech/memsearch（MIT）。
