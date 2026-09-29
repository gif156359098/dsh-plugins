// packages/dsh-usage-stats/scripts/bench-cold-read.mjs
// 用官方 JSONL 后端冷读真实语料，测 wall time / 事件循环最大阻塞 / RSS。不写索引。
// 用法：node --max-old-space-size=4096 scripts/bench-cold-read.mjs [--limit N] [--stride K] [--errors]
import { performance } from 'node:perf_hooks'
import { Context } from '@deepseek-ai/cordis'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'

const mod = await import('@deepseek-ai/dsh-session-persistence-jsonl')
const Backend = mod.default ?? mod.JsonlSessionPersistence ?? mod.SessionPersistenceJsonl
if (typeof Backend !== 'function') {
  console.error('backend export not found; module keys =', Object.keys(mod))
  process.exit(2)
}

const args = process.argv.slice(2)
const argOf = (name, dflt) => {
  const i = args.indexOf(name)
  return i >= 0 ? Number(args[i + 1]) : dflt
}
const LIMIT = argOf('--limit', Number.POSITIVE_INFINITY)
const STRIDE = argOf('--stride', 1)
const SHOW_ERRORS = args.includes('--errors')

let maxBlockMs = 0
let last = performance.now()
const sampler = setInterval(() => {
  const now = performance.now()
  const gap = now - last - 50
  if (gap > maxBlockMs) maxBlockMs = gap
  last = now
}, 50)

const ctx = new Context()
await ctx.plugin(Backend, { root: resolveDshHome() + '/sessions', compression: 'zstd' })
const persistence = ctx.get('sessionPersistence')
if (persistence === undefined) {
  console.error('sessionPersistence unavailable after plugin load')
  process.exit(3)
}

const tList = performance.now()
const all = await persistence.list()
const listMs = performance.now() - tList
const strided = all.filter((_, i) => i % STRIDE === 0)
const targets = Number.isFinite(LIMIT) ? strided.slice(0, LIMIT) : strided

const per = []
const okPer = []
const errCounts = new Map()
const errSamples = []
let rows = 0
let bytes = 0
let failed = 0
const t0 = performance.now()
for (const snap of targets) {
  bytes += typeof snap.sizeBytes === 'number' ? snap.sizeBytes : 0
  const s0 = performance.now()
  let handle
  try {
    handle = await persistence.open(snap.header.id, 'read')
    const read = await handle.read()
    for (const ev of read.events) {
      if (ev.type === 'assistant/message' && ev.data && ev.data.usage) rows += 1
    }
    okPer.push(performance.now() - s0)
  } catch (err) {
    failed += 1
    const key =
      (err && (err.name || err.code)) + ': ' + String((err && err.message) || err).slice(0, 120)
    errCounts.set(key, (errCounts.get(key) || 0) + 1)
    if (SHOW_ERRORS && errSamples.length < 8) {
      errSamples.push({ id: snap.header.id, sizeBytes: snap.sizeBytes, key })
    }
  } finally {
    if (handle !== undefined) await handle.close().catch(() => undefined)
  }
  per.push(performance.now() - s0)
}
const totalMs = performance.now() - t0
clearInterval(sampler)
const pct = (arr, q) => {
  const s = [...arr].sort((a, b) => a - b)
  return Math.round(s[Math.min(s.length - 1, Math.floor(s.length * q))] || 0)
}
console.log(
  JSON.stringify({
    listed: all.length,
    sessions: targets.length,
    rows,
    compressedMb: Math.round(bytes / 1048576),
    listMs: Math.round(listMs),
    totalMs: Math.round(totalMs),
    okMs: Math.round(okPer.reduce((a, b) => a + b, 0)),
    okP50Ms: pct(okPer, 0.5),
    okP95Ms: pct(okPer, 0.95),
    maxBlockMs: Math.round(maxBlockMs),
    peakRssMb: Math.round(process.memoryUsage().rss / 1048576),
    failed,
  }),
)
if (SHOW_ERRORS) {
  console.log('--- error kinds ---')
  for (const [k, n] of [...errCounts.entries()].sort((a, b) => b[1] - a[1])) console.log(n, k)
  console.log('--- samples ---')
  for (const s of errSamples) console.log(JSON.stringify(s))
}
if (typeof ctx.stop === 'function') await ctx.stop()
