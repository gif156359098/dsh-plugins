/** FastSH 版本语义：兼容范围 >= 2.0.1 < 3.0.0（与 fastsh/resolve.ts 的版本门槛一致）。 */
export type Semver = readonly [number, number, number]

export const MIN_FASTSH_VERSION = '2.0.1'
export const MAX_FASTSH_VERSION_EXCLUSIVE = '3.0.0'

export interface ParsedTag {
  version: Semver
  prerelease: boolean
}

export function parseSemver(input: string): Semver | undefined {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(input.trim())
  if (match === null) return undefined
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

export function parseReleaseTag(input: string): ParsedTag | undefined {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(
    input.trim(),
  )
  if (match === null) return undefined
  return {
    version: [Number(match[1]), Number(match[2]), Number(match[3])],
    prerelease: match[4] !== undefined,
  }
}

export function formatSemver(version: Semver): string {
  return `${version[0]}.${version[1]}.${version[2]}`
}

export function compareSemver(a: Semver, b: Semver): number {
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1
  }
  return 0
}

export function compareVersionStrings(a: string, b: string): number | undefined {
  const left = parseSemver(a)
  const right = parseSemver(b)
  if (left === undefined || right === undefined) return undefined
  return compareSemver(left, right)
}

/** 兼容范围：major === 2 且 (minor > 0 或 patch >= 1)，即 >= 2.0.1 < 3.0.0。 */
export function isCompatibleFastsh(version: Semver): boolean {
  return version[0] === 2 && (version[1] > 0 || version[2] >= 1)
}

export function isCompatibleVersionString(version: string): boolean {
  const parsed = parseSemver(version)
  return parsed !== undefined && isCompatibleFastsh(parsed)
}

export function isManagedVersionName(version: string): boolean {
  return parseSemver(version) !== undefined
}
