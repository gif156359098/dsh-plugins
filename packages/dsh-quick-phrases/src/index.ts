/**
 * dsh-quick-phrases host 半：短语库与历史提炼的持久化 + 本地 HTTP 路由。
 *
 * 目标：设置项走官方 schema Config（defaultAction/miningEnabled/maxPhraseLength/
 * minOccurrences/miningLimit，全部 volatile）；短语与提炼计数走
 * $DSH_HOME/plugins/dsh-quick-phrases/config.json。
 *
 * 隐私：counts 只存 text/count/lastAt，绝不落会话 id 或完整消息。
 */
import { type Context, type Volatile } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
// 0.3.0 起 `/surface` 子路径入口被移除，surface 谓词改由 `/types` 导出（不用包根：
// 包根会带入宿主侧 Context.sessions 声明，与 client 半的 ISessions 冲突）。
import { isAppendSurfaceEvent } from '@deepseek-ai/dsh-session/types'
import type { SessionEvent } from '@deepseek-ai/dsh-session/types'
import { ConfigStore } from './config-store.js'
import {
  normalizeData,
  recordMining,
  type MiningLimits,
  type PhraseAction,
  type QuickPhrasesData,
} from './data.js'
import {
  applyPatch,
  registerQuickPhrasesRoutes,
  type QuickPhrasesRoutes,
  type RouteWebServer,
} from './routes.js'
import { createSerialQueue } from './save-queue.js'
import { markVolatile, readBooleanField, readNumberField } from './volatile-field.js'

export const name = 'dsh-quick-phrases'

export const Config = z.object({
  defaultAction: markVolatile(z.union(['insert', 'send']).default('insert')),
  miningEnabled: markVolatile(z.boolean().default(true)),
  maxPhraseLength: markVolatile(z.natural().min(1).max(200).default(20)),
  minOccurrences: markVolatile(z.natural().min(1).max(100).default(5)),
  miningLimit: markVolatile(z.natural().min(1).max(100).default(20)),
})

export interface QuickPhrasesSettings {
  defaultAction: Volatile<PhraseAction | undefined>
  miningEnabled: Volatile<boolean | undefined>
  maxPhraseLength: Volatile<number | undefined>
  minOccurrences: Volatile<number | undefined>
  miningLimit: Volatile<number | undefined>
}

export const DEFAULT_SETTINGS = {
  defaultAction: 'insert' as PhraseAction,
  miningEnabled: true,
  maxPhraseLength: 20,
  minOccurrences: 5,
  miningLimit: 20,
}

interface LoaderLike {
  await(): Promise<unknown>
}

function textOf(content: unknown): string {
  if (!Array.isArray(content)) return ''
  let out = ''
  for (const block of content) {
    if (block === null || typeof block !== 'object') continue
    const b = block as { type?: unknown; text?: unknown }
    if (b.type !== 'text' || typeof b.text !== 'string') continue
    if (out !== '') out += '\n'
    out += b.text
  }
  return out
}

export async function apply(ctx: Context, config: QuickPhrasesSettings): Promise<void> {
  const filePath = resolveDshHome() + '/plugins/dsh-quick-phrases/config.json'
  const store = new ConfigStore(filePath)
  let data: QuickPhrasesData = normalizeData(await store.load())
  let dirty = false
  let saveTimer: ReturnType<typeof setTimeout> | undefined
  const enqueue = createSerialQueue()

  const limits = (): MiningLimits => ({
    miningEnabled: readBooleanField(config?.miningEnabled, DEFAULT_SETTINGS.miningEnabled),
    maxPhraseLength: readNumberField(config?.maxPhraseLength, DEFAULT_SETTINGS.maxPhraseLength),
    minOccurrences: readNumberField(config?.minOccurrences, DEFAULT_SETTINGS.minOccurrences),
    miningLimit: readNumberField(config?.miningLimit, DEFAULT_SETTINGS.miningLimit),
  })

  /** 串行落盘：任意时刻最多一个写入，避免 rename 竞争。 */
  const persist = (): Promise<boolean> => {
    dirty = false
    return enqueue(() => store.save(data))
  }

  const scheduleSave = (): void => {
    dirty = true
    if (saveTimer !== undefined) clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
      saveTimer = undefined
      if (dirty) void persist()
    }, 500)
  }

  const routes: QuickPhrasesRoutes = {
    current: () => data,
    limits,
    update: async (patch) => {
      const next = applyPatch(data, patch)
      if (next === undefined) return undefined
      data = next
      const saved = await persist()
      if (saved === false) return undefined
      return data
    },
  }

  // 会话事件：只统计成功提交的用户纯文本短句。事件来自 firehose，已提交事件只出现一次。
  const eventBus = ctx as unknown as {
    on(
      name: string,
      listener: (session: unknown, event?: unknown) => unknown,
      options?: unknown,
    ): () => boolean
  }
  eventBus.on(
    'session/event',
    (_session, rawEvent) => {
      const cfg = limits()
      if (!cfg.miningEnabled) return
      const event = rawEvent as SessionEvent
      if (event?.type !== 'user/message') return
      if (!isAppendSurfaceEvent(event)) return
      const source = (event.data as { source?: unknown } | undefined)?.source
      if (
        source === null ||
        typeof source !== 'object' ||
        (source as { kind?: unknown }).kind !== 'user'
      ) {
        return
      }
      const text = textOf((event.data as { content?: unknown } | undefined)?.content)
      if (!recordMining(data, text, cfg.maxPhraseLength)) return
      scheduleSave()
    },
    { global: true },
  )

  // 卸载前把未落盘的计数刷出去（进程正常退出时也走到这里）。
  ctx.effect(
    () => () => {
      if (saveTimer !== undefined) clearTimeout(saveTimer)
      saveTimer = undefined
      if (dirty) void persist()
    },
    'dsh-quick-phrases: flush',
  )

  const registerRoutes = (): boolean => {
    const webServer = ctx.get('webServer') as RouteWebServer | undefined
    if (webServer === undefined || typeof webServer.register !== 'function') return false
    registerQuickPhrasesRoutes((callback, label) => ctx.effect(callback, label), webServer, routes)
    return true
  }

  if (!registerRoutes()) {
    // webServer 可能晚于本插件装配：与 input-history 同款 loader.await 重试一次。
    const loader = ctx.get('loader') as LoaderLike | undefined
    if (loader !== undefined && typeof loader.await === 'function') {
      loader.await().then(
        () => {
          if (!registerRoutes()) {
            console.warn(
              '[dsh-quick-phrases] webServer service missing — HTTP routes not registered',
            )
          }
        },
        () =>
          console.warn(
            '[dsh-quick-phrases] webServer service missing — HTTP routes not registered',
          ),
      )
    } else {
      console.warn('[dsh-quick-phrases] webServer service missing — HTTP routes not registered')
    }
  }
}
