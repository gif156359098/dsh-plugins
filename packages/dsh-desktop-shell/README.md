# dsh-desktop-shell — DSH 桌面客户端壳（Tauri 2）

`@gif156359098/dsh-desktop` 插件的**独立二进制**：跨平台 Tauri 2 壳应用，无边框窗口（双
WebView：40px 标题栏 + 内容区）、骨架页加载体验、自动拉起 dsh 服务、原生系统通知桥。
壳与 DSH 零耦合，唯一输入是插件写入的 `~/.dsh/plugins/dsh-desktop/launcher.json`。

## 启动体验

- 封面小窗（640×400）→ 服务就绪后切换到主窗口，并**记住上次退出的窗口状态**
  （最大化 / 尺寸与位置；进程被杀也能恢复——状态持续落盘于
  `~/.dsh/plugins/dsh-desktop/window-state.json`，无记录时默认 1280×800 居中）。
- 封面背景默认启用**必应壁纸**（插件侧后台下载缓存，每日更新；无缓存/下载失败时
  纯色兜底），玻璃蒙版保证状态文案可读；可在设置卡片「封面」分组关闭。

## 目录结构

```
packages/dsh-desktop-shell/
├── package.json          # npm 脚本（dev/build:win/build:mac/build:linux）
├── scripts/
│   └── build.mjs         # 调 tauri build 并把产物复制到 dist/<platform>/bin/
├── src-tauri/            # Rust + Tauri 工程
│   ├── src/              # main.rs / lib.rs / launcher.rs / server.rs
│   ├── icons/            # 官方品牌图标全套（source.svg 为源图，见"图标"节）
│   ├── capabilities/     # 远程 URL 与命令 ACL
│   └── tauri.conf.json   # 窗口/bundle 配置
└── ui/                   # 纯静态本地页面（titlebar.html / skeleton.html，无构建步骤）
```

## 平台前置依赖

| 平台        | 前置依赖                                                                                                                                                                                                                                                                                                                                                                   |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Windows** | WebView2 Runtime（Win11 自带；Win10 需安装 [Evergreen Runtime](https://developer.microsoft.com/microsoft-edge/webview2/)）                                                                                                                                                                                                                                                 |
| **macOS**   | 无额外依赖（系统自带 WebKit）                                                                                                                                                                                                                                                                                                                                              |
| **Linux**   | `libwebkit2gtk-4.1-dev`、`libgtk-3-dev`、`libayatana-appindicator3-dev`、`librsvg2-dev` 等（标准 Tauri 2 Linux 依赖，另需 `build-essential`/`curl`/`wget`/`file` 与 `libssl-dev`）；`targets: "all"` 含 rpm 目标，打包 rpm 还需 `rpmbuild`（Debian/Ubuntu：`sudo apt install rpm`），若不需要 rpm 可裁剪 `tauri.conf.json` 的 `bundle.targets`（如 `["deb", "appimage"]`） |

## 开发

```bash
pnpm install
pnpm tauri dev
```

> 无前端 dev server 时（本项目 `beforeDevCommand` 为空），`tauri dev` 会等待 dev server
> 可达而卡住——冒烟/CI 请设 `TAURI_CLI_NO_DEV_SERVER_WAIT=true`。

## 构建（三平台）

```bash
pnpm run build:win     # win32-x64  → dist/win32-x64/bin/     （安装包见下）
pnpm run build:mac     # darwin-universal → dist/darwin-universal/bin/
pnpm run build:linux   # linux-x64  → dist/linux-x64/bin/
```

- 每个命令调用 `pnpm exec tauri build --target <target>`（首次构建耗时较长属正常），随后把
  可执行文件（macOS 另有 `.app` bundle）复制到 `dist/<platform>/bin/`。
- 各平台安装包（NSIS/MSI、DMG、AppImage/deb/rpm）由 tauri bundler 产出在
  `src-tauri/target/<target>/release/bundle/` 下。
- 交叉构建：在**构建机**上执行 `rustup target add <triple>` 添加目标平台编译目标；macOS
  通用包（universal-apple-darwin）需 `rustup target add aarch64-apple-darwin
x86_64-apple-darwin` 并在 macOS 上执行。Windows 目标（msvc 工具链）建议本机/CI
  原生构建，Linux 主机交叉构建 Windows 需额外配置 mingw 工具链（非默认支持）。
- 本机已有产物时可用 `DSH_SHELL_SKIP_TAURI_BUILD=1 node scripts/build.mjs <platform>`
  只跑产物收集（测试/CI 辅助；会打印产物 mtime 警告提示可能陈旧）。

## 签名说明

- **macOS**：未签名（ad-hoc）构建触发 Gatekeeper 拦截，用户需"右键 → 打开"；正式发布
  建议用 Developer ID 证书签名 + notarization（`tauri.conf.json` 的
  `bundle.macOS.signingIdentity` / `providerShortName`）。
- **Windows**：未签名构建会触发 SmartScreen"未知发布者"提示；正式发布建议代码签名
  证书（EV 或 OV）经 `bundle.windows.certificateThumbprint` / `signCommand` 配置。
- 签名配置与证书均为发布阶段事项，本仓库未内置。

## 图标

`src-tauri/icons/` 已配置官方 DeepSeek 品牌图标：源图 `src-tauri/icons/source.svg`
（官方标志 + DeepSeek Blue #4D6BFE 圆角底，1024×1024；蓝底占画布 94%、四周约 3%
安全边距——Windows 11 开始菜单磁贴/任务栏图形铺满观感，与主流客户端一致），由
`npx tauri icon src-tauri/icons/source.svg` 生成全套（icon.icns / icon.ico /
Square*Logo.png / iOS / Android）。标题栏应用图标为 `ui/icon.svg`（官方标志路径，
品牌蓝固定渲染），Windows 标题栏左侧渲染（macOS 交通灯区不渲染）。如需更换图标：
替换 `source.svg` 后重跑 `tauri icon` 并重新构建（改图标后须清理
`src-tauri/target/*/{build,.fingerprint}` 下 `dsh-desktop-shell-*` 缓存，否则 exe
内嵌图标不更新，见 AGENTS.md 教训记录）。

## 跨平台标题栏

40px 自定义标题栏按平台差异化（主题取色跟随 Web UI 显式主题，无声明时兜底系统深浅色）：

| 平台    | 风格                                                       | 机制                                                                                                |
| ------- | ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| macOS   | 系统原生红黄绿交通灯（Overlay 模式）、标题居中             | `tauri.macos.conf.json`（titleBarStyle/hiddenTitle/trafficLightPosition）                           |
| Windows | Fluent：左侧应用图标、右侧方形按钮、标题靠左、毛玻璃半透明 | `tauri.windows.conf.json`（backgroundColor #151517）+ lib.rs `set_effects`（Mica→Acrylic→纯色回退） |
| Linux   | GNOME Adwaita：右上角方形按钮、标题靠左                    | 纯 HTML/CSS（UA 检测 `data-platform`）                                                              |

Windows 窗口不使用 transparent（2026-08-27 白屏修复：窗口与内容 webview 均设深色
`#151517` 背景，WebView2 首帧前合成器即为封面色，消除"白屏 → 封面"闪烁），毛玻璃
效果经 `set_effects` 叠加在窗口背景上。

Windows 窗口控制按钮图标由内容 webview 的注入脚本（`ui/titlebar-inject.js`）内联
SVG 渲染（`currentColor` 继承按钮颜色、随深浅主题变量变化；远程 origin 无法引用
本地静态图标文件）；最大化/还原图标随窗口状态切换（`plugin:window|is_maximized`，
core:default 权限已含）。`ui/titlebar.html` 在 win32/linux 为 0×0 幽灵 webview、
macOS 下按钮由系统交通灯接管，均不渲染窗口按钮（不重复实现）。

平台检测：`titlebar.html` 内嵌 UA 判断（Macintosh/Windows NT/linux），设 `data-platform` 属性切换 CSS 分支。

主题同步（2026-08-31）：Web UI 主题独立于系统（用户手动切换），若标题栏只跟随
系统会在不一致时割裂（macOS 深色标题栏 + 浅色 Web UI；Windows 图标色与 Mica 材质
错配）。内容 webview 注入 `THEME_SYNC_SCRIPT`（lib.rs）检测 `<html>` 实际
`color-scheme`，经 `shell_theme_sync` 命令转发到标题栏 webview 设置 `data-scheme`；
`ui/titlebar.html` 与 `ui/titlebar-inject.js` 的取色均为「Web UI 主题（data-scheme）
→ 系统主题（prefers-color-scheme 兜底）→ 深色默认」三级。

> **维护约束**：平台配置文件（RFC 7396）对数组是整体替换——`tauri.macos.conf.json` 与
> `tauri.windows.conf.json` 中的 `app.windows` 必须保持主配置 `tauri.conf.json` `windows[0]`
> 的完整副本（+ 平台差异字段）。修改主配置窗口共享字段时，必须同步两个平台文件。

官方 HTML5 拖拽兼容（官方工作区/会话**拖拽自动排序**依赖原生 HTML5 DnD，两条路径
都必须关闭 Tauri 的拖放 handler，缺一不可）：

1. 三份配置的 `windows[0]` 都显式设置 `dragDropEnabled: false`——该字段**只作用于从配置
   创建的 webview**（`WebviewAttributes::from(config)` 才读取它），即 main 标题栏 webview。
2. **内容 webview 是 `WebviewBuilder::new` 手建、不读窗口配置**，其
   `drag_drop_handler_enabled` 缺省 `true`——必须在 builder 链上显式
   `.disable_drag_drop_handler()`（lib.rs 内容 webview 构建处）。

Tauri 2 拖放 handler 开启时，wry 为接收 `tauri://drag-drop` 文件拖放事件在 WebView2
下把 webview 注册为 OLE drop target，吞掉页面内的 `dragstart`/`dragover`/`drop`——
官方排序在客户端拖不动（拖拽时光标显示禁止拖拽），浏览器正常。壳自身没有任何文件
拖放功能，禁用零成本；上述两项不可改回/删除，回归由 `cargo test` 的
`config_drag_drop_tests`（配置 + 源码两级断言）兜底（官方 schema 原文：_Disabling it
is required to use HTML5 drag and drop on the frontend on Windows_）。

## launcher.json 契约

壳唯一耦合点：`~/.dsh/plugins/dsh-desktop/launcher.json`（`$DSH_HOME` 存在时替换
`~`）。契约 v1 全文见[设计文档](../docs/superpowers/plans/2026-08-15-dsh-desktop-shell.md)
（`server.command/cwd/port/url` 缺失/类型错误 = 解析失败（`server.env` 可缺省，
缺省为空）；`options.*` 缺失 = 缺省值（autoStart/closeToTray 缺省 true），
类型错误 = 解析失败）。

- `options.closeToTray` 缺省 `true`：`true` = 关闭窗口隐藏到托盘（壳拉起的服务继续运行，
  托盘可恢复窗口）；`false` = 停止壳拉起的服务后直接退出。托盘初始化失败（不可用）时
  自动按 `false` 语义降级（关闭即停服退出）。
- 托盘行为：左键单击切换窗口显隐为 Windows/macOS 行为；Linux（libappindicator
  不派发单击事件）请使用右键菜单「显示窗口 / 退出」（「退出」同样先停服）。
  关闭隐藏到托盘不受此平台差异影响。安装后**第一次**关闭到托盘会弹系统通知
  （「DSH 仍在后台运行，点击托盘图标可恢复」），提示标志持久化在
  `tray-hint.json`（与 launcher.json 同目录），置位后跨进程不再提示；重装或
  清理插件数据（`cleanupDesktopData`）后重新提示——窗口消失无提示时用户会
  误以为应用已退出。
- 通知品牌（2026-09-01）：Windows toast 的来源标识（AUMID）——未注册时
  notify-rust 回退 PowerShell AUMID，通知中心显示「Windows PowerShell」+ 系统
  图标。壳启动期在 `HKCU\Software\Classes\AppUserModelId\<identifier>` 写入
  `DisplayName`/`IconUri`（注册表资产，通知中心显示 DSH 名称），**toast 左上角
  品牌图标经 XML `appLogoOverride` 显式指定**——图标源为嵌入壳二进制的
  `icons/icon.png`（512×512），释放到插件目录 `brand-icon.png`。实测修正
  （Win10 22H2）：注册表 `IconUri` 不会被 toast 消费（通知平台对 AUMID 的资产
  缓存为空、写注册表不触发刷新，仅 `DisplayName` 生效；多帧 `.ico` 会被选中小帧
  放大模糊，故 appLogoOverride 用 PNG）；notify-rust 4.18 无 appLogoOverride
  API，品牌路径改用 `tauri-winrt-notification` 直接构造 toast（点击回调为同一
  WinRT Activated 事件通道）。注册失败仅记日志，回退 .lnk 快捷方式扫描 /
  PowerShell AUMID。
- 动态端口（2026-08-29）：壳拉起服务时优先官方默认端口 3080（与 Web 版一致、地址
  稳定）；3080 被占用（端口冲突无法启动）时自动选一个 OS 分配的空闲端口，以
  `--port <p>` 注入拉起命令（命令已显式 `--port` 时尊重用户指定、不注入）。导航
  成功后壳把实际服务信息回写到 `service.json`（与 launcher.json 同目录：
  `port/url/source/pid/startedAt`），宿主设置卡片经 `/api/dsh-desktop/service`
  显示当前服务地址；停服时删除该文件（被 taskkill 的残留由宿主端口探活兜底）。

## 测试

```bash
cd src-tauri && cargo test   # 纯逻辑单测（launcher 解析/端口探测/命令构建等）
```

UI/窗口行为为手动验证项（清单见 `SPIKE.md`）。

## 升级注意

壳依赖 tauri `unstable` feature（child webview API 与远程注入路径，见 `SPIKE.md`
①③④）。**升级 tauri 版本后必须重验**：① `Window::add_child` / `WebviewBuilder` /
`Manager::get_webview` 的 API 形态；③ 远程 URL 页面初始化脚本注入（`initialization_script`
对导航后新文档生效）；④ 远程 capability invoke（`build.rs` 的
`AppManifest::commands` + capability `allow-*` 三处同步）。
