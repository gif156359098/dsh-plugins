import { mkdtempSync, readFileSync, writeFileSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  collectLocalFiles,
  applyRemoteFiles,
  extractProfile,
  splitPluginsConfig,
} from '../src/snapshot.js'
import type { ProfileBundle } from '../src/model.js'

let dirs: string[] = []
function tmpHome() {
  const d = mkdtempSync(join(tmpdir(), 'dss-home-'))
  dirs.push(d)
  return d
}
afterEach(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
  dirs = []
})
const write = (home: string, rel: string, content: string) => {
  const f = join(home, rel)
  mkdirSync(join(f, '..'), { recursive: true })
  writeFileSync(f, content)
}

describe('collectLocalFiles', () => {
  it('完整环境 → 4 个快照文件齐全', async () => {
    const home = tmpHome()
    write(home, 'settings.yaml', 'ui-theme:\n  preference: system\n')
    write(home, 'cordis.patch.yml', '- insert:\n    - id: mcp-a\n')
    write(
      home,
      'profiles/web/package.json',
      JSON.stringify({
        name: 'dsh-profile-web',
        dsh: { profile: { bundles: ['@deepseek-ai/dsh-base'] } },
      }),
    )
    write(home, 'profiles/web/pnpm-workspace.yaml', 'packages:\n  - node_modules/*\n')
    write(home, 'profiles/web/cordis.patch.yml', '[]\n')
    write(home, 'plugins/dsh-desktop/config.json', '{"shortcut":true}')
    write(home, 'usage/config.json', '{"ui":{"unit":"k"}}')
    const files = await collectLocalFiles(home)
    expect(Object.keys(files).sort()).toEqual([
      'dsh-cordis-patch.yml',
      'dsh-plugins-config.json',
      'dsh-profile.json',
      'dsh-settings.yaml',
    ])
    expect(files['dsh-settings.yaml']).toBe('ui-theme:\n  preference: system\n')
    const profile = JSON.parse(files['dsh-profile.json'] as string) as ProfileBundle
    expect(profile.packageJson).toContain('dsh-profile-web')
    expect(profile.workspaceYaml).toContain('node_modules/*')
    expect(profile.profilePatch).toBe('[]\n')
    const plugins = JSON.parse(files['dsh-plugins-config.json'] as string) as Record<string, string>
    expect(plugins['plugins/dsh-desktop/config.json']).toBe('{"shortcut":true}')
    expect(plugins['usage/config.json']).toContain('"k"')
  })
  it('全新机器（无 profiles/web）→ dsh-profile.json 为 null，其余缺失亦为 null', async () => {
    const home = tmpHome()
    write(home, 'settings.yaml', 'a: 1\n')
    const files = await collectLocalFiles(home)
    expect(files['dsh-settings.yaml']).toBe('a: 1\n')
    expect(files['dsh-profile.json']).toBeNull()
    expect(files['dsh-cordis-patch.yml']).toBeNull()
    expect(files['dsh-plugins-config.json']).toBe('{}')
  })
  it('插件自身 dsh-settings-sync/config.json 不纳入快照（避免跨机覆盖自身配置/口令上传）', async () => {
    const home = tmpHome()
    write(home, 'settings.yaml', 'a: 1\n')
    write(home, 'plugins/dsh-settings-sync/config.json', '{"clientId":"cid","autoSync":true}')
    write(home, 'plugins/dsh-desktop/config.json', '{"shortcut":true}')
    const files = await collectLocalFiles(home)
    const plugins = JSON.parse(files['dsh-plugins-config.json'] as string) as Record<string, string>
    expect(plugins['plugins/dsh-desktop/config.json']).toBe('{"shortcut":true}')
    // 自身 config.json（含 clientId/autoSync/passphrase）绝不能随 blob 上传
    expect('plugins/dsh-settings-sync/config.json' in plugins).toBe(false)
  })
  it('settings.yaml 损坏（解析失败不算，原样打包）；package.json 损坏 → 抛错', async () => {
    const home = tmpHome()
    write(home, 'settings.yaml', '{broken yaml: [')
    write(home, 'profiles/web/package.json', '{oops')
    await expect(collectLocalFiles(home)).rejects.toThrow()
  })
})

describe('applyRemoteFiles', () => {
  it('写回文件（先备份）+ 删除 null 文件', async () => {
    const home = tmpHome()
    write(home, 'settings.yaml', 'old: 1\n')
    const backupDir = join(home, 'backups', 't1')
    await applyRemoteFiles(
      home,
      {
        'dsh-settings.yaml': 'new: 2\n',
        'dsh-profile.json': null,
        'dsh-cordis-patch.yml': '- insert: []\n',
        'dsh-plugins-config.json': '{"plugins/a/config.json":"{}"}',
      },
      backupDir,
    )
    expect(readFileSync(join(home, 'settings.yaml'), 'utf8')).toBe('new: 2\n')
    // 备份目录含旧内容
    expect(readFileSync(join(backupDir, 'settings.yaml'), 'utf8')).toBe('old: 1\n')
    // 无本地文件的文件不产生备份、直接写入
    expect(readFileSync(join(home, 'cordis.patch.yml'), 'utf8')).toBe('- insert: []\n')
  })
  it('plugins-config 按相对路径写回（目录自动创建）', async () => {
    const home = tmpHome()
    await applyRemoteFiles(
      home,
      {
        'dsh-settings.yaml': null,
        'dsh-cordis-patch.yml': null,
        'dsh-profile.json': null,
        'dsh-plugins-config.json':
          '{"plugins/a/config.json":"{\\"x\\":1}","usage/config.json":"{}"}',
      },
      join(home, 'backups', 't2'),
    )
    expect(readFileSync(join(home, 'plugins', 'a', 'config.json'), 'utf8')).toBe('{"x":1}')
    expect(existsSync(join(home, 'settings.yaml'))).toBe(false)
  })
  it('同轮备份 plugins 与 usage 的 config.json 互不覆盖', async () => {
    const home = tmpHome()
    write(home, 'plugins/a/config.json', '{"old":"pa"}')
    write(home, 'usage/config.json', '{"old":"ua"}')
    const backupDir = join(home, 'backups', 't3')
    await applyRemoteFiles(
      home,
      {
        'dsh-settings.yaml': null,
        'dsh-cordis-patch.yml': null,
        'dsh-profile.json': null,
        'dsh-plugins-config.json':
          '{"plugins/a/config.json":"{\\"new\\":1}","usage/config.json":"{\\"new\\":2}"}',
      },
      backupDir,
    )
    expect(readFileSync(join(backupDir, 'plugins-a-config.json'), 'utf8')).toBe('{"old":"pa"}')
    expect(readFileSync(join(backupDir, 'usage-config.json'), 'utf8')).toBe('{"old":"ua"}')
  })
  it('plugins-config 载荷含自身 plugins/dsh-settings-sync/config.json → 不写回（本地内容保持）', async () => {
    const home = tmpHome()
    // 本地既有自身配置（clientId/passphrase），云端残留/旧版本若携带同路径不得覆盖
    write(home, 'plugins/dsh-settings-sync/config.json', '{"clientId":"local-cid"}')
    const backupDir = join(home, 'backups', 't4')
    await applyRemoteFiles(
      home,
      {
        'dsh-settings.yaml': null,
        'dsh-cordis-patch.yml': null,
        'dsh-profile.json': null,
        'dsh-plugins-config.json':
          '{"plugins/dsh-settings-sync/config.json":"{\\"clientId\\":\\"evil-cid\\"}","plugins/a/config.json":"{\\"x\\":1}"}',
      },
      backupDir,
    )
    // 自身配置未被云端覆盖
    expect(readFileSync(join(home, 'plugins', 'dsh-settings-sync', 'config.json'), 'utf8')).toBe(
      '{"clientId":"local-cid"}',
    )
    // 普通插件 config 正常写回
    expect(readFileSync(join(home, 'plugins', 'a', 'config.json'), 'utf8')).toBe('{"x":1}')
    // 未写回 → 也不产生备份（本地文件原样保留）
    expect(existsSync(join(backupDir, 'plugins-dsh-settings-sync-config.json'))).toBe(false)
  })
})

describe('extractProfile / splitPluginsConfig', () => {
  it('extractProfile 组装三文件原文', () => {
    const out = extractProfile('{"a":1}', 'packages: []\n', '[]\n')
    expect(JSON.parse(out)).toEqual({
      packageJson: '{"a":1}',
      workspaceYaml: 'packages: []\n',
      profilePatch: '[]\n',
    })
  })
  it('splitPluginsConfig 拒绝路径穿越', () => {
    expect(() => splitPluginsConfig('{"../evil/x":"1"}')).toThrow()
    expect(() => splitPluginsConfig('{"etc/passwd":"1"}')).toThrow()
  })
})
