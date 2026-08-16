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
  // 侧边栏宽度（Task 2 实测）：官方侧边栏展开宽度实测为 280，不是骨架页的 260。
  // 拖拽条从 280 起，会覆盖骨架页主区左上 11px——该区域（y<12）无非交互元素、
  // 无可见内容，无害（骨架页侧边栏仅 260，但主区该角落为空）。
  var SIDEBAR_W = 280
  // 拖拽条高度（Task 2 实测）：候选区（顶部 0..~40px）内可交互元素最早自 y=12 起
  // （Session log 按钮 y12、面包屑 y14、子代理计数 y14）；取 11 留 1px 余量。
  // 拖拽条覆盖 y 0..11，所有可交互元素保持可点；侧边栏折叠态下主区加宽，但交互
  // 元素仍始于 y≥12，静态常量安全，无需动态测量。
  var DRAG_H = 11
  // 拖拽条水平范围：侧边栏右缘 ~ 按钮块左缘（Task 2 避让结论可收窄）
  var DRAG_LEFT = SIDEBAR_W
  var DRAG_RIGHT = BUTTONS_W

  // win32 线条图标内联（远程 origin 引用不了 ui/icons/*.svg；深色主题经 CSS 反相）
  var ICONS = {
    minimize: '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M3.5 8H12.5" stroke="#2c2d2d" stroke-width="1.8" stroke-linecap="round"/></svg>',
    maximize: '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M3 7V5C3 3.89543 3.89543 3 5 3H7" stroke="#2c2d2d" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M9 13H11C12.10457 13 13 12.10457 13 11V9" stroke="#2c2d2d" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    restore: '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M3 7H5C6.10457 7 7 6.10457 7 5V3" stroke="#2c2d2d" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M9 13V11C9 9.89543 9.89543 9 11 9H13" stroke="#2c2d2d" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    close: '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M4.2 4.2L11.8 11.8" stroke="#2c2d2d" stroke-width="1.8" stroke-linecap="round"/><path d="M11.8 4.2L4.2 11.8" stroke="#2c2d2d" stroke-width="1.8" stroke-linecap="round"/></svg>'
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
      // 亮色模式按钮配色（用户指定）：默认 #2c2d2d、hover 背景 #e6e8e9；
      // 关闭按钮 hover 仍为红色（见 .dsh-tb-close:hover 规则）。暗色模式不动。
      '@media (prefers-color-scheme: light){#dsh-titlebar{--dsh-tb-fg:#2c2d2d;--dsh-tb-hover:#e6e8e9;}}',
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
    // 选择器/数值来自 Task 2 实测（Web UI 会话视图主区顶部条 <header class="wSkVaW_header">，
    // Session log 按钮挂其内部；128 = 按钮块 112 + 16 边距）。
    // 注意：wSkVaW_header 是 CSS-module 哈希类名，Web UI 升级可能失效——失效时选择器
    // 不匹配、注入静默无害；对骨架页同样无匹配元素，注入无害。
    var pad = el('style', { id: 'dsh-tb-pad' })
    pad.textContent = '.wSkVaW_header { padding-right: 128px !important; }'
    document.head.appendChild(pad)
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot)
  } else {
    boot()
  }
})()
