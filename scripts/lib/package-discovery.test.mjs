// Usage: node scripts/lib/package-discovery.test.mjs
// 验证 package-discovery.mjs（pack-local / install-local / publish-git 共用的包发现）：
//   1. isRetired —— dsh.retired 的 truthy 判定（true / 对象 / false / 缺省）；
//   2. retiredReason —— 对象形态的 reason 提取；
//   3. discoverPackages —— 只发现声明 dsh.bundle.patch 的目录，retired 标记正确、按名排序，
//      跳过无 package.json / 非包目录；
//   4. logRetiredSkip —— 输出含包名与 reason。
// 全部在临时目录中进行。

import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isRetired, retiredReason, discoverPackages, logRetiredSkip } from './package-discovery.mjs'

let failures = 0
const check = (name, ok, detail) => {
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' — ' + detail : ''))
  if (!ok) failures += 1
}

const dir = mkdtempSync(join(tmpdir(), 'pkg-discovery-test-'))
try {
  // ---- isRetired / retiredReason -----------------------------------------
  check('isRetired: 缺省 false', isRetired({}) === false, '')
  check('isRetired: undefined false', isRetired({ dsh: { retired: undefined } }) === false, '')
  check('isRetired: false 非退役', isRetired({ dsh: { retired: false } }) === false, '')
  check('isRetired: null 非退役', isRetired({ dsh: { retired: null } }) === false, '')
  check('isRetired: true 退役', isRetired({ dsh: { retired: true } }) === true, '')
  check(
    'isRetired: 对象退役',
    isRetired({ dsh: { retired: { since: '0.1.2-alpha.2', reason: 'x' } } }) === true,
    '',
  )
  check(
    'retiredReason: 对象带 reason',
    retiredReason({ dsh: { retired: { reason: '官方已覆盖' } } }) === '官方已覆盖',
    '',
  )
  check('retiredReason: true 无 reason', retiredReason({ dsh: { retired: true } }) === undefined, '')
  check('retiredReason: 非对象无 reason', retiredReason({}) === undefined, '')

  // ---- discoverPackages ----------------------------------------------------
  const repo = join(dir, 'repo')
  const mk = (rel) => {
    mkdirSync(join(repo, rel), { recursive: true })
    return join(repo, rel)
  }
  const pkg = (name, extra = {}) =>
    JSON.stringify({
      name: '@gif156359098/' + name,
      version: '0.1.0',
      dsh: { bundle: { patch: './cordis.patch.yml' }, ...extra },
    })
  writeFileSync(join(mk('packages/dsh-a'), 'package.json'), pkg('dsh-a'))
  writeFileSync(
    join(mk('packages/dsh-b'), 'package.json'),
    pkg('dsh-b', { retired: { since: '0.1.2-alpha.2', reason: '被官方覆盖' } }),
  )
  writeFileSync(join(mk('packages/dsh-c'), 'package.json'), pkg('dsh-c', { retired: true }))
  // 声明 dsh.bundle 但无 retired：正常包
  writeFileSync(join(mk('packages/dsh-d'), 'package.json'), pkg('dsh-d'))
  // 非包目录：无 package.json / 无 dsh.bundle / 空目录
  mk('packages/not-a-pkg')
  writeFileSync(join(mk('packages/no-bundle'), 'package.json'), JSON.stringify({ name: 'x' }))
  mk('packages/node_modules')

  const found = discoverPackages(repo)
  check(
    'discoverPackages: 只发现 dsh.bundle 包且按名排序',
    found.map((p) => p.name).join(',') === 'dsh-a,dsh-b,dsh-c,dsh-d',
    found.map((p) => p.name).join(','),
  )
  check(
    'discoverPackages: retired 标记正确',
    found.find((p) => p.name === 'dsh-b')?.retired === true &&
      found.find((p) => p.name === 'dsh-c')?.retired === true &&
      found.find((p) => p.name === 'dsh-a')?.retired === false,
    '',
  )
  check(
    'discoverPackages: 目录为绝对路径且指向包目录',
    found[0].dir === join(repo, 'packages', 'dsh-a'),
    found[0]?.dir,
  )

  // ---- logRetiredSkip（捕获 console.log 验证输出含 reason） -----------------
  const logs = []
  const origLog = console.log
  console.log = (msg) => logs.push(String(msg))
  try {
    logRetiredSkip(found.find((p) => p.name === 'dsh-b'), '测试: 跳过')
  } finally {
    console.log = origLog
  }
  const line = logs.join(' | ')
  check(
    'logRetiredSkip: 输出含包名与 reason',
    line.includes('dsh-b') && line.includes('被官方覆盖'),
    line,
  )
} finally {
  rmSync(dir, { recursive: true, force: true })
}

console.log(failures === 0 ? '\n全部通过' : `\n${failures} 个失败`)
process.exit(failures === 0 ? 0 : 1)
