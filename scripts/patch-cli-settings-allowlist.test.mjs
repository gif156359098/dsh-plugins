// Usage: node scripts/patch-cli-settings-allowlist.test.mjs
// Verifies the allowlist patch script's shape validation + canonical rebuild
// against TEMP COPIES. A well-formed array is rebuilt canonically and
// idempotently; a reformatted array (single quotes, comments, nested
// brackets, unquoted names) ABORTS with an error instead of being silently
// rewritten — the canonical rebuild must never strip content it does not
// understand.
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  validateAllowlistBlock,
  rebuildAllowlist,
  patchAllowlistFile,
} from './patch-cli-settings-allowlist.mjs'

const ADD = ['at-file', 'turn-status']
const dir = mkdtempSync(join(tmpdir(), 'usage-allowlist-test-'))
let failures = 0
const check = (name, ok, detail) => {
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' — ' + detail : ''))
  if (!ok) failures += 1
}

const file = join(dir, 'bundle.js')
const writeFake = (text) => writeFileSync(file, text)

try {
  // --- canonical rebuild on a well-formed array ---------------------------
  writeFake('const WEB_SETTINGS_NAMESPACES = ["foo", "bar"]\n')
  const r1 = patchAllowlistFile(file, ADD)
  check(
    'valid array is patched',
    r1.changed === true && r1.missing.length === 2,
    JSON.stringify(r1),
  )
  let text = readFileSync(file, 'utf8')
  check(
    'patched array contains all plugin namespaces',
    ['at-file', 'turn-status', 'foo', 'bar'].every((n) => text.includes('"' + n + '"')),
    text.split('\n')[1] || '',
  )
  check(
    'patched array is canonical (one entry per line, trailing commas)',
    /^const WEB_SETTINGS_NAMESPACES = \[\n(\t"[a-z0-9-]+",\n)+]\n?$/.test(text),
    '',
  )
  // idempotence
  const before = text
  const r2 = patchAllowlistFile(file, ADD)
  check(
    'second apply is a no-op',
    r2.changed === false && readFileSync(file, 'utf8') === before,
    '',
  )

  // --- shape validation aborts instead of rewriting -----------------------
  const rejectCases = [
    ['single-quoted names', 'const WEB_SETTINGS_NAMESPACES = [\'foo\', "bar"]\n'],
    ['comment inside array', 'const WEB_SETTINGS_NAMESPACES = ["foo", /* keep */ "bar"]\n'],
    ['nested brackets', 'const WEB_SETTINGS_NAMESPACES = ["foo", ["bar"]]\n'],
    ['unquoted name', 'const WEB_SETTINGS_NAMESPACES = [foo, "bar"]\n'],
    ['uppercase name', 'const WEB_SETTINGS_NAMESPACES = ["Foo"]\n'],
  ]
  for (const [name, src] of rejectCases) {
    writeFake(src)
    const before = readFileSync(file, 'utf8')
    let threw = null
    try {
      patchAllowlistFile(file, ADD)
    } catch (err) {
      threw = err
    }
    check(
      'aborts on ' + name,
      threw !== null && /unexpected content/.test(threw.message),
      threw ? threw.message.split('\n')[0] : 'no throw',
    )
    check(name + ' leaves the file untouched', readFileSync(file, 'utf8') === before, '')
  }

  // --- missing / unterminated markers --------------------------------------
  writeFake('const OTHER = []\n')
  let threw = null
  try {
    rebuildAllowlist(readFileSync(file, 'utf8'), ADD)
  } catch (err) {
    threw = err
  }
  check(
    'aborts when WEB_SETTINGS_NAMESPACES is missing',
    threw !== null && /not found/.test(threw.message),
    threw ? threw.message : 'no throw',
  )

  writeFake('const WEB_SETTINGS_NAMESPACES = ["foo"\n')
  threw = null
  try {
    rebuildAllowlist(readFileSync(file, 'utf8'), ADD)
  } catch (err) {
    threw = err
  }
  check(
    'aborts on unterminated array',
    threw !== null && /unterminated/.test(threw.message),
    threw ? threw.message : 'no throw',
  )

  // --- validateAllowlistBlock unit checks ----------------------------------
  check(
    'validate: empty body ok',
    (() => {
      try {
        validateAllowlistBlock('')
        return true
      } catch {
        return false
      }
    })(),
    '',
  )
  check(
    'validate: whitespace+commas+quoted names ok',
    (() => {
      try {
        validateAllowlistBlock(' \n\t"a",  "b-c", \n')
        return true
      } catch {
        return false
      }
    })(),
    '',
  )
  check(
    'validate: single quotes rejected',
    (() => {
      try {
        validateAllowlistBlock("'a'")
        return false
      } catch {
        return true
      }
    })(),
    '',
  )

  // --- repair semantics preserved ------------------------------------------
  // previous run left the last entry without a trailing comma + doubled semicolon tail
  writeFake('const WEB_SETTINGS_NAMESPACES = ["at-file", "turn-status"];;\n')
  const r3 = patchAllowlistFile(file, ADD)
  text = readFileSync(file, 'utf8')
  check(
    'repairs missing trailing comma + doubled semicolon tail',
    r3.changed === true &&
      /\t"turn-status",\n];\n$/.test(text) &&
      /^;\n/.test(text.slice(text.indexOf(']') + 1)),
    '',
  )
  check(
    'repair keeps file parseable',
    (() => {
      try {
        new Function(text)
        return true
      } catch {
        return false
      }
    })(),
    '',
  )
} finally {
  rmSync(dir, { recursive: true, force: true })
}

process.exit(failures === 0 ? 0 : 1)
