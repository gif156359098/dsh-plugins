/**
 * 短语执行语义（纯函数，便于单测）：插入或发送，以及 busy / 插入失败分支。
 */
import type { InputActions } from '@deepseek-ai/dsh-client-ui-conversation/client'

export type PhraseMode = 'insert' | 'send'
export type PhraseOutcome = 'busy' | 'insert-failed' | 'ok'
export type TokenSpan = ReturnType<InputActions['captureInsertion']>

/** 单条覆盖优先，缺省跟随全局默认动作。 */
export function pickPhraseAction(
  rowAction: PhraseMode | undefined,
  fallback: PhraseMode,
): PhraseMode {
  return rowAction ?? fallback
}

export interface ExecutePhraseArgs {
  phase: string
  text: string
  mode: PhraseMode
  span: TokenSpan | null
  captureInsertion: () => TokenSpan
  insertText: (text: string, span: TokenSpan) => boolean
  submit: () => void
}

/** 返回结果供调用方决定提示文案与是否关闭面板。 */
export function executePhrase(args: ExecutePhraseArgs): PhraseOutcome {
  if (args.phase !== 'plain') return 'busy'
  const span = args.span ?? args.captureInsertion()
  if (!args.insertText(args.text, span)) return 'insert-failed'
  if (args.mode === 'send') args.submit()
  return 'ok'
}
