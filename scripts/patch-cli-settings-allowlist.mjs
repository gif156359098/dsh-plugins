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
let pkgPath
try {
  pkgPath = require.resolve('@deepseek-ai/dsh-host-apiproxy/package.json')
} catch {
  console.error('Cannot resolve @deepseek-ai/dsh-host-apiproxy — is the dsh CLI installed?')
  process.exit(1)
}
const file = pkgPath.replace(/package\.json$/, 'lib/index.js')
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
const missing = ADD.filter((ns) => !new RegExp('"' + ns + '"').test(block))
if (missing.length === 0) {
  console.log('already patched: ' + ADD.join(', ') + ' present in WEB_SETTINGS_NAMESPACES (' + file + ')')
} else {
  const insert = missing.map((ns) => '\n\t"' + ns + '",').join('')
  const patched = block.replace(/\]$/, insert + '\n]')
  writeFileSync(file, src.slice(0, start) + patched + src.slice(end + 1))
  console.log('patched ' + file + ': added ' + missing.join(', '))
  console.log('NOTE: restart dsh web for the change to take effect.')
}
