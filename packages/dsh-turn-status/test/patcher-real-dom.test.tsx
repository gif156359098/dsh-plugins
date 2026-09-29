// @vitest-environment jsdom
import { act } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { createRoot, type Root } from 'react-dom/client'
import { TextShimmer } from '@deepseek-ai/dsh-client-ui-primitives'
import {
  RUNNING_SELECTOR,
  SHIMMER_TEXT_ATTRIBUTE,
  StatusPatcher,
  STATUS_TEXT_SELECTOR,
} from '../src/client/patcher.js'

// React 18 的 act() 需要这个全局开关；@types/react 未声明它，显式断言一次。
;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

/**
 * 与官方**真实组件**对齐（2026-09-29，0.2.0-rc.1 升级）。
 *
 * `patcher.test.ts` 里的 0.2.0 fixture 是照官方源码手写的结构，存在「fixture 与
 * 官方实现漂移」的风险 —— 真实结构一旦不同（例如文案仍是文本节点、或属性名变了），
 * 手写 fixture 依旧全绿而线上静默失效。这里直接用官方 primitives 的 `TextShimmer`
 * 渲染一次，断言选择器与读写路径在**真实产物 DOM** 上成立。
 *
 * 官方 RunningStatus 的形态（0.2.0-rc.1）：
 * `<div data-chat-running><span role=status>…</span><span><svg/><TextShimmer active>文案</TextShimmer></span></div>`，
 * 而 `TextShimmer` 对字符串 children 走 `data-shimmer-text` 属性 + CSS `::after`。
 */
let root: Root | null = null

afterEach(() => {
  act(() => root?.unmount())
  root = null
  document.body.innerHTML = ''
})

describe('0.2.0 官方 TextShimmer 实渲染（防 fixture 漂移）', () => {
  function renderRunning(label: string): void {
    const container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    act(() => {
      root?.render(
        <div data-chat-flow="">
          {/* 属性名与 RUNNING_SELECTOR 对应；本用例末尾用选择器反查，防止两边漂移 */}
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
        </div>,
      )
    })
  }

  it('真实 TextShimmer 把字符串文案渲染成 data-shimmer-text 属性（不是文本节点）', () => {
    renderRunning('深度求索中，用时 12s...')
    const texts = document.querySelectorAll(`[${SHIMMER_TEXT_ATTRIBUTE}]`)
    expect(texts.length).toBeGreaterThanOrEqual(1)
    expect(document.querySelector(RUNNING_SELECTOR)).not.toBeNull()
  })

  it('patcher 接管真实渲染的容器，每个属性元素都写成同一短语', () => {
    renderRunning('深度求索中，用时 12s...')
    const patcher = new StatusPatcher(document, () => ({
      enabled: true,
      phrases: ['摸鱼中'],
      refreshInterval: 0,
    }))
    try {
      patcher.start()
      const targets = document.querySelectorAll(STATUS_TEXT_SELECTOR)
      expect(targets.length).toBeGreaterThanOrEqual(1)
      targets.forEach((el) => {
        expect(el.getAttribute(SHIMMER_TEXT_ATTRIBUTE)).toBe('摸鱼中，用时 12s...')
      })
    } finally {
      patcher.dispose()
    }
  })

  it('官方每秒重渲染（新时长）→ attributes 观察路径重补同一短语', async () => {
    renderRunning('深度求索中，用时 12s...')
    const patcher = new StatusPatcher(document, () => ({
      enabled: true,
      phrases: ['摸鱼中'],
      refreshInterval: 0,
    }))
    try {
      patcher.start()
      act(() => {
        root?.render(
          <div data-chat-flow="">
            <div data-chat-running="">
              <span role="status" aria-live="polite">
                深度求索中...
              </span>
              <span className="runningContent">
                <TextShimmer active className="runningText">
                  深度求索中，用时 13s...
                </TextShimmer>
              </span>
            </div>
          </div>,
        )
      })
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20))
      })
      document.querySelectorAll(STATUS_TEXT_SELECTOR).forEach((el) => {
        expect(el.getAttribute(SHIMMER_TEXT_ATTRIBUTE)).toBe('摸鱼中，用时 13s...')
      })
    } finally {
      patcher.dispose()
    }
  })
})
