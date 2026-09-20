// Usage: node scripts/browser-auth.test.mjs
// 验证 scripts/lib/browser-auth.mjs 的纯逻辑（不接触真实 credentials）：
//   resolveDshHome —— DSH_HOME 解析（空值回退 ~/.dsh、相对路径绝对化）
//   mintAuthCookie —— cookie 名由 authority 派生（同 authority 稳定、不同 authority 不同）、
//                     值为 v1.<body>.<sig> 三段、body 绑定 authority 与 TTL
//   readBrowserSecret —— 文件缺失 / 无该 block 时抛错
// 全部在临时目录中进行；secret 用假值，任何情况下都不打印 cookie 值。
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { mintAuthCookie, readBrowserSecret, resolveDshHome } from './lib/browser-auth.mjs'

let failures = 0
function check(name, condition, detail = '') {
  if (condition) {
    console.log('  ✓ ' + name)
  } else {
    failures += 1
    console.log('  ✗ ' + name + (detail ? ' — ' + detail : ''))
  }
}

console.log('resolveDshHome:')
check('DSH_HOME 未设置 → ~/.dsh', resolveDshHome({}) === path.join(os.homedir(), '.dsh'))
check(
  'DSH_HOME 空白 → ~/.dsh',
  resolveDshHome({ DSH_HOME: '   ' }) === path.join(os.homedir(), '.dsh'),
)
check(
  'DSH_HOME 相对路径 → 绝对化',
  path.isAbsolute(resolveDshHome({ DSH_HOME: 'rel-home' })) &&
    resolveDshHome({ DSH_HOME: 'rel-home' }).endsWith('rel-home'),
)
check(
  'DSH_HOME 带 ~ → 展开到 home',
  resolveDshHome({ DSH_HOME: '~/dsh-test' }) === path.join(os.homedir(), 'dsh-test'),
)

const home = mkdtempSync(path.join(os.tmpdir(), 'dsh-browser-auth-'))
const fakeSecret = Buffer.from('fake-secret-for-test').toString('base64url')
writeFileSync(
  path.join(home, '.credentials.yaml'),
  'client-connection/browser-session:\n  secret: ' + fakeSecret + '\n',
)

console.log('mintAuthCookie:')
const cookie = mintAuthCookie('http://127.0.0.1:3080', { home, now: 1_700_000_000_000 })
check('cookie 值为 v1.<body>.<sig> 三段', cookie.value.split('.').length === 3)
check('cookie 名以 dsh-auth- 开头', cookie.name.startsWith('dsh-auth-'))
check(
  '同 authority → cookie 名稳定',
  cookie.name === mintAuthCookie('http://127.0.0.1:3080', { home, now: 1 }).name,
)
check(
  '不同 authority → cookie 名不同',
  cookie.name !== mintAuthCookie('http://127.0.0.1:9999', { home }).name,
)
const body = JSON.parse(Buffer.from(cookie.value.split('.')[1], 'base64url').toString('utf8'))
check('body 绑定 authority（去 scheme）', body.authority === '127.0.0.1:3080')
check('body 含 version=1', body.version === 1)
check('默认 TTL 为 1 天', body.expiresAt - body.issuedAt === 86_400_000)
check(
  '读不到 secret 时抛错',
  (() => {
    try {
      readBrowserSecret(path.join(os.tmpdir(), 'dsh-browser-auth-missing'))
      return false
    } catch {
      return true
    }
  })(),
)

rmSync(home, { recursive: true, force: true })
console.log(failures === 0 ? '\n全部通过' : '\n失败 ' + failures + ' 项')
process.exit(failures === 0 ? 0 : 1)
