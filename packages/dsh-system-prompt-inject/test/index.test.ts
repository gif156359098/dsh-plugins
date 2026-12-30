import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type { AssembleContext } from '@deepseek-ai/dsh-system-prompt'
import { describe, expect, it, vi } from 'vitest'
import { apply } from '../src/index.js'
import { PRESETS_ROUTE } from '../src/routes.js'
import { SECTION_NAME } from '../src/section.js'

interface SectionRecord {
  name: string
  order: number
  text: (context: AssembleContext) => string
  interpolate?: boolean
  disposed: boolean
}

interface RouteRecord {
  kind: string
  path: string
  handler: (req: IncomingMessage, res: ServerResponse) => void
  disposed: boolean
}

interface ConfigState {
  enabled: boolean
  text: string
  position: string
  scopeMode: string
  presets: string[]
  models: string[]
}

function volatileConfig(state: ConfigState) {
  return {
    enabled: { get: () => state.enabled },
    text: { get: () => state.text },
    position: { get: () => state.position },
    scopeMode: { get: () => state.scopeMode },
    presets: { get: () => state.presets },
    models: { get: () => state.models },
  }
}

function fakeRes() {
  let status = 0
  let payload = ''
  const res = {
    writeHead: (code: number) => {
      status = code
    },
    end: (body: string) => {
      payload = body
    },
  }
  return {
    res: res as unknown as ServerResponse,
    status: () => status,
    body: (): unknown => (payload === '' ? null : JSON.parse(payload)),
  }
}

const CHAT_YAML = [
  '- id: persona',
  '  name: "@deepseek-ai/dsh-persona"',
  '  config:',
  '    complete: true',
].join('\n')
const PTC_YAML = [
  '- id: persona',
  '  name: "@deepseek-ai/dsh-persona"',
  '  config:',
  '    prefix: hi',
].join('\n')

function fakeRegistry() {
  return {
    defaultId: 'ptc',
    presetForSession: (session: unknown) =>
      (session as { presetId?: string } | undefined)?.presetId ?? null,
    list: async () => [{ id: 'ptc' }, { id: 'chat' }],
    readDocument: async (id: string) => ({ content: id === 'chat' ? CHAT_YAML : PTC_YAML }),
  }
}

function fakeWebServer(routes: RouteRecord[]) {
  return {
    register: (route: { kind: string; path: string; handler: RouteRecord['handler'] }) => {
      const record: RouteRecord = { ...route, disposed: false }
      routes.push(record)
      return () => {
        record.disposed = true
      }
    },
  }
}

interface HarnessOptions {
  state?: Partial<ConfigState>
  services?: Record<string, unknown>
  loader?: { await(): Promise<unknown> }
  noWebServer?: boolean
}

function createHarness(options: HarnessOptions = {}) {
  const state: ConfigState = {
    enabled: true,
    text: 'Be brief.',
    position: 'append',
    scopeMode: 'all',
    presets: [],
    models: [],
    ...options.state,
  }
  const sections: SectionRecord[] = []
  const routes: RouteRecord[] = []
  const cleanups: Array<() => void> = []
  const listeners = new Map<string, Array<(...args: unknown[]) => void>>()
  const services: Record<string, unknown> = options.services ?? {}
  if (options.noWebServer !== true) services.webServer = fakeWebServer(routes)
  if (options.loader !== undefined) services.loader = options.loader
  const ctx = {
    systemPrompt: {
      getSectionOrder: (name: string) => {
        if (name === 'HARNESS_IDENTITY') return -1000
        if (name === 'DEPLOYMENT_PERSONA_SUFFIX') return 10200
        throw new Error(`unexpected name: ${name}`)
      },
      section: (input: Omit<SectionRecord, 'disposed'>) => {
        const record: SectionRecord = { ...input, disposed: false }
        sections.push(record)
        return () => {
          record.disposed = true
        }
      },
    },
    get: (service: string) => services[service],
    effect: (callback: () => () => void) => {
      const cleanup = callback()
      if (typeof cleanup === 'function') cleanups.push(cleanup)
      return cleanup
    },
    on: (event: string, listener: (...args: unknown[]) => void) => {
      const list = listeners.get(event) ?? []
      list.push(listener)
      listeners.set(event, list)
      return () => {}
    },
  }
  apply(ctx as unknown as Context, volatileConfig(state) as never)
  const emit = (event: string, ...args: unknown[]): void => {
    for (const listener of listeners.get(event) ?? []) listener(...args)
  }
  const dispose = (): void => {
    for (const cleanup of cleanups.splice(0)) cleanup()
  }
  return { state, sections, routes, services, emit, dispose }
}

describe('apply', () => {
  it('默认注册 append section：名字独立、order 10201、关闭插值、文本来自配置', () => {
    const h = createHarness()
    expect(h.sections).toHaveLength(1)
    const section = h.sections[0]
    expect(section.name).toBe(SECTION_NAME)
    expect(section.order).toBe(10201)
    expect(section.interpolate).toBe(false)
    expect(section.text({} as AssembleContext)).toBe('Be brief.')
  })

  it('prepend 时 order 排在 HARNESS_IDENTITY 之前', () => {
    const h = createHarness({ state: { position: 'prepend' } })
    expect(h.sections[0].order).toBe(-1001)
  })

  it('位置变更经 loader/volatile-update 重新注册并释放旧 section，其它字段不重建', () => {
    const h = createHarness()
    h.emit('loader/volatile-update', [['text']])
    expect(h.sections).toHaveLength(1)
    h.state.position = 'prepend'
    h.emit('loader/volatile-update', [['position']])
    expect(h.sections).toHaveLength(2)
    expect(h.sections[0].disposed).toBe(true)
    expect(h.sections[1].disposed).toBe(false)
    expect(h.sections[1].order).toBe(-1001)
  })

  it('开关与空白文本在每次组装时实时生效', () => {
    const h = createHarness()
    const text = h.sections[0].text
    h.state.enabled = false
    expect(text({} as AssembleContext)).toBe('')
    h.state.enabled = true
    h.state.text = '   '
    expect(text({} as AssembleContext)).toBe('')
    h.state.text = '  Rule  '
    expect(text({} as AssembleContext)).toBe('Rule')
  })

  it('按预设范围过滤：only / except / 无预设记录', () => {
    const services = { agentPresets: fakeRegistry() }
    const only = createHarness({ state: { scopeMode: 'only', presets: ['ptc'] }, services })
    const ctxOf = (presetId: string | undefined): AssembleContext =>
      ({ session: presetId === undefined ? undefined : { presetId } }) as unknown as AssembleContext
    expect(only.sections[0].text(ctxOf('ptc'))).toBe('Be brief.')
    expect(only.sections[0].text(ctxOf('chat'))).toBe('')
    expect(only.sections[0].text(ctxOf(undefined))).toBe('')
    const except = createHarness({ state: { scopeMode: 'except', presets: ['ptc'] }, services })
    expect(except.sections[0].text(ctxOf('ptc'))).toBe('')
    expect(except.sections[0].text(ctxOf('chat'))).toBe('Be brief.')
    expect(except.sections[0].text(ctxOf(undefined))).toBe('Be brief.')
    const all = createHarness({ state: { scopeMode: 'all' } })
    expect(all.sections[0].text(ctxOf(undefined))).toBe('Be brief.')
  })

  it('子 Agent 场景从 agent.session 读取预设记录', () => {
    const services = { agentPresets: fakeRegistry() }
    const h = createHarness({ state: { scopeMode: 'only', presets: ['chat'] }, services })
    const context = { agent: { session: { presetId: 'chat' } } } as unknown as AssembleContext
    expect(h.sections[0].text(context)).toBe('Be brief.')
  })

  it('按模型前缀过滤：空列表全部生效，有过滤时缺失模型选择不注入', () => {
    const h = createHarness({ state: { models: ['deepseek-chat', 'openai/gpt-'] } })
    const text = h.sections[0].text
    const ctxOf = (selection: { provider: string; model: string } | undefined): AssembleContext =>
      ({ modelSelection: selection }) as unknown as AssembleContext
    expect(text(ctxOf({ provider: 'deepseek', model: 'deepseek-chat' }))).toBe('Be brief.')
    expect(text(ctxOf({ provider: 'openai', model: 'gpt-5' }))).toBe('Be brief.')
    expect(text(ctxOf({ provider: 'deepseek', model: 'deepseek-reasoner' }))).toBe('')
    expect(text(ctxOf(undefined))).toBe('')
    h.state.models = []
    expect(text(ctxOf(undefined))).toBe('Be brief.')
  })

  it('卸载时释放 section 与路由', () => {
    const h = createHarness()
    expect(h.sections[0].disposed).toBe(false)
    expect(h.routes[0].disposed).toBe(false)
    h.dispose()
    expect(h.sections[0].disposed).toBe(true)
    expect(h.routes[0].disposed).toBe(true)
  })
})

describe('preset list route', () => {
  it('GET 返回预设列表与生效标记', async () => {
    const h = createHarness({ services: { agentPresets: fakeRegistry() } })
    expect(h.routes).toHaveLength(1)
    expect(h.routes[0].path).toBe(PRESETS_ROUTE)
    expect(h.routes[0].kind).toBe('exact')
    const res = fakeRes()
    h.routes[0].handler({ method: 'GET' } as IncomingMessage, res.res)
    await vi.waitFor(() => expect(res.body()).not.toBeNull())
    expect(res.status()).toBe(200)
    expect(res.body()).toEqual({
      ok: true,
      value: {
        available: true,
        presets: [
          {
            id: 'ptc',
            name: undefined,
            description: undefined,
            complete: false,
            broken: undefined,
            isDefault: true,
          },
          {
            id: 'chat',
            name: undefined,
            description: undefined,
            complete: true,
            broken: undefined,
            isDefault: false,
          },
        ],
      },
    })
  })

  it('非 GET 返回 405', async () => {
    const h = createHarness({ services: { agentPresets: fakeRegistry() } })
    const res = fakeRes()
    h.routes[0].handler({ method: 'POST' } as IncomingMessage, res.res)
    expect(res.status()).toBe(405)
    expect(res.body()).toEqual({
      ok: false,
      error: { code: 'method-not-allowed', message: 'method not allowed' },
    })
  })

  it('agentPresets 服务缺失时返回 available: false', async () => {
    const h = createHarness()
    const res = fakeRes()
    h.routes[0].handler({ method: 'GET' } as IncomingMessage, res.res)
    await vi.waitFor(() => expect(res.body()).not.toBeNull())
    expect(res.body()).toEqual({ ok: true, value: { available: false, presets: [] } })
  })

  it('webServer 晚到：loader.await 后补注册路由', async () => {
    const routes: RouteRecord[] = []
    const services: Record<string, unknown> = { agentPresets: fakeRegistry() }
    const loader = {
      await: async () => {
        services.webServer = fakeWebServer(routes)
      },
    }
    const h = createHarness({ noWebServer: true, services, loader })
    await vi.waitFor(() => expect(routes).toHaveLength(1))
    expect(h.routes).toHaveLength(0)
    expect(routes[0].path).toBe(PRESETS_ROUTE)
  })
})
