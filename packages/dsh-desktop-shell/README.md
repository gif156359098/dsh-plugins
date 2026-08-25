# dsh-desktop-shell — DSH 桌面客户端壳（Tauri 2）

`@gif156359098/dsh-desktop` 插件的**独立二进制**：跨平台 Tauri 2 壳应用，无边框窗口（双
WebView：40px 标题栏 + 内容区）、骨架页加载体验、自动拉起 dsh 服务、原生系统通知桥。
壳与 DSH 零耦合，唯一输入是插件写入的 `~/.dsh/plugins/dsh-desktop/launcher.json`。

## 目录结构

```
packages/dsh-desktop-shell/
├── package.json          # npm 脚本（dev/build:win/build:mac/build:linux/publish:pkg）
├── scripts/
│   ├── build.mjs         # 调 tauri build 并把产物复制到 dist/<platform>/bin/
│   └── publish.mjs       # 生成 npm 平台包（dist/<platform>/pkg/ = package.json + 复制 bin/）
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

## npm 平台包发布（供插件 optionalDependencies 引用）

```bash
node scripts/publish.mjs win32-x64 0.1.0     # 生成 dist/win32-x64/pkg/（package.json + 复制 bin/）
node scripts/publish.mjs darwin-universal 0.1.0
node scripts/publish.mjs linux-x64 0.1.0
cd dist/<platform>/pkg && npm publish --access public   # 按需手动发布（scoped 包必须 --access public）
```

- 平台包命名：`@gif156359098/dsh-desktop-shell-win32-x64` /
  `-darwin-universal` / `-linux-x64`（`package.json` 含 `os`/`cpu` 约束）。
- `publish.mjs` 会把 `dist/<platform>/bin/` 复制进 `pkg/bin/`（bin 目录缺失直接报错），
  即 **发布前必须先执行对应平台 `pnpm run build:<platform>`**。
- Plan 2 的 `@gif156359098/dsh-desktop` 插件通过 `optionalDependencies` 按平台引用
  对应包，运行时解出 `bin/` 下的壳可执行文件写入 launcher.json。
- scoped 包默认私有，发布须 `npm publish --access public`（或 `package.json` 加
  `"publishConfig": { "access": "public" }` 免每次传参）。

## 签名说明

- **macOS**：未签名（ad-hoc）构建触发 Gatekeeper 拦截，用户需"右键 → 打开"；正式发布
  建议用 Developer ID 证书签名 + notarization（`tauri.conf.json` 的
  `bundle.macOS.signingIdentity` / `providerShortName`）。
- **Windows**：未签名构建会触发 SmartScreen"未知发布者"提示；正式发布建议代码签名
  证书（EV 或 OV）经 `bundle.windows.certificateThumbprint` / `signCommand` 配置。
- 签名配置与证书均为发布阶段事项，本仓库未内置。

## 图标

`src-tauri/icons/` 已配置官方 DeepSeek 品牌图标：源图 `src-tauri/icons/source.svg`
（官方标志 + DeepSeek Blue #4D6BFE 圆角底，1024×1024），由 `npx tauri icon
src-tauri/icons/source.svg` 生成全套（icon.icns / icon.ico / Square*Logo.png /
iOS / Android）。标题栏应用图标为 `ui/icon.svg`（官方标志路径，品牌蓝固定渲染），
Windows 标题栏左侧渲染（macOS 交通灯区不渲染）。如需更换图标：替换 `source.svg` 后
重跑 `tauri icon` 并重新构建。

## 跨平台标题栏

40px 自定义标题栏按平台差异化（主题深浅色跟随系统）：

| 平台    | 风格                                                       | 机制                                                                                    |
| ------- | ---------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| macOS   | 系统原生红黄绿交通灯（Overlay 模式）、标题居中             | `tauri.macos.conf.json`（titleBarStyle/hiddenTitle/trafficLightPosition）               |
| Windows | Fluent：左侧应用图标、右侧方形按钮、标题靠左、毛玻璃半透明 | `tauri.windows.conf.json`（transparent）+ lib.rs `set_effects`（Mica→Acrylic→纯色回退） |
| Linux   | GNOME Adwaita：右上角方形按钮、标题靠左                    | 纯 HTML/CSS（UA 检测 `data-platform`）                                                  |

Windows 透明窗口失去 DWM 阴影（透明窗口固有限制，spec §7.1 已确认）。

Windows 窗口控制按钮图标位于 `ui/icons/`（window-minimize / window-maximize-outward /
window-restore-inward / window-close，线条风格 SVG）；最大化/还原图标随窗口状态切换
（`plugin:window|is_maximized`，core:default 权限已含）。

平台检测：`titlebar.html` 内嵌 UA 判断（Macintosh/Windows NT/linux），设 `data-platform` 属性切换 CSS 分支。

> **维护约束**：平台配置文件（RFC 7396）对数组是整体替换——`tauri.macos.conf.json` 与
> `tauri.windows.conf.json` 中的 `app.windows` 必须保持主配置 `tauri.conf.json` `windows[0]`
> 的完整副本（+ 平台差异字段）。修改主配置窗口共享字段时，必须同步两个平台文件。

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
  关闭隐藏到托盘不受此平台差异影响。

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
