// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  compareSemver,
  compareVersionStrings,
  formatSemver,
  isCompatibleFastsh,
  isCompatibleVersionString,
  isManagedVersionName,
  parseReleaseTag,
  parseSemver,
} from '../src/engine/semver.js'
import {
  FASTSH_X64_ASSET,
  parseChecksumFile,
  parseReleases,
  selectLatestCompatible,
} from '../src/engine/github.js'

describe('semver', () => {
  it('parses plain and tagged versions', () => {
    expect(parseSemver('2.0.3')).toEqual([2, 0, 3])
    expect(parseSemver('v2.0.3')).toEqual([2, 0, 3])
    expect(parseSemver('2.0')).toBeUndefined()
    expect(parseReleaseTag('v2.1.0-rc.1')).toEqual({ version: [2, 1, 0], prerelease: true })
    expect(parseReleaseTag('v2.1.0')).toEqual({ version: [2, 1, 0], prerelease: false })
  })

  it('compares versions and formats them', () => {
    expect(formatSemver([2, 0, 3])).toBe('2.0.3')
    expect(compareSemver([2, 0, 3], [2, 0, 2])).toBe(1)
    expect(compareSemver([2, 0, 3], [2, 0, 3])).toBe(0)
    expect(compareVersionStrings('2.0.10', '2.0.9')).toBe(1)
    expect(compareVersionStrings('2.0', '2.0.9')).toBeUndefined()
  })

  it('enforces the compatible range >= 2.0.1 < 3.0.0', () => {
    expect(isCompatibleFastsh([2, 0, 1])).toBe(true)
    expect(isCompatibleFastsh([2, 9, 9])).toBe(true)
    expect(isCompatibleFastsh([2, 0, 0])).toBe(false)
    expect(isCompatibleFastsh([1, 6, 0])).toBe(false)
    expect(isCompatibleFastsh([3, 0, 0])).toBe(false)
    expect(isCompatibleVersionString('2.0.3')).toBe(true)
    expect(isCompatibleVersionString('3.0.0')).toBe(false)
    expect(isManagedVersionName('2.0.3')).toBe(true)
    expect(isManagedVersionName('../evil')).toBe(false)
  })
})

const sha = 'a'.repeat(64)
const shaB = 'b'.repeat(64)

function release(tag: string, overrides: Record<string, unknown> = {}) {
  return {
    tag_name: tag,
    published_at: '2026-12-20T00:00:00Z',
    assets: [
      {
        name: FASTSH_X64_ASSET,
        size: 123,
        digest: `sha256:${sha}`,
        browser_download_url: `https://example.test/${tag}/${FASTSH_X64_ASSET}`,
      },
    ],
    ...overrides,
  }
}

describe('GitHub release selection', () => {
  it('parses releases and ignores malformed entries', () => {
    const releases = parseReleases([release('v2.0.3'), { tag_name: 'nope' }, null])
    expect(releases).toHaveLength(1)
    expect(releases[0]?.version).toEqual([2, 0, 3])
    expect(releases[0]?.assets[0]?.digest).toBe(sha)
  })

  it('picks the highest compatible stable release and ignores prereleases/drafts', () => {
    const releases = parseReleases([
      release('v2.0.1'),
      release('v2.0.3'),
      release('v2.0.2'),
      release('v2.0.4-rc.1'),
      release('v2.9.0', { draft: true }),
      release('v2.0.5', { prerelease: true }),
      release('v1.6.0'),
    ])
    const selection = selectLatestCompatible(releases)
    expect(selection.latestCompatible?.version).toBe('2.0.3')
    expect(selection.compatibleReleases.map((entry) => entry.version)).toEqual([
      '2.0.3',
      '2.0.2',
      '2.0.1',
    ])
    expect(selection.requiresPluginUpgrade).toBe(false)
    expect(selection.latestStableAny).toBe('2.0.3')
  })

  it('skips compatible releases without the x64 asset', () => {
    const releases = parseReleases([release('v2.0.3', { assets: [] }), release('v2.0.1')])
    const selection = selectLatestCompatible(releases)
    expect(selection.latestCompatible?.version).toBe('2.0.1')
  })

  it('flags requiresPluginUpgrade when a 3.x stable release exists', () => {
    const releases = parseReleases([release('v2.0.3'), release('v3.0.0')])
    const selection = selectLatestCompatible(releases)
    expect(selection.latestCompatible?.version).toBe('2.0.3')
    expect(selection.requiresPluginUpgrade).toBe(true)
    expect(selection.latestStableAny).toBe('3.0.0')
  })

  it('flags requiresPluginUpgrade even when every stable release is >= 3.0.0', () => {
    const selection = selectLatestCompatible(parseReleases([release('v3.0.0'), release('v3.1.0')]))
    expect(selection.latestCompatible).toBeNull()
    expect(selection.requiresPluginUpgrade).toBe(true)
    expect(selection.latestStableAny).toBe('3.1.0')
  })

  it('parses SHA256SUMS.txt entries', () => {
    const text = `${shaB}  other.exe\n${sha} *${FASTSH_X64_ASSET}\n`
    expect(parseChecksumFile(text, FASTSH_X64_ASSET)).toBe(sha)
    expect(parseChecksumFile(text, 'missing.exe')).toBeNull()
  })
})
