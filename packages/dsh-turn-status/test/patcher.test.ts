// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'

// 每个测试后清空 body：残留的状态元素会污染定时刷新的 lastIndex 不重复链
// （tick 只刷新 chosen 元素后不再是产品问题，但清理让测试彼此隔离）。
afterEach(() => {
  document.body.innerHTML = ''
})
import {
  isOriginalStatus,
  ORIGINAL_STATUS_TEXT,
  patchStatusText,
  StatusPatcher,
  RUNNING_SELECTOR,
  SHIMMER_TEXT_ATTRIBUTE,
  STATUS_SELECTOR,
  STATUS_TEXT_SELECTOR,
} from '../src/client/patcher.js'

/**
 * 0.1.7-alpha.1 的真实形态：可见状态文案是**回合过程按钮内的 label span**
 * （`<button data-turn-process><span class="…label">…</span><svg/></button>`）。
 * 返回 label span 本身（插件作用的元素），外层按钮只在 {@link appendStatus} 里挂进 flow。
 */
function makeStatusHost(text: string): { button: HTMLButtonElement; label: HTMLSpanElement } {
  const button = document.createElement('button')
  button.setAttribute('data-turn-process', '1')
  const label = document.createElement('span')
  label.className = 'label'
  label.append(document.createTextNode(text))
  const clock = document.createElement('span')
  clock.className = 'clock'
  label.append(clock)
  button.append(label)
  return { button, label }
}

/** 官方英文原文（0.1.7 前唯一的形态，无时长）。 */
function makeStatus(text = 'Deep diving...'): HTMLSpanElement {
  return makeStatusHost(text).label
}

/** 0.1.2-alpha.3 起的官方中文文案（chat.deepDiving zh 值）。 */
function makeZhStatus(text = '深度求索中'): HTMLSpanElement {
  return makeStatusHost(text).label
}

/** 把状态元素挂进 flow：必须挂外层 button —— 选择器锚在 `[data-turn-process]` 上。 */
function appendStatus(flow: HTMLElement, text?: string): HTMLSpanElement {
  const host = makeStatusHost(text ?? 'Deep diving...')
  flow.append(host.button)
  return host.label
}

describe('isOriginalStatus', () => {
  it('原文文本 → true', () => {
    expect(isOriginalStatus(makeStatus())).toBe(true)
  })

  it('官方中文文案 → true（alpha.3 多语言回归）', () => {
    expect(isOriginalStatus(makeZhStatus())).toBe(true)
  })

  it('已替换文本 → false（不重复写）', () => {
    const el = makeStatus()
    patchStatusText(el, '摸鱼中')
    expect(isOriginalStatus(el)).toBe(false)
  })

  it('无文本子节点 → false', () => {
    const el = document.createElement('div')
    el.setAttribute('role', 'status')
    expect(isOriginalStatus(el)).toBe(false)
  })

  it('候选集以注入的官方文本为准（不含英文时英文原文 → false）', () => {
    expect(isOriginalStatus(makeStatus(), ['深度求索中'])).toBe(false)
    expect(isOriginalStatus(makeZhStatus(), ['深度求索中'])).toBe(true)
  })

  it('候选集为空数组 → 回退静态双语表', () => {
    expect(isOriginalStatus(makeStatus(), [])).toBe(true)
    expect(isOriginalStatus(makeZhStatus(), [])).toBe(true)
  })
})

describe('patchStatusText', () => {
  it('替换首个文本节点并保留时钟 span', () => {
    const el = makeStatus()
    expect(patchStatusText(el, '摸鱼中')).toBe(true)
    expect(el.firstChild?.textContent).toBe('摸鱼中')
    expect(el.lastChild?.textContent).toBe('')
  })

  it('官方中文文案同样可替换（alpha.3 多语言回归）', () => {
    const el = makeZhStatus()
    expect(patchStatusText(el, '摸鱼中')).toBe(true)
    expect(el.firstChild?.textContent).toBe('摸鱼中')
  })

  it('非原文时 no-op 返回 false', () => {
    const el = makeStatus()
    patchStatusText(el, '摸鱼中')
    expect(patchStatusText(el, '划水中')).toBe(false)
    expect(el.firstChild?.textContent).toBe('摸鱼中')
  })

  it('候选集限定匹配范围', () => {
    expect(patchStatusText(makeStatus(), '摸鱼中', ['深度求索中'])).toBe(false)
    expect(patchStatusText(makeZhStatus(), '摸鱼中', ['深度求索中'])).toBe(true)
  })
})

describe('StatusPatcher', () => {
  function setup() {
    const flow = document.createElement('div')
    flow.setAttribute('data-chat-flow', '')
    document.body.append(flow)
    return flow
  }

  it('start 时修补已存在的状态元素；文本被重写回原文 → characterData 观察路径用同一短语重补', async () => {
    const flow = setup()
    appendStatus(flow)
    const patcher = new StatusPatcher(document, () => ({
      enabled: true,
      phrases: ['摸鱼中'],
      refreshInterval: 0,
    }))
    patcher.start()
    const status = flow.querySelector(STATUS_SELECTOR)!
    expect(status.firstChild?.textContent).toBe('摸鱼中')
    // 模拟 React 把文本重写回官方原文：观察器应检测到 characterData 突变并重补同一短语
    ;(status.firstChild as Text).data = 'Deep diving...'
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(status.firstChild?.textContent).toBe('摸鱼中')
    patcher.dispose()
  })

  it('flow 内新插入状态元素 → 观察器自动修补（每轮新元素取新短语）', async () => {
    const flow = setup()
    const patcher = new StatusPatcher(document, () => ({
      enabled: true,
      phrases: ['摸鱼中', '划水中'],
      refreshInterval: 0,
    }))
    patcher.start()
    appendStatus(flow)
    await new Promise((resolve) => setTimeout(resolve, 20))
    const status = flow.querySelector(STATUS_SELECTOR)!
    expect(['摸鱼中', '划水中']).toContain(status.firstChild?.textContent)
    patcher.dispose()
  })

  it('整体插入含 flow 的子树 → 观察器修补', async () => {
    const patcher = new StatusPatcher(document, () => ({
      enabled: true,
      phrases: ['摸鱼中'],
      refreshInterval: 0,
    }))
    patcher.start()
    const outer = document.createElement('div')
    const flow = document.createElement('div')
    flow.setAttribute('data-chat-flow', '')
    appendStatus(flow)
    outer.append(flow)
    document.body.append(outer)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(flow.querySelector(STATUS_SELECTOR)!.firstChild?.textContent).toBe('摸鱼中')
    patcher.dispose()
  })

  it('enabled=false 或列表为空 → 不修补', async () => {
    const flow = setup()
    const patcher = new StatusPatcher(document, () => ({
      enabled: false,
      phrases: ['摸鱼中'],
      refreshInterval: 0,
    }))
    patcher.start()
    appendStatus(flow)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(flow.querySelector(STATUS_SELECTOR)!.firstChild?.textContent).toBe('Deep diving...')
    patcher.dispose()
  })

  it('中文环境（官方文本为「深度求索中」）→ 正常替换（0.1.2-alpha.3 多语言回归）', async () => {
    const flow = setup()
    const patcher = new StatusPatcher(document, () => ({
      enabled: true,
      phrases: ['摸鱼中'],
      refreshInterval: 0,
    }))
    patcher.start()
    appendStatus(flow, '深度求索中')
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(flow.querySelector(STATUS_SELECTOR)!.firstChild?.textContent).toBe('摸鱼中')
    patcher.dispose()
  })

  it('动态官方文本提供者：仅认可注入的候选（模拟未来新语言/未知文案）', async () => {
    const flow = setup()
    appendStatus(flow, '正在偷偷地想…')
    const patcher = new StatusPatcher(
      document,
      () => ({ enabled: true, phrases: ['摸鱼中'], refreshInterval: 0 }),
      () => ['正在偷偷地想…'],
    )
    patcher.start()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(flow.querySelector(STATUS_SELECTOR)!.firstChild?.textContent).toBe('摸鱼中')
    patcher.dispose()
  })

  it('短语列表为空 → 不修补', async () => {
    const flow = setup()
    const patcher = new StatusPatcher(document, () => ({
      enabled: true,
      phrases: [],
      refreshInterval: 0,
    }))
    patcher.start()
    appendStatus(flow)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(flow.querySelector(STATUS_SELECTOR)!.firstChild?.textContent).toBe('Deep diving...')
    patcher.dispose()
  })

  it('dispose 后不再修补', async () => {
    const flow = setup()
    const patcher = new StatusPatcher(document, () => ({
      enabled: true,
      phrases: ['摸鱼中'],
      refreshInterval: 0,
    }))
    patcher.start()
    patcher.dispose()
    appendStatus(flow)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(flow.querySelector(STATUS_SELECTOR)!.firstChild?.textContent).toBe('Deep diving...')
  })
})
describe('StatusPatcher 定时刷新（refreshInterval > 0）', () => {
  function setup() {
    const flow = document.createElement('div')
    flow.setAttribute('data-chat-flow', '')
    document.body.append(flow)
    return flow
  }

  it('任务进行中每 interval 秒强制换新短语（不连续重复）', async () => {
    vi.useFakeTimers()
    try {
      const flow = setup()
      const patcher = new StatusPatcher(document, () => ({
        enabled: true,
        phrases: ['摸鱼中', '划水中', '烧 CPU 中'],
        refreshInterval: 30,
      }))
      patcher.start()
      appendStatus(flow)
      await Promise.resolve() // flush MutationObserver microtask
      const status = flow.querySelector(STATUS_SELECTOR)!
      const first = status.firstChild?.textContent
      expect(['摸鱼中', '划水中', '烧 CPU 中']).toContain(first)
      vi.advanceTimersByTime(31_000)
      const second = status.firstChild?.textContent
      expect(['摸鱼中', '划水中', '烧 CPU 中']).toContain(second)
      expect(second).not.toBe(first)
      vi.advanceTimersByTime(30_000)
      const third = status.firstChild?.textContent
      expect(third).not.toBe(second)
      patcher.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it('refreshInterval=0 → 定时不刷新', async () => {
    vi.useFakeTimers()
    try {
      const flow = setup()
      const patcher = new StatusPatcher(document, () => ({
        enabled: true,
        phrases: ['摸鱼中', '划水中'],
        refreshInterval: 0,
      }))
      patcher.start()
      appendStatus(flow)
      await Promise.resolve()
      const status = flow.querySelector(STATUS_SELECTOR)!
      const first = status.firstChild?.textContent
      vi.advanceTimersByTime(120_000)
      expect(status.firstChild?.textContent).toBe(first)
      patcher.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it('挂载补丁后间隔计时从挂载时刻起算（挂载后 29 秒不刷新，31 秒刷新）', async () => {
    vi.useFakeTimers()
    try {
      const flow = setup()
      const patcher = new StatusPatcher(document, () => ({
        enabled: true,
        phrases: ['摸鱼中', '划水中'],
        refreshInterval: 30,
      }))
      patcher.start()
      appendStatus(flow)
      await Promise.resolve()
      const status = flow.querySelector(STATUS_SELECTOR)!
      const first = status.firstChild?.textContent
      vi.advanceTimersByTime(29_000)
      expect(status.firstChild?.textContent).toBe(first)
      vi.advanceTimersByTime(2_000)
      expect(status.firstChild?.textContent).not.toBe(first)
      patcher.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it('enabled=false → 定时不刷新', async () => {
    vi.useFakeTimers()
    try {
      const flow = setup()
      const patcher = new StatusPatcher(document, () => ({
        enabled: false,
        phrases: ['摸鱼中', '划水中'],
        refreshInterval: 30,
      }))
      patcher.start()
      appendStatus(flow)
      await Promise.resolve()
      const status = flow.querySelector(STATUS_SELECTOR)!
      expect(status.firstChild?.textContent).toBe('Deep diving...')
      vi.advanceTimersByTime(120_000)
      expect(status.firstChild?.textContent).toBe('Deep diving...')
      patcher.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it('dispose 后定时器停止', async () => {
    vi.useFakeTimers()
    try {
      const flow = setup()
      const patcher = new StatusPatcher(document, () => ({
        enabled: true,
        phrases: ['摸鱼中', '划水中'],
        refreshInterval: 30,
      }))
      patcher.start()
      appendStatus(flow)
      await Promise.resolve()
      const first = flow.querySelector(STATUS_SELECTOR)!.firstChild?.textContent
      patcher.dispose()
      vi.advanceTimersByTime(120_000)
      expect(flow.querySelector(STATUS_SELECTOR)!.firstChild?.textContent).toBe(first)
    } finally {
      vi.useRealTimers()
    }
  })

  it('回合结束（官方换成纯「用时 12s」）→ 定时刷新不再改写、不残留短语', async () => {
    vi.useFakeTimers()
    const flow = setup()
    const patcher = new StatusPatcher(document, () => ({
      enabled: true,
      phrases: ['摸鱼中', '划水中'],
      refreshInterval: 30,
    }))
    const picked = (text: string): boolean => ['摸鱼中', '划水中'].some((p) => text.startsWith(p))
    try {
      patcher.start()
      const label = appendStatus(flow, '深度求索中，用时 12s')
      await Promise.resolve()
      // 短语是随机挑的，只断言"被接管"，不断言具体哪条
      expect(picked(label.firstChild?.textContent ?? '')).toBe(true)
      // 官方在回合结束时把整段 label 换成 message.turnProcess.took（纯用时），
      // 此后不再重渲染 —— 插件若继续写入，短语就会永久残留。
      ;(label.firstChild as Text).data = '用时 12s'
      await Promise.resolve()
      vi.advanceTimersByTime(300_000)
      expect(label.firstChild?.textContent).toBe('用时 12s')
    } finally {
      patcher.dispose()
      vi.useRealTimers()
    }
  })
})

/**
 * 0.1.7-alpha.1 会话区重构回归：官方把可见状态文案从
 * `div[role="status"][aria-live="polite"]` 挪进了回合过程按钮内的 label span
 * （`<button data-turn-process><span>深度求索中，用时 12s</span></button>`），
 * 且「用时」与文案同节点、每秒重渲染。旧选择器 + 精确相等匹配会让插件在真实
 * 会话里**完全静默失效**（不发请求、不报错、UI 无变化）。
 */
describe('0.1.7-alpha.1 状态锚点迁移', () => {
  function setupFlow(): HTMLElement {
    const flow = document.createElement('div')
    flow.setAttribute('data-chat-flow', '')
    document.body.append(flow)
    return flow
  }

  it('旧锚点（visuallyHidden 的 role=status span）不再被选择器命中', () => {
    const flow = setupFlow()
    const hidden = document.createElement('span')
    hidden.setAttribute('role', 'status')
    hidden.setAttribute('aria-live', 'polite')
    hidden.textContent = '深度求索中'
    flow.append(hidden)
    expect(flow.querySelector(STATUS_SELECTOR)).toBeNull()
  })

  it('新锚点：命中按钮内的 label span', () => {
    const flow = setupFlow()
    const label = appendStatus(flow)
    expect(flow.querySelector(STATUS_SELECTOR)).toBe(label)
  })

  it('运行中带时长（「深度求索中，用时 12s」）按前缀命中', () => {
    expect(isOriginalStatus(makeZhStatus('深度求索中，用时 12s'))).toBe(true)
  })

  it('英文带时长命中 —— 它并不以带省略号的原文开头，必须单独给候选', () => {
    expect(isOriginalStatus(makeStatus('Deep diving for 12s'))).toBe(true)
    expect(isOriginalStatus(makeStatus('Deep diving for 12s'), [ORIGINAL_STATUS_TEXT])).toBe(false)
  })

  it('回合结束后的文案不命中（不误改「已完成工作」/「用时 12s」/「处理失败」）', () => {
    expect(isOriginalStatus(makeZhStatus('已完成工作'))).toBe(false)
    expect(isOriginalStatus(makeZhStatus('用时 12s'))).toBe(false)
    expect(isOriginalStatus(makeZhStatus('处理失败'))).toBe(false)
  })

  it('替换短语时原样保留时长后缀', () => {
    const el = makeZhStatus('深度求索中，用时 12s')
    expect(patchStatusText(el, '摸鱼中')).toBe(true)
    expect(el.firstChild?.textContent).toBe('摸鱼中，用时 12s')
  })

  it('React 每秒用新时长重写 → 观察器重补短语并采用新时长', async () => {
    const flow = setupFlow()
    const label = appendStatus(flow, '深度求索中，用时 12s')
    const patcher = new StatusPatcher(document, () => ({
      enabled: true,
      phrases: ['摸鱼中'],
      refreshInterval: 0,
    }))
    patcher.start()
    expect(label.firstChild?.textContent).toBe('摸鱼中，用时 12s')
    // 模拟官方下一秒的重渲染：文本回到官方文案、时长 +1s
    ;(label.firstChild as Text).data = '深度求索中，用时 13s'
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(label.firstChild?.textContent).toBe('摸鱼中，用时 13s')
    patcher.dispose()
  })
})

/**
 * 0.1.7-alpha.1 起官方回合过程按钮的 label 是**纯静态文字**（官方只把 TextShimmer
 * 挂在工具步骤标题 / 命令卡片摘要上）。本插件与官方保持一致：接管状态文案时
 * 不注入任何动效痕迹（不写 data-text-shimmer、不写 --dsh-text-shimmer-spread、
 * 不引入 CSS）。
 *
 * 历史：0.1.7-alpha.1 期间曾逐字镜像官方 TextShimmer 动画把扫光回补到状态文案上，
 * 用户评审后否决 —— 不做官方没有的效果。
 */
describe('状态文案无动效痕迹（与官方静态文字一致）', () => {
  function setupFlow(): HTMLElement {
    const flow = document.createElement('div')
    flow.setAttribute('data-chat-flow', '')
    document.body.append(flow)
    return flow
  }

  it('接管运行中文案后不写任何扫光相关属性', () => {
    const flow = setupFlow()
    const label = appendStatus(flow, '深度求索中，用时 12s')
    const patcher = new StatusPatcher(document, () => ({
      enabled: true,
      phrases: ['摸鱼中'],
      refreshInterval: 0,
    }))
    try {
      patcher.start()
      expect(label.firstChild?.textContent).toBe('摸鱼中，用时 12s')
      expect(label.hasAttribute('data-text-shimmer')).toBe(false)
      expect(label.style.getPropertyValue('--dsh-text-shimmer-spread')).toBe('')
      expect(label.getAttributeNames().some((name) => name.includes('shimmer'))).toBe(false)
      expect(label.className).toBe('label')
    } finally {
      patcher.dispose()
    }
  })

  it('React 每秒重写官方文案 → 仍然只有文本变化、无动效属性', async () => {
    const flow = setupFlow()
    const label = appendStatus(flow, '深度求索中，用时 12s')
    const patcher = new StatusPatcher(document, () => ({
      enabled: true,
      phrases: ['摸鱼中'],
      refreshInterval: 0,
    }))
    try {
      patcher.start()
      ;(label.firstChild as Text).data = '深度求索中，用时 13s'
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(label.firstChild?.textContent).toBe('摸鱼中，用时 13s')
      expect(label.getAttributeNames().some((name) => name.includes('shimmer'))).toBe(false)
      expect(label.className).toBe('label')
    } finally {
      patcher.dispose()
    }
  })
})

/**
 * 0.2.0-rc.1 状态锚点二次迁移：运行中的状态从回合过程按钮搬到转录区底部的
 * `RunningStatus`（`<div data-chat-running>`）。官方 primitives 的 `TextShimmer`
 * 把字符串 children 渲染成**两层**（2026-09-29 用官方组件实渲染 dump 核实）：
 *
 * ```html
 * <span class="_root" data-shimmer="true">
 *   <span class="_content"><span class="_text">深度求索中，用时 12s</span></span>  ← 真实层：文本节点
 *   <span class="_decoration" aria-hidden inert><span class="_sweep">
 *     <span class="_content _highlight"><span class="_text" data-shimmer-text="…"></span></span>
 *   </span></span>                                                             ← 扫光层：属性
 * </span>
 * ```
 *
 * 只认「`[data-turn-process] > span` + 文本节点」的旧实现在运行中 0 命中；而只认
 * `data-shimmer-text` 属性的那一版**只改到 aria-hidden 的扫光层**、用户可见的真实层
 * 一字未变（线上表现为「插件装了但完全没效果」）。fixture 必须照真实结构复刻。
 */
describe('0.2.0-rc.1 运行状态锚点（data-chat-running + TextShimmer 双层）', () => {
  function setupFlow(): HTMLElement {
    const flow = document.createElement('div')
    flow.setAttribute('data-chat-flow', '')
    document.body.append(flow)
    return flow
  }

  /** RunningStatus 的真实形态：容器 + 屏幕阅读器层 + TextShimmer（真实层文本 / 扫光层属性）。 */
  interface RunningHost {
    running: HTMLDivElement
    /** 屏幕阅读器层（aria-live，文案只有裸「深度求索中」）。 */
    hidden: HTMLSpanElement
    /** 真实层：**用户实际看到的文案，在文本节点里**。 */
    primary: HTMLSpanElement
    /** 扫光层：`data-shimmer-text` 属性（aria-hidden，CSS `::after` 渲染）。 */
    mirror: HTMLSpanElement
  }

  function makeRunningHost(text: string): RunningHost {
    const running = document.createElement('div')
    running.setAttribute('data-chat-running', '')
    const hidden = document.createElement('span')
    hidden.setAttribute('role', 'status')
    hidden.textContent = '深度求索中'
    const root = document.createElement('span')
    root.setAttribute('data-shimmer', 'true')
    const content = document.createElement('span')
    const primary = document.createElement('span')
    primary.textContent = text
    content.append(primary)
    root.append(content)
    const decoration = document.createElement('span')
    decoration.setAttribute('aria-hidden', 'true')
    const sweep = document.createElement('span')
    const highlight = document.createElement('span')
    const mirror = document.createElement('span')
    mirror.setAttribute('data-shimmer-text', text)
    highlight.append(mirror)
    sweep.append(highlight)
    decoration.append(sweep)
    root.append(decoration)
    running.append(hidden, root)
    return { running, hidden, primary, mirror }
  }

  function appendRunning(flow: HTMLElement, text = '深度求索中，用时 12s...'): RunningHost {
    const host = makeRunningHost(text)
    flow.append(host.running)
    return host
  }

  function makePatcher(phrases: string[] = ['摸鱼中'], refreshInterval = 0): StatusPatcher {
    return new StatusPatcher(document, () => ({ enabled: true, phrases, refreshInterval }))
  }

  it('锚点命中容器本身：真实层的可见文案不在属性里，只认属性会漏掉它', () => {
    const flow = setupFlow()
    const host = appendRunning(flow)
    // fixture 用的属性名必须与实现常量一致（否则两边各自漂移、测试仍旧全绿）
    expect(host.running.matches(RUNNING_SELECTOR)).toBe(true)
    expect(host.mirror.getAttribute(SHIMMER_TEXT_ATTRIBUTE)).toBe('深度求索中，用时 12s...')
    // 真实层没有该属性、且容器内只有扫光层一个属性元素 —— 上一版「只按属性选元素」的实证
    expect(host.primary.hasAttribute(SHIMMER_TEXT_ATTRIBUTE)).toBe(false)
    expect(host.running.querySelectorAll('[' + SHIMMER_TEXT_ATTRIBUTE + ']').length).toBe(1)
    expect(flow.querySelector(STATUS_SELECTOR)).toBeNull()
    const found = flow.querySelectorAll(STATUS_TEXT_SELECTOR)
    expect(found.length).toBe(1)
    expect(found[0]).toBe(host.running)
  })

  it('两种承载都按前缀命中官方中英文案（含时长）', () => {
    for (const text of ['深度求索中，用时 12s...', 'Deep diving for 12s...', 'Deep diving...']) {
      const host = makeRunningHost(text)
      expect(isOriginalStatus(host.primary)).toBe(true)
      expect(isOriginalStatus(host.mirror)).toBe(true)
    }
  })

  it('终态文案不命中（容器随回合卸载，此处为防御性用例）', () => {
    for (const text of ['已完成工作', '用时 12s']) {
      const host = makeRunningHost(text)
      expect(isOriginalStatus(host.primary)).toBe(false)
      expect(isOriginalStatus(host.mirror)).toBe(false)
    }
  })

  it('patchStatusText 同时支持属性（扫光层）与文本节点（真实层）两种承载', () => {
    const host = makeRunningHost('深度求索中，用时 12s...')
    expect(patchStatusText(host.mirror, '摸鱼中')).toBe(true)
    expect(host.mirror.getAttribute('data-shimmer-text')).toBe('摸鱼中，用时 12s...')
    expect(patchStatusText(host.primary, '摸鱼中')).toBe(true)
    expect(host.primary.textContent).toBe('摸鱼中，用时 12s...')
  })

  it('start 时修补已存在的容器：真实层（文本节点）与扫光层（属性）写同一短语', () => {
    const flow = setupFlow()
    const host = appendRunning(flow)
    const patcher = makePatcher()
    try {
      patcher.start()
      // 用户实际看到的那一层 —— 上一版没改它，正是「插件装了却没效果」的直接原因
      expect(host.primary.textContent).toBe('摸鱼中，用时 12s...')
      expect(host.mirror.getAttribute('data-shimmer-text')).toBe('摸鱼中，用时 12s...')
      // aria-live 层各自保留自己的后缀（它只有裸「深度求索中」）
      expect(host.hidden.textContent).toBe('摸鱼中')
    } finally {
      patcher.dispose()
    }
  })

  // 官方的两层出自同一个 React 元素实例，时长变化时两处 DOM 必然一起被重写
  // （真实层走 characterData、扫光层走 attributes），所以用例也一起改。
  it('React 每秒重渲染（真实层文本 + 扫光层属性同时变）→ 两层用新时长重补', async () => {
    const flow = setupFlow()
    const host = appendRunning(flow)
    const patcher = makePatcher()
    try {
      patcher.start()
      ;(host.primary.firstChild as Text).data = '深度求索中，用时 13s...'
      host.mirror.setAttribute('data-shimmer-text', '深度求索中，用时 13s...')
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(host.primary.textContent).toBe('摸鱼中，用时 13s...')
      expect(host.mirror.getAttribute('data-shimmer-text')).toBe('摸鱼中，用时 13s...')
    } finally {
      patcher.dispose()
    }
  })

  it('只改扫光层属性（attributes 观察路径）→ 该层按新时长重补', async () => {
    const flow = setupFlow()
    const host = appendRunning(flow)
    const patcher = makePatcher()
    try {
      patcher.start()
      host.mirror.setAttribute('data-shimmer-text', '深度求索中，用时 13s...')
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(host.mirror.getAttribute('data-shimmer-text')).toBe('摸鱼中，用时 13s...')
    } finally {
      patcher.dispose()
    }
  })

  it('flow 内新插入容器 → 观察器自动修补（新单位取新短语）', async () => {
    const flow = setupFlow()
    const patcher = makePatcher(['摸鱼中', '发呆中'])
    try {
      patcher.start()
      const host = appendRunning(flow)
      await new Promise((resolve) => setTimeout(resolve, 20))
      // 短语随机，只断言「已被接管」且两层逐字一致
      const value = host.primary.textContent
      expect(['摸鱼中，用时 12s...', '发呆中，用时 12s...']).toContain(value)
      expect(host.mirror.getAttribute('data-shimmer-text')).toBe(value)
    } finally {
      patcher.dispose()
    }
  })

  it('只改文案：不新增/不删除元素上的任何属性（真实层仍是纯文本节点）', () => {
    const flow = setupFlow()
    const host = appendRunning(flow)
    const before = [...host.primary.getAttributeNames()].sort()
    const patcher = makePatcher()
    try {
      patcher.start()
      expect([...host.primary.getAttributeNames()].sort()).toEqual(before)
      expect(host.primary.style.getPropertyValue('--dsh-text-shimmer-spread')).toBe('')
      expect(host.primary.firstChild?.nodeType).toBe(Node.TEXT_NODE)
    } finally {
      patcher.dispose()
    }
  })

  it('refreshInterval 到点 → 真实层与扫光层同时换成新短语（时长后缀保留）', () => {
    vi.useFakeTimers()
    try {
      const flow = setupFlow()
      const host = appendRunning(flow)
      const patcher = makePatcher(['摸鱼中', '发呆中'], 1)
      patcher.start()
      // pickPhrase 随机且不连续重复 ⇒ 只断言「两层一致」与「换成了另一条」
      const first = host.primary.textContent
      expect(['摸鱼中，用时 12s...', '发呆中，用时 12s...']).toContain(first)
      expect(host.mirror.getAttribute('data-shimmer-text')).toBe(first)
      vi.advanceTimersByTime(1100)
      const second = host.primary.textContent
      expect(second).not.toBe(first)
      expect(host.mirror.getAttribute('data-shimmer-text')).toBe(second)
      expect(second?.endsWith('，用时 12s...')).toBe(true)
      patcher.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it('容器整体卸载（回合结束）→ 无残留', () => {
    const flow = setupFlow()
    const host = appendRunning(flow)
    const patcher = makePatcher()
    try {
      patcher.start()
      host.running.remove()
      expect(flow.querySelector(STATUS_TEXT_SELECTOR)).toBeNull()
    } finally {
      patcher.dispose()
    }
  })
})
