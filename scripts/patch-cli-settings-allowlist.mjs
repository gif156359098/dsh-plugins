// Re-apply the WEB_SETTINGS_NAMESPACES allowlist patch to the installed dsh CLI.
// The dsh-host-apiproxy package hard-codes which settings namespaces the Web
// client may read/write (settings.describe/mutate); namespaces absent from the
// list answer settings-not-exposed even though the owning plugin registered
// them. This script adds @sb156359098 namespaces to that list. It is
// idempotent: run again after any dsh CLI update/repair.
//
// Safety: the canonical rebuild rewrites the whole array, so it must never run
// against content it does not understand. Before rebuilding, the array body is
// shape-validated — it may contain ONLY whitespace, double-quoted names and
// commas. Anything else (single quotes, comments, nested brackets, unquoted
// names, spread elements, …) means a future CLI reformatted the array; the
// script aborts with an error instead of silently stripping the CLI's own
// namespaces.
// Usage: node scripts/patch-cli-settings-allowlist.mjs
import { readFileSync, writeFileSync } from 'node:fs'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const ADD = ['at-file', 'turn-status']
const MARKER = 'const WEB_SETTINGS_NAMESPACES = ['
const require = createRequire(import.meta.url)

/**
 * Validate the raw array body (text between the brackets). Accepts ONLY
 * whitespace, double-quoted names and commas; anything else throws with a
 * clear message so the caller aborts instead of rewriting.
 */
export function validateAllowlistBlock(inner) {
  for (const raw of inner.split(',')) {
    const token = raw.trim()
    if (token === '') continue // empty slot (trailing comma / spacing)
    if (!/^"[a-z0-9-]+"$/.test(token)) {
      throw new Error(
        'unexpected content in WEB_SETTINGS_NAMESPACES: ' +
          JSON.stringify(token) +
          '\nExpected the array to contain ONLY whitespace, double-quoted names ([a-z0-9-]+) and commas.' +
          '\nThe CLI layout changed — refusing to rewrite the file (aborting).',
      )
    }
  }
}

/**
 * Locate the WEB_SETTINGS_NAMESPACES array in src, shape-validate its body,
 * and compute the canonical rebuild (every entry comma-terminated, one per
 * line) plus the missing additions. Throws (never rewrites) when the array
 * is not found, unterminated, or contains unrecognized content.
 */
export function rebuildAllowlist(src, add) {
  const start = src.indexOf(MARKER)
  if (start < 0) {
    throw new Error('WEB_SETTINGS_NAMESPACES not found — CLI layout changed? refusing to patch.')
  }
  const innerStart = start + MARKER.length
  const end = src.indexOf(']', innerStart)
  if (end < 0) {
    throw new Error('unterminated WEB_SETTINGS_NAMESPACES array — refusing to patch.')
  }
  const inner = src.slice(innerStart, end)
  validateAllowlistBlock(inner)
  const entries = [...inner.matchAll(/"([a-z0-9-]+)"/g)].map((m) => m[1])
  const missing = add.filter((ns) => !entries.includes(ns))
  // Always rebuild the array canonically — this also repairs a previous run
  // that left the last entry without a trailing comma (a syntax error) or a
  // duplicated semicolon after the closing bracket.
  const rebuilt =
    MARKER + '\n' + [...entries, ...missing].map((ns) => '\t"' + ns + '",').join('\n') + '\n]'
  const tail = src.slice(end + 1)
  const tailNormalized = tail.replace(/^;+/, ';')
  return { start, end, block: src.slice(start, end + 1), rebuilt, tail, tailNormalized, missing }
}

/**
 * Patch one host file in place: read -> validate -> rebuild -> write. Returns
 * { changed, missing } — changed=false when the file is already canonical.
 */
export function patchAllowlistFile(file, add) {
  let src
  try {
    src = readFileSync(file, 'utf8')
  } catch (err) {
    throw new Error('cannot read ' + file + ': ' + err.message)
  }
  const { start, end, block, rebuilt, tail, tailNormalized, missing } = rebuildAllowlist(src, add)
  if (rebuilt === block && tailNormalized === tail) return { changed: false, missing }
  writeFileSync(
    file,
    src.slice(0, start) + rebuilt + tailNormalized + src.slice(end + 1 + tail.length),
  )
  return { changed: true, missing }
}

// Fall back to the known global-install location when the packages are not
// resolvable from this repo (e.g. npm global install with no local node_modules).
// 用 USERPROFILE/APPDATA 现算，别把本机用户名写死（仓库要公开）。
const FALLBACK_HOST = join(
  process.env.APPDATA ?? join(process.env.USERPROFILE ?? '', 'AppData', 'Roaming'),
  'npm',
  'node_modules',
  '@deepseek-ai',
  'dsh',
  'node_modules',
  '@deepseek-ai',
  'dsh-host-apiproxy',
  'lib',
  'index.js',
)

function resolveHostFile() {
  let file
  try {
    const pkgPath = require.resolve('@deepseek-ai/dsh-host-apiproxy/package.json')
    file = pkgPath.replace(/package\.json$/, 'lib/index.js')
  } catch {
    file = FALLBACK_HOST
  }
  if (!existsSync(file)) return null
  return file
}

// Only patch the real CLI when this module is executed directly; importing it
// (as the test script does) must be side-effect free.
const isMain =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href

if (isMain) {
  const file = resolveHostFile()
  if (file === null) {
    console.error('Cannot resolve @deepseek-ai/dsh-host-apiproxy — is the dsh CLI installed?')
    process.exit(1)
  }
  try {
    const { changed, missing } = patchAllowlistFile(file, ADD)
    if (changed) {
      console.log(
        'patched ' +
          file +
          ': added ' +
          missing.join(', ') +
          (missing.length === 0 ? ' (tail normalized)' : ''),
      )
      console.log('NOTE: restart dsh web for the change to take effect.')
    } else {
      console.log(
        'already patched: ' + ADD.join(', ') + ' present in WEB_SETTINGS_NAMESPACES (' + file + ')',
      )
    }
  } catch (err) {
    console.error('patch aborted: ' + err.message)
    process.exit(1)
  }
}
