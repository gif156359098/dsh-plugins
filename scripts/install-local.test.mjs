// Usage: node scripts/install-local.test.mjs
// 验证 install-local.mjs 的兼容逻辑（纯函数，import 不会触发安装）：
//   1. resolvePnpmStoreDir —— 从 .modules.yaml 反推 store 根（dirname(v<major>)），
//      兼容 pnpm 10 的 JSON 格式与老版宽松 YAML；解析失败 / 文件缺失返回 undefined；
//   2. collectPackages —— packages/ 下包信息 -> tarball 文件名映射（与 pack-local 命名一致）；
//   3. profilePackageDir —— 顶层包目录定位（scoped / 非 scoped / 未知返回 null）；
//   4. ensureRootAddSetting —— profile pnpm-workspace.yaml 的 ignoreWorkspaceRootCheck
//      行级幂等（添加 / 更新 false / 已就绪不动 / 插在 overrides 之前）；
//   5. ensureStoreDirSetting —— storeDir 行级幂等（添加 / 已就绪不动 / 更新 /
//      插在 overrides 之前）；
//   6. stripTarballIntegrity —— 解除 file: tarball 条目的 integrity
//      （防 ERR_PNPM_TARBALL_INTEGRITY）；
//   7. alignShellIntegrity —— 按「壳包自己的 packages key」对齐壳包 sha512。
//      回归（2026-09-10 实测）：取「第一个含壳 tarball 的 resolution 行」会把
//      壳包 sha512 写到同样带该路径的其他条目（如 @deepseek-ai/cosmokit@1.8.3）
//      上，pnpm 随即报 ERR_PNPM_RESOLUTION_SHAPE_MISMATCH，整个 profile 无法安装。
// 全部在临时目录中进行。
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, existsSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  resolvePnpmStoreDir,
  collectPackages,
  profilePackageDir,
  ensureRootAddSetting,
  ensureStoreDirSetting,
  filterTargets,
  stripTarballIntegrity,
  alignShellIntegrity,
} from './install-local.mjs'

let failures = 0
const check = (name, ok, detail) => {
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' — ' + detail : ''))
  if (!ok) failures += 1
}

const dir = mkdtempSync(join(tmpdir(), 'install-local-test-'))
try {
  // ---- resolvePnpmStoreDir ----------------------------------------------
  const prof = join(dir, 'profile')
  mkdirSync(join(prof, 'node_modules'), { recursive: true })
  check('无 .modules.yaml 返回 undefined', resolvePnpmStoreDir(prof) === undefined, '')

  // pnpm 10 真实格式：JSON，key 带引号，值 JSON 转义（\\ = \）
  writeFileSync(
    join(prof, 'node_modules', '.modules.yaml'),
    JSON.stringify(
      {
        hoistPattern: ['*'],
        virtualStoreDir: join(prof, 'node_modules', '.pnpm').replace(/\\/g, '/'),
        storeDir: 'C:/Users/tester\\AppData\\Local\\pnpm\\store\\v10',
      },
      null,
      2,
    ),
  )
  const got = resolvePnpmStoreDir(prof)
  check(
    'pnpm 10 JSON 格式解析 store 根',
    got === 'C:/Users/tester/AppData/Local/pnpm/store',
    `got ${got}`,
  )

  // 老版宽松 YAML：storeDir: C:\pnpm\store\v10（\ 后跟普通字符不是转义，原样使用）
  writeFileSync(
    join(prof, 'node_modules', '.modules.yaml'),
    'hoistPattern: [*]\nstoreDir: C:\\pnpm\\store\\v10\n',
  )
  const gotYaml = resolvePnpmStoreDir(prof)
  check('老版宽松 YAML 解析 store 根', gotYaml === 'C:/pnpm/store', `got ${gotYaml}`)

  // 无 storeDir 字段 -> undefined
  writeFileSync(join(prof, 'node_modules', '.modules.yaml'), 'hoistPattern: [*]\n')
  check('无 storeDir 字段返回 undefined', resolvePnpmStoreDir(prof) === undefined, '')

  // ---- collectPackages / profilePackageDir ------------------------------
  const repo = join(dir, 'repo')
  const mk = (rel) => {
    mkdirSync(join(repo, rel), { recursive: true })
    return join(repo, rel)
  }
  writeFileSync(
    join(mk('packages/dsh-desktop'), 'package.json'),
    JSON.stringify({ name: '@gif156359098/dsh-desktop', version: '0.1.0' }),
  )
  writeFileSync(
    join(mk('packages/foo'), 'package.json'),
    JSON.stringify({ name: 'bar', version: '1.2.3' }),
  )
  mk('packages/empty') // 无 package.json，应跳过
  mk('packages/node_modules') // 应跳过
  const pkgByName = collectPackages(repo)
  check(
    'collectPackages: scoped 包映射',
    pkgByName.get('gif156359098-dsh-desktop-0.1.0.tgz')?.scope === '@gif156359098' &&
      pkgByName.get('gif156359098-dsh-desktop-0.1.0.tgz')?.name === 'dsh-desktop',
    '',
  )
  check(
    'collectPackages: 非 scoped 包映射',
    pkgByName.get('bar-1.2.3.tgz')?.scope === null &&
      pkgByName.get('bar-1.2.3.tgz')?.name === 'bar',
    '',
  )
  check(
    'collectPackages: 跳过无 package.json / node_modules',
    pkgByName.size === 2,
    `size ${pkgByName.size}`,
  )
  const profileDir = join(dir, 'profile2')
  check(
    'profilePackageDir: scoped',
    profilePackageDir(profileDir, 'gif156359098-dsh-desktop-0.1.0.tgz', pkgByName) ===
      join(profileDir, 'node_modules', '@gif156359098', 'dsh-desktop'),
    '',
  )
  check(
    'profilePackageDir: 非 scoped',
    profilePackageDir(profileDir, 'bar-1.2.3.tgz', pkgByName) ===
      join(profileDir, 'node_modules', 'bar'),
    '',
  )
  check(
    'profilePackageDir: 未知 tarball 返回 null',
    profilePackageDir(profileDir, 'unknown-0.0.0.tgz', pkgByName) === null,
    '',
  )

  // ---- filterTargets（退役 tarball 过滤） ----------------------------------
  const isShellTarball = (t) => t.startsWith('gif156359098-dsh-desktop-shell-')
  const retiredPrefixes = ['gif156359098-dsh-at-file-', 'gif156359098-dsh-turn-fold-']
  const tarballs = [
    'gif156359098-dsh-at-file-0.1.0.tgz',
    'gif156359098-dsh-turn-fold-0.1.1.tgz',
    'gif156359098-dsh-turn-status-0.1.0.tgz',
    'gif156359098-dsh-desktop-shell-win32-x64-0.1.0.tgz',
  ]

  const def = filterTargets(tarballs, [], { isShellTarball, retiredPrefixes })
  check(
    'filterTargets: 默认排除壳与退役包',
    def.targets.join(',') === 'gif156359098-dsh-turn-status-0.1.0.tgz' && def.warnings.length === 2,
    JSON.stringify(def),
  )
  check(
    'filterTargets: 默认模式退役提示点名 tarball',
    def.warnings.some((w) => w.includes('dsh-at-file-0.1.0.tgz')),
    def.warnings.join(' | '),
  )

  const exp = filterTargets(tarballs, ['at-file'], { isShellTarball, retiredPrefixes })
  check(
    'filterTargets: 显式指定退役包仍安装并警告',
    exp.targets.join(',') === 'gif156359098-dsh-at-file-0.1.0.tgz' &&
      exp.warnings.some((w) => w.includes('已退役')),
    JSON.stringify(exp),
  )

  const norm = filterTargets(tarballs, ['turn-status'], { isShellTarball, retiredPrefixes })
  check(
    'filterTargets: 显式指定普通包无警告',
    norm.targets.join(',') === 'gif156359098-dsh-turn-status-0.1.0.tgz' &&
      norm.warnings.length === 0,
    JSON.stringify(norm),
  )

  // 退役包版本变化（旧 tarball 残留）仍按前缀命中
  const old = filterTargets(['gif156359098-dsh-at-file-0.0.9.tgz', 'x.tgz'], [], {
    isShellTarball,
    retiredPrefixes,
  })
  check(
    'filterTargets: 退役前缀匹配任意版本',
    old.targets.join(',') === 'x.tgz' && old.warnings.length === 1,
    JSON.stringify(old),
  )

  // ---- stripTarballIntegrity / alignShellIntegrity -----------------------
  // 回归（2026-09-10 实测）：早期 alignShellIntegrity 取「第一个含壳 tarball 的
  // resolution 行」，一旦 lockfile 里另有条目（如 @deepseek-ai/cosmokit@1.8.3）
  // 也带着壳 tarball 路径，就会把壳包 sha512 写到那个错误条目上，pnpm 随即报
  // ERR_PNPM_RESOLUTION_SHAPE_MISMATCH。必须按「壳包自己的 packages key」定位。
  const stage = join(dir, 'stage')
  mkdirSync(stage, { recursive: true })
  const shellTarball = 'gif156359098-dsh-desktop-shell-win32-x64-0.1.0.tgz'
  writeFileSync(join(stage, shellTarball), 'fake-shell-tarball-bytes')
  const shellSha =
    'sha512-' +
    createHash('sha512')
      .update(readFileSync(join(stage, shellTarball)))
      .digest('base64')
  const shellPath = 'file:E:/repo/dist-tgz/' + shellTarball

  const lfDir = join(dir, 'prof-lockfile')
  mkdirSync(lfDir, { recursive: true })
  const lfPath = join(lfDir, 'pnpm-lock.yaml')
  writeFileSync(
    lfPath,
    [
      "lockfileVersion: '9.0'",
      '',
      'overrides:',
      "  '@gif156359098/dsh-desktop-shell-win32-x64': " + shellPath,
      '',
      'packages:',
      '',
      "  '@deepseek-ai/cosmokit@1.8.3':",
      '    resolution: {integrity: sha512-COSMOKITBROKEN, tarball: ' + shellPath + '}',
      '    version: 0.1.0',
      '',
      "  '@gif156359098/dsh-desktop-shell-win32-x64@" + shellPath + "':",
      '    resolution: {integrity: sha512-OLDSHELLSHA, tarball: ' + shellPath + '}',
      '    version: 0.1.0',
      '',
    ].join('\n'),
  )

  const stripped = stripTarballIntegrity(lfDir, false)
  const strippedLines = readFileSync(lfPath, 'utf8').split(/\r?\n/)
  check('stripTarballIntegrity: 解除 file: tarball 的 integrity', stripped === 2, 'got ' + stripped)
  check(
    'stripTarballIntegrity: 只留下 tarball 字段',
    strippedLines.some((l) => l === '    resolution: {tarball: ' + shellPath + '}'),
    JSON.stringify(strippedLines.slice(6, 12)),
  )

  alignShellIntegrity(lfDir, stage, shellTarball, false)
  const aligned = readFileSync(lfPath, 'utf8').split(/\r?\n/)
  const cosmoKey = aligned.findIndex((l) => l.includes("'@deepseek-ai/cosmokit@1.8.3':"))
  const cosmoRes = aligned[cosmoKey + 1]
  const shellKeyIdx = aligned.findIndex(
    (l) => l.startsWith('  ') && l.includes('@file:') && l.includes(shellTarball),
  )
  const shellRes = aligned[shellKeyIdx + 1]
  check(
    'alignShellIntegrity: 不碰其他也带壳 tarball 路径的条目',
    !cosmoRes.includes(shellSha),
    cosmoRes,
  )
  check('alignShellIntegrity: 壳包条目写入磁盘 sha512', shellRes.includes(shellSha), shellRes)

  // 幂等：再跑一次内容不变
  const before = readFileSync(lfPath, 'utf8')
  alignShellIntegrity(lfDir, stage, shellTarball, false)
  check('alignShellIntegrity: 幂等', readFileSync(lfPath, 'utf8') === before, '')

  // ---- ensureRootAddSetting（行级幂等，真实写盘验证） ---------------------
  const wsPath = join(dir, 'ws', 'pnpm-workspace.yaml')
  mkdirSync(join(dir, 'ws'), { recursive: true })

  ensureRootAddSetting(wsPath, false)
  let wsText = existsSync(wsPath) ? readFileSync(wsPath, 'utf8') : ''
  check(
    'ensureRootAddSetting: 空文件添加顶层键',
    wsText === 'ignoreWorkspaceRootCheck: true\n',
    JSON.stringify(wsText),
  )

  ensureRootAddSetting(wsPath, false) // 幂等：再跑一次不改变内容
  wsText = readFileSync(wsPath, 'utf8')
  check('ensureRootAddSetting: 已就绪时内容不变', wsText === 'ignoreWorkspaceRootCheck: true\n', '')

  writeFileSync(wsPath, 'ignoreWorkspaceRootCheck: false\npackages:\n  - .\n')
  ensureRootAddSetting(wsPath, false)
  wsText = readFileSync(wsPath, 'utf8')
  check(
    'ensureRootAddSetting: false 更新为 true',
    wsText.startsWith('ignoreWorkspaceRootCheck: true\n'),
    JSON.stringify(wsText),
  )

  // 已有 overrides 段：新键插在 overrides 之前（保持 packages 段在顶部）
  writeFileSync(wsPath, 'packages:\n  - .\noverrides:\n  "a": file:./a.tgz\n')
  ensureRootAddSetting(wsPath, false)
  wsText = readFileSync(wsPath, 'utf8')
  const lines = wsText.split(/\r?\n/)
  check(
    'ensureRootAddSetting: 插在 overrides 之前',
    lines[0] === 'packages:' &&
      lines[2] === 'ignoreWorkspaceRootCheck: true' &&
      lines[3] === 'overrides:',
    JSON.stringify(lines),
  )

  // ---- ensureStoreDirSetting（store 对齐，pnpm 11 唯一有效机制）-------------
  const wsPath2 = join(dir, 'ws2', 'pnpm-workspace.yaml')
  mkdirSync(join(dir, 'ws2'), { recursive: true })
  const STORE = 'C:/Users/tester/AppData/Local/pnpm/store'

  ensureStoreDirSetting(wsPath2, STORE, false)
  let ws2Text = readFileSync(wsPath2, 'utf8')
  check(
    'ensureStoreDirSetting: 空文件添加顶层键',
    ws2Text === 'storeDir: ' + STORE + '\n',
    JSON.stringify(ws2Text),
  )

  ensureStoreDirSetting(wsPath2, STORE, false) // 幂等
  ws2Text = readFileSync(wsPath2, 'utf8')
  check('ensureStoreDirSetting: 已就绪时内容不变', ws2Text === 'storeDir: ' + STORE + '\n', '')

  writeFileSync(wsPath2, 'storeDir: F:/.pnpm-store\npackages:\n  - .\n')
  ensureStoreDirSetting(wsPath2, STORE, false)
  ws2Text = readFileSync(wsPath2, 'utf8')
  check(
    'ensureStoreDirSetting: 旧值更新为新 store',
    ws2Text.startsWith('storeDir: ' + STORE + '\n'),
    JSON.stringify(ws2Text),
  )

  // 与 ignoreWorkspaceRootCheck / overrides 共存：都插在 overrides 之前
  writeFileSync(
    wsPath2,
    'packages:\n  - .\nignoreWorkspaceRootCheck: true\noverrides:\n  "a": file:./a.tgz\n',
  )
  ensureStoreDirSetting(wsPath2, STORE, false)
  const lines2 = readFileSync(wsPath2, 'utf8').split(/\r?\n/)
  check(
    'ensureStoreDirSetting: 插在 overrides 之前且不重复',
    lines2.filter((l) => l.trim().startsWith('storeDir:')).length === 1 &&
      lines2.indexOf('storeDir: ' + STORE) < lines2.indexOf('overrides:'),
    JSON.stringify(lines2),
  )
} finally {
  rmSync(dir, { recursive: true, force: true })
}

console.log(failures === 0 ? '\n全部通过' : `\n${failures} 个失败`)
process.exit(failures === 0 ? 0 : 1)
