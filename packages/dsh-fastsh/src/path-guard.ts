import { existsSync, realpathSync, statSync } from 'node:fs'
import path from 'node:path'
import { ToolError, type SandboxMode } from './types.js'

const RESERVED_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i

function samePath(a: string, b: string): boolean {
  const normA = path.resolve(a)
  const normB = path.resolve(b)
  return process.platform === 'win32'
    ? normA.toLowerCase() === normB.toLowerCase()
    : normA === normB
}

export function isInside(root: string, target: string): boolean {
  const resolvedRoot = path.resolve(root)
  const resolvedTarget = path.resolve(target)
  const rel = path.relative(resolvedRoot, resolvedTarget)
  if (rel === '') return true
  if (path.isAbsolute(rel)) return false
  return rel !== '..' && !rel.startsWith('..' + path.sep) && !rel.startsWith('../')
}

function realpathOfExisting(target: string): string | undefined {
  let current = path.resolve(target)
  const suffix: string[] = []
  for (;;) {
    try {
      const real = realpathSync.native(current)
      return suffix.length > 0 ? path.join(real, ...suffix.reverse()) : real
    } catch {
      const parent = path.dirname(current)
      if (parent === current) return undefined
      suffix.push(path.basename(current))
      current = parent
    }
  }
}

function validateSegments(raw: string): void {
  if (raw.startsWith('\\\\') || raw.startsWith('//')) {
    throw new ToolError('E_PATH_OUTSIDE_WORKSPACE', `UNC paths are not allowed: ${raw}`)
  }
  const normalized = raw.replace(/\\/g, '/')
  for (const segment of normalized.split('/')) {
    if (segment === '' || segment === '.' || segment === '..') continue
    if (process.platform === 'win32') {
      if (/[ .]$/.test(segment)) {
        throw new ToolError(
          'E_INVALID_ARGS',
          `path segment has a trailing dot or space: ${segment}`,
        )
      }
      const base = segment.split(':')[0]
      if (RESERVED_NAME.test(base)) {
        throw new ToolError(
          'E_INVALID_ARGS',
          `path uses a reserved Windows device name: ${segment}`,
        )
      }
    }
  }
}

export interface PathPolicy {
  mode: SandboxMode
  workspaceRoot: string
  additionalWritableRoots?: readonly string[]
}

export interface GuardedPath {
  /** 传给 FastSH/Node 的绝对路径（词法解析后）。 */
  absolute: string
  /** 真实路径（解析 symlink/junction 后）。 */
  real: string
}

/** 把用户传入路径解析为工作区内的绝对路径并校验符号链接逃逸。 */
export function guardPath(
  rawPath: string,
  baseDir: string,
  policy: PathPolicy,
  access: 'read' | 'write',
): GuardedPath {
  if (typeof rawPath !== 'string' || rawPath.trim() === '') {
    throw new ToolError('E_INVALID_ARGS', 'path must be a non-empty string')
  }
  validateSegments(rawPath)
  const absolute = path.resolve(baseDir, rawPath)
  const real = realpathOfExisting(absolute) ?? absolute
  const workspaceRoot = path.resolve(policy.workspaceRoot)
  const realRoot = realpathOfExisting(workspaceRoot) ?? workspaceRoot
  if (policy.mode === 'danger-full-access') {
    return { absolute, real }
  }
  if (access === 'read') {
    if (!isInside(workspaceRoot, absolute) && !isInside(realRoot, real)) {
      throw new ToolError(
        'E_PATH_OUTSIDE_WORKSPACE',
        `path is outside the workspace root: ${rawPath}`,
      )
    }
    if (isInside(workspaceRoot, absolute) && !isInside(realRoot, real)) {
      throw new ToolError(
        'E_SYMLINK_ESCAPE',
        `path resolves outside the workspace root via symlink: ${rawPath}`,
      )
    }
    return { absolute, real }
  }
  if (policy.mode === 'read-only') {
    throw new ToolError('E_SANDBOX_READ_ONLY', 'the workspace is read-only; writes are not allowed')
  }
  const writableRoots = [workspaceRoot, ...(policy.additionalWritableRoots ?? [])]
  const writableRealRoots = writableRoots.map(
    (root) => realpathOfExisting(root) ?? path.resolve(root),
  )
  const lexicallyInside = writableRoots.some((root) => isInside(root, absolute))
  const reallyInside = writableRealRoots.some((root) => isInside(root, real))
  if (!lexicallyInside && !reallyInside) {
    throw new ToolError(
      'E_PATH_OUTSIDE_WORKSPACE',
      `path is outside the writable roots: ${rawPath}`,
    )
  }
  if (lexicallyInside && !reallyInside) {
    throw new ToolError(
      'E_SYMLINK_ESCAPE',
      `path resolves outside the writable roots via symlink: ${rawPath}`,
    )
  }
  // 已存在的目标若是符号链接且指向外部，拒绝写入
  if (existsSync(absolute)) {
    try {
      const lstatReal = realpathSync.native(absolute)
      if (!writableRealRoots.some((root) => isInside(root, lstatReal))) {
        throw new ToolError(
          'E_SYMLINK_ESCAPE',
          `path resolves outside the writable roots via symlink: ${rawPath}`,
        )
      }
      const stat = statSync(absolute)
      if (stat.isDirectory()) {
        throw new ToolError('E_INVALID_ARGS', `target is a directory: ${rawPath}`)
      }
    } catch (error) {
      if (error instanceof ToolError) throw error
    }
  }
  return { absolute, real }
}

/** 校验 cwd 不会把执行范围带出工作区（danger-full-access 不限制）。 */
export function guardCwd(rawCwd: string, baseDir: string, policy: PathPolicy): string {
  if (typeof rawCwd !== 'string' || rawCwd.trim() === '') return path.resolve(baseDir)
  validateSegments(rawCwd)
  const absolute = path.resolve(baseDir, rawCwd)
  if (policy.mode === 'danger-full-access') return absolute
  const workspaceRoot = path.resolve(policy.workspaceRoot)
  const realRoot = realpathOfExisting(workspaceRoot) ?? workspaceRoot
  const real = realpathOfExisting(absolute)
  if (!isInside(workspaceRoot, absolute)) {
    throw new ToolError('E_PATH_OUTSIDE_WORKSPACE', `cwd is outside the workspace root: ${rawCwd}`)
  }
  if (real === undefined) {
    throw new ToolError('E_NOT_FOUND', `cwd does not exist: ${rawCwd}`)
  }
  if (!isInside(realRoot, real)) {
    throw new ToolError('E_SYMLINK_ESCAPE', `cwd resolves outside the workspace root: ${rawCwd}`)
  }
  try {
    if (!statSync(real).isDirectory()) {
      throw new ToolError('E_INVALID_ARGS', `cwd is not a directory: ${rawCwd}`)
    }
  } catch (error) {
    if (error instanceof ToolError) throw error
    throw new ToolError('E_NOT_FOUND', `cwd does not exist: ${rawCwd}`)
  }
  return absolute
}

export function samePathForTest(a: string, b: string): boolean {
  return samePath(a, b)
}
