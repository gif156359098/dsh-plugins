# @gif156359098/dsh-desktop

DeepSeek Harness 桌面客户端插件：安装后可在桌面创建客户端快捷方式，获得
自定义标题栏 + 原生通知的桌面体验（壳为独立二进制，见 dsh-desktop-shell/）。

## 安装

```bash
dsh plugin --profile web add <本目录路径或 npm 包名>
# 重启 dsh（dsh web 或重新运行 --profile web）
```

壳二进制（独立 Tauri 程序）是插件的 `optionalDependencies`（npm 平台包
`@gif156359098/dsh-desktop-shell-<platform>`，带 `os`/`cpu` 字段）——
安装插件时 pnpm 自动装好当前平台对应的壳，无需手动安装第二步。

> 平台包发布状态：`win32-x64` 已就绪；`darwin-universal` / `linux-x64`
> 需在对应平台构建后发布（发布方式见 `dsh-desktop-shell/scripts/publish.mjs`）。
> 未发布前，macOS/Linux 上创建快捷方式会提示"壳二进制未找到"。
>
> 本地开发（`dsh plugin add <路径>` 的 link 安装）：把平台包放进
> 插件目录的 `node_modules/@gif156359098/` 即可被解析（当前开发机已挂载
> `dsh-desktop-shell/dist/win32-x64/pkg` 的 junction）。

安装后打开 Web 版，首次会询问是否创建桌面快捷方式；也可在
设置 → 插件 → dsh-desktop 卡片中随时创建/移除。

## 配置（设置卡片）

| 分组 | 项 | 默认 |
|---|---|---|
| 快捷方式 | 位置（桌面/开始菜单/两者） | desktop |
| 服务 | 壳启动时自动拉起服务 | true |
| 服务 | 关闭窗口时退出服务 | false |
| 通知 | 总开关 / 权限申请 / 问题询问 / 任务完成 / 任务失败 | 全开 |
| 通知 | 渠道（仅壳 / 壳+浏览器） | shell |

> 注：快捷方式「位置」当前没有对应的卡片控件，仅可通过
> `$DSH_HOME/plugins/dsh-desktop/config.json` 的 `shortcut.location` 字段修改
> （`desktop` / `start-menu` / `both`）。

## 数据文件

- `$DSH_HOME/plugins/dsh-desktop/config.json` — 插件配置
- `$DSH_HOME/plugins/dsh-desktop/launcher.json` — 壳启动快照（壳的唯一契约文件）
- `$DSH_HOME/plugins/dsh-desktop/logs/` — 壳运行日志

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

## 端到端手动验证清单

1. `dsh plugin --profile web add F:\workspace\dsh-plugins\dsh-desktop`（安装）
2. 重启 dsh web，刷新页面 → 首次弹窗出现 → [创建快捷方式]
3. 桌面出现"DeepSeek Harness"快捷方式（Windows .lnk）
4. 双击快捷方式 → 壳窗口（标题栏 + 骨架 → 内容加载）
5. 设置卡片：状态显示"已创建"；[移除] → 桌面快捷方式消失
6. 通知：让 AI 触发权限申请/问题/任务完成/失败（或临时把窗口最小化）→ 系统通知出现
7. 点击通知 → 壳窗口聚焦
8. `dsh plugin --profile web remove @gif156359098/dsh-desktop` → 包与壳二进制移除；
   按上方「卸载」手动清理快捷方式与数据文件（卸载命令不会加载插件，无法自动清理）
9. 官方功能全程无影响（浏览器版正常）
