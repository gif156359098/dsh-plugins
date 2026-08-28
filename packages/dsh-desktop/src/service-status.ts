// 服务运行信息读取（2026-08-29 动态端口配套）：壳每次导航成功（复用已有实例
// 或壳拉起动态端口实例）后落盘 service.json 到插件数据目录；本模块读取 +
// 端口探活，经 /api/dsh-desktop/service 暴露给设置卡片显示"当前服务地址"。
// 文件缺失/损坏 → { running: false }；进程被 taskkill 时文件残留 → 探活兜底。

import { readFile } from 'node:fs/promises'
import { connect } from 'node:net'

export type ServiceSource = 'existing' | 'shell'

/** 壳落盘的 service.json 内容（字段校验后的收窄视图）。 */
export interface ServiceInfoFile {
  port: number
  url: string
  source: ServiceSource
  pid?: number
  startedAt?: number
}

/** 设置卡片展示的服务状态。 */
export interface ServiceStatus {
  running: boolean
  url?: string
  port?: number
  source?: ServiceSource
  pid?: number
}

/** 解析 service.json：字段类型/取值不合法 → null（按"未启动"处理，不抛错）。 */
export function parseServiceInfo(raw: unknown): ServiceInfoFile | null {
  if (typeof raw !== 'object' || raw === null) return null
  const r = raw as Record<string, unknown>
  if (typeof r.port !== 'number' || !Number.isInteger(r.port) || r.port <= 0 || r.port > 65535) {
    return null
  }
  if (typeof r.url !== 'string' || r.url.length === 0) return null
  const source = r.source === 'shell' ? 'shell' : r.source === 'existing' ? 'existing' : null
  if (source === null) return null
  return {
    port: r.port,
    url: r.url,
    source,
    pid: typeof r.pid === 'number' && Number.isInteger(r.pid) && r.pid > 0 ? r.pid : undefined,
    startedAt:
      typeof r.startedAt === 'number' && Number.isFinite(r.startedAt) ? r.startedAt : undefined,
  }
}

/** 读取 service.json；缺失/损坏/解析失败 → null。 */
export async function readServiceInfo(path: string): Promise<ServiceInfoFile | null> {
  try {
    return parseServiceInfo(JSON.parse(await readFile(path, 'utf8')))
  } catch {
    return null
  }
}

/** 端口探活（127.0.0.1 短连接；超时/拒绝/失败 → false）。可注入以便测试。 */
export function probePort(port: number, timeoutMs = 500): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host: '127.0.0.1', port })
    let settled = false
    const done = (ok: boolean): void => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(ok)
    }
    socket.setTimeout(timeoutMs)
    socket.once('connect', () => done(true))
    socket.once('error', () => done(false))
    socket.once('timeout', () => done(false))
  })
}

/** 服务状态：读文件 + 探活。文件缺失 → running=false；存活 → running=true。 */
export async function serviceStatus(
  path: string,
  probe: (port: number) => Promise<boolean> = probePort,
): Promise<ServiceStatus> {
  const info = await readServiceInfo(path)
  if (info === null) return { running: false }
  const running = await probe(info.port)
  return { running, url: info.url, port: info.port, source: info.source, pid: info.pid }
}
