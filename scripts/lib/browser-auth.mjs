/**
 * DSH Web 浏览器认证：从 `$DSH_HOME/.credentials.yaml` 现签 authority 绑定 cookie。
 *
 * 与官方 `dsh-client-connection` 的 BrowserAuth 同构（HMAC-SHA256 over JSON body，
 * v1.<body>.<sig>，cookie 名 = `dsh-auth-` + sha256(authority) 的 base64url）。
 *
 * **铁律：绝不打印 secret 或 cookie 值。** 需要诊断时只打印 cookie 名与长度。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'

/** 解析 DSH_HOME（与官方 @deepseek-ai/dsh-home-paths 同构：trim 后非空才用、`~` 展开、绝对化）。 */
export function resolveDshHome(env = process.env) {
  const raw = typeof env.DSH_HOME === 'string' ? env.DSH_HOME : ''
  const value = raw.trim() === '' ? path.join(os.homedir(), '.dsh') : raw
  const expanded = value.startsWith('~')
    ? path.join(os.homedir(), value.replace(/^~[/\\]?/, ''))
    : value
  return path.resolve(expanded)
}

/** credentials 文件里 client-connection/browser-session 的 secret（base64url）。 */
export function readBrowserSecret(home = resolveDshHome()) {
  const file = path.join(home, '.credentials.yaml')
  const raw = fs.readFileSync(file, 'utf8')
  const block = raw
    .split(/\n(?=\S)/)
    .find((entry) => entry.includes('client-connection/browser-session'))
  const secret = /secret:\s*([A-Za-z0-9_-]+)/.exec(block ?? '')?.[1]
  if (!secret) {
    throw new Error('credentials 里找不到 client-connection/browser-session 的 secret: ' + file)
  }
  return secret
}

/**
 * 现签一个浏览器认证 cookie。
 * @param {string} origin 形如 `http://127.0.0.1:3080`（authority 绑定，端口敏感）
 * @param {{home?: string, ttlMs?: number, now?: number}} [options]
 * @returns {{name: string, value: string, authority: string}}
 */
export function mintAuthCookie(origin, options = {}) {
  const authority = origin.replace(/^https?:\/\//, '')
  const secret = Buffer.from(readBrowserSecret(options.home), 'base64url')
  const issuedAt = options.now ?? Date.now()
  const body = Buffer.from(
    JSON.stringify({
      version: 1,
      authority,
      issuedAt,
      expiresAt: issuedAt + (options.ttlMs ?? 86_400_000),
    }),
  ).toString('base64url')
  const sig = crypto.createHmac('sha256', secret).update(body).digest('base64url')
  const name = 'dsh-auth-' + crypto.createHash('sha256').update(authority).digest('base64url')
  return { name, value: 'v1.' + body + '.' + sig, authority }
}
