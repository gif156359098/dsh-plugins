import { describe, expect, it } from 'vitest'
import { buildInstallCommands, createInstaller } from '../src/installer.js'

describe('buildInstallCommands', () => {
  it('排除官方 core bundle', () => {
    const cmds = buildInstallCommands(
      ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', '@gif156359098/dsh-at-file'],
      {},
    )
    expect(cmds).toEqual(['@gif156359098/dsh-at-file'])
  })
  it('git 源 spec 原样保留；file:/link:/workspace: 本地源跳过；无 deps 用裸包名', () => {
    const cmds = buildInstallCommands(
      [
        '@gif156359098/dsh-a',
        '@gif156359098/dsh-b',
        '@gif156359098/dsh-c',
        '@gif156359098/dsh-d',
        'dsh-chat-timeline',
      ],
      {
        '@gif156359098/dsh-a': 'github:gif156359098/dsh-plugins#release/dsh-a',
        '@gif156359098/dsh-b': 'file:F:/x/dsh-b-0.1.0.tgz',
        '@gif156359098/dsh-c': 'link:F:/workspace/dsh-plugins/dsh-c',
        '@gif156359098/dsh-d': 'workspace:*',
      },
    )
    expect(cmds).toEqual(['github:gif156359098/dsh-plugins#release/dsh-a', 'dsh-chat-timeline'])
  })
})

describe('createInstaller', () => {
  it('installAll 串行执行并汇总结果', async () => {
    const calls: string[][] = []
    const installer = createInstaller({
      run: async (cmd, args) => {
        calls.push([cmd, ...args])
        return { ok: !args[args.length - 1].includes('bad') }
      },
    })
    const r = await installer.installAll(['@gif156359098/dsh-good', '@gif156359098/dsh-bad'], {})
    expect(r.attempted).toEqual([
      { spec: '@gif156359098/dsh-good', ok: true },
      { spec: '@gif156359098/dsh-bad', ok: false, error: 'install failed' },
    ])
    expect(calls).toHaveLength(2)
    expect(calls[0]).toEqual(['dsh', 'plugin', '--profile', 'web', 'add', '@gif156359098/dsh-good'])
  })
  it('core bundle 直接跳过不执行', async () => {
    let ran = false
    const installer = createInstaller({
      run: async () => {
        ran = true
        return { ok: true }
      },
    })
    await installer.installAll(['@deepseek-ai/dsh-base'], {})
    expect(ran).toBe(false)
  })
  it('超时 → 失败结果', async () => {
    const installer = createInstaller({
      run: async () => ({ ok: false, error: 'timed out after 120000ms' }),
    })
    const r = await installer.installAll(['pkg-x'], {})
    expect(r.attempted[0]).toEqual({ spec: 'pkg-x', ok: false, error: 'timed out after 120000ms' })
  })
})
