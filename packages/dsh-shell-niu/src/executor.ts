/**
 * 基于 Niubash (niu.exe / niu) 的 DSH ctx.shell Provider。
 * 命令 argv 先经 ctx.sandbox.confine（Windows ACL 等），再经 ctx.subprocess 拉起；
 * 风险审批、后台 job、环境注入与权限预设由官方工具层负责。
 */
import { Context, Service } from '@deepseek-ai/cordis'
import { LocalBashExecutor } from '@deepseek-ai/dsh-bash-local'
import {
  SandboxUnavailableError,
  classifyRunnerFailure,
  isRunnerSpawnFailure,
  matchesSignature,
} from '@deepseek-ai/dsh-sandbox'
import type {
  ConfinedArgv,
  ConfinedSandboxMode,
  RunnerFailureRule,
  SandboxEnforcement,
  SandboxMode,
  SandboxPolicy,
} from '@deepseek-ai/dsh-sandbox'
import type {} from '@deepseek-ai/dsh-sandbox-policy'
import type {
  ShellExecRequest,
  ShellExecSpec,
  ShellExecution,
  ShellProcess,
  ShellProgram,
  ShellRunResult,
} from '@deepseek-ai/dsh-shell'
import { NiuConfigSchema, type NiuConfig } from './config.js'
import { buildChildPath, detectNiu, readEnvValue, withPath } from './detect.js'
import { DLL_INIT_HINT_MARKER, dllInitHint, isDllInitFailure } from './diagnostics.js'
import { readBooleanField, readStringArrayField, readStringField } from './volatile-field.js'

/** 启动版本探针的超时上限：只用于健康检查，避免 niu 卡死拖住插件激活。 */
const VERSION_PROBE_TIMEOUT_MS = 5_000

export interface NiuHealth {
  ok: boolean
  version?: string
  error?: string
}

interface NiuDetection {
  /** 本次探测读取到的 niuPath（去除首尾空白），作为运行期缓存键。 */
  key: string
  executable: string
  companionDirs: readonly string[]
}

interface ConfinedFacts {
  mode: ConfinedSandboxMode
  enforcement: SandboxEnforcement
  denialSignatures: readonly string[]
  runnerFailureRules: readonly RunnerFailureRule[]
  runnerProgram: string | undefined
  workdir: string
}

function classifyDenial(result: ShellRunResult, signatures: readonly string[]): boolean {
  return matchesSignature(result.exitCode, result.stderr.text, signatures)
}

function appendDllHint(result: ShellRunResult): ShellRunResult {
  if (!isDllInitFailure(result.exitCode, result.stderr.text)) return result
  if (result.stderr.text.includes(DLL_INIT_HINT_MARKER)) return result
  const separator = result.stderr.text.length > 0 && !result.stderr.text.endsWith('\n') ? '\n' : ''
  return {
    ...result,
    stderr: { ...result.stderr, text: result.stderr.text + separator + dllInitHint() },
  }
}

function detailWithDllHint(detail: string, exitCode: number | null, stderr: string): string {
  if (!isDllInitFailure(exitCode, stderr, detail)) return detail
  if (detail.includes(DLL_INIT_HINT_MARKER)) return detail
  return detail + (detail.endsWith('\n') ? '' : '\n') + dllInitHint()
}

export class NiuSandboxExecutor extends LocalBashExecutor {
  static override inject = ['subprocess', 'sandbox', 'sandboxPolicy']

  static Config = NiuConfigSchema

  private readonly mode: SandboxMode
  private detection: NiuDetection
  private readonly processFacts = new Map<ShellProcess, ConfinedFacts>()
  private detectedVersion: string | undefined

  constructor(
    ctx: Context,
    readonly config: NiuConfig,
  ) {
    // 先完成探测再注册服务：找不到 niu 时构造失败，不会留下半注册的 ctx.shell。
    const initialKey = readStringField(config?.niuPath, '').trim()
    const detected = detectNiu({
      niuPath: initialKey,
      env: process.env,
      platform: process.platform,
    })
    super(ctx, config)
    // 显式读取 defaultMode，保证 dsh-permission-presets 永远看到非 undefined 的 sandboxMode。
    this.mode = ctx.sandboxPolicy.defaultMode
    this.detection = {
      key: initialKey,
      executable: detected.path,
      companionDirs: detected.companionDirs,
    }
  }

  /**
   * 以当前读取到的 niuPath 为缓存键解析探测结果：
   * niuPath 未变时复用缓存，运行期被配置热更新后重新调用 detectNiu()。
   */
  private currentDetection(): NiuDetection {
    const key = readStringField(this.config?.niuPath, '').trim()
    if (this.detection.key === key) return this.detection
    const detected = detectNiu({
      niuPath: key,
      env: process.env,
      platform: process.platform,
    })
    this.detection = {
      key,
      executable: detected.path,
      companionDirs: detected.companionDirs,
    }
    return this.detection
  }

  override get program(): ShellProgram {
    return { dialect: 'bash', executable: this.currentDetection().executable }
  }

  override get sandboxMode(): SandboxMode {
    return this.mode
  }

  /** 启动探针读到的版本行（未探测或失败时为 undefined）。 */
  get niuVersion(): string | undefined {
    return this.detectedVersion
  }

  /** 已解析的 niu 可执行文件绝对路径（按当前 niuPath 解析，可能随热更新变化）。 */
  get executablePath(): string {
    return this.currentDetection().executable
  }

  override resolve(request: ShellExecRequest): ShellExecSpec {
    const base = super.resolve(request)
    const detection = this.currentDetection()
    const extraEntries = readStringArrayField(this.config.extraPathEntries, [])
    const basePath = readEnvValue(base.env, 'PATH') ?? readEnvValue(process.env, 'PATH') ?? ''
    const childPath = buildChildPath({
      executable: detection.executable,
      companionDirs: detection.companionDirs,
      extraEntries,
      basePath,
      platform: process.platform,
    })
    return {
      ...base,
      env: withPath(base.env, childPath, process.platform),
      sandboxPolicy: request.sandboxPolicy ?? this.ctx.sandboxPolicy.resolve(),
    }
  }

  /** --ec 是 Niubash 面向 LLM/agent 的官方推荐通道；需要兼容旧版时可关闭。 */
  private commandArgv(command: string): string[] {
    const encoded = readBooleanField(this.config.encodedCommand, true)
    if (!encoded) return ['-c', command]
    return ['--ec', Buffer.from(command, 'utf8').toString('base64')]
  }

  override async execute(spec: ShellExecSpec): Promise<ShellExecution> {
    const policy = spec.sandboxPolicy
    if (policy === undefined) {
      throw new Error(
        'dsh-shell-niu: execute() requires a resolved sandbox policy; call resolve() before execute()',
      )
    }
    const { mode } = policy
    const argv = [this.currentDetection().executable, ...this.commandArgv(spec.command)]
    if (mode === 'danger-full-access') {
      return NiuSandboxExecutor.decorateResult(await this.executeArgv(spec, argv), (result) => ({
        ...result,
        sandbox: { mode, denied: false },
      }))
    }
    let confined: ConfinedArgv | undefined
    const ex = await this.executeArgv(
      spec,
      async (signal) => {
        const prepared = await this.confine(argv, { ...policy, mode }, signal)
        signal.throwIfAborted()
        confined = prepared
        return prepared.argv
      },
      (process) => {
        const facts = confined as ConfinedArgv
        this.processFacts.set(process, {
          mode,
          enforcement: facts.enforcement,
          denialSignatures: facts.denialSignatures,
          runnerFailureRules: facts.runnerFailureRules,
          runnerProgram: facts.argv[0],
          workdir: spec.workdir,
        })
      },
    )
    return NiuSandboxExecutor.decorateResult(
      ex,
      (result) => {
        if (confined === undefined) return { ...result, sandbox: { mode, denied: false } }
        const { enforcement, denialSignatures, runnerFailureRules } = confined
        const runnerFailure = classifyRunnerFailure(
          result.exitCode,
          result.stderr.text,
          runnerFailureRules,
        )
        if (runnerFailure !== undefined) {
          throw new SandboxUnavailableError(
            mode,
            detailWithDllHint(runnerFailure.detail, result.exitCode, result.stderr.text),
          )
        }
        const withHint = appendDllHint(result)
        return {
          ...withHint,
          sandbox: {
            mode,
            denied: classifyDenial(result, denialSignatures),
            enforcement,
          },
        }
      },
      (error) => {
        if (spec.signal?.aborted === true) spec.signal.throwIfAborted()
        if (confined !== undefined && isRunnerSpawnFailure(error, confined.argv[0], spec.workdir)) {
          throw new SandboxUnavailableError(
            mode,
            detailWithDllHint(String(error), null, String(error)),
          )
        }
        throw error
      },
    )
  }

  /** 启动健康检查：在启动时以受限路径执行一次 `niu --version`（失败不阻断激活，只记告警）。 */
  protected async [Service.init](): Promise<void> {
    const health = await this.healthCheck()
    if (health.ok) {
      this.log(
        'info',
        `[dsh-shell-niu] ready: ${health.version ?? 'Niubash'} (${this.executablePath})`,
      )
    } else {
      this.log(
        'warn',
        `[dsh-shell-niu] startup health check failed for ${this.executablePath}: ${health.error ?? 'unknown error'}`,
      )
    }
  }

  async healthCheck(): Promise<NiuHealth> {
    try {
      const resolved = this.resolve({ command: 'true' })
      const policy = resolved.sandboxPolicy
      if (policy === undefined) {
        return { ok: false, error: 'resolve() did not produce a sandbox policy' }
      }
      const argv = [this.executablePath, '--version']
      let spawnArgv = argv
      let confined: ConfinedArgv | undefined
      if (policy.mode !== 'danger-full-access') {
        const mode = policy.mode
        confined = await this.confine(argv, { ...policy, mode }, undefined)
        spawnArgv = confined.argv
      }
      const probeSpec: ShellExecSpec = {
        ...resolved,
        timeoutMs: Math.min(resolved.timeoutMs, VERSION_PROBE_TIMEOUT_MS),
      }
      const ex = await this.executeArgv(probeSpec, spawnArgv)
      const result = await ex.result()
      if (confined !== undefined) {
        const runnerFailure = classifyRunnerFailure(
          result.exitCode,
          result.stderr.text,
          confined.runnerFailureRules,
        )
        if (runnerFailure !== undefined) {
          return {
            ok: false,
            error: detailWithDllHint(runnerFailure.detail, result.exitCode, result.stderr.text),
          }
        }
      }
      if (result.exitCode !== 0) {
        const detail = [result.stderr.text, result.stdout.text]
          .filter((text) => text.length > 0)
          .join('\n')
        const base = `niu --version exited with code ${result.exitCode}${detail ? `: ${detail}` : ''}`
        return {
          ok: false,
          error: detailWithDllHint(base, result.exitCode, result.stderr.text),
        }
      }
      const firstLine = (result.stdout.text || result.stderr.text).trim().split(/\r?\n/)[0]?.trim()
      const version = firstLine && firstLine.length > 0 ? firstLine : 'unknown'
      this.detectedVersion = version
      return { ok: true, version }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return { ok: false, error: detailWithDllHint(message, null, message) }
    }
  }

  private confine(
    argv: readonly string[],
    policy: SandboxPolicy,
    signal?: AbortSignal,
  ): Promise<ConfinedArgv> {
    return this.ctx.sandbox.confine(argv, policy, signal)
  }

  private static decorateResult(
    ex: ShellExecution,
    map: (result: ShellRunResult) => ShellRunResult,
    mapError?: (error: unknown) => never,
  ): ShellExecution {
    const base = ex.result.bind(ex)
    let decorated: Promise<ShellRunResult> | undefined
    ex.result = () => {
      decorated ??= base().then(map, mapError)
      return decorated
    }
    return ex
  }

  protected override onProcessDone(
    proc: ShellProcess,
    stderr: string,
    providerRejected: boolean,
    providerError?: unknown,
  ): void {
    const facts = this.processFacts.get(proc)
    if (facts !== undefined) {
      this.processFacts.delete(proc)
      const runnerFailed = providerRejected
        ? isRunnerSpawnFailure(providerError, facts.runnerProgram, facts.workdir)
        : classifyRunnerFailure(proc.exitCode, stderr, facts.runnerFailureRules) !== undefined
      proc.sandbox = {
        mode: facts.mode,
        denied: !runnerFailed && matchesSignature(proc.exitCode, stderr, facts.denialSignatures),
        enforcement: facts.enforcement,
        ...(runnerFailed ? { runnerFailed } : {}),
      }
    }
    super.onProcessDone(proc, stderr, providerRejected, providerError)
  }

  private log(level: 'info' | 'warn', message: string): void {
    const logger = (
      this.ctx as unknown as {
        logger?: Partial<Record<'info' | 'warn', (message: string) => void>>
      }
    ).logger
    const fn = logger?.[level]
    if (typeof fn === 'function') {
      fn.call(logger, message)
      return
    }
    if (level === 'warn') console.warn(message)
  }
}

export default NiuSandboxExecutor
