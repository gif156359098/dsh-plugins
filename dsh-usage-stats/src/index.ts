import { Context, Service } from "@deepseek-ai/cordis"
import z from "@deepseek-ai/schemastery"
import { resolveDshHome } from "@deepseek-ai/dsh-home-paths"
import { installSettingsSection, settingsNamespace } from "@deepseek-ai/dsh-settings"
import { summarize, type Range, type Summary } from "./aggregate"
import { Ledger } from "./ledger"
import {
  DEFAULT_PEAK_WINDOWS,
  DEFAULT_PRICES,
  parsePeakWindows,
  type PriceRow,
} from "./pricing"
import { Recorder } from "./recorder"
import type { Session, SessionEvent } from "@deepseek-ai/dsh-session"

export const name = "dsh-usage-stats"

export const NS = settingsNamespace("usage-stats")

export const Config = z.object({
  enabled: z.boolean().default(true),
  peakWindows: z.string().default(DEFAULT_PEAK_WINDOWS),
  prices: z
    .array(
      z.object({
        model: z.string(),
        peakHit: z.number(),
        peakMiss: z.number(),
        peakOut: z.number(),
        offHit: z.number(),
        offMiss: z.number(),
        offOut: z.number(),
      }),
    )
    .default(DEFAULT_PRICES),
  retentionDays: z.natural().max(3650).default(0),
  refreshSeconds: z.natural().max(3600).default(15),
})

export interface UsageStatsConfig {
  enabled: boolean
  peakWindows: string
  prices: PriceRow[]
  retentionDays: number
  refreshSeconds: number
}

export interface UsageStatsDeps {
  config: () => UsageStatsConfig
  ledger: Ledger
  now?: () => number
  /** Current ledger-append failure count (degradation reporting, spec §6). */
  getWriteFailures?: () => number
}

export class UsageStatsService extends Service {
  private readonly config: () => UsageStatsConfig
  private readonly ledger: Ledger
  private readonly now: () => number
  private readonly getWriteFailures: () => number

  constructor(ctx: Context, deps: UsageStatsDeps) {
    super(ctx, "usageStats")
    this.config = deps.config
    this.ledger = deps.ledger
    this.now = deps.now ?? (() => Date.now())
    this.getWriteFailures = deps.getWriteFailures ?? (() => 0)
  }

  async summary(payload: { range?: Range } = {}): Promise<Summary> {
    const cfg = this.config()
    if (cfg.retentionDays > 0) {
      const cutoff = this.now() - cfg.retentionDays * 86_400_000
      await this.ledger.prune(cutoff)
    }
    const { rows, corrupted } = await this.ledger.readAll()
    const windows = parsePeakWindows(cfg.peakWindows) ?? [[9, 12], [14, 18]]
    return summarize(rows, {
      range: payload.range ?? "today",
      now: this.now(),
      prices: cfg.prices,
      windows,
      enabled: cfg.enabled,
      corruptedCount: corrupted,
      writeFailures: this.getWriteFailures(),
    })
  }
}

export function apply(ctx: Context, config: UsageStatsConfig): void {
  let configThunk: () => UsageStatsConfig = () => config
  installSettingsSection(ctx, NS, Config, config, {
    setSource: (current) => {
      configThunk = current
    },
    onChange: () => {},
  })

  const ledgerPath = resolveDshHome() + "/usage/usage.jsonl"
  const ledger = new Ledger(ledgerPath)
  // Degradation reporting (spec §6): ledger append failures are surfaced as a
  // log line (ctx.logger.warn, console.warn as fallback) AND as a counter the
  // usageStats service exposes in Summary.meta.writeFailures (page hint).
  const writeFailures = { count: 0 }
  const recorder = new Recorder({
    isEnabled: () => configThunk().enabled,
    ledger,
    onAppendFailure: (error) => {
      writeFailures.count += 1
      const detail = error instanceof Error ? error.message : String(error)
      const msg = "[dsh-usage-stats] ledger append failed: " + detail
      if (ctx.logger !== undefined) ctx.logger.warn(msg)
      else console.warn(msg)
    },
  })
  ctx.on("session/event", (session: Session, event: SessionEvent) => {
    recorder.handleEvent(session, event)
  })

  ctx.plugin(UsageStatsService, {
    config: () => configThunk(),
    ledger,
    getWriteFailures: () => writeFailures.count,
  } as UsageStatsDeps)
}
