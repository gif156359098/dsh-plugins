// Usage: node scripts/install-local.test.mjs
// 验证 install-local.mjs 的 pnpm 10 兼容逻辑（纯函数，import 不会触发安装）：
//   1. resolvePnpmStoreDir —— 从 .modules.yaml 反推 store 根（dirname(v<major>)），
//      兼容 pnpm 10 的 JSON 格式与老版宽松 YAML；解析失败 / 文件缺失返回 undefined；
//   2. collectPackages —— tarball 文件名 -> 包信息映射（与 publish-local 命名一致）；
//   3. profilePackageDir —— 顶层包目录定位（scoped / 非 scoped / 未知返回 null）。
// 全部在临时目录中进行。
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolvePnpmStoreDir, collectPackages, profilePackageDir } from './install-local.mjs'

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
    'JSON 格式 storeDir 反推 store 根',
    got === 'C:/Users/tester/AppData/Local/pnpm/store',
    String(got),
  )

  // 宽松 YAML：key 不带引号 / 带引号混搭，值单反斜杠
  writeFileSync(
    join(prof, 'node_modules', '.modules.yaml'),
    'virtualStoreDir: "C:/Users/tester\\node_modules\\.pnpm"\n' +
      '"storeDir": "C:/Users/tester\\AppData\\Local\\pnpm\\store\\v10",\n',
  )
  check(
    '宽松 YAML（带引号 key）反推 store 根',
    resolvePnpmStoreDir(prof) === 'C:/Users/tester/AppData/Local/pnpm/store',
    String(resolvePnpmStoreDir(prof)),
  )

  // 不带引号的值（宽松写法）
  writeFileSync(
    join(prof, 'node_modules', '.modules.yaml'),
    'storeDir: C:\\Some\\Other\\store\\v9\n',
  )
  check(
    '不带引号 storeDir 反推 store 根',
    resolvePnpmStoreDir(prof) === 'C:/Some/Other/store',
    String(resolvePnpmStoreDir(prof)),
  )

  // 没有 storeDir 行
  writeFileSync(join(prof, 'node_modules', '.modules.yaml'), 'virtualStoreDir: x\n')
  check('无 storeDir 行返回 undefined', resolvePnpmStoreDir(prof) === undefined, '')

  // ---- collectPackages ---------------------------------------------------
  const repo = join(dir, 'repo')
  mkdirSync(join(repo, 'packages', 'dsh-desktop'), { recursive: true })
  writeFileSync(
    join(repo, 'packages', 'dsh-desktop', 'package.json'),
    JSON.stringify({ name: '@gif156359098/dsh-desktop', version: '0.1.0' }),
  )
  mkdirSync(join(repo, 'packages', 'foo'), { recursive: true })
  writeFileSync(
    join(repo, 'packages', 'foo', 'package.json'),
    JSON.stringify({ name: 'foo', version: '1.2.3' }),
  )
  mkdirSync(join(repo, 'packages', 'empty'), { recursive: true })
  mkdirSync(join(repo, 'packages', 'node_modules'), { recursive: true })
  writeFileSync(
    join(repo, 'packages', 'node_modules', 'package.json'),
    JSON.stringify({ name: 'junk', version: '0.0.1' }),
  )

  const map = collectPackages(repo)
  const desktop = map.get('gif156359098-dsh-desktop-0.1.0.tgz')
  check(
    'scoped 包 tarball 映射',
    !!desktop && desktop.scope === '@gif156359098' && desktop.name === 'dsh-desktop',
    JSON.stringify(desktop),
  )
  const plain = map.get('foo-1.2.3.tgz')
  check(
    '非 scoped 包 tarball 映射',
    !!plain && plain.scope === null && plain.name === 'foo',
    JSON.stringify(plain),
  )
  check(
    'node_modules / 无 package.json 目录被跳过',
    !map.has('junk-0.0.1.tgz') && map.size === 2,
    'size=' + map.size,
  )

  // ---- profilePackageDir -------------------------------------------------
  const p1 = profilePackageDir(prof, 'gif156359098-dsh-desktop-0.1.0.tgz', map)
  check(
    'scoped 顶层目录定位',
    p1 === join(prof, 'node_modules', '@gif156359098', 'dsh-desktop'),
    String(p1),
  )
  const p2 = profilePackageDir(prof, 'foo-1.2.3.tgz', map)
  check('非 scoped 顶层目录定位', p2 === join(prof, 'node_modules', 'foo'), String(p2))
  check('未知 tarball 返回 null', profilePackageDir(prof, 'unknown-0.0.0.tgz', map) === null, '')
} finally {
  rmSync(dir, { recursive: true, force: true })
}

console.log(failures === 0 ? '\n全部通过' : '\n' + failures + ' 个失败')
process.exit(failures === 0 ? 0 : 1)
