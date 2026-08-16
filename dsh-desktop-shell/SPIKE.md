# SPIKE 记录 — Tauri 双 WebView 窗口骨架（Task 1）

> 记录日期：2026-08-15（执行环境本地时间）
> 环境：Windows，cargo/rustc 1.95.0，node v24.15.0，@tauri-apps/cli 2.11.4（npm），tauri crate 2.11.5（Cargo.lock），WebView2 Runtime 151.0.4129.78

## 验证结论

### ① child webview 创建 API 形态（结论：`Window::add_child`，需 `unstable` feature）

- **`WebviewBuilder::build(app.handle())`（简报首选写法）在 tauri 2.11.5 中不存在**——`WebviewBuilder` 没有 `build()` 方法（其内部 build 为 `pub(crate)`，仅被 `Window::add_child` 调用）。
- **实际可用写法**：`app.get_window("main")?.add_child(tauri::webview::WebviewBuilder::new("titlebar", WebviewUrl::App("titlebar.html".into())), position, size)`——`Window::add_child(&self, builder, position, size) -> Result<Webview>`（window/mod.rs:1129）。
- **关键前置条件**：tauri 2.11.5 中 `WebviewBuilder`（结构体）、`Manager::get_webview`/`webviews`/`get_window`/`windows`、`Window::add_child` **全部被 `#[cfg(feature = "unstable")]` 门控**（`unstable_struct!` 宏 + trait 方法级 cfg）。不开 feature 时 `WebviewBuilder` 是 `pub(crate)`，直接编译失败（`no WebviewBuilder in the root` / `found an item that was configured out`）。
- **处理**：Cargo.toml 改为 `tauri = { version = "2", features = ["unstable"] }`（已编译验证）。
- 附加：`WebviewBuilder` 在 2.11.5 中**无 `.bounds()` setter**，bounds 经 `add_child(builder, position, size)` 的 position/size 参数传入。
- 附加：`add_child` 内部经 `run_on_main_thread` 派发，tauri-runtime-wry 的 `send_user_message` 对主线程调用有同步快速路径（`current_thread().id() == main_thread_id`），setup 中调用不阻塞不 deadlock（实测通过）。

### ② 双 WebView 布局与 resize 同步（结论：采用，API 层面验证通过）

- `Window::set_bounds` 不存在（`WebviewWindow`/`Window` 均无），改用 `Webview::set_bounds`（webview/mod.rs:1509）。
- setup 后实测（`webview.bounds()` 输出）：titlebar = `(0,0) 1296×40`，main = `(0,40) 1296×769`——40px 标题栏 + 内容区填充剩余，布局正确。
- resize 同步：`Window::on_window_event(WindowEvent::Resized)` 闭包内对两个 webview 重算并 `set_bounds`（闭包捕获 `AppHandle` clone 而非 `&mut App`——后者不满足 `Send`）。**视觉/拖拽流畅性待人工验证**。
- **重要 API 语义发现（tauri 2.11）**：`get_webview_window("main")` 在 `add_child` 之后返回 `None`——`is_webview_window()` = 窗口内所有 webview label 都与窗口 label 一致（`Window::is_webview_window`），加 child 后必然 false。多 webview 窗口必须全程使用 `Manager::get_window` / `Manager::get_webview` 原始句柄。**命令参数同理**：`titlebar_action(window: tauri::WebviewWindow)` 在 add_child 后解析失败（运行时报 `current webview is not a WebviewWindow`），已改为 `webview: tauri::Webview` + `webview.window()`（实测 invoke 成功）。

### ③ 远程 URL 注入（结论：eval 注入在页面加载后生效；setup 时 eval 是竞态）

- 探测方法（headless 可观测）：临时 http 服务器（python http.server）39001 端口提供探测页，页面脚本检查 `window.__dshDesktop` 并用 `no-cors fetch` 向 39002 端口打点；39002 服务器请求日志即观测信号。
- **Round 1（简报原样：setup 内 `eval(BRIDGE_SCRIPT)` 后导航远程页）**：探测结果 `bridge=missing`——setup 时文档尚未加载完成（about:blank/加载中），eval 注入丢失，导航后新文档无注入。**setup 时 eval 对初始加载是竞态，不可靠**。
- **Round 2（页面加载完成后延迟 eval）**：`bridge=ok`——eval 注入对已加载的远程页面**有效**（`window.__dshDesktop.version === 1` 存在）。
- 补充：`Webview` 运行时**无 `on_page_load` 事件**（`on_page_load`/`initialization_script` 仅存在于 `WebviewBuilder`，创建期有效）；`WebviewEvent` 仅有 `DragDrop` 变体。
- **Task 5 建议**：content webview 用 `WebviewBuilder::initialization_script(BRIDGE_SCRIPT)` 重建（或页面加载完成后注入）；本任务最终形态保留简报的 setup-eval 占位，SPIKE 结论已记录。

### ④ 远程 capability invoke（结论：可调用，需显式授权 app 命令）

- capability `remote.urls: ["http://127.0.0.1:*"]` 通过 tauri-build 编译校验（capabilities.json 生成成功）。
- 远程页面 `window.__TAURI_INTERNALS__` **存在**（注入生效），invoke 链路通到 Rust ACL。
- **Round 1**：invoke 被拒：`titlebar_action not allowed. Plugin not found`——根因：远程 origin 的 invoke 强制走 ACL（on_message：`!is_local` 且 `invoke.acl.is_none()` → 拒绝），而 capability permissions 只有 `core:default` + `notification:default`，未授权 app 命令。
- **根因链**：app 自定义命令不会自动进入 ACL manifest——必须在 `build.rs` 用 `tauri_build::try_build(Attributes::new().app_manifest(AppManifest::new().commands(&["titlebar_action"])))` 显式声明（生成 `allow-<command>`/`deny-<command>` 权限，注意标识符中下划线转连字符：`titlebar_action` → `allow-titlebar-action`；标识符不允许下划线，写 `allow-titlebar_action` 会编译失败）。
- **Round 2**：capability 增加 `"allow-titlebar-action"` 后，错误变为命令参数解析错误（见 ② 的 WebviewWindow 问题）；**Round 3**：命令参数改为 `Webview` 后 `invoke=ok`——**远程 URL 页面成功调用自定义 command** ✓。

### ⑤ 其他编译验证结论

- **`src-tauri/build.rs` 必需**：简报 Files 清单未列，但 tauri 2.11 的 `tauri::generate_context!` 直接报 `OUT_DIR env var is not set, do you have a build script?`——已补 `build.rs`（`tauri_build::try_build(...)`，同时承载 app 命令 ACL 声明）。
- **`icons/icon.ico` 必需**：tauri-build 在 Windows 目标强制要求（`icons/icon.ico not found; required for generating a Windows Resource file`），即使 `bundle.icon` 为空。已生成最小合法 32×32 BMP-in-ICO（4158 字节）置于 `src-tauri/icons/icon.ico`。`bundle.icon` 保持简报的 `[]`（后续打包任务需配置）。
- 简报 lib.rs 的 `use tauri::{Emitter, Manager, Rect, ...}`：`Emitter` 与 `Rect` 本任务未使用，按指示删除（编译零警告）。
- 单实例插件回调使用 `get_webview_window("main")`：本任务最终形态**保留简报原样**（回调在无 child 场景/单实例激活时窗口仍是 webview_window，若后续多 webview 下激活失败再改）。

## 决策

- **双 WebView 布局：采用**（child webview 标题栏 + 主窗口 webview 内容，均挂 `main` 窗口），不采用注入 overlay 方案——add_child 方案经编译+运行验证可行，且为 Task 2+ 的独立 titlebar 交互提供天然隔离。
- **桥注入方式（本任务占位）**：保持简报的 setup-eval（BRIDGE_SCRIPT 占位）；SPIKE 证明其有加载竞态，**Task 5 实现 notify 时改用 WebviewBuilder::initialization_script 重建 content 或页面加载后注入**（记录于 lib.rs 注释）。
- **远程能力配置**：capability 增加 `allow-titlebar-action`（build.rs 声明 app 命令），这是远程页面可调用自定义命令的必要条件。
- **命令签名**：`titlebar_action` 参数用 `tauri::Webview`（非 `WebviewWindow`），适配 add_child 后的多 webview 窗口语义。

## Task 4 布局演进与启动状态机（2026-08-15）

### 布局演进（按 SPIKE ③ 桥注入竞态结论调整）

- 角色对调：config 默认 webview（label `main`）加载 `titlebar.html` 充当标题栏（顶部 40px，永不导航远程 URL）；内容 webview 改为 setup 中 `Window::add_child` 创建，label `content`，url `skeleton.html`。
- 因此窗口内不再存在 label `titlebar` 的 webview：resize 闭包同步 `get_webview("main")` + `get_webview("content")`；`push_state`/`navigate_content` 推送目标为 `get_webview("content")`。
- 桥对象（BRIDGE_SCRIPT）本任务不注入：Task 5 在 content webview 创建时经 `WebviewBuilder::initialization_script` 注入。
- `shell_retry` 命令已注册（invoke_handler + build.rs `AppManifest::commands` + capability `allow-shell-retry`）。

### Task 4 手动验证清单（⚠️ 待人工执行，headless 无法真机验证）

- [ ] 准备 `~/.dsh/plugins/dsh-desktop/launcher.json`（复制契约样例，command 填本机 `dsh` 路径，port 3080）
- [ ] 未启动服务时点击运行 → 骨架 Loading（探测→启动→等待）→ 服务被拉起（无控制台窗口闪现）→ 页面加载
- [ ] 已启动服务时运行 → 直接加载页面（不重复拉起）
- [ ] 把 launcher.json 端口改成未监听端口且 `autoStart: false` → 错误态 + [重试]
- [ ] 删除 launcher.json → 错误态"未找到启动配置"
- [ ] 检查 `~/.dsh/plugins/dsh-desktop/logs/shell.log` 有日志
- [ ] 窗口 resize → 标题栏恒 40px、内容区跟随填充（回归验证，Task 1 已测）
- [ ] 标题栏三按钮、拖拽可用（回归验证，Task 1 已测）

### 环境发现（headless 冒烟）

- **tauri CLI 2.11.4 的 dev-server 等待**：`build.devUrl` 存在时 `tauri dev` 会先等待前端 dev server 可达（每 2s 探测，最多 90 次 ≈180s 后报错退出）。本项目 `beforeDevCommand` 为空、无 dev server，冒烟须设 `TAURI_CLI_NO_DEV_SERVER_WAIT=true`（或 `--no-dev-server-wait`）。后续 Task 5/6/7 冒烟沿用。

## Task 5 通知桥（2026-08-15）

### 关键 API 发现：tauri-plugin-notification 2.3.3（crates.io 最新）没有 on_notification_received

- 简报 Step 2 的 `app.notification().on_notification_received(...)` **在该 crate 中不存在**（源码核对 `lib.rs`/`desktop.rs`/`mobile.rs`/`models.rs`/`commands.rs`，全 crate 无 `on_notification_received`/`NotificationEvent`，`cargo search` 确认 2.3.3 即最新版）。编译会直接失败，不存在"回调拿不到 payload"的中间态。
- 插件展示路径 `imp::Notification::show()`（desktop.rs:179）在 `tauri::async_runtime::spawn` 内调 `notify_rust::show()` 后**丢弃 NotificationHandle**——即使底层能收到点击事件也无处投递。
- 另外简报 Step 1 的 `builder.identifier(...)` 也不存在（插件 builder 只有 `id(i32)`）。

### 决策：展示与点击监听改经 notify-rust 4.18 直连（插件保留注册）

- **notify-rust 4.18.0 是插件的传递依赖**（Cargo.lock 已锁定），提升为直接依赖不引入新下载；其 Windows 后端（tauri-winrt-notification 0.7.3）支持 toast `Activated` 事件：`Toast::show()` 时挂 `toast_template.Activated(handler)`，事件源由系统通知平台持有，进程存活期间点击 toast 派发到本进程；`NotificationHandle::wait_for_response` 可区分 `Default`（点击本体）/`Action`（按钮）/`Closed`（关闭/超时）——**这是本仓库唯一能实现"点击通知 → 聚焦 + dsh-desktop:focus"的路径**。
- 插件仍保留 `.plugin(tauri_plugin_notification::init())` 与 `notification:default`（Task 1 已接线，供 JS 侧 API 使用），但 `__dshDesktop.notify` 桥不走插件。
- 点击路径细节：`wait_for_action` 无法区分"点击本体"与"关闭"（两者都回调 `"__closed"`），故用 `wait_for_response(|response: &NotificationResponse| ...)` 按 `matches!(Default | Action(_))` 判定点击。
- 未注册 AUMID 激活器时（开发态默认 powershell AUMID），点击是否派发 Activated 事件**待人工验证**（见下）。

### 注入方式确认（SPIKE ③ 落地）

- content webview 创建时链式 `.initialization_script(BRIDGE_SCRIPT)`（`WebviewBuilder::initialization_script(mut self, impl Into<String>) -> Self`，tauri 2.11.5 确认存在，`unstable` feature 下可用）。语义 = WebView2 `AddScriptToExecuteOnDocumentCreated`：骨架页与远程导航后的每个新文档都先注入，消除 setup-eval 竞态。
- 无 Task 4 遗留 setup-eval 注入需移除（Task 4 已按 SPIKE ③ 决策移除，注释占位，本次直接替换为真注入）。

### 命令注册三处同步（SPIKE ④ 落地）

- `invoke_handler` generate_handler! 加 `notify`；`build.rs` AppManifest::commands 加 `"notify"`；`capabilities/default.json` permissions 加 `"allow-notify"`（无下划线，标识符即连字符形态）。
- 命令参数 `app: AppHandle` + `payload: NotifyPayload`（SPIKE ②：多 webview 下禁用 `WebviewWindow` 参数）。
- `type` 字段不校验枚举（审查 M-4，向前兼容设计）：shell 只透传（`NotifyPayload.kind`），类型集合由页面/后续任务定义。

### 修复轮 1（审查反馈，2026-08-15）

- **I-1 id 平台差异**：notify-rust 4.18 Windows 后端 `build_toast` 不读取 `notification.id`，id 仅 Linux(xdg replaces_id)/legacy macOS 生效——lib.rs 注释已如实澄清（Windows 同会话通知堆叠），`session_id_to_u32` 与单测保留（跨平台逻辑）。
- **I-2 Windows app_id 品牌标识**：直连路径此前未设置 AppUserModelID，toast 恒以 powershell 身份弹出（与 dev/release 无关）。修复：镜像插件 desktop 逻辑——`#[cfg(windows)]` 下 exe 不在 `target/{debug,release}` 时 `n.app_id(&app.config().identifier)`（com.dsh-plugins.dsh-desktop-shell）；开发态保持默认 powershell AUMID（未注册 AUMID 可能致 toast 不显示，插件同策略）。未采用"恒设"方案。
- **M-2 缓存时机**：`last_notify_payload` 写入移至 `show()` 成功分支（线程内锁写入），语义才为"最近一次成功展示"。
- **M-4 type 不校验**：仅注释声明（见上）。

### 聚焦抑制修正（跨任务指针 4）

- `app.get_webview_window("main")` 在 add_child 后恒为 None（SPIKE ②），抑制判断用 `app.get_window("main").is_focused()`。

### Task 5 手动验证清单（⚠️ 待人工执行，headless 无法真机验证）

- [ ] `npm run tauri dev` 启动后，页面控制台执行 `window.__dshDesktop.notify({ type: 'task-done', title: '测试', body: '任务完成' })` → 系统通知出现（Windows 开发态显示 powershell 名称与图标，属 tauri 已知行为）
- [ ] 窗口聚焦时调用 → 无通知（抑制生效，shell.log 记"窗口已聚焦，抑制通知"）
- [ ] 窗口最小化/失焦时调用 → 通知出现；点击通知 → 窗口恢复并聚焦 + content webview 收到 `dsh-desktop:focus`（detail 含 type/title/body/sessionId）。**若开发态点击不触发（AUMID 激活器未注册），属已知限制，后续迭代注册 AUMID + INotificationActivationCallback 激活器**
- [ ] 页面内 `window.addEventListener('dsh-desktop:focus', e => console.log(e.detail))` 收到事件
- [ ] 空 title/body → invoke 返回错误"title/body 不能为空"，无通知
- [ ] `~/.dsh/plugins/dsh-desktop/logs/shell.log` 记录 展示/抑制/点击 各事件

## Task 8 骨架屏渐变与右键菜单（2026-08-16）

### 骨架屏：官方布局复刻 + 淡出→导航握手

- **背景**：原 skeleton.html 为居中一行文字，端口就绪后 Rust 直接 `navigate` 硬切，体验割裂。
- **布局复刻**：skeleton.html 重写为官方 Web UI 布局（左 260px 侧边栏 + 主消息区 + 底部输入框），颜色全部取自 dsh-web-frontend 发布包 index CSS 的实色 token（深色 bg-base `rgb(21,21,23)` / sidebar-fill `rgb(27,27,28)` / 骨架色 `rgba(255,255,255,.08)`；浅色对应 bluish-00/50 与 `rgba(0,0,0,.04)`），跟随系统深浅色；骨架块带扫光动画（`prefers-reduced-motion` 时禁用）。
- **过渡机制（就绪握手）**：`navigate_content` 不再直接导航——改为推送 `{phase:"ready", url}`；骨架页收到后整体淡出（300ms 过渡）→ invoke 新命令 `shell_navigate(url)` → Rust 导航 content webview。竞态兜底：骨架页加载时 `shell_get_state` 主动拉取（拉到 ready 同样淡出导航）+ 页面内 `navigated` 防重入标志；`prefers-reduced-motion` 跳过淡出直接导航。
- **视觉连续性**：淡出只作用于 #app 内容容器，html/body 背景保持官方底色（深 `#151517` / 浅 `#fff`），导航间隙与真实 UI 首帧底色一致，无白闪。
- **命令注册三处同步**：`invoke_handler` 加 `shell_navigate`；`build.rs` AppManifest::commands 加 `"shell_navigate"`；`capabilities/default.json` 加 `"allow-shell-navigate"`（漏任何一处即构建失败/调用被拒）。
- **单测**：`startup_tests` 3 例——ready 状态携带规范化 url（补全 `/`）、保留路径、非法 URL 报错。

### 右键菜单抑制

- **结论**：wry 0.55.1 有 Windows 原生开关 `WebViewBuilderExtWindows::with_default_context_menus(false)`（WebView2 `AreDefaultContextMenusEnabled`），但 tauri 2.11.5 的 `WebviewBuilder` 未透传，无法在 tauri 层使用；改 JS 方案三平台统一。
- **实现**：新增 `CONTEXT_MENU_SCRIPT` 初始化脚本（`contextmenu` capture 阶段 preventDefault），content webview 创建时链式注入（与 BRIDGE_SCRIPT 同语义，骨架页与远程页每文档生效）；titlebar.html 内嵌同款一行。应用自身的自定义菜单不受影响。

### Task 8 手动验证清单（⚠️ 待人工执行）

- [ ] 冷启动（先关服务）：骨架屏完整显示（侧边栏/消息区/输入框 + 扫光，无状态文字叠加）；端口就绪后整体淡出 → 平滑过渡到真实 UI
- [ ] 已启动服务时启动客户端：骨架屏短暂出现后淡出进入应用（不重复拉起服务）
- [ ] 骨架屏与真实 UI 上右键 → 无浏览器原生菜单；Ctrl+C/V 快捷键不受影响
- [ ] 标题栏右键 → 无菜单
- [ ] 错误路径回归：坏端口/autoStart:false → 错误卡片 + 重试按钮；重试后骨架屏恢复并走正常流程
- [ ] 系统开启"减少动态效果" → 骨架无扫光、就绪后直接切换不淡出
- [ ] shell.log 出现 `navigate: 已导航 http://127.0.0.1:3080`

## Task 9 单 WebView 悬浮标题栏（2026-08-16）

### 背景与需求

- **问题**：Win/Linux 左上角双 icon+标题视觉重复（标题栏 webview 一份 + Web 侧边栏头部一份）；Mac 无此问题（原生红绿灯，不画 icon/标题）。
- **需求（用户拍板）**：
  - 被覆盖区域内的 Web 元素（侧边栏折叠按钮、主区顶部条会话日志按钮）**必须保持可点击**（选项 A）。
  - 悬浮标题栏须**从客户端打开第一帧起**存在——服务未起/等待端口就绪期间窗口按钮、拖拽即可用。
  - 本次迭代仅 Win/Linux；macOS 保持现状（titlebar.html + 双 webview + 原生红绿灯），不做三平台统一。
- **方案演进**：用户观察 VSCode 客户端为单 webview、窗口按钮绘于同一 webview 内，采纳同款架构。

### 决策

- **方案 B（采用）**：Win/Linux 删除独立标题栏 webview，内容 webview 铺满全窗；标题栏改由初始化脚本注入的 fixed 悬浮条实现——同一文档内 `pointer-events` 精确控制穿透（透明区 `none` 穿透到 Web 元素、按钮/拖拽条 `auto`），从根上消除"悬浮 webview 拦截鼠标"与"跨 WebView 透明"两个问题，**无需窗口透明**。
- **方案 A（否决）**：悬浮覆盖 webview 收窄留缺口——跨 WebView 透明在 tauri 2.11 的 Win（双 WebView2 子窗口叠放）/Linux（webkit2gtk 依赖合成器，Wayland 有坑）均非验证场景；且 padding-right 只能救视觉救不了点击。
- **macOS（保持现状）**：`cfg!(target_os = "macos")` 门控两条布局路径。三平台统一留待后续迭代：macOS 若走单 webview，红绿灯会压在侧边栏头部 icon 上，需额外注入 padding-left 避让，属脆弱 hack 且无收益。
- **注入时机**：`initialization_script` 语义 = 每个新文档先注入（与 BRIDGE_SCRIPT/CONTEXT_MENU_SCRIPT 同管线）→ **骨架页第一帧即有悬浮条**（服务未起也可用窗口按钮）；导航到 Web UI 后新文档同样先注入，无缝延续。

### 实现路径修正（规划期 API 验证，2026-08-16）

- **初始化脚本只能在 WebviewBuilder 创建时挂载**：wry 0.55.1 webview2/mod.rs 无创建后追加初始化脚本的 API（仅创建期读取 `attributes.initialization_scripts`）；tauri 2.11.5 `Webview::with_webview` 暴露的 PlatformWebview 亦无该方法。→ **add_child 内容 webview 是全平台唯一的脚本载体，必须保留**；"导航 main webview 承载全部脚本"的路线不可行，作废。
- **替代方案（采用）**：非 macOS 下 config 默认 webview（label main，titlebar.html）收缩为 **0×0 幽灵 webview**（`layout_bounds` 平台门控返回幽灵尺寸；不渲染、不接收输入，永不导航远程 URL）；内容 webview 铺满全窗并链式注入 TITLEBAR_SCRIPT。窗口内仍为双 webview（幽灵 + 内容）→ 既有"多 webview 语义"（`get_webview_window` 恒 None、Resized 同步、单实例激活、notify 聚焦抑制）全部保持，改动面最小。用户可见即"单 webview"。

### Rust 侧改动（非 macOS 分支）

- `layout_bounds` 平台门控：非 macOS 返回（0×0 幽灵, 全窗内容）；macOS 分支保持现状（40px 条 + 内容区）。setup 与 resize 调用点零改动（本就对两个 webview 应用 bounds）。
- `push_state`/`shell_navigate`/`on_notification_clicked` 目标保持 `"content"`（全平台不变，**零改动**）。
- 新增 `TITLEBAR_SCRIPT`：`include_str!("../../ui/titlebar-inject.js")`，链式挂载于 content webview 创建时（BRIDGE_SCRIPT/CONTEXT_MENU_SCRIPT 之后）。
- 闪帧兜底（若实测启动瞬间看到 titlebar.html 全窗渲染一帧）：config 加 `"visible": false` + setup 末尾 `window.show()`（两平台统一，macOS 影响可忽略）。
- `titlebar_action`/`shell_navigate`/`shell_get_state`/`notify` 命令与 ACL（`allow-*`）**零改动**——注入条复用现有桥与权限。

### TITLEBAR_SCRIPT 注入脚本（新文件 ui/titlebar-inject.js + include_str! 常量）

- 容器：fixed，top/left/right 0，高 40px，z-index 极高（≥2147483647，防 Web UI 自有 fixed 元素盖住），整体 `pointer-events: none`，背景透明 → 下方 Web 元素（侧边栏头部、主区顶部条）完全可见可点。
- 拖拽条：absolute，高 20px，left 260px（侧边栏右缘）至按钮块左缘，`data-tauri-drag-region="deep"` + `pointer-events: auto`（双击最大化走 Tauri 原生机制，titlebar.html 已实证可用；远程页生效性列入实现期验证点）。
- 按钮块：absolute right 0 垂直居中，三个 28px 圆角按钮（hover `#3a3a3a`、关闭 hover `#e81123` 白字，与 titlebar.html 一致）；点击 → `invoke('titlebar_action', { action })`；最大化/还原图标切换复用 `plugin:window|is_maximized`（resize 监听，titlebar.html 同款逻辑）。
- **图标内联**：win32 线条 SVG / linux 字符 glyph 均内联为字符串常量（远程 origin 引用不了 `ui/icons/*.svg` 相对路径——方案 B 独有注意点）；线条图标内容自 `ui/icons/*.svg` 提取。
- 主题：深浅色跟随 `prefers-color-scheme`（变量与 titlebar.html 一致）；平台检测走 UA（titlebar.html 同款，规避 setup-eval 竞态）。
- 右键抑制：脚本内含 contextmenu preventDefault（与 CONTEXT_MENU_SCRIPT 等效，注入条区域同样不弹原生菜单）。
- **padding-right 注入**：同批注入 CSS，给 Web 主区顶部条加 `padding-right`（把会话日志按钮推出按钮块覆盖区，视觉与点击双恢复）；**选择器实现期实测官方 UI DOM 后确定**；对骨架页注入无害（选择器不匹配）。
- **padding-right 实测结论（2026-08-16，headless Edge + CDP，窗口 1440×900）**：选择器 **`.wSkVaW_header`**（会话视图主区顶部条 `<header class="wSkVaW_header">`，1136×76，top 0；Session log 按钮 `button.nL4_yW_sessionLogButton`（111×32，right 1388）经 `wSkVaW_headerUtilities`/`wSkVaW_titleRow` 挂在其内部，非独立浮层；工作区首页无此 header，选择器不匹配 → 注入无害）；数值 **128px**（按钮块 112px + 16px 边距；实测 padding 112px 时按钮右缘恰好贴到 vw−112 边界零间隙，128px 留 16px 间隙，140px 留 28px）。拖拽条区域避让结论：会话视图下拖拽条候选区（x 260..w−112，y 0..24）内存在可交互元素——Session log 按钮（y 12..44）、面包屑 `wSkVaW_crumb`（y 14..42）、子代理计数 `h8S2Va_trigger`（y 14..42）均侵入 y 0..20 → **Task 3 需收窄拖拽条：DRAG_H ≤ 12（元素最早自 y=12 起）且 DRAG_LEFT 取 280（实测侧边栏展开宽，非规划期假设的 260；侧边栏折叠钮 `hHd-Xa_toggle` 在 x 240..268、y 22..50，收窄后天然避让）**；padding 注入后 Session log 按钮右缘 1288 < 1304（w−112），拖拽条右端与按钮块区也无冲突。

### 骨架期行为

- 悬浮条挂在 `<body>` 顶层、不属于 `#app`，**不参与骨架淡出过渡**；冷启动（服务未起）期间窗口按钮/拖拽/双击最大化全部可用。
- 骨架页顶部 40px 视觉不受遮挡（悬浮条透明），Task 8 布局复刻与淡出握手逻辑不变。

### 测试

- Rust 单测：新增 `layout_tests`（cfg 门控：非 macOS 幽灵 0×0 + 内容全窗 / macOS 40px 条 + 内容区）与 `titlebar_script_tests`（TITLEBAR_SCRIPT 含必需标记：dsh-titlebar / data-tauri-drag-region / titlebar_action / is_maximized）；既有 22 例（notify/startup/launcher/server）不受影响。
- 实现期验证点：① 远程页 `data-tauri-drag-region` 拖拽/双击最大化生效性（drag.js 核心脚本 + ACL core:default 含 start-dragging/internal-toggle-maximize，机制已由 titlebar.html 本地页实证；远程页仍须实测）；② Web 主区顶部条 DOM 结构与 padding-right 选择器（headless Edge + CDP 实测）；③ 幽灵 webview 是否闪帧（titlebar.html 全窗渲染一帧）→ 触发 visible:false 兜底。

### Task 9 手动验证清单（⚠️ 待人工执行）

- [ ] 冷启动（先关服务）：悬浮条第一帧即出现——窗口按钮可点、可拖拽、双击最大化；骨架屏正常显示
- [ ] 服务就绪 → 骨架淡出 → Web UI；悬浮条无缝延续（按钮/拖拽依旧可用）
- [ ] Web UI 侧边栏折叠按钮可点击（未被悬浮条拦截）
- [ ] 会话日志按钮被 padding-right 推出按钮块覆盖区：可点击、不被遮挡
- [ ] 最大化/还原图标切换正常；关闭按钮 → 窗口关闭且按配置停服
- [ ] 右键菜单仍禁用（悬浮条区域 + 页面区域）
- [ ] 深浅色主题下按钮 hover/文字颜色正常
- [ ] macOS 回归：红绿灯/按钮/拖拽/骨架/淡出全部不受影响

### Task 9 实现记录（2026-08-16）

- 验证点① 远程页拖拽/双击最大化：**待人工确认**（见 Task 5 手动清单：Web UI 下拖拽条拖窗、双击最大化生效性；本任务无法真机验证）
- 验证点② 主区顶部条 padding-right 选择器：已实测（headless Edge + CDP，`.wSkVaW_header` + 128px，见上文"padding-right 实测结论"）
- 验证点③ 幽灵 webview 闪帧：**待人工确认**（见 Task 5 手动清单：启动瞬间无 titlebar.html 全窗闪帧；若闪帧，实施 visible:false 兜底）
- cargo test：**24 例全绿**（既有 22 + 新增 2，0 failed / 0 ignored，无编译警告）；发布 exe SHA256：`0152AD4171FCEE367EDB015AD14B1BA24576B93EC8FCE4E72687E08A18EABD9B`
