import { useEffect, useRef, useState } from 'react'
import {
  Button,
  IconCheckCircleFillRegular,
  IconCopyOutlineRegular,
  IconLoadingOutlineRegular,
  IconWarningTriangleOutlineRegular,
  TextShimmer,
  writeClipboard,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { TestOutcome } from './EntryEditor.js'
import styles from './test-result.module.css'

/** 状态 → 色调类。写成字面量映射而非动态下标取类名：后者对样式守卫不可见，
 *  会被判成「CSS 里的死类」（守卫按源码里的类名引用文本双向匹配）。 */
const TONE = { pending: styles.pending, ok: styles.ok, fail: styles.fail } as const

export interface TestResultViewProps {
  /** 测试结果；undefined 表示仍在测试中（pending） */
  result: TestOutcome | undefined
  t: (key: string, params?: Record<string, string>) => string
  /**
   * 容器形态：
   * - `inline`（编辑器页脚）：自绘边框容器 + 更矮的限高，贴住弹窗底部；
   * - `bare`（结果弹窗）：弹窗主体就是它，不再套一层边框。
   */
  variant?: 'inline' | 'bare'
}

/**
 * 连接测试结果的唯一渲染处（编辑器页脚与结果弹窗共用）。
 *
 * 三种状态各自有明确的视觉层级，且都不会把容器撑爆：
 * - pending：官方 TextShimmer 扫光 + 一句「为什么要等」的说明；
 * - 成功：绿色状态行 + 工具清单（限高内部滚动，长名字 anywhere 折行，不再挤成竖条）；
 * - 失败：红色状态行 + 等宽错误块（保留换行、限高滚动、可一键复制）。
 */
export function TestResultView({
  result,
  t,
  variant = 'inline',
}: TestResultViewProps): JSX.Element {
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  // 卸载时清掉「已复制」的回落定时器
  useEffect(() => {
    return () => {
      if (timer.current !== undefined) clearTimeout(timer.current)
    }
  }, [])

  const status = result === undefined ? 'pending' : result.ok ? 'ok' : 'fail'
  const tone = TONE[status]
  const tools = result?.ok === true ? (result.tools ?? []) : []
  const error = result?.ok === false ? (result.error ?? '') : ''

  const copyError = (): void => {
    void writeClipboard(error).then((ok) => {
      if (!ok) return
      setCopied(true)
      if (timer.current !== undefined) clearTimeout(timer.current)
      timer.current = setTimeout(() => setCopied(false), 2000)
    })
  }

  return (
    <section
      className={styles.panel + ' ' + (variant === 'bare' ? styles.bare : styles.inline)}
      data-mcp-test-outcome={status}
      aria-label={t('test.title')}
    >
      {/* 常驻 live region：pending → 成功/失败 原地切换时屏幕阅读器可持续播报 */}
      <div className={styles.head} role="status">
        <span className={styles.icon + ' ' + tone}>
          {status === 'pending' && <IconLoadingOutlineRegular size={16} />}
          {status === 'ok' && <IconCheckCircleFillRegular size={16} />}
          {status === 'fail' && <IconWarningTriangleOutlineRegular size={16} />}
        </span>
        {status === 'pending' ? (
          <TextShimmer active className={styles.summary + ' ' + styles.pending}>
            {t('test.pending')}
          </TextShimmer>
        ) : (
          <span className={styles.summary + ' ' + tone}>
            {status === 'ok'
              ? t('test.okSummary', { n: String(tools.length) })
              : t('test.failSummary')}
          </span>
        )}
      </div>

      {status === 'pending' && <p className={styles.hint}>{t('test.pendingHint')}</p>}

      {status === 'ok' && tools.length > 0 && (
        <div className={styles.tools}>
          <div className={styles.toolsHead}>
            {t('test.tools')}
            <span className={styles.toolsCount}>{tools.length}</span>
          </div>
          <ul className={styles.toolsList}>
            {tools.map((tool) => (
              <li key={tool} className={styles.toolChip}>
                {tool}
              </li>
            ))}
          </ul>
        </div>
      )}

      {status === 'fail' && (
        <div className={styles.errorBox}>
          {error !== '' && <pre className={styles.errorText}>{error}</pre>}
          {error !== '' && (
            <Button
              size="sm"
              variant="ghost"
              icon={<IconCopyOutlineRegular size={14} />}
              onClick={copyError}
            >
              {copied ? t('test.copied') : t('test.copyError')}
            </Button>
          )}
        </div>
      )}
    </section>
  )
}
