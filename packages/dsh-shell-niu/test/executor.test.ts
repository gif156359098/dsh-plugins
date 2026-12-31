import { Service, type Volatile, type Context } from '@deepseek-ai/cordis'
import { SandboxUnavailableError } from '@deepseek-ai/dsh-sandbox'
import type {
  ConfinedArgv,
  RunnerFailureRule,
  SandboxExecutionPolicy,
  SandboxMode,
  SandboxPolicy,
} from '@deepseek-ai/dsh-sandbox'
import type {
  SubprocessHandle,
  SubprocessOutcome,
  SubprocessOutputReader,
  SubprocessSpawnSpec,
} from '@deepseek-ai/dsh-subprocess'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import type { NiuConfig } from '../src/config.js'
import { NiuNotFoundError } from '../src/detect.js'
import { NiuSandboxExecutor } from '../src/executor.js'

let root: string
let niuPath: string
let companionBin: string

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'dsh-shell-niu-test-'))
  niuPath = join(root, process.platform === 'win32' ? 'niu.exe' : 'niu')
  writeFileSync(niuPath, 'fake niu')
  companionBin = join(root, 'winuxcmd', 'bin')
  mkdirSync(companionBin, { recursive: true })
})

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

function makeReader(text: string): SubprocessOutputReader {
  const buffer = Buffer.from(text, 'utf8')
  return {
    readFrom(fromByte: number) {
      const start = Math.min(Math.max(0, fromByte), buffer.length)
      return {
        text: buffer.subarray(start).toString('utf8'),
        nextOffset: buffer.length,
        lossy: false,
      }
    },
  }
}

function makeHandle(outcome: SubprocessOutcome, stdout = '', stderr = ''): SubprocessHandle {
  return {
    stdin: undefined,
    stdout: undefined,
    stderr: undefined,
    control: undefined,
    collected: { stdout: makeReader(stdout), stderr: makeReader(stderr) },
    done: Promise.resolve(outcome),
    terminate() {},
    async waitForExit() {
      return true
    },
  }
}

function pendingHandle(spec: SubprocessSpawnSpec, stdout = '', stderr = '') {
  let settle!: (outcome: SubprocessOutcome) => void
  const done = new Promise<SubprocessOutcome>((resolve) => {
    settle = resolve
  })
  const handle: SubprocessHandle = {
    stdin: undefined,
    stdout: undefined,
    stderr: undefined,
    control: undefined,
    collected: { stdout: makeReader(stdout), stderr: makeReader(stderr) },
    done,
    terminate() {
      settle({ exitCode: null, signal: 'SIGTERM' })
    },
    async waitForExit() {
      return true
    },
  }
  spec.signal?.addEventListener('abort', () => settle({ exitCode: null, signal: 'SIGTERM' }), {
    once: true,
  })
  return { handle, settle }
}

type SpawnBehavior = (spec: SubprocessSpawnSpec) => SubprocessHandle
type ConfineBehavior = (
  argv: readonly string[],
  policy: SandboxPolicy,
  signal?: AbortSignal,
) => ConfinedArgv | Promise<ConfinedArgv>

interface HarnessOptions {
  mode?: SandboxMode
  resolvePolicy?: () => SandboxExecutionPolicy
  spawn?: SpawnBehavior
  confine?: ConfineBehavior
  denySignatures?: readonly string[]
  runnerFailureRules?: readonly RunnerFailureRule[]
}

function makeHarness(options: HarnessOptions = {}) {
  const mode = options.mode ?? 'workspace-write'
  const spawnCalls: SubprocessSpawnSpec[] = []
  const confineCalls: Array<{
    argv: readonly string[]
    policy: SandboxPolicy
    signal?: AbortSignal
  }> = []
  const provide = vi.fn()
  const logger = { info: vi.fn(), warn: vi.fn() }
  const defaultPolicy = (): SandboxExecutionPolicy =>
    options.resolvePolicy?.() ?? { mode, workspaceRoot: root }
  const sandboxPolicy = {
    defaultMode: mode,
    resolve: vi.fn(() => defaultPolicy()),
  }
  const subprocess = {
    spawn(spec: SubprocessSpawnSpec): SubprocessHandle {
      spawnCalls.push(spec)
      if (options.spawn) return options.spawn(spec)
      return makeHandle({ exitCode: 0, signal: null }, 'ok\n', '')
    },
    resolveExecutable: vi.fn(async (command: string) => command),
    terminalEnvironment: vi.fn(async () => ({
      platform: process.platform === 'win32' ? 'windows' : 'posix',
    })),
    spawnTerminal: vi.fn(),
  }
  const sandbox = {
    confine: vi.fn(async (argv: readonly string[], policy: SandboxPolicy, signal?: AbortSignal) => {
      confineCalls.push({ argv, policy, signal })
      if (options.confine) return options.confine(argv, policy, signal)
      const result: ConfinedArgv = {
        argv: ['test-confinement-runner.exe', ...argv],
        enforcement: 'full',
        denialSignatures: options.denySignatures ?? ['ACCESS_DENIED'],
        runnerFailureRules: options.runnerFailureRules ?? [],
      }
      return result
    }),
  }
  const ctx = {
    reflect: { provide },
    subprocess,
    sandbox,
    sandboxPolicy,
    logger,
  } as unknown as Context
  return { ctx, provide, logger, spawnCalls, confineCalls, sandboxPolicy, sandbox, subprocess }
}

function makeConfig(
  overrides: Partial<{
    cwd: string
    timeoutMs: number
    maxTimeoutMs: number
    maxOutputBytes: number
    maxSpillBytes: number
    graceMs: number
    niuPath: string
    extraPathEntries: string[]
    encodedCommand: boolean
  }> = {},
): NiuConfig {
  const values = {
    cwd: root,
    timeoutMs: 120_000,
    maxTimeoutMs: 600_000,
    maxOutputBytes: 64_000,
    maxSpillBytes: 64 * 1024 * 1024,
    graceMs: 3_000,
    niuPath,
    extraPathEntries: [] as string[],
    encodedCommand: true,
    ...overrides,
  }
  const vol = <T>(value: T): Volatile<T> => ({ get: () => value }) as unknown as Volatile<T>
  return {
    cwd: vol(values.cwd) as NiuConfig['cwd'],
    timeoutMs: vol(values.timeoutMs) as NiuConfig['timeoutMs'],
    maxTimeoutMs: vol(values.maxTimeoutMs) as NiuConfig['maxTimeoutMs'],
    maxOutputBytes: vol(values.maxOutputBytes) as NiuConfig['maxOutputBytes'],
    maxSpillBytes: vol(values.maxSpillBytes) as NiuConfig['maxSpillBytes'],
    graceMs: vol(values.graceMs) as NiuConfig['graceMs'],
    niuPath: vol(values.niuPath) as NiuConfig['niuPath'],
    extraPathEntries: vol(values.extraPathEntries) as NiuConfig['extraPathEntries'],
    encodedCommand: vol(values.encodedCommand) as NiuConfig['encodedCommand'],
  }
}

describe('Provider 协议不变量', () => {
  it('注册 ctx.shell，sandboxMode 始终非 undefined，program 为 bash 方言', () => {
    for (const mode of ['read-only', 'workspace-write', 'danger-full-access'] as const) {
      const harness = makeHarness({ mode })
      const executor = new NiuSandboxExecutor(harness.ctx, makeConfig())
      expect(harness.provide).toHaveBeenCalledWith('shell', executor, undefined)
      expect(executor.sandboxMode).toBe(mode)
      expect(executor.program).toEqual({ dialect: 'bash', executable: niuPath })
    }
  })

  it('构造函数探测失败时不留下半注册的 ctx.shell', () => {
    const harness = makeHarness()
    expect(
      () =>
        new NiuSandboxExecutor(
          harness.ctx,
          makeConfig({ niuPath: join(root, 'does-not-exist', 'niu.exe') }),
        ),
    ).toThrow(/winget install -e Unixwin\.Niubash/)
    expect(harness.provide).not.toHaveBeenCalled()
  })
})

describe('resolve', () => {
  it('为每次调用补全 sandboxPolicy，并尊重调用方显式传入的策略', () => {
    const harness = makeHarness({ mode: 'workspace-write' })
    const executor = new NiuSandboxExecutor(harness.ctx, makeConfig())
    const spec = executor.resolve({ command: 'ls' })
    expect(spec.sandboxPolicy).toEqual({ mode: 'workspace-write', workspaceRoot: root })
    expect(harness.sandboxPolicy.resolve).toHaveBeenCalledTimes(1)

    const explicit: SandboxPolicy = { mode: 'read-only', workspaceRoot: root }
    const spec2 = executor.resolve({ command: 'ls', sandboxPolicy: explicit })
    expect(spec2.sandboxPolicy).toBe(explicit)
    expect(harness.sandboxPolicy.resolve).toHaveBeenCalledTimes(1)
  })

  it('把 Niubash 目录、WinuxCmd 伴随目录与 extraPathEntries 注入子进程 PATH', () => {
    const harness = makeHarness()
    const extra = process.platform === 'win32' ? 'C:/extra-tools' : '/extra-tools'
    const executor = new NiuSandboxExecutor(harness.ctx, makeConfig({ extraPathEntries: [extra] }))
    const spec = executor.resolve({ command: 'ls' })
    const env = spec.env ?? {}
    const pathKey = Object.keys(env).find((key) => key.toUpperCase() === 'PATH')
    expect(pathKey).toBeTruthy()
    const entries = (env[pathKey as string] ?? '').split(delimiter)
    expect(entries[0]).toBe(extra)
    expect(entries).toContain(root)
    expect(entries).toContain(companionBin)
    expect(entries.indexOf(root)).toBeLessThan(entries.indexOf(companionBin))
  })
})

describe('旧版 schemastery 配置降级读取', () => {
  it('niuPath / extraPathEntries / encodedCommand 为裸值时仍可探测、组装 PATH 与执行', async () => {
    const harness = makeHarness()
    const extra = process.platform === 'win32' ? 'C:/extra-tools' : '/extra-tools'
    const config = makeConfig()
    // 模拟旧版 schemastery 不产出 Volatile 包装：字段直接是裸值。
    config.niuPath = niuPath as unknown as NiuConfig['niuPath']
    config.extraPathEntries = [extra] as unknown as NiuConfig['extraPathEntries']
    config.encodedCommand = false as unknown as NiuConfig['encodedCommand']
    const executor = new NiuSandboxExecutor(harness.ctx, config)
    expect(executor.executablePath).toBe(niuPath)
    const spec = executor.resolve({ command: 'echo hi' })
    const env = spec.env ?? {}
    const pathKey = Object.keys(env).find((key) => key.toUpperCase() === 'PATH')
    const entries = (env[pathKey as string] ?? '').split(delimiter)
    expect(entries[0]).toBe(extra)
    const execution = await executor.execute(spec)
    await execution.result()
    expect(harness.confineCalls[0]?.argv).toEqual([niuPath, '-c', 'echo hi'])
  })
})

describe('niuPath 运行期热更新', () => {
  it('niuPath 未变时复用探测缓存', () => {
    const base = mkdtempSync(join(tmpdir(), 'dsh-shell-niu-cache-'))
    try {
      const exe = join(base, process.platform === 'win32' ? 'niu.exe' : 'niu')
      writeFileSync(exe, 'fake niu')
      const harness = makeHarness()
      const executor = new NiuSandboxExecutor(harness.ctx, makeConfig({ niuPath: exe }))
      expect(executor.executablePath).toBe(exe)
      // 原文件被移走，但 niuPath 未变，应继续命中缓存而不是重新探测。
      rmSync(exe)
      expect(executor.executablePath).toBe(exe)
      expect(executor.program.executable).toBe(exe)
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  })

  it('运行期修改 niuPath 后重新探测并更新 program、PATH 伴随目录与执行 argv', async () => {
    const base = mkdtempSync(join(tmpdir(), 'dsh-shell-niu-hot-'))
    try {
      const firstDir = join(base, 'first')
      const first = join(firstDir, process.platform === 'win32' ? 'niu.exe' : 'niu')
      const secondRoot = join(base, 'second')
      const second = join(secondRoot, process.platform === 'win32' ? 'niu.exe' : 'niu')
      const secondCompanion = join(secondRoot, 'winuxcmd', 'bin')
      mkdirSync(secondCompanion, { recursive: true })
      mkdirSync(firstDir, { recursive: true })
      writeFileSync(first, 'fake niu 1')
      writeFileSync(second, 'fake niu 2')
      const harness = makeHarness()
      let current = first
      const config = makeConfig()
      config.niuPath = { get: () => current } as unknown as NiuConfig['niuPath']
      const executor = new NiuSandboxExecutor(harness.ctx, config)
      expect(executor.program.executable).toBe(first)

      current = second
      expect(executor.program.executable).toBe(second)
      expect(executor.executablePath).toBe(second)
      const spec = executor.resolve({ command: 'echo hi' })
      const env = spec.env ?? {}
      const pathKey = Object.keys(env).find((key) => key.toUpperCase() === 'PATH')
      const entries = (env[pathKey as string] ?? '').split(delimiter)
      expect(entries).toContain(secondRoot)
      expect(entries).toContain(secondCompanion)
      expect(entries).not.toContain(firstDir)
      const execution = await executor.execute(spec)
      await execution.result()
      expect(harness.confineCalls[0]?.argv.slice(0, 2)).toEqual([second, '--ec'])
      expect(harness.spawnCalls[0]?.argv[1]).toBe(second)
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  })

  it('运行期切到不存在的 niuPath 时下次解析抛错，切回有效路径后恢复', () => {
    const base = mkdtempSync(join(tmpdir(), 'dsh-shell-niu-bad-'))
    try {
      const exe = join(base, process.platform === 'win32' ? 'niu.exe' : 'niu')
      writeFileSync(exe, 'fake niu')
      const harness = makeHarness()
      let current = exe
      const config = makeConfig()
      config.niuPath = { get: () => current } as unknown as NiuConfig['niuPath']
      const executor = new NiuSandboxExecutor(harness.ctx, config)
      current = join(base, 'missing', 'niu.exe')
      expect(() => executor.executablePath).toThrow(NiuNotFoundError)
      current = exe
      expect(executor.executablePath).toBe(exe)
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  })
})

describe('execute', () => {
  it('工作区模式下经 ctx.sandbox.confine 包装 argv，并用 --ec 传递 UTF-8 base64 命令', async () => {
    const harness = makeHarness({ mode: 'workspace-write' })
    const executor = new NiuSandboxExecutor(harness.ctx, makeConfig())
    const command = 'echo héllo\necho ok'
    const execution = await executor.execute(executor.resolve({ command }))
    const result = await execution.result()
    expect(result.exitCode).toBe(0)
    expect(result.stdout.text).toContain('ok')
    expect(harness.confineCalls).toHaveLength(1)
    const confinedArgv = harness.confineCalls[0]?.argv ?? []
    expect(confinedArgv[0]).toBe(niuPath)
    expect(confinedArgv[1]).toBe('--ec')
    expect(Buffer.from(confinedArgv[2] ?? '', 'base64').toString('utf8')).toBe(command)
    expect(harness.spawnCalls[0]?.argv.slice(0, 4)).toEqual([
      'test-confinement-runner.exe',
      niuPath,
      '--ec',
      confinedArgv[2],
    ])
    expect(result.sandbox).toEqual({
      mode: 'workspace-write',
      denied: false,
      enforcement: 'full',
    })
    expect(execution.sandbox).toMatchObject({
      mode: 'workspace-write',
      denied: false,
      enforcement: 'full',
    })
  })

  it('encodedCommand=false 时退回 -c', async () => {
    const harness = makeHarness()
    const executor = new NiuSandboxExecutor(harness.ctx, makeConfig({ encodedCommand: false }))
    const execution = await executor.execute(executor.resolve({ command: 'echo hi' }))
    await execution.result()
    expect(harness.confineCalls[0]?.argv).toEqual([niuPath, '-c', 'echo hi'])
  })

  it('danger-full-access 跳过 confine，并标注 denied=false', async () => {
    const harness = makeHarness({ mode: 'danger-full-access' })
    const executor = new NiuSandboxExecutor(harness.ctx, makeConfig())
    const command = 'echo hi'
    const execution = await executor.execute(executor.resolve({ command }))
    const result = await execution.result()
    expect(harness.confineCalls).toHaveLength(0)
    expect(harness.spawnCalls[0]?.argv.slice(0, 3)).toEqual([
      niuPath,
      '--ec',
      Buffer.from(command, 'utf8').toString('base64'),
    ])
    expect(result.sandbox).toEqual({ mode: 'danger-full-access', denied: false })
  })

  it('按 sandbox 拒绝方言标记 denied', async () => {
    const harness = makeHarness({
      spawn: () => makeHandle({ exitCode: 1, signal: null }, '', 'ACCESS_DENIED: cannot write'),
    })
    const executor = new NiuSandboxExecutor(harness.ctx, makeConfig())
    const execution = await executor.execute(executor.resolve({ command: 'touch x' }))
    const result = await execution.result()
    expect(result.sandbox?.denied).toBe(true)
    expect(execution.sandbox).toMatchObject({ denied: true, mode: 'workspace-write' })
  })

  it('runner 失败时抛出 SandboxUnavailableError；0xC0000142 附带 ACL 排查提示', async () => {
    const harness = makeHarness({
      confine: (argv) => ({
        argv: ['test-confinement-runner.exe', ...argv],
        enforcement: 'full',
        denialSignatures: [],
        runnerFailureRules: [{ allowedExitCodes: [127], fatalSignatures: ['windows-acl-run:'] }],
      }),
      spawn: () =>
        makeHandle(
          { exitCode: 127, signal: null },
          '',
          'windows-acl-run: child failed 0xC0000142\n',
        ),
    })
    const executor = new NiuSandboxExecutor(harness.ctx, makeConfig())
    const execution = await executor.execute(executor.resolve({ command: 'echo hi' }))
    const error = await execution.result().then(
      () => undefined,
      (reason: unknown) => reason,
    )
    expect(error).toBeInstanceOf(SandboxUnavailableError)
    expect((error as Error).message).toContain('windows-acl-run:')
    expect((error as Error).message).toContain('0xC0000142')
    expect((error as Error).message).toContain('ACL')
    expect(execution.sandbox).toMatchObject({ runnerFailed: true })
  })

  it('普通退出返回 0xC0000142 时在 stderr 追加诊断提示', async () => {
    const harness = makeHarness({
      spawn: () => makeHandle({ exitCode: 3221225794, signal: null }, '', 'startup failed'),
    })
    const executor = new NiuSandboxExecutor(harness.ctx, makeConfig())
    const execution = await executor.execute(executor.resolve({ command: 'echo hi' }))
    const result = await execution.result()
    expect(result.exitCode).toBe(3221225794)
    expect(result.stderr.text).toContain('startup failed')
    expect(result.stderr.text).toContain('0xC0000142')
    expect(result.stderr.text).toContain('ACL')
  })

  it('取消信号传入 confine 与 subprocess，并归类为 aborted', async () => {
    const harness = makeHarness({
      spawn: (spec) => pendingHandle(spec).handle,
    })
    const executor = new NiuSandboxExecutor(harness.ctx, makeConfig())
    const controller = new AbortController()
    const execution = await executor.execute(
      executor.resolve({ command: 'sleep 10', signal: controller.signal }),
    )
    expect(harness.confineCalls[0]?.signal).toBeDefined()
    expect(harness.confineCalls[0]?.signal?.aborted).toBe(false)
    controller.abort()
    const result = await execution.result()
    expect(result.aborted).toBe(true)
    expect(result.timedOut).toBe(false)
    expect(harness.confineCalls[0]?.signal?.aborted).toBe(true)
    expect(harness.spawnCalls[0]?.signal?.aborted).toBe(true)
  })

  it('超时通过 deadline 终止进程并归类为 timedOut', async () => {
    const harness = makeHarness({ spawn: (spec) => pendingHandle(spec).handle })
    const executor = new NiuSandboxExecutor(harness.ctx, makeConfig())
    const execution = await executor.execute(
      executor.resolve({ command: 'sleep 10', timeoutMs: 30 }),
    )
    const result = await execution.result()
    expect(result.timedOut).toBe(true)
    expect(result.aborted).toBe(false)
  })

  it('kill() 调用 subprocess 中止并把状态置为 killed', async () => {
    const harness = makeHarness({ spawn: (spec) => pendingHandle(spec).handle })
    const executor = new NiuSandboxExecutor(harness.ctx, makeConfig())
    const execution = await executor.execute(executor.resolve({ command: 'sleep 10' }))
    expect(execution.kill()).toBe(true)
    const result = await execution.result()
    expect(execution.status).toBe('killed')
    expect(result.exitCode).toBeNull()
  })
})

describe('启动健康检查', () => {
  it('healthCheck 经受限路径执行 niu --version 并解析首行', async () => {
    const harness = makeHarness({
      spawn: () => makeHandle({ exitCode: 0, signal: null }, 'Niubash 1.5.9\n', ''),
    })
    const executor = new NiuSandboxExecutor(harness.ctx, makeConfig())
    const health = await executor.healthCheck()
    expect(health).toEqual({ ok: true, version: 'Niubash 1.5.9' })
    expect(executor.niuVersion).toBe('Niubash 1.5.9')
    expect(harness.confineCalls[0]?.argv).toEqual([niuPath, '--version'])
    expect(harness.spawnCalls[0]?.argv.slice(0, 2)).toEqual([
      'test-confinement-runner.exe',
      niuPath,
    ])
  })

  it('healthCheck 失败时返回带 0xC0000142/ACL 提示的错误，且不抛异常', async () => {
    const harness = makeHarness({
      spawn: () => makeHandle({ exitCode: 3221225794, signal: null }, '', 'DLL init failed'),
    })
    const executor = new NiuSandboxExecutor(harness.ctx, makeConfig())
    const health = await executor.healthCheck()
    expect(health.ok).toBe(false)
    expect(health.error).toContain('0xC0000142')
    expect(health.error).toContain('ACL')
  })

  it('Service.init 执行启动健康检查并记录日志', async () => {
    const harness = makeHarness({
      spawn: () => makeHandle({ exitCode: 0, signal: null }, 'Niubash 1.5.9\n', ''),
    })
    const executor = new NiuSandboxExecutor(harness.ctx, makeConfig())
    const init = (executor as unknown as Record<symbol, () => Promise<void>>)[Service.init]
    expect(typeof init).toBe('function')
    await init?.call(executor)
    expect(harness.logger.info).toHaveBeenCalledWith(
      expect.stringContaining('ready: Niubash 1.5.9'),
    )
    expect(harness.logger.warn).not.toHaveBeenCalled()
  })
})
