import type { SessionEvent } from "@deepseek-ai/dsh-session"
import type { Ledger, LedgerRow } from "./ledger"

export interface TokenUsageLike {
  inputTokens?: number
  outputTokens?: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
  reasoningTokens?: number
}

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0)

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
  ledger: Pick<Ledger, "append">
}

export class Recorder {
  private readonly models = new Map<string, { provider: string; model: string }>()

  constructor(private readonly deps: RecorderDeps) {}

  handleEvent(session: { id: string }, event: SessionEvent): void {
    if (event.type === "request/header") {
      const config = (event.data as { header?: { config?: { provider?: string; model?: string } } }).header?.config
      if (config !== undefined && typeof config.provider === "string" && typeof config.model === "string") {
        this.models.set(session.id, { provider: config.provider, model: config.model })
      }
      return
    }
    if (event.type === "request/context") {
      const ctx = event.data as { provider?: string; model?: string }
      if (typeof ctx.provider === "string" && typeof ctx.model === "string") {
        this.models.set(session.id, { provider: ctx.provider, model: ctx.model })
      }
      return
    }
    if (event.type !== "assistant/message") return
    if (!this.deps.isEnabled()) return
    const data = event.data as { usage?: TokenUsageLike }
    const row = usageToRow(
      session.id,
      event.time,
      this.models.get(session.id) ?? { provider: "", model: "" },
      data.usage,
    )
    if (row === null) return
    void this.deps.ledger.append(row)
  }
}
