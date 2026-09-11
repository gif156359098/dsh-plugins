# @gif156359098/dsh-desktop

DeepSeek Harness 桌面客户端插件：安装后可在桌面创建客户端快捷方式，获得
自定义标题栏 + 原生通知的桌面体验（壳为独立二进制，见 packages/dsh-desktop-shell/）。

## 安装

```bash
dsh plugin --profile web add <本目录路径或 npm 包名>
# 重启 dsh（dsh web 或重新运行 --profile web）
```

壳二进制（独立 Tauri 程序）是插件的 `optionalDependencies`（平台包
`@gif156359098/dsh-desktop-shell-<platform>`，带 `os`/`cpu` 字段）——
安装插件时 pnpm 自动装好当前平台对应的壳，无需手动安装第二步。

> 平台包**尚未发布 npm**（发布计划见根 README「发布计划」节）；目前仅本地
> `win32-x64` 构建可用，macOS/Linux 上创建快捷方式会提示"壳二进制未找到"。
>
> 本地开发（`dsh plugin add <路径>` 的 link 安装）：把平台包放进
> 插件目录的 `node_modules/@gif156359098/` 即可被解析（当前开发机已挂载
> `packages/dsh-desktop-shell/dist/win32-x64/pkg` 的 junction）。

安装后打开 Web 版，首次会询问是否创建桌面快捷方式；也可在
设置 → 插件 → dsh-desktop 卡片中随时创建/移除。

## 设置行版本徽标

Web 版左侧边栏底部的**设置行**（「设置」按钮右侧）显示 DSH 安装版本
（如 `v0.1.3-alpha.2`），数据来自宿主在运行进程中定位 dsh 主包
（`@deepseek-ai/dsh` 的 `package.json.version`，与 `dsh --version` 同源），
经 `/api/dsh-desktop/version` 提供给客户端；解析失败时仅显示官方
「设置」行（无版本号）。侧边栏收起（窄轨）时设置行退化为图标，
完整版本号在悬浮提示中。

> 实现说明：官方 `sidebar.settings`（SettingsRoot）把设置行内容委托给
> `settings.trigger` 单槽（`TriggerContent`：图标 +「设置」label）；本插件以
> `priority: -1` 覆盖该槽内容并在行右端追加版本徽标，按钮点击打开设置
> 面板、连接状态指示、窄轨形态均由官方 SettingsRoot 保留。

## 配置（设置卡片）

| 分组     | 项                                                 | 默认    |
| -------- | -------------------------------------------------- | ------- |
| 快捷方式 | 位置（桌面/开始菜单/两者）                         | desktop |
| 服务     | 壳启动时自动拉起服务                               | true    |
| 服务     | 关闭到托盘（关闭窗口时退到系统托盘，托盘图标常驻） | true    |
| 通知     | 总开关 / 权限申请 / 问题询问 / 任务完成 / 任务失败 | 全开    |
| 通知     | 等核验子代理结束后再提醒                           | true    |
| 通知     | 渠道（仅壳 / 壳+浏览器）                           | shell   |
| 封面     | 必应壁纸封面背景（后台下载缓存，下次启动展示）     | true    |

> 注：快捷方式「位置」当前没有对应的卡片控件，仅可通过
> `$DSH_HOME/plugins/dsh-desktop/config.json` 的 `shortcut.location` 字段修改
> （`desktop` / `start-menu` / `both`）。

## 通知：静默判定（2026-09-11 重构）

任务派发子代理核验时，每个子代理结算都会给父会话投 `subagent-settled` 消息并唤醒
一个新回合，父会话的 `running` 因此反复 真→假。早期实现用「`running` 下降沿 +
todo 是否写完」间接推断完成，于是**每个子代理都会再提醒一次「任务完成」**。

现行实现改为**官方信号 + 静默判定**（`src/client/notify/`，判定是纯函数，可单测）：

| 层   | 文件         | 职责                                                               |
| ---- | ------------ | ------------------------------------------------------------------ |
| 信号 | `signals.ts` | 归一化 `ctx.sessions.list` 快照：行字段 + inbox/goal/todo 投影折算 |
| 判定 | `policy.ts`  | 纯函数状态机：busy / 纪元 / 升沿 / 兜底                            |
| IO   | `bridge.ts`  | 订阅官方信号源、落实计时器、翻译文案、调壳桥                       |

判定语义：

- **busy（还在干活，不提醒）**：会话 `running` ｜ 有运行中的子代理后代（沿 `parentId`
  链聚合）｜ 有未结束的后台 job ｜ inbox 有排队待处理 ｜ goal 处于 `active`；
- **静默边沿**：`running` 真→假或官方 `completed` 假→真，且 !busy；
- **纪元（epoch）**：由官方 `api-session/activity`（host 仅对**真人消息**发）开启，
  发出一次「任务完成」即关闭 —— 纯机器回流（子代理唤醒的回合）不再产生第二条通知；
- **兜底**：busy 持续且本会话已 idle、家族 `updatedAt` 5 分钟内无前进 → 发一条降级提醒
  （正文注明仍有 N 个后台任务在运行），每个纪元仅一次；
- **等待交互 / 失败**：`ctx.uiSession.pendingInteractions`（权限申请 / 问题 / 计划确认）
  与 `api-session/error` 各自成通知，且压制同期「任务完成」。

关掉「等核验子代理结束后再提醒」= 退回只看 `running` 且不做纪元门控的旧行为（对照排查用）。

降级路径：`remote`（官方转发事件）或 `uiSession` 不可用时，通知仍凭列表边沿 +
子代理家族聚合工作（此时纪元改由本地 idle→running 边沿开启）。

## 数据文件

- `$DSH_HOME/plugins/dsh-desktop/config.json` — 插件配置
- `$DSH_HOME/plugins/dsh-desktop/launcher.json` — 壳启动快照（壳的唯一契约文件）
- `$DSH_HOME/plugins/dsh-desktop/logs/` — 壳运行日志
- `$DSH_HOME/plugins/dsh-desktop/splash-wallpaper.jpg` / `splash-meta.json` — 封面壁纸缓存（必应每日壁纸，开关开启后由插件后台更新）
- `$DSH_HOME/plugins/dsh-desktop/window-state.json` — 壳窗口状态记忆（最大化/尺寸/位置，退出时自动保存）

## 卸载

```bash
dsh plugin --profile web remove @gif156359098/dsh-desktop
```

`remove` 只移除包本身，壳二进制随依赖一并删除。注意：卸载命令在独立进程中
执行、插件不会被加载，因此快捷方式与数据文件无法由插件自动清除，请手动清理：

```bash
# Windows（PowerShell）
Remove-Item "$HOME\Desktop\DeepSeek Harness.lnk" -ErrorAction SilentlyContinue
Remove-Item "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\DeepSeek Harness.lnk" -ErrorAction SilentlyContinue
Remove-Item -Recurse -Force "$HOME\.dsh\plugins\dsh-desktop"

# Linux
rm -f "$HOME/Desktop/DeepSeek Harness.desktop" "$HOME/.local/share/applications/DeepSeek Harness.desktop"
rm -rf "$HOME/.dsh/plugins/dsh-desktop"

# macOS
rm -rf "$HOME/Applications/DeepSeek Harness.app"
rm -rf "$HOME/.dsh/plugins/dsh-desktop"
```

插件在宿主运行中被停用（如手工从 `cordis.patch.yml` 移除条目）时会自动执行
尽力而为的清理（按配置位置移除快捷方式 + 删除数据文件）；进程正常退出不会
清理，避免每次退出都删除用户配置与快捷方式。

## 平台前置

- 壳二进制：Windows (WebView2 Runtime，Win11 自带) / macOS / Linux (WebKitGTK)
- 快捷方式：Windows .lnk（PowerShell）/ Linux .desktop / macOS .app

## 沉浸联动（shell.overlay → 壳隐藏窗口按钮）

设计（`docs/superpowers/specs/2026-08-17-overlay-immersive-window-controls-design.md`）
为三层：插件声明 `immersive: true` → 核心（harness）聚合 → 壳桥
`window.__dshDesktop.setOverlay`。核心改动仅以 PR-ready 文档交付
（`docs/superpowers/patches/2026-08-17-overlay-immersive-core-change.md`），
rc.7 运行时 register() 白名单仍丢弃 `immersive` 字段、layout 无聚合代码——
声明式路径在已发布 DSH 上不可用，且不依赖其它插件配合（用户可能安装第三方插件）。

本插件在 `src/client/overlay-observer.ts` 自包含实现过渡期兜底（DOM 探测路线）：

- 观察壳渲染层 `[data-shell-overlay]`（rc.7 dsh-client-ui-layout AppFrame
  overlayLayer 的稳定属性）；层内存在铺满视口（≥90%）的条目（或其全屏子孙，
  如 modal mask）即视为沉浸打开，调壳桥 `setOverlay(true)` 隐藏悬浮标题栏
  窗口按钮（拖拽条保留）；条目卸载/消失即恢复。
- 与插件是否声明 `immersive` 无关（第三方全屏 overlay 同样生效）；小悬浮件
  不覆盖视口 → 不触发；浏览器/旧壳无桥 no-op。
- 核心发版后可删本模块回归声明式（详见 overlay-observer.ts 头注释）。

## 端到端手动验证清单

1. `dsh plugin --profile web add F:\workspace\dsh-plugins\packages\dsh-desktop`（安装）
2. 重启 dsh web，刷新页面 → 首次弹窗出现 → [创建快捷方式]
   2.5 侧边栏底部「设置」行右侧出现版本徽标（如 v0.1.3-alpha.2）；收起侧边栏后设置行仅图标，悬浮见版本
3. 桌面出现"DeepSeek Harness"快捷方式（Windows .lnk）
4. 双击快捷方式 → 壳窗口（标题栏 + 骨架 → 内容加载）
5. 设置卡片：状态显示"已创建"；[移除] → 桌面快捷方式消失
   5.5 托盘：壳启动后系统托盘出现 DeepSeek Harness 图标；点标题栏关闭 → 窗口隐藏、进程存活；
   左键单击托盘图标 → 窗口恢复；右键 → 「显示窗口 / 退出」；Alt+F4 同样隐藏
   5.6 设置卡片关闭「关闭到托盘」→ 点关闭 → 壳直接退出且壳拉起的服务停止
6. 通知：让 AI 触发权限申请/问题/任务完成/失败（或临时把窗口最小化）→ 系统通知出现
7. 点击通知 → 壳窗口聚焦
8. `dsh plugin --profile web remove @gif156359098/dsh-desktop` → 包与壳二进制移除；
   按上方「卸载」手动清理快捷方式与数据文件（卸载命令不会加载插件，无法自动清理）
9. 官方功能全程无影响（浏览器版正常）：工作区/会话**拖拽自动排序**可用（壳侧需
   配置 `dragDropEnabled: false` + 内容 webview builder 显式
   `.disable_drag_drop_handler()`，回归项——Tauri 缺省会把 webview 注册为 OLE drop
   target 吞掉页面内原生 HTML5 DnD 的 dragstart，导致客户端里拖不动、光标显示
   禁止拖拽、浏览器正常）
