import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { BLOCK_START, createPatchStore } from '../src/patch-store.js'
import type { McpServerEntry } from '../src/model.js'

let dirs: string[] = []
function tmpDir() {
  const d = mkdtempSync(join(tmpdir(), 'mcp-store-'))
  dirs.push(d)
  return d
}
function entry(over: Partial<McpServerEntry>): McpServerEntry {
  return {
    id: 'mcp-a',
    serverName: 'a',
    transport: 'stdio',
    command: 'npx',
    args: [],
    env: {},
    cwd: '',
    toolCallTimeoutMs: 60000,
    failOnStartupError: false,
    reconnect: { enabled: true, initialDelayMs: 500, maxDelayMs: 30000, maxAttempts: 10 },
    disabled: false,
    ...over,
    headers: over.headers ?? {},
  }
}
afterEach(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
  dirs = []
})

describe('createPatchStore', () => {
  it('文件不存在 → fileOk 空快照', () => {
    const store = createPatchStore(join(tmpDir(), 'cordis.patch.yml'))
    const snap = store.read()
    expect(snap.fileOk).toBe(true)
    expect(snap.managed).toEqual([])
    expect(snap.external).toEqual([])
  })
  it('保存首个条目 → 创建文件（含区块标记），区块外手写内容逐字节保留', () => {
    const file = join(tmpDir(), 'cordis.patch.yml')
    writeFileSync(
      file,
      ['# 我的手写注释', '- id: ui-reference', '  disabled: true'].join('\n') + '\n',
    )
    const store = createPatchStore(file)
    const r = store.saveEntry(entry({}), [])
    expect(r.ok).toBe(true)
    const content = readFileSync(file, 'utf8')
    expect(content).toContain('# 我的手写注释')
    expect(content).toContain('- id: ui-reference')
    expect(content).toContain('# ── dsh-mcp-manager managed (start) ──')
    expect(content).toContain("name: '@deepseek-ai/dsh-mcp-client'")
    // 外部条目识别：手写的 mcp 条目不在区块内
    const snap = store.read()
    expect(snap.managed).toHaveLength(1)
    expect(snap.managed[0].id).toBe('mcp-a')
  })
  it('区块外的手写 mcp-client 条目 → external（只读来源）', () => {
    const file = join(tmpDir(), 'cordis.patch.yml')
    writeFileSync(
      file,
      [
        '- insert:',
        '    - id: mcp-handmade',
        "      name: '@deepseek-ai/dsh-mcp-client'",
        '      config:',
        '        serverName: handmade',
        '        transport: stdio',
        '        command: npx',
      ].join('\n') + '\n',
    )
    const snap = createPatchStore(file).read()
    expect(snap.managed).toEqual([])
    expect(snap.external).toHaveLength(1)
    expect(snap.external[0].id).toBe('mcp-handmade')
  })
  it('坏文件 → fileOk false + fileError，保存被拒绝且不写盘', () => {
    const file = join(tmpDir(), 'cordis.patch.yml')
    writeFileSync(file, '::: not yaml [')
    const store = createPatchStore(file)
    const snap = store.read()
    expect(snap.fileOk).toBe(false)
    expect(snap.fileError).toBeTruthy()
    const r = store.saveEntry(entry({}), [])
    expect(r.ok).toBe(false)
    expect(readFileSync(file, 'utf8')).toBe('::: not yaml [') // 未覆盖
  })
  it('首次接管自动备份原文；后续保存不重复备份', () => {
    const file = join(tmpDir(), 'cordis.patch.yml')
    const original = '# only comment\n[]\n'
    writeFileSync(file, original)
    const store = createPatchStore(file)
    store.saveEntry(entry({}), [])
    const bak = file + '.dsh-mcp-manager.bak'
    expect(existsSync(bak)).toBe(true)
    expect(readFileSync(bak, 'utf8')).toBe(original)
    store.saveEntry(entry({ id: 'mcp-b', serverName: 'b' }), [])
    expect(readFileSync(bak, 'utf8')).toBe(original) // 仍是首次原文
  })
  it('disabled 条目写入独立 disabled 行，删除后消失', () => {
    const file = join(tmpDir(), 'cordis.patch.yml')
    const store = createPatchStore(file)
    store.saveEntry(entry({ disabled: true }), [])
    let content = readFileSync(file, 'utf8')
    expect(content).toContain('disabled: true')
    expect(store.read().managed[0].disabled).toBe(true)
    const r = store.deleteEntry('mcp-a')
    expect(r.ok).toBe(true)
    content = readFileSync(file, 'utf8')
    expect(content).not.toContain('mcp-a')
    expect(store.read().managed).toEqual([])
  })
  it('冲突保存被拒绝（id 或 serverName 与 conflictWith 重复）', () => {
    const file = join(tmpDir(), 'cordis.patch.yml')
    const store = createPatchStore(file)
    const existing = entry({ id: 'mcp-x', serverName: 'x' })
    store.saveEntry(existing, [])
    expect(store.saveEntry(entry({ id: 'mcp-x', serverName: 'other' }), [existing]).ok).toBe(false)
    expect(store.saveEntry(entry({ id: 'mcp-y', serverName: 'x' }), [existing]).ok).toBe(false)
    expect(store.saveEntry(entry({ id: 'mcp-y', serverName: 'y' }), [existing]).ok).toBe(true)
  })
  it('外部条目 disabled 标记不依赖行序（insert 行在前、disabled 标记在后）', () => {
    const file = join(tmpDir(), 'cordis.patch.yml')
    writeFileSync(
      file,
      [
        '- insert:',
        '    - id: mcp-handmade',
        "      name: '@deepseek-ai/dsh-mcp-client'",
        '      config:',
        '        serverName: handmade',
        '        transport: stdio',
        '        command: npx',
        '- id: mcp-handmade',
        '  disabled: true',
      ].join('\n') + '\n',
    )
    const snap = createPatchStore(file).read()
    expect(snap.external).toHaveLength(1)
    expect(snap.external[0].id).toBe('mcp-handmade')
    expect(snap.external[0].disabled).toBe(true)
  })
  it('纯注释文件 → fileOk:true 且空快照', () => {
    const file = join(tmpDir(), 'cordis.patch.yml')
    writeFileSync(file, '# only comment\n')
    const snap = createPatchStore(file).read()
    expect(snap.fileOk).toBe(true)
    expect(snap.managed).toEqual([])
    expect(snap.external).toEqual([])
  })
  it('空数组文件（[]）首写 → 整体替换为区块，read 仍 fileOk 且 managed 有条目', () => {
    const file = join(tmpDir(), 'cordis.patch.yml')
    writeFileSync(file, '[]\n')
    const store = createPatchStore(file)
    expect(store.saveEntry(entry({}), []).ok).toBe(true)
    const snap = store.read()
    expect(snap.fileOk).toBe(true)
    expect(snap.managed).toHaveLength(1)
    expect(snap.managed[0].id).toBe('mcp-a')
  })
  it('注释 + 空数组文件首写 → 同上（不再产出坏文件）', () => {
    const file = join(tmpDir(), 'cordis.patch.yml')
    writeFileSync(file, '# 注释\n[]\n')
    const store = createPatchStore(file)
    expect(store.saveEntry(entry({}), []).ok).toBe(true)
    const snap = store.read()
    expect(snap.fileOk).toBe(true)
    expect(snap.managed).toHaveLength(1)
    expect(snap.managed[0].id).toBe('mcp-a')
  })
  it('null / ~ 文件首写 → 同上', () => {
    for (const body of ['null\n', '~\n']) {
      const file = join(tmpDir(), 'cordis.patch.yml')
      writeFileSync(file, body)
      const store = createPatchStore(file)
      expect(store.saveEntry(entry({}), []).ok).toBe(true)
      const snap = store.read()
      expect(snap.fileOk).toBe(true)
      expect(snap.managed).toHaveLength(1)
      expect(snap.managed[0].id).toBe('mcp-a')
    }
  })
  it('空文件首次保存不创建备份', () => {
    const file = join(tmpDir(), 'cordis.patch.yml')
    writeFileSync(file, '')
    const store = createPatchStore(file)
    const r = store.saveEntry(entry({}), [])
    expect(r.ok).toBe(true)
    expect(existsSync(file + '.dsh-mcp-manager.bak')).toBe(false)
  })
  it('deleteEntry 不存在的条目 → ok:false + 条目不存在', () => {
    const file = join(tmpDir(), 'cordis.patch.yml')
    const store = createPatchStore(file)
    store.saveEntry(entry({}), [])
    const r = store.deleteEntry('no-such-id')
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain('条目不存在')
  })
  it('read 读失败（路径为目录）→ fileOk false + fileError，不崩溃', () => {
    const dir = tmpDir() // 一个已存在的目录路径
    const store = createPatchStore(dir) // 把目录当文件路径读
    const snap = store.read()
    expect(snap.fileOk).toBe(false)
    expect(snap.fileError).toBeTruthy()
    expect(snap.managed).toEqual([])
  })
  it('adoptEntry：外部条目进入托管区块，追加 disabled 行压制原 insert', () => {
    const file = join(tmpDir(), 'cordis.patch.yml')
    writeFileSync(
      file,
      [
        '# 手写区（原样保留）',
        '- insert:',
        '    - id: mcp-handmade',
        "      name: '@deepseek-ai/dsh-mcp-client'",
        '      config:',
        '        serverName: handmade',
        '        transport: stdio',
        '        command: npx',
      ].join('\n') + '\n',
    )
    const store = createPatchStore(file)
    const r = store.adoptEntry('mcp-handmade')
    expect(r.ok).toBe(true)
    const content = readFileSync(file, 'utf8')
    // 手写注释与原文保留
    expect(content).toContain('# 手写区（原样保留）')
    expect(content).toContain('- id: mcp-handmade')
    // 托管区块出现该条目（完整 config）
    expect(content).toContain('# ── dsh-mcp-manager managed (start) ──')
    expect(content).toContain('serverName: handmade')
    // 区块外追加 disabled 标记行（原 insert 被压制）
    expect(content).toContain('- id: mcp-handmade\n  disabled: true')
    // 读回：条目在 managed、external 消失
    const snap = store.read()
    expect(snap.managed).toHaveLength(1)
    expect(snap.managed[0].id).toBe('mcp-handmade')
    expect(snap.managed[0].disabled).toBe(false)
    expect(snap.external).toEqual([])
  })
  it('adoptEntry：条目原本已禁用 → 不追加重复 disabled 行，托管保持禁用', () => {
    const file = join(tmpDir(), 'cordis.patch.yml')
    writeFileSync(
      file,
      [
        '- insert:',
        '    - id: mcp-handmade',
        "      name: '@deepseek-ai/dsh-mcp-client'",
        '      config:',
        '        serverName: handmade',
        '        transport: stdio',
        '        command: npx',
        '- id: mcp-handmade',
        '  disabled: true',
      ].join('\n') + '\n',
    )
    const store = createPatchStore(file)
    expect(store.adoptEntry('mcp-handmade').ok).toBe(true)
    const content = readFileSync(file, 'utf8')
    // 区块之前（手写区）仅保留原有的 1 条 disabled 标记，未追加重复行
    // （区块内会因托管条目 disabled 渲染自己的标记行，不计入手写区断言）
    const before = content.slice(0, content.indexOf(BLOCK_START))
    expect(before.match(/disabled: true/g)).toHaveLength(1)
    const snap = store.read()
    expect(snap.managed).toHaveLength(1)
    expect(snap.managed[0].disabled).toBe(true)
    expect(snap.external).toEqual([])
  })
  it('adoptEntry：serverName 与托管冲突 → 拒绝且文件不变', () => {
    const file = join(tmpDir(), 'cordis.patch.yml')
    writeFileSync(
      file,
      [
        '- insert:',
        '    - id: mcp-handmade',
        "      name: '@deepseek-ai/dsh-mcp-client'",
        '      config:',
        '        serverName: handmade',
        '        transport: stdio',
        '        command: npx',
      ].join('\n') + '\n',
    )
    const store = createPatchStore(file)
    store.saveEntry(entry({ id: 'mcp-owned', serverName: 'handmade' }), [])
    const before = readFileSync(file, 'utf8')
    const r = store.adoptEntry('mcp-handmade')
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain('serverName 已存在')
    expect(readFileSync(file, 'utf8')).toBe(before)
  })
  it('adoptEntry：id 不在外部列表 → ok:false', () => {
    const file = join(tmpDir(), 'cordis.patch.yml')
    writeFileSync(file, '# only comment\n')
    const store = createPatchStore(file)
    const r = store.adoptEntry('no-such-id')
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain('外部条目不存在')
  })
  it('adoptEntry 后 deleteEntry → 原外部条目回到外部列表（带禁用标记）', () => {
    const file = join(tmpDir(), 'cordis.patch.yml')
    writeFileSync(
      file,
      [
        '- insert:',
        '    - id: mcp-handmade',
        "      name: '@deepseek-ai/dsh-mcp-client'",
        '      config:',
        '        serverName: handmade',
        '        transport: stdio',
        '        command: npx',
      ].join('\n') + '\n',
    )
    const store = createPatchStore(file)
    expect(store.adoptEntry('mcp-handmade').ok).toBe(true)
    expect(store.deleteEntry('mcp-handmade').ok).toBe(true)
    const snap = store.read()
    expect(snap.managed).toEqual([])
    expect(snap.external).toHaveLength(1)
    expect(snap.external[0].id).toBe('mcp-handmade')
    expect(snap.external[0].disabled).toBe(true) // 残留 disabled 行压制原 insert
  })
})
