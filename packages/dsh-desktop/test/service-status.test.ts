// service-status 单测：service.json 解析（字段校验）+ 读取 + 探活（注入探针）
// + 真实端口探测（node:net 临时服务器）。
import { describe, it, expect, afterAll } from 'vitest'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeFile, mkdtemp, rm } from 'node:fs/promises'
import { parseServiceInfo, readServiceInfo, serviceStatus, probePort } from '../src/service-status'

describe('parseServiceInfo', () => {
  it('合法字段解析成功', () => {
    const info = parseServiceInfo({
      port: 43987,
      url: 'http://127.0.0.1:43987',
      source: 'shell',
      pid: 12345,
      startedAt: 1700000000,
    })
    expect(info).toEqual({
      port: 43987,
      url: 'http://127.0.0.1:43987',
      source: 'shell',
      pid: 12345,
      startedAt: 1700000000,
    })
  })

  it('source=existing 与缺省 pid/startedAt 解析成功', () => {
    const info = parseServiceInfo({ port: 3080, url: 'http://127.0.0.1:3080', source: 'existing' })
    expect(info?.source).toBe('existing')
    expect(info?.pid).toBeUndefined()
    expect(info?.startedAt).toBeUndefined()
  })

  it('非对象/null 返回 null', () => {
    expect(parseServiceInfo(null)).toBeNull()
    expect(parseServiceInfo('x')).toBeNull()
    expect(parseServiceInfo(42)).toBeNull()
  })

  it('port 非法（非整数/越界/缺失）返回 null', () => {
    expect(parseServiceInfo({ url: 'http://x', source: 'shell' })).toBeNull()
    expect(parseServiceInfo({ port: 0, url: 'http://x', source: 'shell' })).toBeNull()
    expect(parseServiceInfo({ port: 99999, url: 'http://x', source: 'shell' })).toBeNull()
    expect(parseServiceInfo({ port: 1.5, url: 'http://x', source: 'shell' })).toBeNull()
  })

  it('url 缺失/空与 source 非法返回 null', () => {
    expect(parseServiceInfo({ port: 3080, source: 'shell' })).toBeNull()
    expect(parseServiceInfo({ port: 3080, url: '', source: 'shell' })).toBeNull()
    expect(parseServiceInfo({ port: 3080, url: 'http://x', source: 'other' })).toBeNull()
  })
})

describe('readServiceInfo / serviceStatus', () => {
  let dir: string

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('文件缺失 → null / running:false', async () => {
    dir = await mkdtemp(join(tmpdir(), 'dsh-desktop-svc-'))
    const path = join(dir, 'service.json')
    expect(await readServiceInfo(path)).toBeNull()
    expect(await serviceStatus(path, async () => true)).toEqual({ running: false })
  })

  it('损坏 JSON → null（按未启动处理）', async () => {
    const path = join(dir, 'corrupt.json')
    await writeFile(path, '{not json', 'utf8')
    expect(await readServiceInfo(path)).toBeNull()
    expect(await serviceStatus(path, async () => true)).toEqual({ running: false })
  })

  it('探活成功 → running:true 并透传地址/来源', async () => {
    const path = join(dir, 'alive.json')
    await writeFile(
      path,
      JSON.stringify({ port: 43987, url: 'http://127.0.0.1:43987', source: 'shell', pid: 7 }),
      'utf8',
    )
    expect(await serviceStatus(path, async () => true)).toEqual({
      running: true,
      url: 'http://127.0.0.1:43987',
      port: 43987,
      source: 'shell',
      pid: 7,
    })
  })

  it('探活失败 → running:false 但保留地址字段（taskkill 残留场景）', async () => {
    const path = join(dir, 'stale.json')
    await writeFile(
      path,
      JSON.stringify({ port: 43987, url: 'http://127.0.0.1:43987', source: 'shell' }),
      'utf8',
    )
    expect(await serviceStatus(path, async () => false)).toEqual({
      running: false,
      url: 'http://127.0.0.1:43987',
      port: 43987,
      source: 'shell',
    })
  })
})

describe('probePort', () => {
  let server: Server
  let port: number

  it('真实监听端口探测成功', async () => {
    server = createServer((_req, res) => res.end('ok'))
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    port = (server.address() as { port: number }).port
    expect(await probePort(port, 500)).toBe(true)
  })

  it('未监听端口探测失败（返回 false 而非挂起）', async () => {
    expect(await probePort(port + 1, 300)).toBe(false)
  })

  afterAll(async () => {
    await new Promise<void>((r) => server?.close(() => r()))
  })
})
