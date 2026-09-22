// Task 9 悬浮标题栏注入脚本（内容 webview 初始化脚本，骨架页与 Web UI 每文档生效）。
// 与页面同文档：容器 pointer-events:none 让点击穿透到 Web 元素（侧边栏折叠按钮、
// 顶部条按钮保持可点击），拖拽条/按钮 pointer-events:auto 独占输入。
// 拖拽由 tauri 核心 drag.js 处理：data-tauri-drag-region="deep" + 双击最大化。
;(function () {
  'use strict'

  var UA = navigator.userAgent
  var IS_WIN = /Windows NT/.test(UA)
  var BTN_W = 32 // 按钮边长（2026-08-31：28 → 32 扩大命中区；与 titlebar.html 一致）
  var BTN_GAP = 8 // 按钮间距
  var RIGHT_PAD = 12 // 按钮块右缘边距（与 titlebar.html 一致）
  var BUTTONS_W = RIGHT_PAD + BTN_W * 3 + BTN_GAP * 2 // = 124
  // 侧边栏宽度（Task 2 实测）：官方侧边栏展开宽度实测为 280，不是骨架页的 260。
  // 拖拽条从 280 起，会覆盖骨架页主区左上 11px——该区域（y<12）无非交互元素、
  // 无可见内容，无害（骨架页侧边栏仅 260，但主区该角落为空）。
  var SIDEBAR_W = 280
  // 拖拽条高度（Task 2 实测）：候选区（顶部 0..~40px）内可交互元素最早自 y=12 起
  // （Session log 按钮 y12、面包屑 y14、子代理计数 y14）；取 11 留 1px 余量。
  // 拖拽条覆盖 y 0..11，所有可交互元素保持可点；侧边栏折叠态下主区加宽，但交互
  // 元素仍始于 y≥12，静态常量安全，无需动态测量。
  var DRAG_H = 15
  // 拖拽条水平范围：侧边栏右缘 ~ 按钮块左缘（Task 2 避让结论可收窄）
  var DRAG_LEFT = SIDEBAR_W
  var DRAG_RIGHT = BUTTONS_W

  // 线条图标内联（远程 origin 引用不了 ui/icons/*.svg；titlebar.html 引用的是
  // 本地文件版，同款 path）。描边用 currentColor 继承按钮的 color
  // （--dsh-tb-fg），深浅色由 CSS 变量统一控制，hover 时随 color 变化
  // （关闭按钮 hover 变白）。
  var ICONS = {
    minimize:
      '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M3.5 8H12.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
    maximize:
      '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M3 7V5C3 3.89543 3.89543 3 5 3H7" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M9 13H11C12.10457 13 13 12.10457 13 11V9" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    restore:
      '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M3 7H5C6.10457 7 7 6.10457 7 5V3" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M9 13V11C9 9.89543 9.89543 9 11 9H13" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    close:
      '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M4.2 4.2L11.8 11.8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M11.8 4.2L4.2 11.8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  }
  // action → 图标映射（action 名与命令一致，图标键不同）
  var iconMap = { minimize: ICONS.minimize, toggle_maximize: ICONS.maximize, close: ICONS.close }

  function el(tag, attrs, html) {
    var n = document.createElement(tag)
    for (var k in attrs) n.setAttribute(k, attrs[k])
    if (html != null) n.innerHTML = html
    return n
  }

  // 主题检测：官方 Web UI 通过 <html style="color-scheme: …"> 切换主题（React 渲染时
  // 写入内联 style，与系统设置无关）；prefers-color-scheme 媒体查询只跟随系统、不反映
  // UI 自己的主题 → 直接读取文档实际使用的 color-scheme（getComputedStyle）。未声明时
  // （骨架页等本地页，计算值为 normal）回退 prefers-color-scheme。
  function usedScheme() {
    var cs = ''
    try {
      cs = getComputedStyle(document.documentElement).colorScheme || ''
    } catch {
      /* 兜底走 fallback */
    }
    if (cs === 'light' || cs === 'dark') return cs
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'
  }

  function applyScheme() {
    var bar = document.getElementById('dsh-titlebar')
    if (bar) bar.setAttribute('data-scheme', usedScheme())
  }

  // ---- 主区顶部条右缘避让（2026-08-31 重做，替代硬编码哈希类名）----
  // 旧实现硬编码 `.wSkVaW_header { padding-right: 128px }`——CSS Modules 哈希类名随
  // Web UI 构建变化，升级即失效（失效时 Session log 按钮被悬浮按钮块遮挡）。
  // 新实现运行时测量：按语义定位"主区顶部条"（视口顶部、高度适中、宽度大的 header
  // 元素，不依赖哈希类名），动态计算避让宽度 = 按钮块宽 + 边距 - header 右缘到
  // 视口右缘的间隙。header 尺寸变化（侧边栏折叠/展开）与窗口 resize 时重算。
  // 找不到顶部条（骨架页 / Web UI 改版）→ 跳过并 console.warn 留痕（静默无害）。
  var TOP_BAR_PAD = BUTTONS_W + 16 // 按钮块 124 + 16 边距 = 140

  function findTopHeader() {
    var hdrs = document.querySelectorAll('header')
    var best = null
    for (var i = 0; i < hdrs.length; i++) {
      var r = hdrs[i].getBoundingClientRect()
      if (r.top < 24 && r.height > 16 && r.height < 96 && r.width > 240) {
        if (!best || r.width > best.width) best = hdrs[i]
      }
    }
    return best
  }

  // ResizeObserver 观察的当前 header 节点（SPA 重渲染可能替换节点，需跟随）
  // 与避让重算节流状态：放 IIFE 顶层，boot 内注册观察器、回调复用。
  var padObserved = null
  var padRo = null
  var padDirty = false

  function schedulePad() {
    if (padDirty) return
    padDirty = true
    window.requestAnimationFrame(function () {
      padDirty = false
      applyTopBarPad()
      applyStripChromePad()
    })
  }

  function applyTopBarPad() {
    var header = findTopHeader()
    if (!header) return
    // header 节点被 SPA 替换时重新挂观察目标（旧节点卸载后 RO 静默失效）
    if (padObserved !== header) {
      if (padRo && padObserved) padRo.unobserve(padObserved)
      if (!padRo) padRo = new ResizeObserver(schedulePad)
      padRo.observe(header)
      padObserved = header
    }
    var vw = document.documentElement.clientWidth
    var right = header.getBoundingClientRect().right
    // header 右缘与视口右缘的间隙；右缘越靠左，所需避让越小
    var gap = Math.max(0, vw - right)
    // 2026-09-10 修正：原写作 TOP_BAR_PAD + gap + 10（符号写反），右侧栏未上线前
    // gap 恒为 0、与正确式等价故未被发现；右侧栏展开后 gap = 右侧栏宽（实测 690），
    // 避让量被算成 840 并把 header 右侧动作组（文件夹下拉 / …）从面板右缘推回面板
    // 中部。避让量必须随间隙递减：gap ≥ TOP_BAR_PAD 时已经无需避让（面板右缘本身
    // 就在窗口按钮块之外），与 applyStripChromePad 同构。
    var pad = Math.max(0, TOP_BAR_PAD + 10 - gap)
    // pad = 0 表示"此刻无需避让"，必须**清掉内联值**而不是写 0px——header 自身的 CSS
    // padding-right（实测 28px）会被内联样式整体覆盖，动作组随即贴死面板右缘，3 个点
    // 按钮的 hover 背景与右侧点击区被右侧栏左边缘裁掉（2026-09-10 用户现场对照：
    // 浏览器里「…」距面板右缘 28px，壳里 0px）。与 applyStripChromePad 的 pad > 0 守卫同构。
    if (pad > 0) {
      if (header.style.paddingRight !== pad + 'px') header.style.paddingRight = pad + 'px'
    } else if (header.style.paddingRight !== '') {
      header.style.paddingRight = ''
    }
  }

  // ---- 右侧栏 tab 条末端避让（2026-09-10，0.1.5-alpha.2 适配）----
  // 右侧栏（ui-sidebar-right）把面板的"分栏 / 全屏 / 收起"三控件渲染在 tab 条最右
  // 端，即 dockkit 的 chrome 席位容器 [data-dockkit-strip-chrome]（dockkit 暴露的
  // 稳定 data 属性，与哈希类名无关；其左侧由 [data-dockkit-strip-fill] 的 flex:1
  // 顶到右端，条自身 padding-right 仅 6px）。面板贴视口右缘时这组控件落在窗口按钮
  // 块（124×40）内——而此刻会话 header 右缘离视口右缘还有一整个右栏的间隙，
  // applyTopBarPad 的避让量自然归零（对 header 而言正确），于是谁也管不到它，
  // 控件与窗口按钮直接堆叠（截图现场：分栏/全屏/收起压在被盖住的右上角）。
  //
  // 手段是"预留位置"而非改内边距：只给 chrome 容器自己加 margin-right（写在一个
  // flex:none 的席位容器上），把它连同左侧的分栏控件一并推离窗口按钮区；tab chip
  // 不动、strip 的盒模型不变——dockkit 以 strip / strip-tabs / strip-fill 的实测
  // 宽度做分栏与省略计算，动这三者的 padding 会污染它的读数。
  // 避让量公式与主区 header 同构（gap 大 → 不避让），因此天然覆盖：右栏未贴右缘
  // 的浮动面板、分栏后左下格的 chrome、收起动画中滑出视口的 chrome，都自动不触发。
  var STRIP_CHROME_SELECTOR = '[data-dockkit-strip-chrome]'
  var STRIP_BREATH = 8 // chrome 控件右缘与窗口按钮块左缘之间的呼吸间距

  /** 本轮避让：先清旧值（写）→ 一次布局后测量并选目标（读）→ 写回。 */
  function applyStripChromePad() {
    var list = document.querySelectorAll(STRIP_CHROME_SELECTOR)
    var i
    // 1) 清掉上一轮写在任意候选上的 margin：margin 由我们写、会影响 rect，
    //    不先归零直接测量会累积漂移。此处只写不读，不触发布局。
    for (i = 0; i < list.length; i++) {
      if (list[i].style.marginRight !== '') list[i].style.marginRight = ''
    }
    if (list.length === 0) return
    // 2) 选出"贴在视口右上角"的那个 chrome（读 DOM，本轮唯一一次强制布局）：
    //    可见 + 顶部 64px 内 + 右缘最靠右者胜出；滑出视口与左下格的候选被排除。
    var vw = document.documentElement.clientWidth
    var best = null
    var bestRight = -Infinity
    for (i = 0; i < list.length; i++) {
      var r = list[i].getBoundingClientRect()
      if (r.width <= 0 || r.height <= 0) continue
      if (r.left >= vw || r.top >= 64) continue
      if (r.right > bestRight) {
        bestRight = r.right
        best = list[i]
      }
    }
    if (best === null) return
    // 3) 避让量：chrome 右缘应落在窗口按钮块左缘外 STRIP_BREATH；缺口不足才补。
    var gap = Math.max(0, vw - bestRight)
    var pad = Math.max(0, BUTTONS_W + STRIP_BREATH - gap + 10)
    if (pad > 0) best.style.marginRight = pad + 'px'
  }

  function boot() {
    if (document.getElementById('dsh-titlebar')) return

    // 样式：关键属性 !important 防 Web UI 全局样式覆盖；深浅色经 CSS 变量动态跟随
    var style = el('style', { id: 'dsh-titlebar-style' })
    style.textContent = [
      // 主题经 data-scheme 属性控制（usedScheme() 按文档实际 color-scheme 计算后写入）：
      // 暗色（默认）fg #ccc / hover #3a3a3a；亮色（用户指定）fg #2c2d2d / hover #e6e8e9。
      // 关闭按钮 hover 仍为红色（见 .dsh-tb-close:hover 规则）。
      '#dsh-titlebar{--dsh-tb-fg:#ccc;--dsh-tb-hover:#3a3a3a;}',
      '#dsh-titlebar[data-scheme="light"]{--dsh-tb-fg:#2c2d2d;--dsh-tb-hover:#e6e8e9;}',
      '#dsh-titlebar{position:fixed !important;top:0 !important;left:0 !important;right:0 !important;height:40px !important;z-index:2147483647 !important;pointer-events:none !important;user-select:none !important;font:13px/1 system-ui,sans-serif !important;margin:0 !important;padding:0 !important;box-sizing:border-box !important;background:transparent !important;}',
      '#dsh-titlebar .dsh-tb-strip{position:absolute !important;top:0 !important;left:' +
        DRAG_LEFT +
        'px !important;right:' +
        DRAG_RIGHT +
        'px !important;height:' +
        DRAG_H +
        'px !important;pointer-events:auto !important;margin:0 !important;}',
      '#dsh-titlebar .dsh-tb-btns{position:absolute !important;top:6px !important;right:0 !important;height:40px !important;display:flex !important;align-items:center !important;gap:' +
        BTN_GAP +
        'px !important;padding-right:' +
        RIGHT_PAD +
        'px !important;pointer-events:auto !important;margin:0 !important;box-sizing:border-box !important;}',
      '#dsh-titlebar .dsh-tb-btn{width:' +
        BTN_W +
        'px !important;height:' +
        BTN_W +
        'px !important;border:0 !important;border-radius:4px !important;background:transparent !important;color:var(--dsh-tb-fg) !important;font-size:12px !important;cursor:pointer !important;display:flex !important;align-items:center !important;justify-content:center !important;padding:0 !important;margin:0 !important;line-height:1 !important;transition:background-color 100ms ease,color 100ms ease !important;}',
      '#dsh-titlebar .dsh-tb-btn:hover{background:var(--dsh-tb-hover) !important;}',
      // 键盘焦点可见（P2-7）：品牌蓝 outline（与仓库 UI 一致性规范同款）
      '#dsh-titlebar .dsh-tb-btn:focus-visible{outline:2px solid #4d6bfe !important;outline-offset:-2px !important;}',
      '#dsh-titlebar .dsh-tb-btn.dsh-tb-close:hover{background:#e81123 !important;color:#fff !important;}',
      '@media (prefers-reduced-motion: reduce){#dsh-titlebar .dsh-tb-btn{transition:none !important;}}',
      '#dsh-titlebar .dsh-tb-ic{width:14px !important;height:14px !important;display:block !important;}',
      '#dsh-titlebar .dsh-tb-ic svg{display:block !important;}',
      // immersive（shell.overlay 沉浸条目）：隐藏窗口按钮块，拖拽条不受影响
      'html[data-dsh-overlay="true"] #dsh-titlebar .dsh-tb-btns{display:none !important;}',
    ].join('\n')
    document.head.appendChild(style)

    // 拖拽条（tauri drag.js：deep 拖拽 + 双击最大化；按钮等可点击元素天然阻止拖拽）
    var strip = el('div', { class: 'dsh-tb-strip' })
    strip.setAttribute('data-tauri-drag-region', 'deep')

    // 窗口按钮块（2026-08-31：tabindex=1 提前 Tab 序列——标题栏控件先于 Web UI 内容
    // 聚焦，符合桌面应用键盘惯例；三个按钮同值按 DOM 顺序排列）
    var btns = el('div', { class: 'dsh-tb-btns' })
    var defs = [
      { action: 'minimize', label: '最小化' },
      { action: 'toggle_maximize', label: '最大化' },
      { action: 'close', label: '关闭', close: true },
    ]
    defs.forEach(function (d) {
      var b = el('button', {
        class: 'dsh-tb-btn' + (d.close ? ' dsh-tb-close' : ''),
        type: 'button',
        'aria-label': d.label,
        title: d.label,
        'data-action': d.action,
        tabindex: '1',
      })
      b.innerHTML = '<span class="dsh-tb-ic">' + iconMap[d.action] + '</span>'
      b.addEventListener('click', function () {
        window.__TAURI_INTERNALS__
          .invoke('titlebar_action', { action: d.action })
          .catch(function () {})
      })
      btns.appendChild(b)
    })

    // win32 最大化/还原图标切换（与 titlebar.html 同款：resize 监听 + is_maximized 查询）
    var maxBtn = btns.querySelector('button[data-action="toggle_maximize"]')
    if (maxBtn && IS_WIN) {
      var swapIcon = function (m) {
        maxBtn.innerHTML =
          '<span class="dsh-tb-ic">' + (m ? ICONS.restore : ICONS.maximize) + '</span>'
        maxBtn.title = m ? '还原' : '最大化'
        maxBtn.setAttribute('aria-label', m ? '还原' : '最大化')
      }
      var updateMax = function () {
        window.__TAURI_INTERNALS__
          .invoke('plugin:window|is_maximized', { label: 'main' })
          .then(swapIcon)
          .catch(function () {})
      }
      window.addEventListener('resize', updateMax)
      updateMax()
    }

    var bar = el('div', { id: 'dsh-titlebar' })
    bar.appendChild(strip)
    bar.appendChild(btns)
    document.body.appendChild(bar)
    // 主题初始化 + 动态跟随：初始按文档 color-scheme 写入 data-scheme；
    // MutationObserver 监听 <html> 的 style/class 变化（Web UI 切换主题时 React
    // 改写内联 style），matchMedia 监听系统主题变化（骨架页等无 color-scheme 声明页）。
    // B2（2026-08-20）：observer/matchMedia 回调经 rAF 节流合并高频 style/class
    // 变化，避免每次变化同步 getComputedStyle 强制 reflow；data-scheme 更新至多
    // 延迟一帧（~16ms，人不可感知）。初始 applyScheme 保持同步（首帧主题正确）。
    applyScheme()
    var schemeDirty = false
    function scheduleScheme() {
      if (schemeDirty) return
      schemeDirty = true
      window.requestAnimationFrame(function () {
        schemeDirty = false
        applyScheme()
      })
    }
    var schemeMo = new MutationObserver(scheduleScheme)
    schemeMo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['style', 'class'],
    })
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', scheduleScheme)

    // 主区顶部条右缘避让（P2-5，2026-08-31 运行时测量版）：初始计算一次 +
    // header 尺寸变化（侧边栏折叠/展开、Web UI 布局调整）与窗口 resize 时重算。
    // 找不到顶部条（骨架页/Web UI 改版）→ warn 留痕一次，静默无害。
    if (!findTopHeader()) {
      console.warn('[dsh-titlebar] 未找到主区顶部条 header，顶部条右缘避让未生效')
    }
    applyTopBarPad()
    applyStripChromePad()
    window.addEventListener('resize', schedulePad)
    // 兜底：Web UI 为 SPA，导航/重渲染可能重建 header 节点——观察 body 子树
    // 变化（rAF 节流合并），变化时重新测量；header 被替换时 applyTopBarPad
    // 自动重新挂 ResizeObserver 目标。
    var bodyMo = new MutationObserver(schedulePad)
    // attributes 过滤只盯右侧栏面板的两个稳定属性（开合 data-sidebar-right-open、
    // 形态 data-sidebar-right-panel）——面板展开/全屏切换不产生 childList 变化，
    // 必须靠属性变化触发避让重算；不观察 class/style（AI 流式输出期间太频繁）。
    bodyMo.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-sidebar-right-open', 'data-sidebar-right-panel'],
    })
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot)
  } else {
    boot()
  }
})()
