// @vitest-environment jsdom
// overlay-observer 单测：扫描判定（层缺失/空层/小部件/全屏条目/子孙全屏 mask）与
// 观察推送（初始同步、挂载/卸载变化、仅变化推送、dispose 停止）。
// jsdom 无布局引擎，measure/viewport 均注入桩（真实装配用 getBoundingClientRect）。
import { describe, it, expect, beforeEach, afterEach } from "vitest"
import {
  OVERLAY_LAYER_SELECTOR,
  scanOverlayOpen,
  watchOverlay,
  type OverlayObserverDeps,
} from "../src/client/overlay-observer"

const VIEW = { width: 1280, height: 800 }

function rectOf(width: number, height: number) {
  return () => ({ width, height })
}

function makeDeps(over: Partial<OverlayObserverDeps> = {}) {
  const calls: boolean[] = []
  const sizes = new Map<Element, { width: number; height: number }>()
  const deps: OverlayObserverDeps = {
    viewport: () => VIEW,
    measure: (el) => sizes.get(el) ?? { width: 0, height: 0 },
    setOverlay: (open) => calls.push(open),
    ...over,
  }
  return { deps, calls, sizes }
}

/** 构造带 [data-shell-overlay] 层的文档；返回层元素。 */
function makeDoc(): { doc: Document; layer: HTMLDivElement } {
  const doc = document.implementation.createHTMLDocument("t")
  const layer = doc.createElement("div")
  layer.setAttribute("data-shell-overlay", "true")
  doc.body.appendChild(layer)
  return { doc, layer }
}

/** 冲刷一帧 rAF + MutationObserver 微任务投递（B1 节流后扫描在 rAF 回调执行）。 */
const raf = () => new Promise<void>((r) => requestAnimationFrame(() => r()))
const flush = async () => {
  await raf()
  await new Promise((r) => setTimeout(r, 0))
}

describe("scanOverlayOpen", () => {
  it("层不存在 → false（骨架页/无槽位环境）", () => {
    const doc = document.implementation.createHTMLDocument("t")
    const { deps } = makeDeps()
    expect(scanOverlayOpen(doc, deps)).toBe(false)
  })

  it("层为空（条目关闭渲染 null，仅注释占位）→ false", () => {
    const { doc, layer } = makeDoc()
    layer.appendChild(doc.createComment("entry"))
    const { deps } = makeDeps()
    expect(scanOverlayOpen(doc, deps)).toBe(false)
  })

  it("小悬浮部件（不覆盖视口）→ false", () => {
    const { doc, layer } = makeDoc()
    const widget = doc.createElement("div")
    layer.appendChild(widget)
    const { deps, sizes } = makeDeps()
    sizes.set(widget, { width: 200, height: 100 })
    expect(scanOverlayOpen(doc, deps)).toBe(false)
  })

  it("条目根铺满视口（position:fixed; inset:0 语义）→ true", () => {
    const { doc, layer } = makeDoc()
    const page = doc.createElement("div")
    layer.appendChild(page)
    const { deps, sizes } = makeDeps()
    sizes.set(page, VIEW)
    expect(scanOverlayOpen(doc, deps)).toBe(true)
  })

  it("条目根窄高但子孙含全屏 mask → true（深度扫描）", () => {
    const { doc, layer } = makeDoc()
    const root = doc.createElement("div")
    const mask = doc.createElement("div")
    const dialog = doc.createElement("div")
    root.appendChild(mask)
    root.appendChild(dialog)
    layer.appendChild(root)
    const { deps, sizes } = makeDeps()
    sizes.set(root, { width: 380, height: 300 })
    sizes.set(mask, VIEW)
    sizes.set(dialog, { width: 380, height: 300 })
    expect(scanOverlayOpen(doc, deps)).toBe(true)
  })

  it("仅宽度铺满（高度不足 90% 视口）→ false", () => {
    const { doc, layer } = makeDoc()
    const tall = doc.createElement("div")
    layer.appendChild(tall)
    const { deps, sizes } = makeDeps()
    sizes.set(tall, { width: 1280, height: 500 })
    expect(scanOverlayOpen(doc, deps)).toBe(false)
  })

  it("视口尺寸为 0（隐藏阶段）→ false", () => {
    const { doc, layer } = makeDoc()
    const page = doc.createElement("div")
    layer.appendChild(page)
    const { deps, sizes } = makeDeps({ viewport: () => ({ width: 0, height: 0 }) })
    sizes.set(page, VIEW)
    expect(scanOverlayOpen(doc, deps)).toBe(false)
  })
})

describe("watchOverlay", () => {
  beforeEach(() => {
    document.body.innerHTML = ""
  })
  afterEach(() => {
    document.body.innerHTML = ""
  })

  it("初始同步：无层 → 推 false 一次", () => {
    const { deps, calls } = makeDeps()
    const dispose = watchOverlay(document, deps)
    expect(calls).toEqual([false])
    dispose()
  })

  it("层内挂载全屏条目 → 推 true；卸载 → 推 false（仅变化推送）", async () => {
    const { deps, calls, sizes } = makeDeps()
    const dispose = watchOverlay(document, deps)
    expect(calls).toEqual([false])

    const layer = document.createElement("div")
    layer.setAttribute("data-shell-overlay", "true")
    document.body.appendChild(layer)
    await flush()
    // 层出现：无条目，仍 false（无重复推送）
    expect(calls).toEqual([false])

    const page = document.createElement("div")
    layer.appendChild(page)
    sizes.set(page, VIEW)
    await flush()
    expect(calls).toEqual([false, true])

    layer.removeChild(page)
    await flush()
    expect(calls).toEqual([false, true, false])
    dispose()
  })

  it("小部件挂载不推送 true", async () => {
    const { deps, calls, sizes } = makeDeps()
    const dispose = watchOverlay(document, deps)
    const layer = document.createElement("div")
    layer.setAttribute("data-shell-overlay", "true")
    document.body.appendChild(layer)
    const widget = document.createElement("div")
    layer.appendChild(widget)
    sizes.set(widget, { width: 200, height: 100 })
    await flush()
    expect(calls).toEqual([false])
    dispose()
  })

  it("dispose 后不再推送", async () => {
    const { deps, calls, sizes } = makeDeps()
    const dispose = watchOverlay(document, deps)
    dispose()
    const layer = document.createElement("div")
    layer.setAttribute("data-shell-overlay", "true")
    document.body.appendChild(layer)
    const page = document.createElement("div")
    layer.appendChild(page)
    sizes.set(page, VIEW)
    await flush()
    expect(calls).toEqual([false])
  })

  it("doc undefined（SSR 守卫）→ no-op dispose", () => {
    const { deps, calls } = makeDeps()
    const dispose = watchOverlay(undefined, deps)
    expect(calls).toEqual([])
    dispose()
  })

  it("层容器被整体替换（layout HMR 场景）后仍能继续观察", async () => {
    const { deps, calls, sizes } = makeDeps()
    const dispose = watchOverlay(document, deps)
    const layer1 = document.createElement("div")
    layer1.setAttribute("data-shell-overlay", "true")
    document.body.appendChild(layer1)
    await flush()

    layer1.remove()
    const layer2 = document.createElement("div")
    layer2.setAttribute("data-shell-overlay", "true")
    document.body.appendChild(layer2)
    const page = document.createElement("div")
    layer2.appendChild(page)
    sizes.set(page, VIEW)
    await flush()
    expect(calls[calls.length - 1]).toBe(true)
    dispose()
  })

  it("选择器断言：与 rc.7 布局层容器属性一致", () => {
    expect(OVERLAY_LAYER_SELECTOR).toBe("[data-shell-overlay]")
  })

  it("跨微任务多次 DOM 变化合并为单次扫描（B1 rAF 节流）", async () => {
    const { deps, calls, sizes } = makeDeps()
    // 扫描次数 = viewport() 调用次数（scanOverlayOpen 在层存在时先取视口）
    let scans = 0
    const viewport = deps.viewport
    deps.viewport = () => {
      scans += 1
      return viewport()
    }
    const dispose = watchOverlay(document, deps)
    const layer = document.createElement("div")
    layer.setAttribute("data-shell-overlay", "true")
    document.body.appendChild(layer)
    const page = document.createElement("div")
    layer.appendChild(page)
    sizes.set(page, VIEW)
    // 第一次 observer 回调（微任务投递；rAF 是 16ms 定时器，此刻尚未执行）
    await new Promise((r) => setTimeout(r, 0))
    // 同一帧内第二次变化（如流式输出另一批 DOM 更新）：不应重复排 rAF
    layer.appendChild(document.createElement("span"))
    layer.appendChild(document.createElement("span"))
    await new Promise((r) => setTimeout(r, 0))
    // 冲刷 rAF：节流后整个帧只扫描一次
    await raf()
    expect(scans).toBe(1)
    expect(calls).toEqual([false, true])
    // 下一帧无新变化 → 不再扫描
    await raf()
    expect(scans).toBe(1)
    dispose()
  })
})
