#!/usr/bin/env node
/**
 * 校验三个本地性能补丁是否真的被 dsh web 发给了浏览器（服务端按请求读盘）。
 * 用法：node scripts/verify-dsh-local-patches.mjs
 * 前置：DSH 服务在 127.0.0.1:3080 运行（认证 cookie 由 credentials 现签，不打印任何密钥）。
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import crypto from 'node:crypto'

const ORIGIN = process.env.DSH_ORIGIN || 'http://127.0.0.1:3080'
const authority = ORIGIN.replace(/^https?:\/\//, '')

/** 与 dsh-client-connection 的 BrowserAuth 同构：用 credentials 里的 secret 现签 cookie */
function mintCookie() {
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  const credFile = path.join(home, '.credentials.yaml')
  const raw = fs.readFileSync(credFile, 'utf8')
  const block = raw.split(/\n(?=\S)/).find((b) => b.includes('client-connection/browser-session'))
  const secretB64 = /secret:\s*([A-Za-z0-9_-]+)/.exec(block ?? '')?.[1]
  if (!secretB64)
    throw new Error('credentials 里找不到 client-connection/browser-session 的 secret')
  const secret = Buffer.from(secretB64, 'base64url')
  const body = Buffer.from(
    JSON.stringify({
      version: 1,
      authority,
      issuedAt: Date.now(),
      expiresAt: Date.now() + 86400000,
    }),
  ).toString('base64url')
  const sig = crypto.createHmac('sha256', secret).update(body).digest('base64url')
  const name = 'dsh-auth-' + crypto.createHash('sha256').update(authority).digest('base64url')
  return [name, 'v1.' + body + '.' + sig]
}

const [cookieName, cookieValue] = mintCookie()
const headers = { cookie: cookieName + '=' + cookieValue }
const html = await (await fetch(ORIGIN + '/', { headers })).text()
const urls = [
  ...new Set(
    [...html.matchAll(/(?:src|href)="([^"]*\/plugins\/[^"]*)"/g)].map((m) =>
      m[1].replace(/&amp;/g, '&'),
    ),
  ),
]
if (urls.length === 0) {
  console.log('✗ 没能从 index.html 里解析出 /plugins/ 资源（服务未运行？认证失败？）')
  process.exit(1)
}

const seen = { window: false, gate: false, unmountNode: false, unmountReasoning: false }
for (const u of urls) {
  const text = await (await fetch(ORIGIN + u, { headers })).text()
  seen.window ||= text.includes('maxMessages: 12')
  seen.gate ||= !text.includes('&& !historyIncomplete;')
  seen.unmountNode ||= text.includes('children: processHidden ? null :')
  seen.unmountReasoning ||= text.includes('children: hidden ? null : children')
}
const rows = [
  ['session-window (maxMessages: 12)', seen.window, true],
  ['fold-gate      (去掉 !historyIncomplete)', seen.gate, true],
  // 2026-09-20 实验结论：hidden="until-found" 已足够阻止冻结（隐藏即不被绘制），
  // 因此 ③ 折叠真卸载不再是性能必需 —— 保持关闭可保留 Ctrl+F 查找能力。
  ['fold-unmount   (ChatNodeSeat 不渲染)', seen.unmountNode, false],
  ['fold-unmount   (ProcessReasoning 不渲染)', seen.unmountReasoning, false],
]
for (const [name, ok, required] of rows)
  console.log((ok ? '✓ ' : required ? '✗ ' : '· ') + name + (required ? '' : '（可选，建议关闭）'))
const requiredOk = rows.filter(([, , required]) => required).every(([, ok]) => ok)
console.log(
  requiredOk
    ? '\n必需补丁已在服务端生效 —— 浏览器 Ctrl+F5 刷新后即可。'
    : '\n有必需补丁未生效：先 node scripts/dsh-local-patches.mjs --apply，再 Ctrl+F5。',
)
process.exit(requiredOk ? 0 : 1)
