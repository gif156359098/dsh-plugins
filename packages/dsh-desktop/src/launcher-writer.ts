import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

// Task 2 spike 结论（2026-08-16，实测于 dsh 0.1.0-rc.6 / Windows；2026-08 更新至
// dsh 0.1.0-rc.8：web 命令默认打开默认浏览器，见下）：
// - argv：dsh 为 node ESM 包，插件经 cordis loader 在 dsh 进程内加载（profile-boot 无
//   child_process/spawn），故插件内 process.argv 即 dsh 进程完整 argv。npm shim
//   （dsh.cmd / dsh.ps1）以 `node <npm-global>\node_modules\@deepseek-ai\dsh\lib\bin.js %*`
//   启动，因此 `process.argv[1]` 恒为 dsh 入口（lib/bin.js）绝对路径，
//   `process.argv.slice(2)` 为用户参数（含 `--profile web` 或 `web` 别名）。
//   结论：command = buildCommand(process.argv, process.execPath) = [node, dsh 入口,
//   ...参数 + --no-open]。dsh 的 npm bin 是 .js 文件（lib/bin.js），Windows CreateProcess /
//   Unix execve 无法直接执行 .js（壳 build_spawn_command 仅对 .cmd/.bat 用 cmd /C
//   包装，其余直接 Command::new(command[0]) → Windows 下 spawn 报错 193），故
//   command[0] 必须是 node 解释器：取 process.execPath（argv[0] 可能被改写，execPath
//   为可靠值）。argv[1] 由 shim 构造保证可靠定位 dsh 入口。
// - rc.8 命令更新：`dsh web`（`--profile web`）的 web app 默认自动打开默认浏览器
//   （`--no-open` 禁用，见 @deepseek-ai/dsh-web-app/startup 的 flag family 与
//   dsh-web-app 的 openBrowser 配置）。壳内已有 webview 承载页面，浏览器拉起交互
//   不必要——buildCommand 统一在拉起命令中追加 `--no-open`（用户已显式传入时
//   不重复；存在 `--` 参数分隔符时插入其前，分隔符后的 token 属 app 位置参数，
//   web flag family 解析不到）。
// - port/url：webServer 服务（@deepseek-ai/dsh-host-webserver 的 WebServer）暴露
//   `port` getter（实际监听端口；config.port=0 时取 OS 分配值）与 `host`，无 `url` 字段，
//   url 需自行构造 http://127.0.0.1:<port>。webServer 不可用时退路
//   DSH_WEB_PORT / DSH_WEB_URL 环境变量（实测本机运行态 DSH_WEB_URL=http://127.0.0.1:3080）。
//   两者皆缺 → 不写文件（壳错误态兜底："未找到启动配置"）。

export interface LauncherSnapshot {
  version: 1
  server: {
    command: string[]
    cwd: string
    env: Record<string, string>
    port: number
    url: string
  }
  options: {
    autoStart: boolean
    closeToTray: boolean
  }
}

export interface LauncherInput {
  /** 当前进程 argv 快照（Task 2 spike 结论决定如何取 dsh 入口与参数） */
  command: string[]
  cwd: string
  /** 关键环境变量（仅明确列出的键；其余继承壳环境） */
  env: Record<string, string>
  port: number
  url: string
  options: { autoStart: boolean; closeToTray: boolean }
}

export function buildLauncherSnapshot(input: LauncherInput): LauncherSnapshot {
  return {
    version: 1,
    server: {
      command: [...input.command],
      cwd: input.cwd,
      env: { ...input.env },
      port: input.port,
      url: input.url,
    },
    options: { ...input.options },
  }
}

/** 端口钳制为 u16：仅接受 0 < p <= 65535 的整数；越界（NaN/0/负数/小数/超上限）
 *  视为无端口（review Finding：DSH_WEB_PORT=99999 之类越界值会写出不可用的快照）。 */
function clampPort(p: number): number {
  return Number.isInteger(p) && p > 0 && p <= 65535 ? p : 0
}

export interface LauncherSnapshotSource {
  /** 服务端 options（来自 DesktopConfig.server，随 setConfig 变化） */
  options: { autoStart: boolean; closeToTray: boolean }
  /** webServer 实际监听端口（OS 分配值；未就绪/不可用时 0） */
  webPort: number
  /** 环境变量 DSH_WEB_PORT（原始字符串；缺失/解析失败视为无端口） */
  envPort?: string
  /** 环境变量 DSH_WEB_URL（原始字符串；缺失视为无 URL） */
  envUrl?: string
  /** 当前进程 argv 快照（Task 2 spike 结论，见文件头注释） */
  argv: string[]
  execPath: string
  cwd: string
  /** 关键环境变量 DSH_HOME 的值 */
  home: string
  /**
   * 可选：把普通 URL 变为带 launch token 的认证 URL（官方 connection service
   * 的 authenticatedUrl）。dsh 0.1.2 起 dsh web 强制浏览器 token 认证——壳
   * 导航无 token 地址会收到 401；注入后 launcher.json 的 server.url 带 token，
   * 壳"复用已有服务"分支可直接导航换 cookie。connection service 异步可用，
   * 未就绪时不传（旧版 dsh 无该 service 时同样不传，保持无 token URL 兼容）。
   */
  authenticateUrl?: (url: string) => string
}

/** 由配置 + 运行时环境构造启动快照（review Finding：launcher.json 只在 apply 时写
 *  一次，setConfig 改 autoStart/closeToTray 后壳（每次启动读 launcher.json）
 *  看不到变化——把 apply 内的构造逻辑（port/url 解析 + 钳制 + command/env/cwd/
 *  options 映射）收成可复用函数，apply 与 setConfig 成功后都调用它。
 *  解析失败（无可用端口/URL，或空 command）返回 null，调用方跳过写入（壳错误态
 *  兜底："未找到启动配置"）。 */
export function buildLauncherSnapshotFrom(source: LauncherSnapshotSource): LauncherSnapshot | null {
  let port = clampPort(source.webPort)
  if (port === 0) port = clampPort(Number(source.envPort))
  let url = ''
  if (port > 0) {
    url = `http://127.0.0.1:${port}`
  } else if (source.envUrl !== undefined && source.envUrl.length > 0) {
    try {
      const parsed = new URL(source.envUrl)
      const p = Number(parsed.port)
      if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && p > 0) {
        const cp = clampPort(p)
        if (cp > 0) {
          port = cp
          url = source.envUrl
        }
      }
    } catch {
      // 非法 URL：放弃（不写文件，壳错误态兜底）
    }
  }
  if (port === 0 || url.length === 0) return null
  if (source.authenticateUrl !== undefined) url = source.authenticateUrl(url)
  const command = buildCommand(source.argv, source.execPath)
  if (command.length === 0) return null
  return buildLauncherSnapshot({
    command,
    cwd: source.cwd,
    env: { DSH_HOME: source.home },
    port,
    url,
    options: { autoStart: source.options.autoStart, closeToTray: source.options.closeToTray },
  })
}

/** 构造可执行 command：node 解释器 + dsh 入口 + 启动参数。
 *  dsh 的 npm bin 是 .js 文件（lib/bin.js），CreateProcess/execve 无法直接执行
 *  .js——必须显式带 node。process.argv[0] 即 node（可用 process.execPath 兜底），
 *  argv[1] 为 dsh 入口。
 *
 *  rc.8 命令更新：`dsh web`（`--profile web`）默认自动打开默认浏览器
 *  （`--no-open` 禁用）。壳内已有 webview 承载页面，浏览器拉起交互不必要——
 *  统一追加 `--no-open`：用户已显式传入时不重复；存在 `--` 参数分隔符时
 *  插入其前（分隔符后的 token 属 app 位置参数，web flag family 解析不到）。 */
export function buildCommand(argv: string[], execPath: string): string[] {
  const args = argv.slice(1)
  if (!args.includes('--no-open')) {
    const sep = args.indexOf('--')
    args.splice(sep === -1 ? args.length : sep, 0, '--no-open')
  }
  return [execPath, ...args]
}

export async function writeLauncherSnapshot(
  snapshot: LauncherSnapshot,
  path: string,
): Promise<'written' | 'skipped' | 'error'> {
  try {
    let prev: string | undefined
    try {
      prev = await readFile(path, 'utf8')
    } catch {
      prev = undefined
    }
    const next = JSON.stringify(snapshot, null, 2) + '\n'
    if (prev === next) return 'skipped' // 幂等：内容一致跳过写入（设计 §6）
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, next, 'utf8')
    return 'written'
  } catch {
    return 'error'
  }
}
