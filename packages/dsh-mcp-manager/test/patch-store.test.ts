import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { load } from 'js-yaml'
import { afterEach, describe, expect, it } from 'vitest'
import { BLOCK_START, createPatchStore, removeEntryFromText } from '../src/patch-store.js'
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
/** 手写 insert 文件片段（区块外形态）。首行 `- id` 缩进 4 格，其字段与子行缩进 6/8 格。 */
function handwrittenInsert(children: string): string {
  const lines = children.split('\n')
  return (
    ['- insert:', ...lines.map((l, i) => (i === 0 ? `    ${l}` : `      ${l}`))].join('\n') + '\n'
  )
}
afterEach(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
  dirs = []
})

describe('createPatchStore：统一 entries 模型', () => {
  it('文件不存在 → fileOk 空快照', () => {
    const store = createPatchStore(join(tmpDir(), 'cordis.patch.yml'))
    const snap = store.read()
    expect(snap.fileOk).toBe(true)
    expect(snap.entries).toEqual([])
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
    expect(store.read().entries).toHaveLength(1)
    expect(store.read().entries[0].id).toBe('mcp-a')
  })
  it('区块外手写 insert 子项 → 合并进统一 entries 列表', () => {
    const file = join(tmpDir(), 'cordis.patch.yml')
    writeFileSync(
      file,
      handwrittenInsert(
        [
          '- id: mcp-handmade',
          "name: '@deepseek-ai/dsh-mcp-client'",
          'config:',
          '  serverName: handmade',
          '  transport: stdio',
          '  command: npx',
        ].join('\n'),
      ),
    )
    const snap = createPatchStore(file).read()
    expect(snap.entries).toHaveLength(1)
    expect(snap.entries[0].id).toBe('mcp-handmade')
  })
  it('区块外独立顶层条目（- id: x / name / config）→ 合并进统一 entries 列表', () => {
    const file = join(tmpDir(), 'cordis.patch.yml')
    writeFileSync(
      file,
      [
        '- id: mcp-standalone',
        "  name: '@deepseek-ai/dsh-mcp-client'",
        '  config:',
        '    serverName: standalone',
        '    transport: stdio',
        '    command: npx',
        '- id: ui-reference',
        '  disabled: true',
      ].join('\n') + '\n',
    )
    const snap = createPatchStore(file).read()
    expect(snap.entries).toHaveLength(1)
    expect(snap.entries[0].id).toBe('mcp-standalone')
    expect(snap.entries[0].disabled).toBe(false)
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
    expect(store.read().entries[0].disabled).toBe(true)
    const r = store.deleteEntry('mcp-a')
    expect(r.ok).toBe(true)
    content = readFileSync(file, 'utf8')
    expect(content).not.toContain('mcp-a')
    expect(store.read().entries).toEqual([])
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
  it('区块外 disabled 标记不依赖行序（insert 行在前、disabled 标记在后）', () => {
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
    expect(snap.entries).toHaveLength(1)
    expect(snap.entries[0].id).toBe('mcp-handmade')
    expect(snap.entries[0].disabled).toBe(true)
  })
  it('纯注释 / 空数组 / null / 空文件 → fileOk:true 且空列表', () => {
    for (const body of ['# only comment\n', '[]\n', 'null\n', '~\n', '']) {
      const file = join(tmpDir(), 'cordis.patch.yml')
      writeFileSync(file, body)
      const store = createPatchStore(file)
      const snap = store.read()
      expect(snap.fileOk).toBe(true)
      expect(snap.entries).toEqual([])
      // 空文件首写不创建备份
      if (body === '') expect(existsSync(file + '.dsh-mcp-manager.bak')).toBe(false)
    }
  })
  it('read 读失败（路径为目录）→ fileOk false + fileError，不崩溃', () => {
    const dir = tmpDir() // 一个已存在的目录路径
    const store = createPatchStore(dir) // 把目录当文件路径读
    const snap = store.read()
    expect(snap.fileOk).toBe(false)
    expect(snap.fileError).toBeTruthy()
    expect(snap.entries).toEqual([])
  })
})

describe('统一管理：编辑/删除区块外条目（物理移入区块，无重复）', () => {
  const handwritten = (): string =>
    [
      '# 手写区（原样保留）',
      '- insert:',
      '    - id: mcp-handmade',
      "      name: '@deepseek-ai/dsh-mcp-client'",
      '      config:',
      '        serverName: handmade',
      '        transport: stdio',
      '        command: npx',
      '    - id: mcp-other',
      '      name: "@some/other-plugin"',
      '- id: mcp-handmade',
      '  disabled: true',
    ].join('\n') + '\n'

  it('编辑区块外条目 → 原 insert 子项与 disabled 行被物理移除，条目移入区块（唯一副本）', () => {
    const file = join(tmpDir(), 'cordis.patch.yml')
    writeFileSync(file, handwritten())
    const store = createPatchStore(file)
    expect(store.read().entries).toHaveLength(1) // 合并列表
    const r = store.saveEntry(
      entry({ id: 'mcp-handmade', serverName: 'handmade-v2', disabled: false }),
      [],
    )
    expect(r.ok).toBe(true)
    const content = readFileSync(file, 'utf8')
    // 手写注释与非 MCP 子项保留
    expect(content).toContain('# 手写区（原样保留）')
    expect(content).toContain('mcp-other')
    // 原 insert 子项与 disabled 行已移除：区块外不再出现该 id
    const outside = content.slice(0, content.indexOf(BLOCK_START))
    expect(outside).not.toContain('mcp-handmade')
    expect(outside).not.toContain('disabled: true')
    // 区块内出现条目（新配置）
    expect(content).toContain('serverName: handmade-v2')
    // 读回：唯一一条，配置为新值
    const snap = store.read()
    expect(snap.entries).toHaveLength(1)
    expect(snap.entries[0].serverName).toBe('handmade-v2')
  })
  it('删除区块外条目 → 原 insert 子项与 disabled 行被物理移除，文件不再包含', () => {
    const file = join(tmpDir(), 'cordis.patch.yml')
    writeFileSync(file, handwritten())
    const store = createPatchStore(file)
    const r = store.deleteEntry('mcp-handmade')
    expect(r.ok).toBe(true)
    const content = readFileSync(file, 'utf8')
    expect(content).not.toContain('mcp-handmade')
    expect(content).not.toContain('disabled: true')
    expect(content).toContain('mcp-other') // 非 MCP 子项保留
    expect(store.read().entries).toEqual([])
  })
  it('删除不存在的条目 → ok:false + 条目不存在', () => {
    const file = join(tmpDir(), 'cordis.patch.yml')
    writeFileSync(file, handwritten())
    const store = createPatchStore(file)
    const r = store.deleteEntry('no-such-id')
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain('条目不存在')
  })
  it('禁用区块外条目（saveEntry disabled=true）→ 移入区块并禁用', () => {
    const file = join(tmpDir(), 'cordis.patch.yml')
    writeFileSync(file, handwritten())
    const store = createPatchStore(file)
    expect(
      store.saveEntry(entry({ id: 'mcp-handmade', serverName: 'handmade', disabled: true }), []).ok,
    ).toBe(true)
    const content = readFileSync(file, 'utf8')
    const outside = content.slice(0, content.indexOf(BLOCK_START))
    expect(outside).not.toContain('mcp-handmade')
    const snap = store.read()
    expect(snap.entries).toHaveLength(1)
    expect(snap.entries[0].disabled).toBe(true)
  })
  it('区块内条目 + 区块外其他条目并存 → entries 合并且互不干扰', () => {
    const file = join(tmpDir(), 'cordis.patch.yml')
    writeFileSync(file, handwritten())
    const store = createPatchStore(file)
    // 接管 mcp-handmade（编辑即接管）
    expect(store.saveEntry(entry({ id: 'mcp-handmade', serverName: 'handmade' }), []).ok).toBe(true)
    // 再新增一条
    expect(store.saveEntry(entry({ id: 'mcp-new', serverName: 'new' }), []).ok).toBe(true)
    const snap = store.read()
    expect(snap.entries.map((e) => e.id).sort()).toEqual(['mcp-handmade', 'mcp-new'])
    // 删除托管条目 mcp-new
    expect(store.deleteEntry('mcp-new').ok).toBe(true)
    expect(store.read().entries.map((e) => e.id)).toEqual(['mcp-handmade'])
  })
  it('旧版文件兼容：区块内 insert 子项 + 区块外原 insert 同 id + disabled 行 → entries 无重复', () => {
    const file = join(tmpDir(), 'cordis.patch.yml')
    // 旧版 adopt 产生的文件形态：区块内复制条目 + 区块外原 insert + disabled 压制行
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
        '',
        '# ── dsh-mcp-manager managed (start) ──',
        '- insert:',
        '    - id: mcp-handmade',
        "      name: '@deepseek-ai/dsh-mcp-client'",
        '      config:',
        '        serverName: handmade',
        '        transport: stdio',
        '        command: npx',
        '        args: [serve, --mcp]',
        '# ── dsh-mcp-manager managed (end) ──',
        '- id: mcp-handmade',
        '  disabled: true',
      ].join('\n') + '\n',
    )
    const store = createPatchStore(file)
    const snap = store.read()
    expect(snap.fileOk).toBe(true)
    expect(snap.entries).toHaveLength(1) // 区块内优先，无重复
    expect(snap.entries[0].args).toEqual(['serve', '--mcp'])
    // 保存任意条目 → 区块外同 id 残留被清理（自愈）
    expect(store.saveEntry(entry({ id: 'mcp-handmade', serverName: 'handmade' }), []).ok).toBe(true)
    const content = readFileSync(file, 'utf8')
    const outside = content.slice(0, content.indexOf(BLOCK_START))
    expect(outside).not.toContain('mcp-handmade')
  })
})

describe('removeEntryFromText（文本级物理移除）', () => {
  it('insert 子项删除（中间位置），其他子项与注释保留', () => {
    const src = [
      '# 头部注释',
      '- insert:',
      '    - id: mcp-a',
      "      name: '@deepseek-ai/dsh-mcp-client'",
      '      config:',
      '        serverName: a',
      '        transport: stdio',
      '        command: npx',
      '    # 子项间注释',
      '    - id: mcp-b',
      "      name: '@deepseek-ai/dsh-mcp-client'",
      '      config:',
      '        serverName: b',
      '        transport: stdio',
      '        command: npx',
      '- id: ui-reference',
      '  disabled: true',
    ].join('\n')
    const out = removeEntryFromText(src, 'mcp-a')
    expect(out).toContain('# 头部注释')
    expect(out).not.toContain('mcp-a')
    expect(out).toContain('mcp-b')
    expect(out).toContain('ui-reference')
    // 删除后仍是合法 YAML（无重复 id）
    const rows = load(out) as Array<Record<string, unknown>>
    expect(Array.isArray(rows)).toBe(true)
  })
  it('insert 变空 → 整个顶层 insert 行删除', () => {
    const src = [
      '# 注释',
      '- insert:',
      '    - id: mcp-a',
      "      name: '@deepseek-ai/dsh-mcp-client'",
      '      config:',
      '        serverName: a',
      '',
      '- id: ui-reference',
      '  disabled: true',
    ].join('\n')
    const out = removeEntryFromText(src, 'mcp-a')
    expect(out).not.toContain('insert')
    expect(out).not.toContain('mcp-a')
    expect(out).toContain('ui-reference')
    expect(out).toContain('# 注释')
  })
  it('独立条目块删除（含多行 config）', () => {
    const src = [
      '- id: mcp-standalone',
      "  name: '@deepseek-ai/dsh-mcp-client'",
      '  config:',
      '    serverName: standalone',
      '    transport: stdio',
      '    command: npx',
      '    args:',
      '      - a',
      '      - b',
      '- id: other',
      '  name: "@some/other-plugin"',
    ].join('\n')
    const out = removeEntryFromText(src, 'mcp-standalone')
    expect(out).not.toContain('mcp-standalone')
    expect(out).toContain('other')
    expect(load(out)).toHaveLength(1)
  })
  it('disabled 标记行删除', () => {
    const src = [
      '- insert:',
      '    - id: mcp-a',
      "      name: '@deepseek-ai/dsh-mcp-client'",
      '- id: mcp-a',
      '  disabled: true',
    ].join('\n')
    const out = removeEntryFromText(src, 'mcp-a')
    expect(out).not.toContain('mcp-a')
    expect(out).not.toContain('disabled')
    // insert 子项删空后整个顶层 insert 块随之删除（removeEntryFromText 设计语义）
    expect(out.trim()).toBe('')
  })
  it('id 带引号也能匹配', () => {
    const src = [
      '- insert:',
      '    - id: "mcp-a"',
      "      name: '@deepseek-ai/dsh-mcp-client'",
    ].join('\n')
    const out = removeEntryFromText(src, 'mcp-a')
    expect(out).not.toContain('mcp-a')
  })
  it('不匹配的 id → 内容不变', () => {
    const src = ['- insert:', '    - id: mcp-a', "      name: '@deepseek-ai/dsh-mcp-client'"].join(
      '\n',
    )
    expect(removeEntryFromText(src, 'mcp-zzz')).toBe(src)
  })
  it('空行收敛：删除块后连续空行压为至多 1 个', () => {
    const src = [
      '- insert:',
      '    - id: mcp-a',
      "      name: '@deepseek-ai/dsh-mcp-client'",
      '',
      '',
      '- id: ui-reference',
      '  disabled: true',
    ].join('\n')
    const out = removeEntryFromText(src, 'mcp-a')
    expect(out).toBe('- id: ui-reference\n  disabled: true')
  })
})

describe('防回归：接管/保存后文件可被 dsh loader 正常加载（无重复 loader entry id）', () => {
  // 复刻 dsh-app-boot applyEntryPatches（lib/index.js:57-106）：无 id 的 insert
  // patch 把子项提升进顶层 data；`- id: x + disabled` 只修改已有条目。
  const applyEntryPatches = (
    data: unknown[],
    patches: unknown[],
  ): { composed: unknown[]; warnings: string[] } => {
    const composed = structuredClone(data) as Record<string, unknown>[]
    const entryMap = new Map<string, Record<string, unknown>>()
    const buildMap = (entries: unknown[]): void => {
      for (const entry of entries) {
        const e = entry as Record<string, unknown>
        if (e.id) entryMap.set(String(e.id), e)
        if (e.group && Array.isArray(e.config)) buildMap(e.config as unknown[])
      }
    }
    buildMap(composed)
    const warnings: string[] = []
    for (const patch of patches) {
      const p = patch as Record<string, unknown>
      const { id, insert, name, ...overrides } = p
      if (insert) {
        if (id) {
          const target = entryMap.get(String(id))
          if (!target) {
            warnings.push(`patch insert: entry ${String(id)} not found`)
            continue
          }
          if (!target.group) {
            warnings.push(`patch insert: entry ${String(id)} is not a group`)
            continue
          }
          if (!Array.isArray(target.config)) target.config = []
          ;(target.config as unknown[]).push(...(insert as unknown[]))
        } else composed.push(...(insert as Record<string, unknown>[]))
        buildMap(insert as unknown[])
        continue
      }
      if (!id) {
        warnings.push('patch: id is required for non-insert patches')
        continue
      }
      const target = entryMap.get(String(id))
      if (!target) {
        warnings.push(`patch: entry ${String(id)} not found`)
        continue
      }
      if (name && name !== target.name) {
        warnings.push(`patch: name mismatch for ${String(id)}, skipping`)
        continue
      }
      for (const [key, value] of Object.entries(overrides)) {
        if (key === 'id') continue
        target[key] = value
      }
    }
    return { composed, warnings }
  }
  // 复刻 cordis-plugin-loader EntryGroup.update 的 id 去重检查（lib/index.js:78-83）
  const assertNoDuplicate = (config: unknown[]): void => {
    const seen = new Set<string>()
    for (const options of config) {
      const o = options as Record<string, unknown>
      const id = String(o.id ?? Math.random().toString(16).slice(2, 10))
      if (seen.has(id)) throw new TypeError(`duplicate loader entry id: ${id}`)
      seen.add(id)
    }
  }
  const simulateBoot = (patchFile: string): { composed: unknown[]; warnings: string[] } => {
    const content = readFileSync(patchFile, 'utf8')
    // 空文件（js-yaml load 返回 undefined/null）视为空 patch 列表
    const patches = (load(content) ?? []) as unknown[]
    const { composed, warnings } = applyEntryPatches([], patches)
    // 0.1.2-alpha.2 起 loader 语义：未标记 disabled 的条目不写入该字段（undefined
    // 即默认启用；仅显式 `- id: x + disabled` patch 行才写入）——与下方
    // "insert 子项无 disabled 标记时 loader 不设置该字段"断言一致，
    // 不再做 false 兜底填充（旧 rc.2 时代的兜底与此断言矛盾，见 4904f68 适配）。
    assertNoDuplicate(composed)
    return { composed, warnings }
  }

  it('编辑手写条目 + 新增 + 禁用：全程无重复、无 patch 警告、配置生效', () => {
    // 用户原始文件：区块外一个 insert 含 mcp-handmade（+ 一个非 MCP 条目）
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
        '    - id: other-plugin',
        '      name: "@some/other-plugin"',
      ].join('\n') + '\n',
    )
    const store = createPatchStore(file)
    // 编辑（接管）手写条目 + 新增 + 禁用新增条目
    expect(store.saveEntry(entry({ id: 'mcp-handmade', serverName: 'handmade-v2' }), []).ok).toBe(
      true,
    )
    expect(store.saveEntry(entry({ id: 'mcp-new', serverName: 'new' }), []).ok).toBe(true)
    expect(
      store.saveEntry(entry({ id: 'mcp-new', serverName: 'new', disabled: true }), []).ok,
    ).toBe(true)
    const { composed, warnings } = simulateBoot(file)
    expect(warnings).toEqual([])
    const byId = new Map((composed as Record<string, unknown>[]).map((e) => [String(e.id), e]))
    // 编辑生效：配置为托管新值；新增条目已注册且禁用
    expect(byId.get('mcp-handmade')?.config).toMatchObject({ serverName: 'handmade-v2' })
    // insert 子项无 disabled 标记时 loader 不设置该字段（undefined），仅显式 patch 行才写入
    expect(byId.get('mcp-handmade')?.disabled).toBeUndefined()
    expect(byId.get('mcp-new')?.config).toMatchObject({ serverName: 'new' })
    expect(byId.get('mcp-new')?.disabled).toBe(true)
    // 非 MCP 条目不受影响
    expect(byId.get('other-plugin')).toBeTruthy()
  })
  it('删除手写条目后：文件无残留、loader 正常加载', () => {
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
    expect(store.deleteEntry('mcp-handmade').ok).toBe(true)
    const { composed, warnings } = simulateBoot(file)
    expect(warnings).toEqual([])
    expect(composed).toHaveLength(0)
    expect(readFileSync(file, 'utf8').trim()).toBe('')
  })
})
