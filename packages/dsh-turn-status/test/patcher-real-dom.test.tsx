// @vitest-environment jsdom
import { act } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { createRoot, type Root } from 'react-dom/client'
import { TextShimmer } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { RUNNING_SELECTOR, SHIMMER_TEXT_ATTRIBUTE, StatusPatcher } from '../src/client/patcher.js'

// React 18 的 act() 需要这个全局开关；@types/react 未声明它，显式断言一次。
;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

/**
 * 与官方**真实组件**对齐（2026-09-29，0.2.0-rc.1）。
 *
 * `patcher.test.ts` 里的 fixture 是照官方源码手写的结构，存在「fixture 与官方实现漂移」
 * 的风险 —— 真实结构一旦不同，手写 fixture 依旧全绿而线上静默失效。这里直接用官方
 * primitives 的 `TextShimmer` 渲染一次，在**真实产物 DOM** 上断言。
 *
 * 官方 `TextShimmer` 对字符串 children 渲染**两层**（实渲染 dump）：
 *
 * ```html
 * <span class="_root" data-shimmer="true">
 *   <span class="_content"><span class="_text">深度求索中，用时 12s</span></span>   ← 真实层：文本节点
 *   <span class="_decoration" aria-hidden inert><span class="_sweep">
 *     <span class="_content _highlight"><span class="_text" data-shimmer-text="…"></span></span>
 *   </span></span>                                                              ← 扫光层：属性
 * </span>
 * ```
 *
 * 2026-09-29 线上事故：只按 `[data-shimmer-text]` 选元素的实现**只改到 aria-hidden 的扫光层**，
 * 用户看到的真实层一字未变（表现为「插件装了却完全没效果」）。下面的用例就是那条钉子：
 * **必须断言真实层的文本节点被改写**，只断言「属性元素存在/被改」是不够的。
 */
let root: Root | null = null

afterEach(() => {
  act(() => root?.unmount())
  root = null
  document.body.innerHTML = ''
})

/** RunningStatus 的最小真实形态（结构见文件头注释）。 */
function tree(label: string) {
  return (
    <div data-chat-flow="">
      {/* 属性名与 RUNNING_SELECTOR 对应；用例里用选择器反查，防止两边漂移 */}
      <div data-chat-running="">
        <span role="status" aria-live="polite">
          深度求索中...
        </span>
        <span className="runningContent">
          <TextShimmer active className="runningText">
            {label}
          </TextShimmer>
        </span>
      </div>
    </div>
  )
}

function renderRunning(label: string): void {
  if (root === null) {
    const container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
  }
  act(() => root?.render(tree(label)))
}

function runningContainer(): HTMLElement {
  const running = document.querySelector(RUNNING_SELECTOR)
  if (running === null) throw new Error('RunningStatus 容器不存在：' + RUNNING_SELECTOR)
  return running as HTMLElement
}

/** 容器内所有「首个子节点是文本」的元素 —— 真正的可见/可读文案层。 */
function textBearingNodes(): Element[] {
  // tsconfig 的 lib 是 ["ES2022", "DOM"]（无 DOM.Iterable）⇒ NodeList 不能展开，用 Array.from
  return [runningContainer(), ...Array.from(runningContainer().querySelectorAll('*'))].filter(
    (el) => el.firstChild !== null && el.firstChild.nodeType === Node.TEXT_NODE,
  )
}

function makePatcher(): StatusPatcher {
  return new StatusPatcher(document, () => ({
    enabled: true,
    phrases: ['摸鱼中'],
    refreshInterval: 0,
  }))
}

describe('0.2.0 官方 TextShimmer 实渲染（防 fixture 漂移）', () => {
  it('可见文案在真实层的文本节点里，data-shimmer-text 只落在扫光层', () => {
    renderRunning('深度求索中，用时 12s...')
    // 扫光层：容器内**唯一**带该属性的元素，且它就在 aria-hidden 的装饰层里
    const mirrors = runningContainer().querySelectorAll('[' + SHIMMER_TEXT_ATTRIBUTE + ']')
    expect(mirrors.length).toBe(1)
    expect(mirrors[0].closest('[aria-hidden="true"]')).not.toBeNull()
    // 真实层：同一句文案在文本节点里，且没有该属性
    const visible = textBearingNodes().filter((el) => el.textContent === '深度求索中，用时 12s...')
    expect(visible.length).toBe(1)
    expect(visible[0].hasAttribute(SHIMMER_TEXT_ATTRIBUTE)).toBe(false)
  })

  it('patcher 接管真实渲染的容器：可见的真实层与扫光层都被改写', () => {
    renderRunning('深度求索中，用时 12s...')
    const patcher = makePatcher()
    try {
      patcher.start()
      // 用户实际看到的那一层（线上事故点：上一版没改它）
      expect(textBearingNodes().map((el) => el.textContent)).toContain('摸鱼中，用时 12s...')
      // 扫光层同步，两处逐字一致
      runningContainer()
        .querySelectorAll('[' + SHIMMER_TEXT_ATTRIBUTE + ']')
        .forEach((el) => {
          expect(el.getAttribute(SHIMMER_TEXT_ATTRIBUTE)).toBe('摸鱼中，用时 12s...')
        })
    } finally {
      patcher.dispose()
    }
  })

  it('官方每秒重渲染（新时长）→ 真实层与扫光层都被重补', async () => {
    renderRunning('深度求索中，用时 12s...')
    const patcher = makePatcher()
    try {
      patcher.start()
      renderRunning('深度求索中，用时 13s...')
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20))
      })
      expect(textBearingNodes().map((el) => el.textContent)).toContain('摸鱼中，用时 13s...')
      runningContainer()
        .querySelectorAll('[' + SHIMMER_TEXT_ATTRIBUTE + ']')
        .forEach((el) => {
          expect(el.getAttribute(SHIMMER_TEXT_ATTRIBUTE)).toBe('摸鱼中，用时 13s...')
        })
    } finally {
      patcher.dispose()
    }
  })
})
