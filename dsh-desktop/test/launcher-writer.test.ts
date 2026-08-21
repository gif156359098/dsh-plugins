import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  buildCommand,
  buildLauncherSnapshot,
  buildLauncherSnapshotFrom,
  writeLauncherSnapshot,
  type LauncherInput,
  type LauncherSnapshot,
  type LauncherSnapshotSource,
} from '../src/launcher-writer'
import { ConfigStore, normalizeConfig, type DesktopConfig } from '../src/config-store'

function sample(): LauncherSnapshot {
  return {
    version: 1,
    server: {
      command: ['C:\\dsh\\dsh.exe', '--profile', 'web'],
      cwd: 'C:/Users/tester\\projects',
      env: { DSH_HOME: 'C:/Users/tester\\.dsh' },
      port: 3080,
      url: 'http://127.0.0.1:3080',
    },
    options: { autoStart: true, closeToTray: false },
  }
}

// brief Step 5 原样用例把 LauncherSnapshot（嵌套 server.*）传给 buildLauncherSnapshot，
// 与 Step 3 的扁平 LauncherInput 契约不符（运行期 input.command 为 undefined，且
// typecheck 会报类型错误）。此处按契约修正：输入用扁平 LauncherInput，断言映射结果。
function sampleInput(): LauncherInput {
  return {
    command: ['C:\\dsh\\dsh.exe', '--profile', 'web'],
    cwd: 'C:/Users/tester\\projects',
    env: { DSH_HOME: 'C:/Users/tester\\.dsh' },
    port: 3080,
    url: 'http://127.0.0.1:3080',
    options: { autoStart: true, closeToTray: false },
  }
}

describe('buildCommand', () => {
  it('node + dsh 入口 + 参数（rc.8：自动追加 --no-open 禁用默认浏览器）', () => {
    expect(
      buildCommand(
        ['C:\\node\\node.exe', 'C:\\dsh\\lib\\bin.js', '--profile', 'web'],
        'C:\\node\\node.exe',
      ),
    ).toEqual(['C:\\node\\node.exe', 'C:\\dsh\\lib\\bin.js', '--profile', 'web', '--no-open'])
  })
  it('execPath 兜底 argv[0]', () => {
    expect(
      buildCommand(['/usr/bin/node', '/dsh/bin.js', '--profile', 'web'], '/usr/bin/node'),
    ).toEqual(['/usr/bin/node', '/dsh/bin.js', '--profile', 'web', '--no-open'])
  })
  it('已含 --no-open 时不重复追加', () => {
    expect(
      buildCommand(
        ['C:\\node\\node.exe', 'C:\\dsh\\lib\\bin.js', 'web', '--no-open'],
        'C:\\node\\node.exe',
      ),
    ).toEqual(['C:\\node\\node.exe', 'C:\\dsh\\lib\\bin.js', 'web', '--no-open'])
  })
  it('存在 -- 分隔符时插入其前（分隔符后为 app 位置参数，web flag family 解析不到）', () => {
    expect(
      buildCommand(
        ['C:\\node\\node.exe', 'C:\\dsh\\lib\\bin.js', 'web', '--', '--resume', 'abc'],
        'C:\\node\\node.exe',
      ),
    ).toEqual([
      'C:\\node\\node.exe',
      'C:\\dsh\\lib\\bin.js',
      'web',
      '--no-open',
      '--',
      '--resume',
      'abc',
    ])
  })
})

describe('buildLauncherSnapshot', () => {
  it('扁平输入映射为嵌套快照（深拷贝，防外部突变）', () => {
    const input = sampleInput()
    const s = buildLauncherSnapshot(input)
    expect(s).toEqual({
      version: 1,
      server: {
        command: input.command,
        cwd: input.cwd,
        env: input.env,
        port: input.port,
        url: input.url,
      },
      options: input.options,
    })
    s.server.command.push('x')
    expect(input.command).toHaveLength(3)
  })
})

describe('buildLauncherSnapshotFrom', () => {
  const base: LauncherSnapshotSource = {
    options: { autoStart: true, closeToTray: false },
    webPort: 0,
    envPort: undefined,
    envUrl: undefined,
    argv: ['C:\\node\\node.exe', 'C:\\dsh\\lib\\bin.js', '--profile', 'web'],
    execPath: 'C:\\node\\node.exe',
    cwd: 'C:/Users/tester\\projects',
    home: 'C:/Users/tester\\.dsh',
  }

  it('webPort → 完整快照（command/env/cwd/options/port/url）', () => {
    const s = buildLauncherSnapshotFrom({ ...base, webPort: 3080 })!
    expect(s).toEqual({
      version: 1,
      server: {
        command: ['C:\\node\\node.exe', 'C:\\dsh\\lib\\bin.js', '--profile', 'web', '--no-open'],
        cwd: 'C:/Users/tester\\projects',
        env: { DSH_HOME: 'C:/Users/tester\\.dsh' },
        port: 3080,
        url: 'http://127.0.0.1:3080',
      },
      options: { autoStart: true, closeToTray: false },
    })
  })

  it('webPort 未就绪时回退 DSH_WEB_PORT', () => {
    const s = buildLauncherSnapshotFrom({ ...base, envPort: '5173' })!
    expect(s.server.port).toBe(5173)
    expect(s.server.url).toBe('http://127.0.0.1:5173')
  })

  it('端口钳制 u16：越界/非数视为无端口（DSH_WEB_PORT=99999 → 不写）', () => {
    expect(buildLauncherSnapshotFrom({ ...base, envPort: '99999' })).toBeNull()
    expect(buildLauncherSnapshotFrom({ ...base, webPort: 70000 })).toBeNull()
    expect(buildLauncherSnapshotFrom({ ...base, envPort: 'abc' })).toBeNull()
    expect(buildLauncherSnapshotFrom({ ...base, envPort: '0' })).toBeNull()
    expect(buildLauncherSnapshotFrom({ ...base, envPort: '-1' })).toBeNull()
  })

  it('端口缺失时回退 DSH_WEB_URL', () => {
    const s = buildLauncherSnapshotFrom({ ...base, envUrl: 'http://127.0.0.1:3080' })!
    expect(s.server.port).toBe(3080)
    expect(s.server.url).toBe('http://127.0.0.1:3080')
  })

  it('完全无端口/URL → null（壳错误态兜底，不写文件）', () => {
    expect(buildLauncherSnapshotFrom(base)).toBeNull()
  })

  it('options 变化 → 快照 options 变化（setConfig 重写生效的构造层依据）', () => {
    const a = buildLauncherSnapshotFrom({ ...base, webPort: 3080 })!
    const b = buildLauncherSnapshotFrom({
      ...base,
      webPort: 3080,
      options: { autoStart: false, closeToTray: true },
    })!
    expect(a.options).toEqual({ autoStart: true, closeToTray: false })
    expect(b.options).toEqual({ autoStart: false, closeToTray: true })
    expect(b.server.port).toBe(3080) // 其余字段不受 options 影响
  })
})

// review Finding：setConfig 只存 config.json、launcher.json 只在 apply 写一次——
// 配置 PUT 后必须重写 launcher.json（通过 ConfigStore 真实写 config.json 再调
// 共享构造函数，验证 options 变化在落盘内容中生效）
describe('launcher.json 配置变更后重写', () => {
  let dir: string
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'dsh-desktop-lc-'))
  })
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  function sourceOf(cfg: DesktopConfig): LauncherSnapshotSource {
    return {
      options: { autoStart: cfg.server.autoStart, closeToTray: cfg.server.closeToTray },
      webPort: 3080,
      argv: ['C:\\node\\node.exe', 'C:\\dsh\\lib\\bin.js', '--profile', 'web'],
      execPath: 'C:\\node\\node.exe',
      cwd: 'C:/Users/tester',
      home: 'C:/Users/tester\\.dsh',
    }
  }

  it('ConfigStore 写 config.json → 快照 → launcher.json；配置变更后重写生效，无变化时幂等跳过', async () => {
    const store = new ConfigStore(join(dir, 'config.json'))
    const cfgA = normalizeConfig({ server: { autoStart: true } }) // closeToTray 默认落为 true
    expect(await store.save(cfgA)).toBe(true)

    const p = join(dir, 'launcher.json')
    const writeFromStore = async () =>
      writeLauncherSnapshot(buildLauncherSnapshotFrom(sourceOf(await store.load()))!, p)

    // 首次激活：写入
    expect(await writeFromStore()).toBe('written')
    let parsed = JSON.parse(await readFile(p, 'utf8'))
    expect(parsed.options).toEqual({ autoStart: true, closeToTray: true })

    // 配置变更（closeToTray=true → false）→ 重写，壳下次启动读到新值
    const cfgB = normalizeConfig({ ...cfgA, server: { ...cfgA.server, closeToTray: false } })
    expect(await store.save(cfgB)).toBe(true)
    expect(await writeFromStore()).toBe('written')
    parsed = JSON.parse(await readFile(p, 'utf8'))
    expect(parsed.options).toEqual({ autoStart: true, closeToTray: false })
    expect(parsed.server.port).toBe(3080)

    // 无变化 → skipped（幂等，不重复落盘）
    expect(await writeFromStore()).toBe('skipped')
  })
})

describe('writeLauncherSnapshot', () => {
  let dir: string
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'dsh-desktop-lc-'))
  })
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('首次写入 written；相同内容 skipped；变更后 written', async () => {
    const p = join(dir, 'launcher.json')
    const s = sample()
    expect(await writeLauncherSnapshot(s, p)).toBe('written')
    expect(await writeLauncherSnapshot(s, p)).toBe('skipped')
    const t = await stat(p)
    const s2 = { ...s, options: { ...s.options, closeToTray: true } }
    expect(await writeLauncherSnapshot(s2, p)).toBe('written')
    const after = await stat(p)
    expect(after.mtimeMs).toBeGreaterThan(t.mtimeMs)
    const parsed = JSON.parse(await readFile(p, 'utf8'))
    expect(parsed.options.closeToTray).toBe(true)
  })

  it('错误路径返回 error', async () => {
    // 错误路径用例（brief 注）：目标目录被一个同名文件占据 → mkdir 失败 → "error"
    const blocker = join(dir, 'blocker')
    await writeFile(blocker, '')
    expect(await writeLauncherSnapshot(sample(), join(blocker, 'launcher.json'))).toBe('error')
  })
})
