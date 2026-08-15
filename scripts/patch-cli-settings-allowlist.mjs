// Re-apply the WEB_SETTINGS_NAMESPACES allowlist patch to the installed dsh CLI.
// The dsh-host-apiproxy package hard-codes which settings namespaces the Web
// client may read/write (settings.describe/mutate); namespaces absent from the
// list answer settings-not-exposed even though the owning plugin registered
// them. This script adds @dsh-plugins namespaces to that list. It is
// idempotent: run again after any dsh CLI update/repair.
// Usage: node scripts/patch-cli-settings-allowlist.mjs
import { readFileSync, writeFileSync } from 'node:fs'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'

const ADD = ['at-file', 'turn-status', 'usage-stats']
const require = createRequire(import.meta.url)
// Fall back to the known global-install location when the packages are not
// resolvable from this repo (e.g. npm global install with no local node_modules).
const FALLBACK_HOST = 'C:/Users/tester\\AppData\\Roaming\\npm\\node_modules\\@deepseek-ai\\dsh\\node_modules\\@deepseek-ai\\dsh-host-apiproxy\\lib\\index.js'
let file
try {
  const pkgPath = require.resolve('@deepseek-ai/dsh-host-apiproxy/package.json')
  file = pkgPath.replace(/package\.json$/, 'lib/index.js')
} catch {
  file = FALLBACK_HOST
}
if (!existsSync(file)) {
  console.error('Cannot resolve @deepseek-ai/dsh-host-apiproxy — is the dsh CLI installed?')
  process.exit(1)
}
if (!existsSync(file)) {
  console.error('apiproxy main not found at ' + file)
  process.exit(1)
}
const src = readFileSync(file, 'utf8')
const start = src.indexOf('const WEB_SETTINGS_NAMESPACES = [')
if (start < 0) {
  console.error('WEB_SETTINGS_NAMESPACES not found in ' + file + ' — CLI layout changed?')
  process.exit(1)
}
const end = src.indexOf(']', start)
const block = src.slice(start, end + 1)
// Parse the existing entries and REBUILD the array canonically (every entry
// comma-terminated). Rebuilding — rather than inserting before the closing
// bracket — is robust against a previous run that left the last entry without
// a trailing comma, which would otherwise produce a SyntaxError.
const entries = [...block.matchAll(/"([a-z0-9-]+)"/g)].map((m) => m[1])
const missing = ADD.filter((ns) => !entries.includes(ns))
// Always rebuild the array canonically — this also repairs a previous run
// that left the last entry without a trailing comma (a syntax error) or a
// duplicated semicolon after the closing bracket.
const rebuilt = 'const WEB_SETTINGS_NAMESPACES = [\n' + [...entries, ...missing].map((ns) => '\t"' + ns + '",').join('\n') + '\n]'
const tail = src.slice(end + 1)
const tailNormalized = tail.replace(/^;+/, ';')
if (rebuilt === block && tailNormalized === tail) {
  console.log('already patched: ' + ADD.join(', ') + ' present in WEB_SETTINGS_NAMESPACES (' + file + ')')
} else {
  writeFileSync(file, src.slice(0, start) + rebuilt + tailNormalized + src.slice(end + 1 + tail.length))
  console.log('patched ' + file + ': added ' + missing.join(', ') + (missing.length === 0 && rebuilt === block ? ' (tail normalized)' : ''))
  console.log('NOTE: restart dsh web for the change to take effect.')
}
