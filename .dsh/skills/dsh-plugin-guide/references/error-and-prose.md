# 错误处理与文案标准（官方蒸馏）

> 适用于：DSH 插件的 host 与 client 代码、工具实现、用户可见报告与全部说明文字。与本仓库 AGENTS.md 重叠处已标注；冲突时以本项目 AGENTS.md 与当前宿主契约为准。

## 一、错误处理

### 1. 类型化、结构化失败

- 预期失败必须有声明类型、稳定判别码与处理相关字段；复用所属包的错误约定，保留 `cause`，把机器身份（`name` / `code`）与展示文本（`message`）分开；绝不通过解析 message 来路由处理。
- 意外缺陷（如穷尽分支的 `assertNever`）可以是普通 `Error`；但隔离处理（catch、分发器、后台任务）绝不能把缺陷变成成功。
- 带机器码的错误类必须继承 `HarnessError`（`dsh-error`，`dsh-llm` 重导出），可直接继承或经所属包的领域错误类继承，绝不继承裸 `Error`。
- 优先每个所属包/领域一个错误类，而不是每种失败一个类；只有调用方按类型 catch 或需要自带结构化字段（如 `ToolArgsError.violations`）时才单独建子类，并继承领域类以保留 `instanceof`。
- `name` 是 PascalCase 类名且以 `Error` 结尾（如 `JobError`、`SandboxEscalationError`）；在构造函数里给 `this.name` 赋字符串字面量（`HarnessError` 默认 `new.target.name`，但打包器可能改名并污染持久化数据）。不复用其他领域的类名，不在名字里编码 code。
- 唯一的取消例外：`name` 为 `AbortError`，`code` 为 `dsh-tools` 的 `TOOL_ABORTED` 常量（`ABORTED`）。工具内取消用同 `name` 与 code 的 `HarnessError`；与取消不同的失败（如清理失败）保留自己的类与 code。
- `code` 必须匹配 `^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$`（ASCII `UPPER_SNAKE_CASE`）；新 code 用 `<DOMAIN>_<CONDITION>`（如 `FS_NOT_FOUND`、`TEAM_TASK_STALE_REVISION`、`MCP_CONNECTION_CLOSED`）；已有无前缀 code 保持原样，重命名是破坏性变更。
- `code` 必须是字面量：绝不由模板字符串、状态码、路径、id、工具名或外部 code 拼出。一个 code 只对应一种消费方动作；消费方处理方式不同就拆分，处理方式相同就合并。
- 由领域独占全部 code 时，在错误类旁声明闭合列表并用联合类型约束构造函数：
  `export const JOB_ERROR_CODES = ['JOB_NOT_FOUND', 'JOB_FOREIGN_SESSION', 'JOB_LIMIT_REACHED'] as const`
  `export type JobErrorCode = typeof JOB_ERROR_CODES[number]`；可扩展的 Service Definition 错误（如 `WebError`、`LlmError`）保持 `code: string`，导出共享 code 常量，并要求消费方容忍未知 code。
- 每个 code 在类 JSDoc 或所属文档写明含义与消费方动作。选取标准条件（按消费方下一步，而不是失败发生处）：

| 条件 | 含义 | 消费方动作 |
|---|---|---|
| `INVALID_<FIELD>` / `INVALID_ARGUMENT` | 调用方输入违反已文档化约束 | 修正输入 |
| `NOT_FOUND` | 指定目标不存在 | 换目标 |
| `ALREADY_EXISTS` | 创建与既有目标冲突 | 复用或改名 |
| `PERMISSION_DENIED` | 宿主或平台拒绝访问 | 报告，不原样重试 |
| `SANDBOX_DENIED` | 沙箱策略拒绝 | 请求提权或停止 |
| `REJECTED` | 人或审查策略拒绝 | 停止并说明，不绕过 |
| `CANCELLED` / `ABORTED` | 用户或调用方取消 | 停止，不重试 |
| `TIMEOUT` | 超时且结果已知不完整 | 仅幂等操作可重试 |
| `UNAVAILABLE` | 所需服务/提供方/后端缺失或不可达 | 报告缺失组合或稍后重试 |
| `UNSUPPORTED_<FEATURE>` | 请求合法但当前实现不支持 | 换选项 |
| `LIMIT_REACHED` / `TOO_LARGE` | 触及数量、大小或速率上限 | 缩小请求 |
| `STALE_<STATE>` | 基于过期版本操作 | 重读后重试 |
| `CONFLICT` | 并发或重复工作占用目标 | 等待或换目标 |
| `CORRUPT` | 持久化状态未通过校验 | 报告，不信任该状态 |
| `<OPERATION>_FAILED` | 依赖失败且所有者无法进一步分类 | 带 `cause` 报告 |

- `<OPERATION>_FAILED` 只在上述具体条件都不匹配时使用。
- 在同层拥有依赖的包处转换外部失败并保留原始错误为 `cause`；外部数值码、供应商码只写进 `message`，绝不写进 `code`。
- 标准转换：`ENOENT` / `ENOTDIR` → `FsError` `FS_NOT_FOUND`；`EACCES` / `EPERM` → `FsError` `FS_PERMISSION_DENIED`；文件位置出现 `EISDIR` → `FsError` `FS_NOT_REGULAR_FILE`；其他文件系统 errno → `FsError` `FS_IO_ERROR`；进程启动 `ENOENT` → 所属领域的 `*_NOT_FOUND`；JSON-RPC / HTTP / SDK 状态 → 该状态对应的领域条件（状态码写进 `message`）；原生或 Win32 失败 → 调用领域的 `<OPERATION>_FAILED`（API 名与码写进 `message`）。
- 跨 worker / 进程边界传递 `name` 与 `code`，在另一侧重构同一个类。
- 绝不用普通 `Error` 重新包裹 `HarnessError`、不把它的 message 存起来再抛、不在脱敏时丢掉 `name` 与 `code`；跨越多个层时由最底层理解该失败的地方分类，上层保留。
- `name` 与 `code` 会写入 `tool/result` `error` 并进入重试策略、UI、重放与分析：从首次发布起就是兼容承诺。重命名、拆分、合并或重新分类是外部可感知变更，需记录旧值与新值；退役 code 不复用于其他含义。
- `message` 用英文、可行动，点名操作与安全下一步，不含敏感内部细节。`ToolErrorInfo.reason` 是可选原始细节，仅由带 `info` 的策略决定可设置，不进入模型可见内容。
- 测试对每条预期失败路径断言 `error.info.name` 与 `error.info.code`，不只断言文字。
- 确需内置 `Error`（如不变量、取消协议、外部错误契约）时在调用/`new`/`extends` 同一行前写 `/* plain-error: <具体原因> */`；脚本只能检查形式，原因是否成立由评审判断。

### 2. 工具失败（适用于：工具插件）

- 工具注册表只在生产者提供时保留 `error.name` 与 `error.code`：工具体抛出的 `HarnessError`、pre-execute `deny`、guard 拒绝、带 `info` 的 post-execute 阻断（含注册表的 `ApprovalError`：`APPROVAL_REJECTED` / `APPROVAL_CANCELLED` / `APPROVAL_UNAVAILABLE`）、注册表自身取消结果（`AbortError` + `ABORTED` / `ABORTED_BEFORE_DISPATCH`，也适用于取消后工具体或 `tools/execute` 包装抛出的 signal reason 或名为 `AbortError` 的 `Error`）、`tools/execute` 包装结果（如超时策略 `TOOL_TIMEOUT`）。其他抛出值只持久化文本，重试策略、UI 与分析无法据此路由。
- 工具体内可到达的预期失败因此都必须抛 `HarnessError`（通常是所属领域子类）：手检参数约束用 `ToolArgsError`（`INVALID_ARGS`，来自 `dsh-tools`）；缺失组合或调用者上下文（无 Agent、服务或未开启轮次）用 `ToolContextUnavailableError`（`TOOL_CONTEXT_UNAVAILABLE`，来自 `dsh-tools`）。
- 调用方取消：传播 signal reason、抛名为 `AbortError` 的 `Error`，或抛同 `name` / code 的 `HarnessError`；绝不用另一个普通 `Error` 顶替。
- 在 `tools/pre-execute`、`tools.guard()` 或 post-execute 阻断中拒绝的策略，提供带自身 `name` 与 `code` 的 `info`。
- 模型不得当成成功的失败是 `isError` 结果；处于非理想状态的领域成功（非零退出、无匹配）保持成功值；只有输出 schema 明确记录时才允许「成功外形的失败值」。

### 3. 捕获、恢复或停止

- 为每个失败在拥有它的 API 文档里定义处理与报告所有者、隔离范围与保证：成立的不变量、缺失/部分/已提交/未知的效果、清理责任。后台工作承担同样义务。
- 捕获只限制异常传播，不撤销已发生的修改；只有受影响状态的所有者能建立安全继续。否则停止依赖工作、丢弃无效状态或实例，或升级给用户。只写日志不是恢复。
- 重试要求操作可安全重复、可取消、有明确所有者；有限操作要有预算，持续监督要有生命周期所有权与可观测退化。
- 空 `catch` 只在以下条件同时成立时允许：每个被丢弃的失败都让所有者状态保持有效、且没有调用方能对此动作。
- 空 `catch` 的 `try` 只放一条语句：指一个语法语句（一个调用或一个赋值，可跨多行），不是一行；多个操作各配自己的 `try` 与理由（检查器把一个 `if` 等复合语句计为一条，但评审拒绝其中含多个操作的 `try`）。
- 空 `catch` 必须命名预期失败：写 `catch (_cleanupFailed)`，不写 `catch {}` 或 `catch (_)`；未使用绑定以 `_` 开头并由后续单词说明失败对象。
- 空 `catch` 块内或其 `}` 同一行写注释，说明预期的是哪一种失败以及为何状态仍有效；注释放在 `try` 内或 `try` 上方不算；`// ignore`、`// expected` 只是复述空块，不算理由。
- 只容忍部分失败时写非空 `catch`，测试 `code` 或 `name` 并重新抛出其余（例如只忽略 `ENOENT`，权限错误必须上抛）。

### 4. 本地化、可行动、可见的报告（适用于：两者）

- 每份最终报告给出：可读摘要、受影响操作、安全下一步；有接收方 locale 机制时经该机制本地化，其余诊断沿用既有输出语言；用户可见文本不含敏感内部细节。
- 不信任状态或未知结果必须通过 UI 或默认开启、可访问的日志可见：说明影响、不确定性、系统处置与安全下一步；持久化的无效状态要有持久可见性。
- 没有保证时绝不声称成功、已回滚或可安全重试；报告本身失败时要有独立兜底；验证最终状态与可见结果，而不只是「异常被捕获」。
- 失败的操作保留可见数据（删除失败保留该行）；瞬时成功/失败用 Toast，且 Toast 宿主须在源面板关闭后仍存活（如 `shell.overlay` 入口）；不 toast 待定状态；不 toast 待定/运行中状态之外的承诺性文案。
- 表面拥有的失败用就地提示：查询失败配 Retry，字段失败配校验提示；有内容时提示紧凑并避免挤动相邻布局，只有空面板才居中放整块错误态。
- 错误文案用平实短句，优先一句，除必要诊断码外不用内部术语；中文 notice 最多两句且省略末尾句号（。）；为提示预留空间或浮层，避免邻居移位。

## 二、文案与措辞标准

### 1. 通用写作原则（适用于：注释、JSDoc、README、诊断与说明文档）

- 写足到能保住契约，然后删掉推理过程、重复与装饰；删减以完整命题为前提，字数变少本身不算改进。
- 改写前逐一保留命题要素：施动者与动作、条件/时序/顺序、语气（必须/可以/绝不）、否定保证与例外、所有权/副作用/失败方式/后果；只删形容词、重复与叙述性内容。
- 删除推理转录，而不是把它压缩成更短的叙述（如「先检查是否为空，为空则提前返回，否则继续」应删掉；若提前返回保护非显然不变量，只写该不变量）。
- 使用直接、具体的术语，不用隐喻；写 `contract` / `boundary` / `shape` / `surface` / `seam` / `gate` 前先问是否有更准确的主体词：写 `response fields`、`JSON validation`、`ESM exports` 而不是 `response shape`、`validation boundary`、`module shape`。`contract` 只留给前置条件、后置条件、不变量、兼容承诺等义务；`boundary` 只留给字面的进程、线缆、安全、事务或生命周期边界。避免 `provenance` 这类空泛词。
- 注释只写代码无法表达的契约或理由，且保持局部：不重述代码、不展开无关注释、不解释远处行为。
- 一处解释只有一个正家；调用点保留完整本地契约（行为、失败、所有权、后果），架构、理由、算法、历史与扩展示例链接到正家。链接不能替代本地契约。
- 只要删掉非显然理由可能导致误用或错误简化，就保留一句理由；否则写后果并链接理由。
- 并列值保持对称；没有解释的不对称通常意味着漏了一次提取。
- 稳定模型可见文本逐字固定；模型可见文本从模型视角写，只含任务相关概念，不出现 UI、传输或实现词汇。
- 文件以恰好一个末尾换行结束。

### 2. 按位置的必备覆盖

- 公共 JSDoc：调用方可见的返回区别、抛错/拒绝、副作用、所有权、时序、取消与持久性。
- 模块注释：模块角色、依赖、职责与非显然架构选择（架构理由链接正家）。
- 内部注释：不变量、竞态顺序、所有权、安全边界与意外失败；删掉控制流叙述与代码复述。
- 测试：只解释非显然测试设计（为何用某 fixture、断言、平台适配、真实入口路径或间接观察）；删掉逐步说明与清单。
- README：消费方契约——配置、语义、失败、限制、扩展点与模型可见效果；引用本包拥有的稳定模型可见文本，生成的目录与跨包所有者用链接。
- 诊断：点明失败主体或路径、违反的规则与非显然的修正方式；不写内部执行叙述。
- 提示词与可见字符串：把措辞当作行为。检查文本、无障碍名称、tooltip、placeholder 与格式模板一起检查。

### 3. UI 文案、locale 归属与 label/title/description 分工

- 所有产品文案由 locale 拥有：经类型化字典与 `t` 或本地化 primitive props 到达界面，禁止硬编码文案；用户、模型与线缆数据保持原文；内部匹配用判别值或稳定 id，不用本地化文本。本项目 AGENTS.md 已有：`locale/en.json` + `locale/zh.json` 的 `meta.title` / `meta.description` / `meta.detail` 与 `exports` / `files` 规则。
- `label` 命名控件、字段或动作本身，与可见文本一致、简短、不加句末标点；`title` 命名页面、分区或插件（`meta.title`、`meta.description` 同样适用）；`description` 说明行为、后果、适用条件或帮助信息，不复述 `label`；tooltip / `aria-label` 必须传达与可见动作相同的含义。
- 英文界面文案（含插件 `meta.title`、`meta.description`）用 sentence case：只首词、专有名词与产品名大写（如 `Chrome DevTools`、`Git`、`MCP`；写 `Git worktrees`，不写 `Git Worktrees`）。中文文案保留中文自身惯例。
- 错误提示平实简短，优先一句，不用内部俚语（必要诊断码除外）；中文 notice 最多两句，省略末尾句号（。）。
- 提示词、可见文本与工具描述属于行为：改动措辞要同步更新拥有该文本的运行时可验证场景；没有 owning 场景时不要静默修改，报告延期。
- 生成器从正家提取的摘要句必须独立完整，能在生成产物上单独表达所需契约；正文其余细节留在后续句子。
- 限制与缺口是契约而非待办清单：写明影响使用或安全维护的限制；普通清理项留给 TODO 或维护笔记。

> 来源：deepseek-ai/deepseek-harness @ 9e7a0955（2026-12-17）：AGENTS.md, packages/AGENTS.md, packages/client/AGENTS.md, .agents/skills/dsh-error-handling/SKILL.md, .agents/skills/dsh-error-handling/references/error-codes.md, .agents/skills/dsh-prose-standard/SKILL.md, .agents/skills/dsh-prose-standard/references/examples.md, .agents/skills/dsh-client-ui-ux/SKILL.md
