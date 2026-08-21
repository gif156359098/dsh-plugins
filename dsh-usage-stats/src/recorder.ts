import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { Ledger, LedgerRow } from './ledger'

export interface TokenUsageLike {
  inputTokens?: number
  outputTokens?: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
  reasoningTokens?: number
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0)

export function usageToRow(
  sessionId: string,
  time: number,
  model: { provider: string; model: string },
  usage: TokenUsageLike | undefined,
): LedgerRow | null {
  if (usage === undefined) return null
  return {
    v: 1,
    time,
    session: sessionId,
    provider: model.provider,
    model: model.model,
    input: num(usage.inputTokens),
    cacheRead: num(usage.cacheReadTokens),
    output: num(usage.outputTokens),
    reasoning: num(usage.reasoningTokens),
    cacheWrite: num(usage.cacheWriteTokens),
  }
}

export interface RecorderDeps {
  isEnabled(): boolean
  ledger: Pick<Ledger, 'append'>
  /**
   * Degradation reporting (spec §6): invoked whenever a ledger append fails
   * (returns false or rejects). Defaults to console.warn when not provided.
   */
  onAppendFailure?: (error: unknown) => void
}

const defaultAppendFailure = (error: unknown): void => {
  console.warn('[dsh-usage-stats] ledger append failed:', error)
}

export class Recorder {
  private readonly models = new Map<string, { provider: string; model: string }>()
  private readonly onAppendFailure: (error: unknown) => void

  constructor(private readonly deps: RecorderDeps) {
    this.onAppendFailure = deps.onAppendFailure ?? defaultAppendFailure
  }

  handleEvent(session: { id: string }, event: SessionEvent): void {
    if (event.type === 'request/header') {
      const config = (event.data as { header?: { config?: { provider?: string; model?: string } } })
        .header?.config
      if (
        config !== undefined &&
        typeof config.provider === 'string' &&
        typeof config.model === 'string'
      ) {
        this.models.set(session.id, { provider: config.provider, model: config.model })
      }
      return
    }
    if (event.type === 'request/context') {
      const ctx = event.data as { provider?: string; model?: string }
      if (typeof ctx.provider === 'string' && typeof ctx.model === 'string') {
        this.models.set(session.id, { provider: ctx.provider, model: ctx.model })
      }
      return
    }
    if (event.type !== 'assistant/message') return
    if (!this.deps.isEnabled()) return
    // No known model for this session (e.g. the plugin was enabled
    // mid-session, after the request headers already fired): the row would
    // carry provider/model "" with no usage context — skip it instead.
    const model = this.models.get(session.id)
    if (model === undefined) return
    const data = event.data as { usage?: TokenUsageLike }
    const row = usageToRow(session.id, event.time, model, data.usage)
    if (row === null) return
    void this.deps.ledger.append(row).then(
      (ok) => {
        if (!ok) this.onAppendFailure(new Error('ledger.append returned false'))
      },
      (error: unknown) => {
        this.onAppendFailure(error)
      },
    )
  }
}
