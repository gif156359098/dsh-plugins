import { existsSync, mkdtempSync, readFileSync, readdirSync, statSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import { ResultStore } from '../../src/result-store.js'
import type { ExecInfo, FastshRuntime } from '../../src/runtime.js'
import type { FastshCallResult } from '../../src/fastsh/transport.js'
import type { SandboxMode } from '../../src/types.js'

export type MockHandler = (
  name: string,
  args: Record<string, unknown>,
  info: ExecInfo,
) => FastshCallResult | Promise<FastshCallResult>

export interface MockRuntimeOptions {
  cwd: string
  workspaceRoot?: string
  mode?: SandboxMode
  persistent?: boolean
  timeoutMs?: number
  approval?: 'allowed-once' | 'rejected' | 'cancelled' | 'unavailable'
  handler?: MockHandler
  resultsRoot?: string
}

export interface MockRuntime extends FastshRuntime {
  readonly calls: Array<{ name: string; args: Record<string, unknown> }>
  readonly approvals: Array<{ toolName: string; reason: string }>
  setMode(mode: SandboxMode): void
  setHandler(handler: MockHandler | undefined): void
}

function unquote(raw: string): string {
  if (raw.startsWith("'") && raw.endsWith("'")) {
    return raw.slice(1, -1).replace(/'\\''/g, "'")
  }
  return raw
}

function globToRegex(glob: string): RegExp {
  let out = ''
  for (let i = 0; i < glob.length; i += 1) {
    const ch = glob[i]
    if (ch === '*') {
      if (glob[i + 1] === '*') {
        out += '.*'
        i += 1
        if (glob[i + 1] === '/') i += 1
      } else {
        out += '[^/]*'
      }
    } else if (ch === '?') {
      out += '[^/]'
    } else if ('\\^$.|+()[]{}'.includes(ch)) {
      out += '\\' + ch
    } else {
      out += ch
    }
  }
  return new RegExp('^' + out + '$')
}

function walkFiles(dir: string, base = dir, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walkFiles(full, base, out)
    else if (entry.isFile()) out.push(path.relative(base, full).replace(/\\/g, '/'))
  }
  return out
}

function ok(text: string): FastshCallResult {
  return { text, isError: false, raw: text }
}

function fail(text: string): FastshCallResult {
  return { text, isError: true, raw: text }
}

function fakeRun(cmd: string, cwd: string): FastshCallResult {
  const slice = /^slice '((?:[^']|'\\'')*)':(\d+)-(\d+)$/.exec(cmd)
  if (slice !== null) {
    const abs = unquote("'" + slice[1] + "'")
    const start = Number(slice[2])
    const end = Number(slice[3])
    if (!existsSync(abs))
      return fail(`slice: ${abs}: 系统找不到指定的文件。 (os error 2)\n[0ms · built-in · exit 1]`)
    const content = readFileSync(abs, 'utf8')
    const lines = content === '' ? [] : content.split('\n')
    if (content.endsWith('\n')) lines.pop()
    const total = lines.length
    const out: string[] = []
    if (start > total) {
      out.push(`==> ${abs}:${start}-${end} (of ${total}, past EOF) <==`)
    } else {
      out.push(`==> ${abs}:${start}-${end} (of ${total}) <==`)
      for (let i = start; i <= Math.min(end, total); i += 1) out.push(`${i}: ${lines[i - 1]}`)
    }
    out.push('[0ms · built-in]')
    return ok(out.join('\n'))
  }
  const outline = /^outline '((?:[^']|'\\'')*)'$/.exec(cmd)
  if (outline !== null) {
    const abs = unquote("'" + outline[1] + "'")
    if (!existsSync(abs))
      return fail(`outline: ${abs}: 系统找不到指定的文件。 (os error 2)\n[0ms · built-in · exit 1]`)
    const content = readFileSync(abs, 'utf8').split('\n')
    const out: string[] = []
    content.forEach((line, index) => {
      if (/^(export\s+)?(const|function|class|interface|type)\s+\w+/.test(line.trim())) {
        out.push(`${abs}:${index + 1}: ${line.trim()}`)
      }
    })
    out.push('[0ms · built-in]')
    return ok(out.join('\n'))
  }
  const rg =
    /^rg -n --no-heading -H( -i)?( -F)?( -g '((?:[^']|'\\'')*)')? -e '((?:[^']|'\\'')*)' '((?:[^']|'\\'')*)' \| head -n (\d+)$/.exec(
      cmd,
    )
  if (rg !== null) {
    const ignoreCase = rg[1] !== undefined
    const fixed = rg[2] !== undefined
    const glob = rg[4] !== undefined ? unquote("'" + rg[4] + "'") : undefined
    const pattern = unquote("'" + rg[5] + "'")
    const target = unquote("'" + rg[6] + "'")
    const limit = Number(rg[7])
    let regex: RegExp
    try {
      regex = new RegExp(
        fixed ? pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : pattern,
        ignoreCase ? 'i' : '',
      )
    } catch {
      return fail(`rg: regex parse error: ${pattern}\n[0ms · built-in · exit 2]`)
    }
    const isDir = statSync(target).isDirectory()
    const files = isDir
      ? walkFiles(target)
          .filter(
            (rel) =>
              glob === undefined ||
              globToRegex(glob).test(rel) ||
              (!glob.includes('/') && globToRegex(glob).test(path.basename(rel))),
          )
          .map((rel) => ({ display: path.join(target, rel), abs: path.join(target, rel) }))
      : [{ display: target, abs: target }]
    const out: string[] = []
    for (const file of files) {
      const lines = readFileSync(file.abs, 'utf8').split('\n')
      lines.forEach((line, index) => {
        if (out.length < limit && regex.test(line)) out.push(`${file.display}:${index + 1}:${line}`)
      })
    }
    out.push('[0ms · built-in]')
    return ok(out.join('\n'))
  }
  const fd = /^fd --max-results (\d+) (?:-t f )?-g '((?:[^']|'\\'')*)' \.$/.exec(cmd)
  if (fd !== null) {
    const limit = Number(fd[1])
    const pattern = unquote("'" + fd[2] + "'")
    const regex = globToRegex(pattern)
    const files = walkFiles(cwd)
      .sort()
      .filter(
        (rel) => regex.test(rel) || (!pattern.includes('/') && regex.test(path.basename(rel))),
      )
    const out = files.slice(0, limit)
    out.push('[0ms · built-in]')
    return ok(out.join('\n'))
  }
  return ok('ok\n[0ms · built-in]')
}

export function createMockRuntime(options: MockRuntimeOptions): MockRuntime {
  const cwd = path.resolve(options.cwd)
  const workspaceRoot = path.resolve(options.workspaceRoot ?? cwd)
  let mode: SandboxMode = options.mode ?? 'workspace-write'
  let handler: MockHandler | undefined = options.handler
  const calls: Array<{ name: string; args: Record<string, unknown> }> = []
  const approvals: Array<{ toolName: string; reason: string }> = []
  const results = new ResultStore({
    ...(options.resultsRoot !== undefined ? { rootDir: options.resultsRoot } : {}),
  })
  const rt = {
    results,
    calls,
    approvals,
    get settings() {
      return {
        persistent: options.persistent !== false,
        fastshPath: '',
        discoveryMode: 'eager' as const,
        replaceOfficialTools: false,
        preserveOfficialBash: false,
        timeoutMs: options.timeoutMs ?? 60000,
      }
    },
    setMode(next: SandboxMode) {
      mode = next
    },
    setHandler(next: MockHandler | undefined) {
      handler = next
    },
    async execInfo(exec?: ToolRunContext): Promise<ExecInfo> {
      const agent = (
        exec as unknown as
          { agent?: { id?: string; session?: { header?: { cwd?: string } } } } | undefined
      )?.agent
      return {
        sessionId: agent?.id ?? 'session-1',
        cwd,
        workspaceRoot,
        mode,
        additionalWritableRoots: [],
      }
    },
    async resolveExe(): Promise<string> {
      return 'fastsh.exe'
    },
    async workerFor(): Promise<never> {
      throw new Error('workerFor should not be called in unit tests')
    },
    async callTool(
      _info: ExecInfo,
      name: string,
      args: Record<string, unknown>,
    ): Promise<FastshCallResult> {
      calls.push({ name, args })
      const info: ExecInfo = {
        sessionId: 'session-1',
        cwd,
        workspaceRoot,
        mode,
        additionalWritableRoots: [],
      }
      if (handler !== undefined) return handler(name, args, info)
      if (name === 'run')
        return fakeRun(String(args.cmd ?? ''), typeof args.cwd === 'string' ? args.cwd : cwd)
      return ok('ok\n[0ms · built-in]')
    },
    async approve(_exec: unknown, toolName: string, reason: string): Promise<void> {
      approvals.push({ toolName, reason })
      const decision = options.approval ?? 'unavailable'
      if (decision === 'allowed-once') return
      const { ToolError } = await import('../../src/types.js')
      if (decision === 'rejected') throw new ToolError('E_APPROVAL_REJECTED', `rejected: ${reason}`)
      if (decision === 'cancelled') throw new ToolError('E_CANCELLED', 'cancelled')
      throw new ToolError('E_APPROVAL_UNAVAILABLE', `unavailable: ${reason}`)
    },
    async close(): Promise<void> {
      results.dispose()
    },
  }
  return rt as unknown as MockRuntime
}

export function fakeExec(): ToolRunContext {
  return {
    callId: 'call-1',
    rootCallId: 'call-1',
    name: 'test',
    arguments: {},
    agent: { id: 'session-1', session: { id: 'session-1', header: { cwd: '.' } } },
    signal: new AbortController().signal,
  } as unknown as ToolRunContext
}

export function makeTempDir(prefix: string): string {
  return mkdtempSync(path.join(os.tmpdir(), prefix))
}
