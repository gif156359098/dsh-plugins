# 单 WebView 悬浮标题栏（Task 9）实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Windows/Linux 消除左上角双 icon+标题的视觉重复：内容 webview 铺满全窗，标题栏改为初始化脚本注入的透明悬浮条（右侧 3 个窗口按钮 + 中间 20px 拖拽区），Web 侧边栏头部与主区顶部条保持完全可点击；macOS 零改动。

**Architecture:** 保留现有 `Window::add_child` 内容 webview（tauri 2.11.5 / wry 0.55.1 无创建后追加初始化脚本 API，它是全平台唯一的脚本载体）；非 macOS 下 config 默认 webview（label main，titlebar.html）经 `layout_bounds` 平台门控收缩为 0×0 幽灵 webview（不渲染不接收输入），内容 webview 铺满全窗并链式注入 `TITLEBAR_SCRIPT`（`include_str!("../../ui/titlebar-inject.js")`，编译进二进制）。注入条与页面同文档：容器 `pointer-events:none` 让点击穿透到 Web 元素，拖拽条/按钮 `pointer-events:auto` 独占输入；`data-tauri-drag-region` 由 tauri 核心脚本 drag.js 处理（含双击最大化）。另注入 CSS 给 Web 主区顶部条加 `padding-right`，把会话日志按钮推出按钮块覆盖区（视觉与点击双恢复）。

**Tech Stack:** Rust 1.95 / tauri 2.11.5（`unstable` feature）/ wry 0.55.1 / WebView2（Windows）/ webkit2gtk（Linux）；注入脚本为原生 JS（无构建步骤）；headless Edge + CDP（DOM 实测）。

## Global Constraints

- tauri crate 2.11.5 + `features = ["unstable"]`（`WebviewBuilder`/`Manager::get_webview`/`Window::add_child` 依赖，勿改动 Cargo.toml 特性）。
- 所有行为改动仅作用于非 macOS 分支（`#[cfg(target_os = "macos")]` 门控）；macOS 路径（titlebar.html 40px 标题栏 + content webview）零改动。
- 初始化脚本只能在 WebviewBuilder 创建时挂载（wry 0.55.1 无 post-creation API）——content webview 必须保留 `add_child` 创建方式。
- 现有 22 个 cargo 单测必须全部保持通过；新增单测不得依赖窗口环境（纯函数/常量断言）。
- 命令与 ACL 零改动：`titlebar_action`/`shell_navigate`/`shell_get_state`/`notify` 及 `allow-*` 权限全部复用。
- 注入脚本对骨架页（本地 origin）与 Web UI（`http://127.0.0.1:3080` 远程 origin）均生效；图标必须内联（远程 origin 引用不了 `ui/icons/*.svg` 相对路径）。
- 注入脚本类名全部使用 `dsh-tb-` 前缀 + 唯一 id `dsh-titlebar`，关键样式属性加 `!important`（防 Web UI 全局样式覆盖）。
- TITLEBAR_SCRIPT 经 `include_str!` 编译进二进制 → 部署只需 `cargo build --release` 替换 exe，无 ui 资源重打包。
- Windows 提交信息经临时文件 + `git commit -F`（PowerShell `\"` 转义问题，既有模式）。
- 不运行 `pnpm install`（junction 挂载会被修剪）；不修改 launcher.json / tauri.conf.json（除非闪帧兜底触发）。

---

### Task 1: layout_bounds 平台门控（幽灵 webview + 内容全窗）

**Files:**
- Modify: `src-tauri/src/lib.rs:73-88`（`TITLEBAR_HEIGHT` 常量下方 `layout_bounds` 函数）
- Test: `src-tauri/src/lib.rs`（新增 `#[cfg(test)] mod layout_tests`）

**Interfaces:**
- Consumes: 无（既有 `tauri::Rect`/`tauri::Position::Logical`/`tauri::Size::Logical` 用法保持）
- Produces: `fn layout_bounds(window_width: f64, window_height: f64) -> (tauri::Rect, tauri::Rect)`——非 macOS 返回 `(0×0 幽灵, 全窗内容)`；macOS 返回 `(40px 条, 剩余内容)`。调用点（setup 约 649 行、Resized 闭包约 723 行）零改动。

- [ ] **Step 1: 写失败测试**

在 `src-tauri/src/lib.rs` 末尾（`startup_tests` 模块之后）追加：

```rust
// ---- 布局单测（Task 9）----
// layout_bounds 平台门控：非 macOS = 幽灵标题栏（0×0）+ 内容全窗；
// macOS = 40px 标题栏条 + 剩余内容。两分支按编译平台各测其一。
#[cfg(test)]
mod layout_tests {
    use super::*;

    #[cfg(not(target_os = "macos"))]
    #[test]
    fn non_macos_layout_hides_titlebar_and_fills_content() {
        let (tb, ct) = layout_bounds(1280.0, 800.0);
        // 幽灵标题栏：0×0，不渲染、不接收输入
        assert_eq!(tb.position.x, 0.0);
        assert_eq!(tb.position.y, 0.0);
        assert_eq!(tb.size.width, 0.0);
        assert_eq!(tb.size.height, 0.0);
        // 内容铺满全窗
        assert_eq!(ct.position.x, 0.0);
        assert_eq!(ct.position.y, 0.0);
        assert_eq!(ct.size.width, 1280.0);
        assert_eq!(ct.size.height, 800.0);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_layout_keeps_titlebar_strip() {
        let (tb, ct) = layout_bounds(1280.0, 800.0);
        assert_eq!(tb.position.x, 0.0);
        assert_eq!(tb.position.y, 0.0);
        assert_eq!(tb.size.height, TITLEBAR_HEIGHT);
        assert_eq!(tb.size.width, 1280.0);
        assert_eq!(ct.position.y, TITLEBAR_HEIGHT);
        assert_eq!(ct.size.width, 1280.0);
        assert_eq!(ct.size.height, 800.0 - TITLEBAR_HEIGHT);
    }
}
```

- [ ] **Step 2: 运行测试确认失败**

Run: `cargo test --manifest-path src-tauri/Cargo.toml layout_tests`
Expected: 编译失败——`layout_bounds` 尚无平台分支，断言不满足（`tb.size.width` 为 1280.0 而非 0.0）。

- [ ] **Step 3: 实现平台门控**

把 `src-tauri/src/lib.rs:78-88` 的 `layout_bounds` 整体替换为：

```rust
fn layout_bounds(window_width: f64, window_height: f64) -> (tauri::Rect, tauri::Rect) {
    #[cfg(target_os = "macos")]
    {
        let titlebar = tauri::Rect {
            position: tauri::Position::Logical(tauri::LogicalPosition::new(0.0, 0.0)),
            size: tauri::Size::Logical(tauri::LogicalSize::new(window_width, TITLEBAR_HEIGHT)),
        };
        let content = tauri::Rect {
            position: tauri::Position::Logical(tauri::LogicalPosition::new(0.0, TITLEBAR_HEIGHT)),
            size: tauri::Size::Logical(tauri::LogicalSize::new(window_width, window_height - TITLEBAR_HEIGHT)),
        };
        (titlebar, content)
    }
    #[cfg(not(target_os = "macos"))]
    {
        // Task 9：config 默认 webview（label main，titlebar.html）收缩为 0×0
        // 幽灵 webview——不渲染、不接收输入、永不导航远程 URL；内容 webview
        // 铺满全窗承载注入式悬浮标题栏（TITLEBAR_SCRIPT）。见 SPIKE.md Task 9
        // "实现路径修正"：初始化脚本只能在 WebviewBuilder 创建时挂载，add_child
        // 内容 webview 是全平台唯一的脚本载体，必须保留。
        let ghost = tauri::Rect {
            position: tauri::Position::Logical(tauri::LogicalPosition::new(0.0, 0.0)),
            size: tauri::Size::Logical(tauri::LogicalSize::new(0.0, 0.0)),
        };
        let content = tauri::Rect {
            position: tauri::Position::Logical(tauri::LogicalPosition::new(0.0, 0.0)),
            size: tauri::Size::Logical(tauri::LogicalSize::new(window_width, window_height)),
        };
        (ghost, content)
    }
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `cargo test --manifest-path src-tauri/Cargo.toml layout_tests`
Expected: PASS（非 macOS 分支 1 例；macOS 构建时跑另一例）。

- [ ] **Step 5: 提交**

```powershell
$msg = "feat: 非 macOS 布局门控（幽灵标题栏 0x0 + 内容全窗，Task 9）"
Out-File -FilePath $env:TEMP\commit-msg.txt -Encoding utf8 -InputObject $msg
git add src-tauri/src/lib.rs
git commit -F $env:TEMP\commit-msg.txt
```

---

### Task 2: 实测 Web 主区顶部条 DOM，确定 padding-right 选择器

**Files:**
- Modify: `SPIKE.md`（Task 9 章节记录实测结论，供 Task 3 使用）

**Interfaces:**
- Consumes: 运行中的 dsh 服务（`http://127.0.0.1:3080`，未运行则按 launcher.json 的 command 启动）
- Produces: `PADDING_RIGHT_SELECTOR`（字符串）+ `PADDING_RIGHT_PX`（数值）——Task 3 注入 CSS 使用；以及拖拽条避让结论（若顶部条在拖拽条区域内存在可交互元素，记录其坐标供 Task 3 调整 `DRAG_*` 常量）。

- [ ] **Step 1: 确认 dsh 服务在 3080 端口运行**

```powershell
Test-NetConnection 127.0.0.1 -Port 3080
```
若不通：按 `~/.dsh/plugins/dsh-desktop/launcher.json` 的 `server.command` 启动服务（用户环境为 `dsh --profile web`），再测。

- [ ] **Step 2: 启动 headless Edge 调试实例（后台）**

```powershell
& "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" --headless=new --remote-debugging-port=9222 --user-data-dir="$env:TEMP\dsh-inspect" http://127.0.0.1:3080
```
（`run_in_background: true`，等 5 秒后继续。）

- [ ] **Step 3: 取 CDP target**

```powershell
(Invoke-RestMethod http://127.0.0.1:9222/json) | Where-Object { $_.type -eq 'page' } | Select-Object -First 1 | ConvertTo-Json
```
记录 `webSocketDebuggerUrl`。

- [ ] **Step 4: CDP 探测顶部条结构（node 24 内置 WebSocket）**

写临时脚本 `$env:TEMP\dsh-probe.mjs`（`webSocketDebuggerUrl` 替换为 Step 3 的值）：

```js
const url = 'ws://127.0.0.1:9222/devtools/page/<ID>'; // Step 3 的 webSocketDebuggerUrl
const ws = new WebSocket(url);
let id = 0;
const pending = new Map();
function send(method, params = {}) {
  return new Promise((resolve) => {
    const msgId = ++id;
    pending.set(msgId, resolve);
    ws.send(JSON.stringify({ id: msgId, method, params }));
  });
}
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id); }
};
await new Promise((r) => (ws.onopen = r));
const expr = `(() => {
  const out = {};
  // 1) 右上角 30px 处元素 → 沿祖先链找"主区顶部条"容器
  const hit = document.elementFromPoint(window.innerWidth - 30, 20);
  const chain = [];
  let el = hit;
  while (el && chain.length < 8) {
    const r = el.getBoundingClientRect();
    chain.push({
      tag: el.tagName, id: el.id,
      cls: typeof el.className === 'string' ? el.className.slice(0, 100) : '',
      w: Math.round(r.width), h: Math.round(r.height),
      top: Math.round(r.top), right: Math.round(r.right),
      text: (el.innerText || '').trim().slice(0, 40),
    });
    el = el.parentElement;
  }
  out.chain = chain;
  // 2) 窗口可视尺寸
  out.vw = window.innerWidth; out.vh = window.innerHeight;
  // 3) 拖拽条候选区（x 260..w-112, y 0..20）内的可交互元素
  const zone = [];
  const stripL = 260, stripR = window.innerWidth - 112;
  for (const sel of ['button', 'a', '[role="button"]', 'input', '[tabindex]']) {
    for (const e of document.querySelectorAll(sel)) {
      const r = e.getBoundingClientRect();
      if (r.top < 24 && r.bottom > 0 && r.left < stripR && r.right > stripL) {
        zone.push({ sel, tag: e.tagName, text: (e.innerText || '').trim().slice(0, 30), cls: String(e.className).slice(0, 80), top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right) });
      }
    }
  }
  out.zone = zone.slice(0, 10);
  // 4) 会话日志按钮定位
  const btns = [...document.querySelectorAll('button')].filter((b) => /日志|下载|log/i.test((b.getAttribute('aria-label') || '') + (b.getAttribute('title') || '') + (b.innerText || '')));
  out.logBtns = btns.slice(0, 3).map((b) => {
    const r = b.getBoundingClientRect();
    let p = b.parentElement;
    const anc = [];
    for (let i = 0; p && i < 4; i++) { const rr = p.getBoundingClientRect(); anc.push({ tag: p.tagName, cls: String(p.className).slice(0, 80), w: Math.round(rr.width), h: Math.round(rr.height), top: Math.round(rr.top) }); p = p.parentElement; }
    return { tag: b.tagName, cls: String(b.className).slice(0, 80), top: Math.round(r.top), right: Math.round(r.right), ancestors: anc };
  });
  return JSON.stringify(out);
})()`;
const res = await send('Runtime.evaluate', { expression: expr, returnByValue: true });
console.log(res.result.value);
ws.close();
```

Run: `node $env:TEMP\dsh-probe.mjs`
分析输出：
- `chain`：从右上角往上找第一个满足「宽 ≈ 窗口宽 − 260（主区宽度）且 top ≤ 48」的祖先容器——它就是主区顶部条，其 class 即候选选择器。
- `zone`：若存在可交互元素落在拖拽条候选区（x 260..w−112，y 0..24），记录其位置——Task 3 相应收窄拖拽条（改 `DRAG_LEFT`/`DRAG_RIGHT`/`DRAG_H`）。
- `logBtns`：日志按钮及其祖先链，确认它挂在顶部条容器内（而非独立浮层）。

- [ ] **Step 5: 终止调试实例**

`job_kill` 对应后台 job（或 `Stop-Process -Name msedge -Force` 收尾）。

- [ ] **Step 6: 结论写入 SPIKE.md（Task 9 章节）**

在 Task 9 章节"padding-right 注入"要点下追加一行实测记录：

```markdown
- **padding-right 实测结论（2026-08-16，headless Edge + CDP）**：选择器 `<实际选择器>`，数值 `<实际数值>px`（按钮块宽 112px + 边距）；拖拽条区域避让结论：<实际结论>。
```

- [ ] **Step 7: 提交**

```powershell
$msg = "docs: Task 9 顶部条 DOM 实测结论（padding-right 选择器）"
Out-File -FilePath $env:TEMP\commit-msg.txt -Encoding utf8 -InputObject $msg
git add SPIKE.md
git commit -F $env:TEMP\commit-msg.txt
```

---

### Task 3: ui/titlebar-inject.js（TITLEBAR_SCRIPT）+ 链式注入 + 健全性单测

**Files:**
- Create: `ui/titlebar-inject.js`
- Modify: `src-tauri/src/lib.rs`（`CONTEXT_MENU_SCRIPT` 之后加 `TITLEBAR_SCRIPT` 常量；约 673 行 content webview builder 链式追加 `.initialization_script(TITLEBAR_SCRIPT)`）
- Test: `src-tauri/src/lib.rs`（新增 `#[cfg(test)] mod titlebar_script_tests`）

**Interfaces:**
- Consumes: Task 2 的 `PADDING_RIGHT_SELECTOR`/`PADDING_RIGHT_PX`/拖拽条避让结论；既有 `titlebar_action` 命令（action: minimize/toggle_maximize/close）；`plugin:window|is_maximized`（core:default 已含权限）；`data-tauri-drag-region`（tauri 核心 drag.js）
- Produces: `const TITLEBAR_SCRIPT: &str = include_str!("../../ui/titlebar-inject.js");`——Task 4 构建依赖

- [ ] **Step 1: 写失败测试**

在 `src-tauri/src/lib.rs` 的 `layout_tests` 模块后追加：

```rust
// ---- 注入脚本健全性单测（Task 9）----
// TITLEBAR_SCRIPT 是嵌入二进制的大段 JS，编译期无法校验语义；
// 此处断言必需标记存在，防止误删关键逻辑。
#[cfg(test)]
mod titlebar_script_tests {
    use super::*;

    #[test]
    fn script_contains_required_parts() {
        let s = TITLEBAR_SCRIPT;
        assert!(s.contains("dsh-titlebar"), "容器 id");
        assert!(s.contains("data-tauri-drag-region"), "拖拽区");
        assert!(s.contains("titlebar_action"), "窗口按钮命令");
        assert!(s.contains("minimize"), "最小化");
        assert!(s.contains("toggle_maximize"), "最大化/还原");
        assert!(s.contains("close"), "关闭");
        assert!(s.contains("is_maximized"), "最大化状态查询");
        assert!(s.contains("padding-right"), "顶部条避让注入");
    }
}
```

- [ ] **Step 2: 运行测试确认失败**

Run: `cargo test --manifest-path src-tauri/Cargo.toml titlebar_script_tests`
Expected: 编译失败——`TITLEBAR_SCRIPT` 未定义。

- [ ] **Step 3: 创建 ui/titlebar-inject.js**

完整内容（`<PADDING_RIGHT_SELECTOR>` 与 `PADDING_RIGHT_PX` 用 Task 2 实测值替换；拖拽条常量按 Task 2 避让结论微调）：

```js
// Task 9 悬浮标题栏注入脚本（内容 webview 初始化脚本，骨架页与 Web UI 每文档生效）。
// 与页面同文档：容器 pointer-events:none 让点击穿透到 Web 元素（侧边栏折叠按钮、
// 顶部条按钮保持可点击），拖拽条/按钮 pointer-events:auto 独占输入。
// 拖拽由 tauri 核心 drag.js 处理：data-tauri-drag-region="deep" + 双击最大化。
(function () {
  'use strict'

  var UA = navigator.userAgent
  var IS_WIN = /Windows NT/.test(UA)
  var BTN_W = 28      // 按钮边长（与 titlebar.html 一致）
  var BTN_GAP = 8     // 按钮间距
  var RIGHT_PAD = 12  // 按钮块右缘边距（与 titlebar.html 一致）
  var BUTTONS_W = RIGHT_PAD + BTN_W * 3 + BTN_GAP * 2 // = 112
  var SIDEBAR_W = 260 // 官方侧边栏宽度（骨架页与 Web UI 一致）
  var DRAG_H = 20     // 拖拽条高度（用户指定：40px 标题栏的一半）
  // 拖拽条水平范围：侧边栏右缘 ~ 按钮块左缘（Task 2 避让结论可收窄）
  var DRAG_LEFT = SIDEBAR_W
  var DRAG_RIGHT = BUTTONS_W

  // win32 线条图标内联（远程 origin 引用不了 ui/icons/*.svg；深色主题经 CSS 反相）
  var ICONS = {
    minimize: '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M3.5 8H12.5" stroke="#292929" stroke-width="1.8" stroke-linecap="round"/></svg>',
    maximize: '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M3 7V5C3 3.89543 3.89543 3 5 3H7" stroke="#292929" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M9 13H11C12.10457 13 13 12.10457 13 11V9" stroke="#292929" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    restore: '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M3 7H5C6.10457 7 7 6.10457 7 5V3" stroke="#292929" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M9 13V11C9 9.89543 9.89543 9 11 9H13" stroke="#292929" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    close: '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M4.2 4.2L11.8 11.8" stroke="#292929" stroke-width="1.8" stroke-linecap="round"/><path d="M11.8 4.2L4.2 11.8" stroke="#292929" stroke-width="1.8" stroke-linecap="round"/></svg>'
  }
  // linux 字符符号（与 titlebar.html 一致）
  var GLYPHS = { minimize: '\u2013', maximize: '\u25A1', close: '\u2715' }
  // action → 图标映射（action 名与命令一致，图标键不同）
  var iconMap = { minimize: ICONS.minimize, toggle_maximize: ICONS.maximize, close: ICONS.close }

  function el(tag, attrs, html) {
    var n = document.createElement(tag)
    for (var k in attrs) n.setAttribute(k, attrs[k])
    if (html != null) n.innerHTML = html
    return n
  }

  function boot() {
    if (document.getElementById('dsh-titlebar')) return
    document.documentElement.setAttribute('data-dsh-win', IS_WIN ? '1' : '0')

    // 样式：关键属性 !important 防 Web UI 全局样式覆盖；深浅色经 CSS 变量动态跟随
    var style = el('style', { id: 'dsh-titlebar-style' })
    style.textContent = [
      '#dsh-titlebar{--dsh-tb-fg:#ccc;--dsh-tb-hover:#3a3a3a;}',
      '@media (prefers-color-scheme: light){#dsh-titlebar{--dsh-tb-fg:#1a1a1a;--dsh-tb-hover:#e4e3e1;}}',
      '#dsh-titlebar{position:fixed !important;top:0 !important;left:0 !important;right:0 !important;height:40px !important;z-index:2147483647 !important;pointer-events:none !important;user-select:none !important;font:13px/1 system-ui,sans-serif !important;margin:0 !important;padding:0 !important;box-sizing:border-box !important;background:transparent !important;}',
      '#dsh-titlebar .dsh-tb-strip{position:absolute !important;top:0 !important;left:' + DRAG_LEFT + 'px !important;right:' + DRAG_RIGHT + 'px !important;height:' + DRAG_H + 'px !important;pointer-events:auto !important;margin:0 !important;}',
      '#dsh-titlebar .dsh-tb-btns{position:absolute !important;top:0 !important;right:0 !important;height:40px !important;display:flex !important;align-items:center !important;gap:' + BTN_GAP + 'px !important;padding-right:' + RIGHT_PAD + 'px !important;pointer-events:auto !important;margin:0 !important;box-sizing:border-box !important;}',
      '#dsh-titlebar .dsh-tb-btn{width:' + BTN_W + 'px !important;height:' + BTN_W + 'px !important;border:0 !important;border-radius:4px !important;background:transparent !important;color:var(--dsh-tb-fg) !important;font-size:12px !important;cursor:pointer !important;display:flex !important;align-items:center !important;justify-content:center !important;padding:0 !important;margin:0 !important;line-height:1 !important;}',
      '#dsh-titlebar .dsh-tb-btn:hover{background:var(--dsh-tb-hover) !important;}',
      '#dsh-titlebar .dsh-tb-btn.dsh-tb-close:hover{background:#e81123 !important;color:#fff !important;}',
      '#dsh-titlebar .dsh-tb-ic{width:14px !important;height:14px !important;display:block !important;}',
      '#dsh-titlebar .dsh-tb-ic svg{display:block !important;}',
      '@media (prefers-color-scheme: dark){html[data-dsh-win="1"] #dsh-titlebar .dsh-tb-ic{filter:invert(1);}}'
    ].join('\n')
    document.head.appendChild(style)

    // 拖拽条（tauri drag.js：deep 拖拽 + 双击最大化；按钮等可点击元素天然阻止拖拽）
    var strip = el('div', { class: 'dsh-tb-strip' })
    strip.setAttribute('data-tauri-drag-region', 'deep')

    // 窗口按钮块
    var btns = el('div', { class: 'dsh-tb-btns' })
    var defs = [
      { action: 'minimize', label: '最小化' },
      { action: 'toggle_maximize', label: '最大化' },
      { action: 'close', label: '关闭', close: true }
    ]
    var glyphMap = { minimize: GLYPHS.minimize, toggle_maximize: GLYPHS.maximize, close: GLYPHS.close }
    defs.forEach(function (d) {
      var b = el('button', {
        class: 'dsh-tb-btn' + (d.close ? ' dsh-tb-close' : ''),
        type: 'button',
        'aria-label': d.label,
        title: d.label,
        'data-action': d.action
      })
      b.innerHTML = IS_WIN
        ? '<span class="dsh-tb-ic">' + iconMap[d.action] + '</span>'
        : '<span class="dsh-tb-glyph">' + glyphMap[d.action] + '</span>'
      b.addEventListener('click', function () {
        window.__TAURI_INTERNALS__.invoke('titlebar_action', { action: d.action }).catch(function () {})
      })
      btns.appendChild(b)
    })

    // win32 最大化/还原图标切换（与 titlebar.html 同款：resize 监听 + is_maximized 查询）
    var maxBtn = btns.querySelector('button[data-action="toggle_maximize"]')
    if (maxBtn && IS_WIN) {
      var swapIcon = function (m) {
        maxBtn.innerHTML = '<span class="dsh-tb-ic">' + (m ? ICONS.restore : ICONS.maximize) + '</span>'
        maxBtn.title = m ? '还原' : '最大化'
        maxBtn.setAttribute('aria-label', m ? '还原' : '最大化')
      }
      var updateMax = function () {
        window.__TAURI_INTERNALS__.invoke('plugin:window|is_maximized', { label: 'main' })
          .then(swapIcon).catch(function () {})
      }
      window.addEventListener('resize', updateMax)
      updateMax()
    }

    var bar = el('div', { id: 'dsh-titlebar' })
    bar.appendChild(strip)
    bar.appendChild(btns)
    document.body.appendChild(bar)

    // 主区顶部条右缘避让（Task 9）：会话日志按钮被推出按钮块覆盖区，视觉与点击双恢复。
    // 选择器/数值来自 Task 2 实测；对骨架页无匹配元素，注入无害。
    var pad = el('style', { id: 'dsh-tb-pad' })
    pad.textContent = '<PADDING_RIGHT_SELECTOR> { padding-right: <PADDING_RIGHT_PX>px !important; }'
    document.head.appendChild(pad)
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot)
  } else {
    boot()
  }
})()
```

- [ ] **Step 4: Rust 侧接线**

在 `src-tauri/src/lib.rs` 的 `CONTEXT_MENU_SCRIPT` 常量（约 355-357 行）之后追加：

```rust
// Task 9 悬浮标题栏注入脚本：ui/titlebar-inject.js（include_str! 编译进二进制，
// 无需前端资源打包）。与页面同文档：容器 pointer-events:none 穿透点击到 Web 元素，
// 拖拽条/按钮独占输入；data-tauri-drag-region 由 tauri 核心 drag.js 处理
// （拖拽 + 双击最大化）。骨架页第一帧即生效（服务未起也可用窗口按钮）。
const TITLEBAR_SCRIPT: &str = include_str!("../../ui/titlebar-inject.js");
```

把 content webview 创建处（约 661-678 行）的链式注入改为平台门控（**macOS 不得注入**——原生红绿灯 + titlebar.html 已承担标题栏职责，注入会造成重复按钮/拖拽区）：

```rust
            let mut builder = tauri::webview::WebviewBuilder::new(
                "content",
                tauri::WebviewUrl::App("skeleton.html".into()),
            )
            .initialization_script(BRIDGE_SCRIPT)
            .initialization_script(CONTEXT_MENU_SCRIPT);
            // Task 9：悬浮标题栏仅 Win/Linux 注入（macOS 由原生红绿灯 +
            // titlebar.html 承担标题栏职责）。
            #[cfg(not(target_os = "macos"))]
            {
                builder = builder.initialization_script(TITLEBAR_SCRIPT);
            }
            let content = app
                .get_window("main")
                .expect("main window missing")
                .add_child(builder, content_bounds.position, content_bounds.size)?;
            let _ = content;
```

- [ ] **Step 5: 运行测试确认通过**

Run: `cargo test --manifest-path src-tauri/Cargo.toml`
Expected: 全部通过——新增 `layout_tests`（1 例）+ `titlebar_script_tests`（1 例）+ 既有 22 例。

- [ ] **Step 6: 提交**

```powershell
$msg = "feat: 悬浮标题栏注入脚本（TITLEBAR_SCRIPT，Task 9）"
Out-File -FilePath $env:TEMP\commit-msg.txt -Encoding utf8 -InputObject $msg
git add ui/titlebar-inject.js src-tauri/src/lib.rs
git commit -F $env:TEMP\commit-msg.txt
```

---

### Task 4: 全量验证 + 发布构建 + SPIKE.md 结论回填

**Files:**
- Modify: `SPIKE.md`（Task 9 章节回填验证点结论）

**Interfaces:**
- Consumes: Task 1-3 全部产出
- Produces: 发布 exe（`src-tauri/target/release/dsh-desktop-shell.exe`）——Task 5 部署

- [ ] **Step 1: 全量测试**

Run: `cargo test --manifest-path src-tauri/Cargo.toml`
Expected: 全绿（既有 22 + 新增 2）。

- [ ] **Step 2: 发布构建**

Run: `cargo build --release --manifest-path src-tauri/Cargo.toml`（约 1m30s，`run_in_background: true`）
Expected: `src-tauri/target/release/dsh-desktop-shell.exe` 生成。

- [ ] **Step 3: 幽灵 webview 闪帧检查（本地快速冒烟）**

直接运行 `src-tauri\target\release\dsh-desktop-shell.exe`（dsh 服务保持 3080 运行）：
- 观察启动瞬间是否闪一帧"全窗 titlebar.html"（白色页面 + 顶部 40px 条）。
- 不闪 → 无需兜底；闪 → 触发 Global Constraints 的闪帧兜底：`tauri.conf.json` windows[0] 加 `"visible": false`，`lib.rs` setup 末尾（`run_startup` 调用前）加 `window.show()?;`，重新构建并复测。
- 冒烟完成后关闭该实例（点关闭按钮，确认按配置停服逻辑不误杀 3080 服务——本实例未由壳拉起 `started_by_shell=false`，不会停服）。

- [ ] **Step 4: SPIKE.md 回填验证点结论**

Task 9 章节追加：

```markdown
### Task 9 实现记录（2026-08-16）

- 验证点① 远程页拖拽/双击最大化：<实测结论>
- 验证点③ 幽灵 webview 闪帧：<实测结论（触发/未触发兜底）>
- cargo test：<N> 例全绿（既有 22 + 新增 2）；发布 exe SHA256：<构建后 Get-FileHash 值>
```

- [ ] **Step 5: 提交**

```powershell
$msg = "docs: Task 9 实现记录（验证点结论 + 构建哈希）"
Out-File -FilePath $env:TEMP\commit-msg.txt -Encoding utf8 -InputObject $msg
git add SPIKE.md
git commit -F $env:TEMP\commit-msg.txt
```

---

### Task 5: 部署 + 手动验证清单（用户执行）

**Files:**
- Modify: `dist/win32-x64/pkg/bin/dsh-desktop-shell.exe`（替换为 Task 4 构建产物）

**Interfaces:**
- Consumes: Task 4 的 release exe
- Produces: 已部署的新版客户端（用户 relaunch 验证）

- [ ] **Step 1: 停止正在运行的壳进程**

```powershell
Get-Process dsh-desktop-shell -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 1
```

- [ ] **Step 2: 替换 exe 并核对哈希**

```powershell
Copy-Item src-tauri\target\release\dsh-desktop-shell.exe dist\win32-x64\pkg\bin\ -Force
Get-FileHash dist\win32-x64\pkg\bin\dsh-desktop-shell.exe -Algorithm SHA256
Test-NetConnection 127.0.0.1 -Port 3080
```

- [ ] **Step 3: 请用户 relaunch 客户端并执行手动验证清单**

```markdown
### Task 9 手动验证清单（⚠️ 用户执行）

- [ ] 冷启动（先关服务）：悬浮条第一帧即出现——窗口按钮可点、可拖拽、双击最大化；骨架屏正常显示
- [ ] 服务就绪 → 骨架淡出 → Web UI；悬浮条无缝延续（按钮/拖拽依旧可用）
- [ ] Web UI 侧边栏折叠按钮可点击（未被悬浮条拦截）
- [ ] 会话日志按钮被 padding-right 推出按钮块覆盖区：可点击、不被遮挡
- [ ] 最大化/还原图标切换正常；关闭按钮 → 窗口关闭且按配置停服
- [ ] 右键菜单仍禁用（悬浮条区域 + 页面区域）
- [ ] 深浅色主题下按钮 hover/文字颜色正常
- [ ] macOS 回归（留待 macOS 构建验证）：红绿灯/按钮/拖拽/骨架/淡出全部不受影响
```
