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
//   6. detachStagedTarballs —— 安装前摘除 lockfile 中指向 dist-tgz 的本地
//      tarball 依赖（importers 引用 + packages / snapshots 条目）。
//      回归（2026-09-10 实测）：pnpm 12.3.4 只要需要「重新解析 lockfile 里的
//      部分本地 tarball 条目」（删 integrity、改 integrity 都算），写回时就会把
//      新解析条目的内容写到别的条目行区间上——@deepseek-ai/cosmokit@1.8.3 被
//      壳包条目整体覆盖，pnpm 报 ERR_PNPM_RESOLUTION_SHAPE_MISMATCH，此后整个
//      profile 装不动。整条摘除后 pnpm 视其为待解析的新依赖，走完整解析路径。
//   7. pruneMissingStagedDeps / pruneMissingStagedOverrides —— 摘除 profile 里指向
//      已删除 tarball 的残留引用（2026-09-27：退役包归档后 profile 留着旧 file: 依赖，
//      pnpm 连依赖树都解析不出来，任何插件都装不动）。
//   8. isElectronManagedProfile / writeStagedDeps —— 直接模式（官方 CLI 拒绝管理
//      desktop profile，见 install-local.mjs 头部 7.）。
// 全部在临时目录中进行。
import {
  mkdtempSync,
  rmSync,
  writeFileSync,
  mkdirSync,
  existsSync,
  readFileSync,
  readdirSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname, resolve } from 'node:path'
import {
  resolvePnpmStoreDir,
  collectPackages,
  profilePackageDir,
  ensureRootAddSetting,
  ensureStoreDirSetting,
  filterTargets,
  detachStagedTarballs,
  repairBrokenLockfile,
  pruneMissingStagedDeps,
  pruneMissingStagedOverrides,
  isElectronManagedProfile,
  writeStagedDeps,
  resolveDshInvocation,
  resolveDshHome,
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
    join(mk('packages/dsh-usage-stats'), 'package.json'),
    JSON.stringify({
      name: '@gif156359098/dsh-usage-stats',
      version: '0.1.0',
      dsh: { bundle: { patch: './cordis.patch.yml' } },
    }),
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
    pkgByName.get('gif156359098-dsh-usage-stats-0.1.0.tgz')?.scope === '@gif156359098' &&
      pkgByName.get('gif156359098-dsh-usage-stats-0.1.0.tgz')?.name === 'dsh-usage-stats',
    '',
  )
  check(
    'collectPackages: 带 fullName 与 isBundle（写 profile 依赖 / bundles 用）',
    pkgByName.get('gif156359098-dsh-usage-stats-0.1.0.tgz')?.fullName ===
      '@gif156359098/dsh-usage-stats' &&
      pkgByName.get('gif156359098-dsh-usage-stats-0.1.0.tgz')?.isBundle === true &&
      pkgByName.get('bar-1.2.3.tgz')?.fullName === 'bar' &&
      pkgByName.get('bar-1.2.3.tgz')?.isBundle === false,
    JSON.stringify(pkgByName.get('bar-1.2.3.tgz')),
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
    profilePackageDir(profileDir, 'gif156359098-dsh-usage-stats-0.1.0.tgz', pkgByName) ===
      join(profileDir, 'node_modules', '@gif156359098', 'dsh-usage-stats'),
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
  const retiredPrefixes = [
    'gif156359098-dsh-at-file-',
    'gif156359098-dsh-turn-fold-',
    'gif156359098-dsh-desktop-',
  ]
  const tarballs = [
    'gif156359098-dsh-at-file-0.1.0.tgz',
    'gif156359098-dsh-turn-fold-0.1.1.tgz',
    'gif156359098-dsh-turn-status-0.1.0.tgz',
    'gif156359098-dsh-desktop-0.1.0.tgz',
  ]

  const def = filterTargets(tarballs, [], { retiredPrefixes })
  check(
    'filterTargets: 默认排除退役包',
    def.targets.join(',') === 'gif156359098-dsh-turn-status-0.1.0.tgz' && def.warnings.length === 3,
    JSON.stringify(def),
  )
  check(
    'filterTargets: 默认模式退役提示点名 tarball',
    def.warnings.some((w) => w.includes('dsh-at-file-0.1.0.tgz')),
    def.warnings.join(' | '),
  )

  const exp = filterTargets(tarballs, ['at-file'], { retiredPrefixes })
  check(
    'filterTargets: 显式指定退役包仍安装并警告',
    exp.targets.join(',') === 'gif156359098-dsh-at-file-0.1.0.tgz' &&
      exp.warnings.some((w) => w.includes('已退役')),
    JSON.stringify(exp),
  )

  const norm = filterTargets(tarballs, ['turn-status'], { retiredPrefixes })
  check(
    'filterTargets: 显式指定普通包无警告',
    norm.targets.join(',') === 'gif156359098-dsh-turn-status-0.1.0.tgz' &&
      norm.warnings.length === 0,
    JSON.stringify(norm),
  )

  // 退役包版本变化（旧 tarball 残留）仍按前缀命中
  const old = filterTargets(['gif156359098-dsh-at-file-0.0.9.tgz', 'x.tgz'], [], {
    retiredPrefixes,
  })
  check(
    'filterTargets: 退役前缀匹配任意版本',
    old.targets.join(',') === 'x.tgz' && old.warnings.length === 1,
    JSON.stringify(old),
  )

  // ---- detachStagedTarballs ---------------------------------------------
  // 回归（2026-09-10 实测）：pnpm 12.3.4 只要需要「重新解析 lockfile 里的部分
  // 本地 tarball 条目」（删 integrity、改 integrity 都算），写回时就会把新解析
  // 条目的内容写到别的条目行区间上——@deepseek-ai/cosmokit@1.8.3 被另一个本地
  // tarball 条目整体覆盖，pnpm 报 ERR_PNPM_RESOLUTION_SHAPE_MISMATCH，此后整个
  // profile 装不动。
  // 安装前把指向 dist-tgz 的依赖整条摘除（importers 引用 + packages / snapshots
  // 条目）可绕开：pnpm 视其为待解析的新依赖并走完整解析路径。
  const stage = join(dir, 'stage')
  mkdirSync(stage, { recursive: true })
  const stageSlash = stage.replace(/\\/g, '/')
  const stageTarball = 'gif156359098-dsh-usage-stats-0.1.1.tgz'
  writeFileSync(join(stage, stageTarball), 'fake-stage-tarball-bytes')
  const stagePath = 'file:' + stageSlash + '/' + stageTarball
  const otherPath = 'file:E:/elsewhere/dsh-other-0.1.0.tgz'

  const lfDir = join(dir, 'prof-lockfile')
  mkdirSync(lfDir, { recursive: true })
  const lfPath = join(lfDir, 'pnpm-lock.yaml')
  const lockfileText =
    [
      "lockfileVersion: '9.0'",
      '',
      'importers:',
      '',
      '  .:',
      '    dependencies:',
      "      '@deepseek-ai/dsh-web-search-exa':",
      '        specifier: 0.1.5-alpha.1',
      '        version: 0.1.5-alpha.1',
      "      '@gif156359098/dsh-usage-stats':",
      '        specifier: ' + stagePath,
      '        version: ' + stagePath,
      "      '@someone-else/local-plugin':",
      '        specifier: ' + otherPath,
      '        version: ' + otherPath,
      '',
      'packages:',
      '',
      "  '@deepseek-ai/cosmokit@1.8.3':",
      '    resolution: {integrity: sha512-COSMOKIT}',
      '',
      "  '@gif156359098/dsh-usage-stats@" + stagePath + "':",
      '    resolution: {integrity: sha512-OLDSTAGESHA, tarball: ' + stagePath + '}',
      '    version: 0.1.1',
      '',
      "  '@someone-else/local-plugin@" + otherPath + "':",
      '    resolution: {tarball: ' + otherPath + '}',
      '',
      'snapshots:',
      '',
      "  '@deepseek-ai/cosmokit@1.8.3': {}",
      '',
      "  '@gif156359098/dsh-usage-stats@" + stagePath + "':",
      '    optional: true',
      '',
      "  '@someone-else/local-plugin@" + otherPath + "': {}",
      '',
    ].join('\n') + '\n'
  writeFileSync(lfPath, lockfileText)

  const detached = detachStagedTarballs(lfDir, stage, false)
  const afterText = readFileSync(lfPath, 'utf8')
  check(
    'detachStagedTarballs: 摘除 1 个引用 + 2 个条目（packages / snapshots）',
    detached.importers === 1 && detached.entries === 2,
    JSON.stringify(detached),
  )
  check('detachStagedTarballs: stage 路径整段消失', !afterText.includes(stageSlash), afterText)
  const otherCount = afterText.split(otherPath).length - 1
  check(
    'detachStagedTarballs: 别处的 file: 依赖原样保留',
    otherCount === 5, // importers specifier / version + packages key / resolution + snapshots key
    'occurrences ' + otherCount,
  )
  check(
    'detachStagedTarballs: registry 条目与 snapshots 保留',
    afterText.includes(
      "  '@deepseek-ai/cosmokit@1.8.3':\n    resolution: {integrity: sha512-COSMOKIT}",
    ) && afterText.includes("  '@deepseek-ai/cosmokit@1.8.3': {}"),
    afterText,
  )

  // 幂等：没有可摘除的条目时不再改写文件
  const beforeDetach = readFileSync(lfPath, 'utf8')
  const again = detachStagedTarballs(lfDir, stage, false)
  check(
    'detachStagedTarballs: 幂等',
    again.importers === 0 && again.entries === 0 && readFileSync(lfPath, 'utf8') === beforeDetach,
    JSON.stringify(again),
  )

  // dry-run 不写盘
  writeFileSync(lfPath, lockfileText)
  const dry = detachStagedTarballs(lfDir, stage, true)
  check(
    'detachStagedTarballs: dry-run 只统计不写盘',
    dry.importers === 1 && dry.entries === 2 && readFileSync(lfPath, 'utf8') === lockfileText,
    JSON.stringify(dry),
  )

  // 无 lockfile
  const missing = detachStagedTarballs(join(dir, 'no-such-profile'), stage, false)
  check(
    'detachStagedTarballs: 无 lockfile 返回 0',
    missing.importers === 0 && missing.entries === 0,
    JSON.stringify(missing),
  )

  // ---- isElectronManagedProfile / writeStagedDeps（直接模式）----------------
  // 2026-09-27：官方 @deepseek-ai/dsh 的 rejectElectronProfile 对 profile 名 desktop 一律拒绝
  //   error: profile "desktop" is managed exclusively by the Electron application
  // 官方桌面端插件 GUI 又只收 npm registry 规格（拒绝 file:/link:/git+），本地 tarball 只能
  // 直接改 profile 清单 + 跑 pnpm —— writeStagedDeps 就是 dsh plugin add 里「写依赖 + reconcile
  // bundles」两步的等价物。
  check(
    'isElectronManagedProfile: desktop（大小写不敏感）命中，其余不命中',
    isElectronManagedProfile('desktop') &&
      isElectronManagedProfile('Desktop') &&
      !isElectronManagedProfile('web') &&
      !isElectronManagedProfile('headless'),
    '',
  )

  const wdDir = join(dir, 'prof-write')
  mkdirSync(wdDir, { recursive: true })
  const wdPath = join(wdDir, 'package.json')
  const wdBase = {
    name: 'dsh-profile-desktop',
    private: true,
    dependencies: { '@deepseek-ai/dsh-web-search-exa': '0.1.7-rc.2' },
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'] } },
  }
  const wdBaseText = JSON.stringify(wdBase, null, 2) + '\n'
  writeFileSync(wdPath, wdBaseText)
  const wdEntries = [
    {
      name: '@gif156359098/dsh-turn-status',
      tarball: 'gif156359098-dsh-turn-status-0.1.0.tgz',
      isBundle: true,
    },
    { name: '@gif156359098/dsh-lib', tarball: 'gif156359098-dsh-lib-0.1.0.tgz', isBundle: false },
  ]
  const wrote = writeStagedDeps(wdDir, stage, wdEntries, false)
  const wdPkg = JSON.parse(readFileSync(wdPath, 'utf8'))
  check(
    'writeStagedDeps: 写 2 条依赖 + 只把 bundle 加进 bundles',
    wrote.added.length === 2 &&
      wrote.updated.length === 0 &&
      wrote.bundles.length === 1 &&
      wrote.bundles[0] === '@gif156359098/dsh-turn-status',
    JSON.stringify(wrote),
  )
  check(
    'writeStagedDeps: specifier 为 file:<stageDir>/<tarball>，dependencies 按名重排',
    wdPkg.dependencies['@gif156359098/dsh-turn-status'] ===
      'file:' + stageSlash + '/gif156359098-dsh-turn-status-0.1.0.tgz' &&
      Object.keys(wdPkg.dependencies).join(',') ===
        '@deepseek-ai/dsh-web-search-exa,@gif156359098/dsh-lib,@gif156359098/dsh-turn-status',
    JSON.stringify(wdPkg.dependencies),
  )
  check(
    'writeStagedDeps: 其余字段与 bundles 顺序保留（新 bundle 追加在末尾）',
    wdPkg.name === 'dsh-profile-desktop' &&
      wdPkg.private === true &&
      wdPkg.dsh.profile.bundles.join(',') ===
        '@deepseek-ai/dsh-base,@deepseek-ai/dsh-web-app,@gif156359098/dsh-turn-status' &&
      readFileSync(wdPath, 'utf8').endsWith('}\n'),
    JSON.stringify(wdPkg.dsh),
  )
  const wdBefore = readFileSync(wdPath, 'utf8')
  const wroteAgain = writeStagedDeps(wdDir, stage, wdEntries, false)
  check(
    'writeStagedDeps: 幂等（同 specifier / bundles 已存在则不动文件）',
    wroteAgain.added.length === 0 &&
      wroteAgain.updated.length === 0 &&
      wroteAgain.bundles.length === 0 &&
      readFileSync(wdPath, 'utf8') === wdBefore,
    JSON.stringify(wroteAgain),
  )
  writeFileSync(wdPath, wdBaseText)
  const wdChanged = writeStagedDeps(
    wdDir,
    stage,
    [{ name: '@deepseek-ai/dsh-web-search-exa', tarball: 'whatever-0.1.0.tgz', isBundle: false }],
    false,
  )
  check(
    'writeStagedDeps: 同包不同 specifier 记入 updated',
    wdChanged.updated.length === 1 && wdChanged.added.length === 0,
    JSON.stringify(wdChanged),
  )
  writeFileSync(wdPath, wdBaseText)
  const wdDry = writeStagedDeps(wdDir, stage, wdEntries, true)
  check(
    'writeStagedDeps: dry-run 只统计不写盘',
    wdDry.added.length === 2 && readFileSync(wdPath, 'utf8') === wdBaseText,
    JSON.stringify(wdDry),
  )
  check(
    'writeStagedDeps: 无 package.json / 空目标返回空',
    writeStagedDeps(join(dir, 'no-such-profile'), stage, wdEntries, false).added.length === 0 &&
      writeStagedDeps(wdDir, stage, [], false).added.length === 0,
    '',
  )

  // ---- pruneMissingStagedDeps / pruneMissingStagedOverrides ---------------
  // 回归（2026-09-27 实测）：包退役归档时只清了 dist-tgz/ 里的 tarball，profile 的
  // package.json 仍留着指向它的 file: 依赖 ⇒ pnpm 解析整棵依赖树直接失败
  // （Failed to resolve dependency: Could not install from "…\<旧包>.tgz" as it does not
  // exist），该 profile 里任何插件的 add / remove 都装不动，报的还是别的不存在的包。
  // 隔离复现：/tmp/pnpm-probe-b（只有 file: 依赖指向缺失文件时必失败）。
  const pdDir = join(dir, 'prof-deps')
  mkdirSync(pdDir, { recursive: true })
  const pdPath = join(pdDir, 'package.json')
  const goneDesktop = 'file:' + stageSlash + '/gif156359098-dsh-desktop-0.1.0.tgz'
  const goneUpper = 'file:' + stageSlash.toUpperCase() + '/gone-upper.tgz' // Windows 大小写不敏感
  const basePkg = {
    name: 'dsh-profile-web',
    private: true,
    dependencies: {
      '@deepseek-ai/dsh-web-search-exa': '0.1.7-rc.2', // registry：保留
      '@gif156359098/dsh-usage-stats': stagePath, // tarball 在磁盘上：保留
      '@gif156359098/dsh-desktop': goneDesktop, // 已删除：摘除
      '@gif156359098/dsh-gone-upper': goneUpper, // 已删除（路径大小写不同）：摘除
      '@someone-else/local-plugin': otherPath, // 别处的 file:：保留
    },
    dsh: {
      profile: {
        bundles: [
          '@deepseek-ai/dsh-base',
          '@gif156359098/dsh-desktop',
          '@gif156359098/dsh-gone-upper',
          '@gif156359098/dsh-usage-stats',
          '@someone-else/local-plugin',
        ],
      },
    },
  }
  const basePkgText = JSON.stringify(basePkg, null, 2) + '\n'
  writeFileSync(pdPath, basePkgText)

  const pruned = pruneMissingStagedDeps(pdDir, stage, false)
  const prunedPkg = JSON.parse(readFileSync(pdPath, 'utf8'))
  check(
    'pruneMissingStagedDeps: 摘除 2 个缺失 tarball 依赖 + 2 个 bundles 条目',
    pruned.deps === 2 && pruned.bundles === 2,
    JSON.stringify(pruned),
  )
  check(
    'pruneMissingStagedDeps: 依赖与 bundles 里都不再出现',
    prunedPkg.dependencies['@gif156359098/dsh-desktop'] === undefined &&
      prunedPkg.dependencies['@gif156359098/dsh-gone-upper'] === undefined &&
      !prunedPkg.dsh.profile.bundles.some((b) => b.includes('desktop') || b.includes('gone-upper')),
    JSON.stringify(prunedPkg),
  )
  check(
    'pruneMissingStagedDeps: registry / 别处 file: / 仍在磁盘的 tarball 原样保留',
    prunedPkg.dependencies['@deepseek-ai/dsh-web-search-exa'] === '0.1.7-rc.2' &&
      prunedPkg.dependencies['@someone-else/local-plugin'] === otherPath &&
      prunedPkg.dependencies['@gif156359098/dsh-usage-stats'] === stagePath &&
      prunedPkg.dsh.profile.bundles.includes('@gif156359098/dsh-usage-stats') &&
      readFileSync(pdPath, 'utf8').endsWith('}\n'),
    JSON.stringify(prunedPkg.dependencies),
  )

  const beforePrune = readFileSync(pdPath, 'utf8')
  const prunedAgain = pruneMissingStagedDeps(pdDir, stage, false)
  check(
    'pruneMissingStagedDeps: 幂等（无残留时不再改写文件）',
    prunedAgain.deps === 0 &&
      prunedAgain.bundles === 0 &&
      readFileSync(pdPath, 'utf8') === beforePrune,
    JSON.stringify(prunedAgain),
  )

  writeFileSync(pdPath, basePkgText)
  const prunedDry = pruneMissingStagedDeps(pdDir, stage, true)
  check(
    'pruneMissingStagedDeps: dry-run 只统计不写盘',
    prunedDry.deps === 2 && readFileSync(pdPath, 'utf8') === basePkgText,
    JSON.stringify(prunedDry),
  )
  check(
    'pruneMissingStagedDeps: 无 package.json / 坏 JSON 返回 0',
    pruneMissingStagedDeps(join(dir, 'no-such-profile'), stage, false).deps === 0 &&
      (writeFileSync(pdPath, '{ not json'), pruneMissingStagedDeps(pdDir, stage, false).deps === 0),
    '',
  )

  const wsPrunePath = join(dir, 'ws-prune', 'pnpm-workspace.yaml')
  mkdirSync(join(dir, 'ws-prune'), { recursive: true })
  const wsWithStale =
    [
      'packages:',
      '  - .',
      '',
      'ignoreWorkspaceRootCheck: true',
      'overrides:',
      '  "@gif156359098/dsh-desktop-shell-win32-x64": file:' +
        stageSlash +
        '/gif156359098-dsh-desktop-shell-win32-x64-0.1.0.tgz',
      '  "@gif156359098/dsh-usage-stats": ' + stagePath, // tarball 在：保留
      '  "@someone-else/kept": file:E:/elsewhere/kept-1.0.0.tgz', // 别处：保留
      'storeDir: C:/store',
      '',
    ].join('\n') + '\n'
  writeFileSync(wsPrunePath, wsWithStale)
  const wsPruned = pruneMissingStagedOverrides(wsPrunePath, stage, false)
  const wsPrunedText = readFileSync(wsPrunePath, 'utf8')
  check(
    'pruneMissingStagedOverrides: 摘除 1 条缺失 tarball 的 overrides',
    wsPruned.overrides === 1 && !wsPrunedText.includes('dsh-desktop-shell'),
    JSON.stringify(wsPruned),
  )
  check(
    'pruneMissingStagedOverrides: 段头与其余键值行原样保留',
    wsPrunedText.includes('overrides:\n') &&
      wsPrunedText.includes('"@someone-else/kept"') &&
      wsPrunedText.includes('"@gif156359098/dsh-usage-stats": ' + stagePath) &&
      wsPrunedText.includes('storeDir: C:/store') &&
      wsPrunedText.includes('ignoreWorkspaceRootCheck: true'),
    wsPrunedText,
  )
  const wsPrunedAgain = pruneMissingStagedOverrides(wsPrunePath, stage, false)
  check(
    'pruneMissingStagedOverrides: 幂等',
    wsPrunedAgain.overrides === 0 && readFileSync(wsPrunePath, 'utf8') === wsPrunedText,
    JSON.stringify(wsPrunedAgain),
  )

  writeFileSync(
    wsPrunePath,
    'packages:\n  - .\noverrides:\n  "x": file:' + stageSlash + '/only-gone.tgz\n',
  )
  pruneMissingStagedOverrides(wsPrunePath, stage, false)
  check(
    'pruneMissingStagedOverrides: 段内条目清空后连段头一起摘掉',
    readFileSync(wsPrunePath, 'utf8') === 'packages:\n  - .\n',
    JSON.stringify(readFileSync(wsPrunePath, 'utf8')),
  )

  writeFileSync(wsPrunePath, wsWithStale)
  const wsPrunedDry = pruneMissingStagedOverrides(wsPrunePath, stage, true)
  check(
    'pruneMissingStagedOverrides: dry-run 只统计不写盘',
    wsPrunedDry.overrides === 1 && readFileSync(wsPrunePath, 'utf8') === wsWithStale,
    JSON.stringify(wsPrunedDry),
  )
  writeFileSync(wsPrunePath, 'packages:\n  - .\n')
  check(
    'pruneMissingStagedOverrides: 无 overrides 段返回 0',
    pruneMissingStagedOverrides(wsPrunePath, stage, false).overrides === 0,
    '',
  )
  check(
    'pruneMissingStagedOverrides: 文件缺失返回 0',
    pruneMissingStagedOverrides(join(dir, 'no-such-ws', 'pnpm-workspace.yaml'), stage, false)
      .overrides === 0,
    '',
  )

  // ---- repairBrokenLockfile ----------------------------------------------
  // 回归（2026-09-10 实测）：pnpm 写回错位会把某个本地 tarball 的解析结果盖到
  // @deepseek-ai/cosmokit@1.8.3 这类 registry 风格条目上（key 是 registry 形态、
  // resolution 却是 file: tarball），此后整个 profile 装不动。脚本检测到就整份删除重建。
  const brokenPath = join(lfDir, 'pnpm-lock.yaml')
  const brokenText =
    [
      "lockfileVersion: '9.0'",
      '',
      'packages:',
      '',
      "  '@deepseek-ai/cosmokit@1.8.3':",
      '    resolution: {integrity: sha512-STAGESHA, tarball: ' + stagePath + '}',
      '    version: 0.1.0',
      '    cpu: [x64]',
      '',
      "  '@someone-else/local-plugin@" + otherPath + "':",
      '    resolution: {tarball: ' + otherPath + '}',
      '',
    ].join('\n') + '\n'
  writeFileSync(brokenPath, brokenText)
  const healed = repairBrokenLockfile(lfDir, false)
  const backups = readdirSync(lfDir).filter((f) => f.startsWith('pnpm-lock.yaml.corrupt-'))
  check(
    'repairBrokenLockfile: 检测到损坏并删除 + 备份',
    healed === true && !existsSync(brokenPath) && backups.length === 1,
    JSON.stringify({ healed, backups }),
  )
  check(
    'repairBrokenLockfile: 备份内容等于原损坏文件',
    backups.length === 1 && readFileSync(join(lfDir, backups[0]), 'utf8') === brokenText,
    '',
  )

  // 健康 lockfile（含合法 file: 依赖）与「损坏」形态的区别只在 key
  writeFileSync(brokenPath, lockfileText)
  check(
    'repairBrokenLockfile: 健康 lockfile 不误判',
    repairBrokenLockfile(lfDir, false) === false && existsSync(brokenPath),
    '',
  )
  writeFileSync(
    brokenPath,
    [
      "lockfileVersion: '9.0'",
      '',
      'packages:',
      '',
      "  '@deepseek-ai/cosmokit@1.8.3':",
      '    resolution: {integrity: sha512-COSMOKIT}',
      '',
      "  '@someone-else/local-plugin@" + otherPath + "':",
      '    resolution: {tarball: ' + otherPath + '}',
      '',
    ].join('\n') + '\n',
  )
  check(
    'repairBrokenLockfile: 合法 file: 条目不算损坏',
    repairBrokenLockfile(lfDir, false) === false,
    '',
  )
  check(
    'repairBrokenLockfile: 无 lockfile 返回 false',
    repairBrokenLockfile(join(dir, 'no-such-profile'), false) === false,
    '',
  )
  writeFileSync(brokenPath, brokenText)
  check(
    'repairBrokenLockfile: dry-run 只提示不删文件',
    repairBrokenLockfile(lfDir, true) === true && existsSync(brokenPath),
    '',
  )
  writeFileSync(brokenPath, lockfileText)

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

  // ---- resolveDshInvocation（dsh 可执行解析：不裸依赖 PATH）------------------
  // 回归（2026-09-15 实测）：dsh 从 npm 全局（%APPDATA%\npm\dsh.cmd）迁到 pnpm 全局
  // （%LOCALAPPDATA%\pnpm\bin\dsh.cmd）后，脚本里 spawnSync('dsh', …, {shell:true}) 的
  // 裸 PATH 解析失效——迁移当时所在终端用的是启动快照里的 PATH，不含 pnpm 的全局 bin
  // 目录，cmd 报 "'dsh' is not recognized as an internal or external command"，脚本报
  // "install-local: xxx.tgz 安装失败（dsh plugin add 退出码 1）"。npm 时代 dsh 落在
  // 一直存在于 PATH 的 %APPDATA%\npm，所以这个脆弱点从不暴露。
  const pathDir = join(dir, 'path-with-dsh')
  const emptyDir = join(dir, 'path-empty')
  const pnpmBinDir = join(dir, 'pnpm-global-bin')
  const npmGlobal = join(dir, 'npm-global')
  const localAppData = join(dir, 'localappdata')
  for (const d of [pathDir, emptyDir, pnpmBinDir, npmGlobal, localAppData])
    mkdirSync(d, { recursive: true })
  const pathShim = join(pathDir, 'dsh.cmd')
  writeFileSync(pathShim, '@echo off\r\n')
  writeFileSync(join(pathDir, 'dsh.ps1'), 'exit 0\n') // ps1 不能由 cmd 执行，不得命中
  writeFileSync(join(pnpmBinDir, 'dsh.cmd'), '@echo off\r\n')
  // npmGlobal 扮演 %APPDATA%：npm 全局包在 %APPDATA%\npm\node_modules 下
  const npmBinJs = join(npmGlobal, 'npm', 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js')
  mkdirSync(dirname(npmBinJs), { recursive: true })
  writeFileSync(npmBinJs, '\n')
  const slotBinJs = join(
    localAppData,
    'pnpm',
    'global',
    'v11',
    'slot-hash',
    'node_modules',
    '@deepseek-ai',
    'dsh',
    'lib',
    'bin.js',
  )
  mkdirSync(dirname(slotBinJs), { recursive: true })
  writeFileSync(slotBinJs, '\n')

  const hitPath = resolveDshInvocation({ env: { PATH: pathDir }, platform: 'win32', home: dir })
  check(
    'resolveDshInvocation: PATH 命中 dsh.cmd（Windows 不认 ps1）',
    hitPath?.command === pathShim && hitPath.shell === true && hitPath.source === 'PATH',
    JSON.stringify(hitPath),
  )

  let probes = 0
  const lazyProbe = () => {
    probes += 1
    return pnpmBinDir
  }
  resolveDshInvocation({
    env: { PATH: pathDir },
    platform: 'win32',
    home: dir,
    pnpmGlobalBinDir: lazyProbe,
  })
  check('resolveDshInvocation: PATH 命中时不探测 pnpm 全局 bin', probes === 0, 'probes ' + probes)

  const hitGlobalBin = resolveDshInvocation({
    env: { PATH: emptyDir },
    platform: 'win32',
    home: dir,
    pnpmGlobalBinDir: lazyProbe,
  })
  check(
    'resolveDshInvocation: PATH 无 dsh 时回退 pnpm 全局 bin 目录',
    hitGlobalBin?.command === join(pnpmBinDir, 'dsh.cmd') &&
      hitGlobalBin.source === 'pnpm-global-bin',
    JSON.stringify(hitGlobalBin),
  )
  check('resolveDshInvocation: 回退路径确实做了惰性探测', probes === 1, 'probes ' + probes)

  // pnpm 12 实测：全局 bin 目录不在 PATH 时连 `pnpm bin -g` 都拒绝执行
  // （ERR_PNPM_GLOBAL_BIN_DIR_NOT_IN_PATH），所以 ③ 必须自带 pnpm 默认位置
  const defaultLocalAppData = join(dir, 'default-localappdata')
  const defaultPnpmBin = join(defaultLocalAppData, 'pnpm', 'bin')
  mkdirSync(defaultPnpmBin, { recursive: true })
  writeFileSync(join(defaultPnpmBin, 'dsh.cmd'), '@echo off\r\n')
  const hitDefaultBin = resolveDshInvocation({
    env: { PATH: emptyDir, LOCALAPPDATA: defaultLocalAppData },
    platform: 'win32',
    home: dir,
    pnpmGlobalBinDir: () => undefined,
  })
  check(
    'resolveDshInvocation: pnpm bin -g 不可用时回退 pnpm 默认全局 bin 目录',
    hitDefaultBin?.command === join(defaultPnpmBin, 'dsh.cmd') &&
      hitDefaultBin.source === 'pnpm-global-bin',
    JSON.stringify(hitDefaultBin),
  )

  const viaBinEnv = resolveDshInvocation({
    env: { PATH: emptyDir, DSH_BIN: npmBinJs },
    platform: 'win32',
    home: dir,
  })
  check(
    'resolveDshInvocation: DSH_BIN 指向 bin.js 时用 node 直调',
    viaBinEnv?.command === process.execPath &&
      viaBinEnv.prefixArgs.join(',') === npmBinJs &&
      viaBinEnv.shell === false &&
      viaBinEnv.source === 'DSH_BIN',
    JSON.stringify(viaBinEnv),
  )

  const hitNpmGlobal = resolveDshInvocation({
    env: { PATH: emptyDir, APPDATA: npmGlobal },
    platform: 'win32',
    home: dir,
  })
  check(
    'resolveDshInvocation: 回退 npm 全局安装（%APPDATA%/npm/node_modules）',
    hitNpmGlobal?.prefixArgs.join(',') === npmBinJs &&
      hitNpmGlobal.source === 'global-install' &&
      hitNpmGlobal.shell === false,
    JSON.stringify(hitNpmGlobal),
  )

  const hitPnpmGlobal = resolveDshInvocation({
    env: { PATH: emptyDir, APPDATA: join(dir, 'no-npm'), LOCALAPPDATA: localAppData },
    platform: 'win32',
    home: dir,
  })
  check(
    'resolveDshInvocation: 回退 pnpm 全局安装（global/<v>/<slot>）',
    hitPnpmGlobal?.prefixArgs.join(',') === slotBinJs && hitPnpmGlobal.source === 'global-install',
    JSON.stringify(hitPnpmGlobal),
  )

  check(
    'resolveDshInvocation: 都找不到返回 null',
    resolveDshInvocation({
      env: { PATH: emptyDir, APPDATA: join(dir, 'no-npm'), LOCALAPPDATA: join(dir, 'no-local') },
      platform: 'win32',
      home: join(dir, 'no-home'),
    }) === null,
    '',
  )

  // 换包管理器后 dsh 的全局包位置（bun / 探测到的自定义全局根）
  const bunHome = join(dir, 'bun-home')
  const bunBinJs = join(
    bunHome,
    '.bun',
    'install',
    'global',
    'node_modules',
    '@deepseek-ai',
    'dsh',
    'lib',
    'bin.js',
  )
  mkdirSync(dirname(bunBinJs), { recursive: true })
  writeFileSync(bunBinJs, '\n')
  const hitBun = resolveDshInvocation({
    env: { PATH: emptyDir, APPDATA: join(dir, 'no-npm'), LOCALAPPDATA: join(dir, 'no-local') },
    platform: 'win32',
    home: bunHome,
  })
  check(
    'resolveDshInvocation: 回退 bun 全局安装（~/.bun/install/global）',
    hitBun?.prefixArgs.join(',') === bunBinJs && hitBun.source === 'global-install',
    JSON.stringify(hitBun),
  )

  const customRoot = join(dir, 'custom-prefix')
  const customBinJs = join(customRoot, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js')
  mkdirSync(dirname(customBinJs), { recursive: true })
  writeFileSync(customBinJs, '\n')
  let rootProbes = 0
  const lazyRoots = () => {
    rootProbes += 1
    return [customRoot]
  }
  resolveDshInvocation({
    env: { PATH: pathDir },
    platform: 'win32',
    home: dir,
    extraPackageRoots: lazyRoots,
  })
  check(
    'resolveDshInvocation: PATH 命中时不探测额外全局根',
    rootProbes === 0,
    'probes ' + rootProbes,
  )
  const hitCustom = resolveDshInvocation({
    env: { PATH: emptyDir, APPDATA: join(dir, 'no-npm'), LOCALAPPDATA: join(dir, 'no-local') },
    platform: 'win32',
    home: join(dir, 'no-home'),
    pnpmGlobalBinDir: () => undefined,
    extraPackageRoots: lazyRoots,
  })
  check(
    'resolveDshInvocation: 回退 extraPackageRoots（探测到的自定义全局根）',
    hitCustom?.prefixArgs.join(',') === customBinJs && hitCustom.source === 'global-install',
    JSON.stringify(hitCustom),
  )
  check(
    'resolveDshInvocation: 回退路径确实探测了额外全局根',
    rootProbes === 1,
    'probes ' + rootProbes,
  )

  // ---- resolveDshHome（$DSH_HOME 对齐官方语义）------------------------------
  // 回归（2026-09-15 实测）：脚本原来硬编码 <homedir>/.dsh/profiles/<name>，而 dsh 用
  // $DSH_HOME 决定 home（实测 `DSH_HOME=/tmp/probe dsh plugin --profile web ls`
  // → initialized profile at /tmp/probe\profiles\web）。两者不一致时脚本会把
  // overrides / lockfile 操作写到旧 profile，而 dsh 装进真 profile——**不报错的静默失效**
  // （不清 lockfile 又掉回 pnpm 写回错位的坑，壳 overrides 写错地方则壳包装不上）。
  check(
    'resolveDshHome: 未设置回退 ~/.dsh',
    resolveDshHome({}, 'C:/fake-home') === resolve('C:/fake-home/.dsh'),
    resolveDshHome({}, 'C:/fake-home'),
  )
  check(
    'resolveDshHome: DSH_HOME 优先',
    resolveDshHome({ DSH_HOME: 'F:/dsh-home' }, 'C:/fake-home') === resolve('F:/dsh-home'),
    resolveDshHome({ DSH_HOME: 'F:/dsh-home' }, 'C:/fake-home'),
  )
  check(
    'resolveDshHome: 空白 DSH_HOME 视为未设置',
    resolveDshHome({ DSH_HOME: '   ' }, 'C:/fake-home') === resolve('C:/fake-home/.dsh'),
    resolveDshHome({ DSH_HOME: '   ' }, 'C:/fake-home'),
  )
  check(
    'resolveDshHome: ~ 展开到 home',
    resolveDshHome({ DSH_HOME: '~/dsh' }, 'C:/fake-home') === resolve('C:/fake-home/dsh'),
    resolveDshHome({ DSH_HOME: '~/dsh' }, 'C:/fake-home'),
  )
  check(
    'resolveDshHome: 相对路径按 cwd 绝对化（官方 resolve 语义）',
    resolveDshHome({ DSH_HOME: 'rel-home' }, 'C:/fake-home') === resolve('rel-home'),
    resolveDshHome({ DSH_HOME: 'rel-home' }, 'C:/fake-home'),
  )
} finally {
  rmSync(dir, { recursive: true, force: true })
}

console.log(failures === 0 ? '\n全部通过' : `\n${failures} 个失败`)
process.exit(failures === 0 ? 0 : 1)
