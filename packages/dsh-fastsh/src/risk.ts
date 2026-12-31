/** 高危命令分类与只读白名单（fail-closed）。 */

export type RiskLevel = 'read' | 'write' | 'high'

export interface RiskAssessment {
  level: RiskLevel
  reason: string
}

const HIGH_RISK_PATTERNS: readonly { pattern: RegExp; reason: string }[] = [
  { pattern: /\brm\s+(-[a-zA-Z]*[rf][a-zA-Z]*\s+)+/, reason: 'recursive/forced rm' },
  {
    pattern: /\brm\s+-[a-zA-Z]*r[a-zA-Z]*f|\brm\s+-[a-zA-Z]*f[a-zA-Z]*r/,
    reason: 'recursive/forced rm',
  },
  { pattern: /\brm\s+-[a-zA-Z]*r/, reason: 'recursive rm' },
  { pattern: /\b(rd|rmdir)\s+\/s\b/i, reason: 'recursive directory removal' },
  { pattern: /\bdel\s+\/[a-z]*[fsq]/i, reason: 'forced del' },
  {
    pattern: /\b(format|mkfs(\.\w+)?|diskpart|bcdedit|takeown|icacls)\b/i,
    reason: 'disk or ACL modification',
  },
  { pattern: /\bdd\s+if=/i, reason: 'raw disk write' },
  { pattern: /\b(shutdown|reboot|poweroff|halt)\b/i, reason: 'system power control' },
  {
    pattern:
      /\b(reg\s+(delete|add)|sc\s+delete|setx|taskkill|Stop-Process|Remove-Item|Clear-Item)\b/i,
    reason: 'system or registry modification',
  },
  {
    pattern: /\bgit\s+(push\s+(--force|-f)|reset\s+--hard|clean\s+-[a-zA-Z]*f)/i,
    reason: 'destructive git operation',
  },
  {
    pattern:
      /\b(curl|wget|iwr|Invoke-WebRequest)\b[^|]*\|\s*(sh|bash|iex|Invoke-Expression|node|python)\b/i,
    reason: 'pipe download into interpreter',
  },
  {
    pattern: /\b(powershell|pwsh)\b[^\n]*(-enc|-EncodedCommand)\b/i,
    reason: 'encoded PowerShell command',
  },
  { pattern: /\b(npm|pnpm|yarn)\s+publish\b/i, reason: 'package publication' },
  { pattern: /\bnet\s+user\b/i, reason: 'user account modification' },
  { pattern: /\b(chmod|chown)\s+-R\b/i, reason: 'recursive permission change' },
  { pattern: /\b(wsl|sudo|runas)\b/i, reason: 'privileged or nested execution' },
]

const READ_ONLY_COMMANDS = new Set([
  'ls',
  'dir',
  'pwd',
  'echo',
  'cat',
  'head',
  'tail',
  'type',
  'wc',
  'grep',
  'rg',
  'find',
  'fd',
  'stat',
  'du',
  'which',
  'where',
  'whoami',
  'hostname',
  'uname',
  'date',
  'env',
  'printenv',
  'sort',
  'uniq',
  'cut',
  'tr',
  'nl',
  'tree',
  'jq',
  'diff',
  'sha256sum',
  'md5sum',
  'basename',
  'dirname',
  'realpath',
  'readlink',
  'test',
  'true',
  'false',
  'seq',
  'printf',
  'id',
  'slice',
  'outline',
  'compact',
  'file',
  'ps',
  'tasklist',
  'netstat',
  'ipconfig',
  'ver',
  'sed',
  'awk',
  'cd',
  'pushd',
  'popd',
  'set',
  'export',
  'node',
  'pnpm',
  'npm',
  'git',
  'fastsh',
])

const MUTATING_FLAG_PATTERNS: readonly RegExp[] = [
  /\btee\b/,
  /\bsed\b[^\n]*\s-i\b/,
  /\bsed\b[^\n]*--in-place\b/,
  /\bawk\b[^\n]*\bsystem\s*\(/,
  /\bfind\b[^\n]*-(delete|exec|execdir|ok|fprint|fprintf|fls)\b/,
  /\bfd\b[^\n]*\s(?:-x\b|-X\b|--exec(?:-batch)?\b)/,
  /\brg\b[^\n]*\s--pre(?:=|\s|$)/,
  /\bsort\b[^\n]*\s(?:-o\S*|--output(?:=|\s|$)|--compress-program(?:=|\s|$))/,
  /\bgit\b[^\n]*(?:--output(?:=|\s|$)|--ext-diff\b|--textconv\b)/,
  /\bdate\b[^\n]*\s(?:-s\b|--set(?:=|\s|$))/,
  /\bxargs\b/,
  /\btouch\b/,
  /\bmkdir\b/,
  /\brm\b/,
  /\bcp\b/,
  /\bmv\b/,
  /\bln\b/,
  /\bchmod\b/,
  /\bchown\b/,
  /\bcurl\b[^\n]*(-o|-O|--output)\b/,
  /\bwget\b/,
  /\bgit\s+(commit|add|rm|mv|checkout|switch|merge|rebase|stash|tag|branch\s+-[dDmM]|config|init|clone|pull|fetch|apply|am|restore|reset)/,
]

const SED_ADDRESS = '(?:\\d+|\\$|\\/(?:\\\\.|[^/\\\\])*\\/)'
const SAFE_SED_SCRIPT = new RegExp(
  `^(?:\\s*(?:${SED_ADDRESS}(?:\\s*,\\s*${SED_ADDRESS})?)?\\s*[pqd=ln]\\s*;?)*$`,
)

/** 把命令行拆成 shell token（去引号，仅用于参数检查）。 */
function splitTokens(segment: string): string[] {
  const tokens: string[] = []
  let current = ''
  let quote: '"' | "'" | null = null
  let started = false
  for (let i = 0; i < segment.length; i++) {
    const ch = segment[i]
    if (quote !== null) {
      if (ch === quote) {
        quote = null
      } else if (quote === '"' && ch === '\\' && i + 1 < segment.length) {
        current += segment[++i]
      } else {
        current += ch
      }
      started = true
      continue
    }
    if (ch === "'" || ch === '"') {
      quote = ch
      started = true
      continue
    }
    if (ch === '\\' && i + 1 < segment.length) {
      current += segment[++i]
      started = true
      continue
    }
    if (/\s/.test(ch)) {
      if (started) {
        tokens.push(current)
        current = ''
        started = false
      }
      continue
    }
    current += ch
    started = true
  }
  if (started) tokens.push(current)
  return tokens
}

/** 按未加引号的 shell 控制符切段；引号内的 | ; & 不切。 */
function splitSegments(command: string): string[] {
  const segments: string[] = []
  let current = ''
  let quote: '"' | "'" | null = null
  for (let i = 0; i < command.length; i++) {
    const ch = command[i]
    if (quote !== null) {
      current += ch
      if (quote === '"' && ch === '\\' && i + 1 < command.length) {
        current += command[++i]
        continue
      }
      if (ch === quote) quote = null
      continue
    }
    if (ch === "'" || ch === '"') {
      quote = ch
      current += ch
      continue
    }
    if (ch === '\\' && i + 1 < command.length) {
      current += ch + command[++i]
      continue
    }
    if (ch === ';' || ch === '\n') {
      segments.push(current)
      current = ''
      continue
    }
    if (ch === '&') {
      if (command[i + 1] === '&') {
        segments.push(current)
        current = ''
        i++
        continue
      }
      const prev = i > 0 ? command[i - 1] : ''
      if (command[i + 1] === '>' || prev === '>') {
        current += ch
        continue
      }
      segments.push(current)
      current = ''
      continue
    }
    if (ch === '|') {
      segments.push(current)
      current = ''
      if (command[i + 1] === '|') i++
      continue
    }
    current += ch
  }
  segments.push(current)
  return segments.map((segment) => segment.trim()).filter((segment) => segment !== '')
}

/** 未在单引号内的变量/命令替换与反引号无法静态证明只读。 */
function hasUnsafeSubstitution(command: string): boolean {
  let quote: '"' | "'" | null = null
  for (let i = 0; i < command.length; i++) {
    const ch = command[i]
    if (quote === "'") {
      if (ch === "'") quote = null
      continue
    }
    if (quote === '"') {
      if (ch === '\\') {
        i++
        continue
      }
      if (ch === '"') {
        quote = null
        continue
      }
    } else if (ch === "'" || ch === '"') {
      quote = ch
      continue
    }
    if (ch === '\\') {
      i++
      continue
    }
    if (ch === '`') return true
    if (ch === '$') {
      const next = command[i + 1]
      if (next !== undefined && (next === '(' || next === '{' || /[A-Za-z0-9_]/.test(next))) {
        return true
      }
    }
  }
  return false
}

/** 引号外的单重/追加重定向（文件描述符复制 >& 除外）视为写操作。 */
function hasUnquotedRedirection(command: string): boolean {
  let quote: '"' | "'" | null = null
  for (let i = 0; i < command.length; i++) {
    const ch = command[i]
    if (quote === "'") {
      if (ch === "'") quote = null
      continue
    }
    if (quote === '"') {
      if (ch === '\\') {
        i++
        continue
      }
      if (ch === '"') quote = null
      continue
    }
    if (ch === "'" || ch === '"') {
      quote = ch
      continue
    }
    if (ch === '\\') {
      i++
      continue
    }
    if (ch === '>' && command[i + 1] !== '&') return true
  }
  return false
}

function firstWord(segment: string): string {
  const match = /^\s*([A-Za-z0-9_./\\:-]+)/.exec(segment)
  if (match === null) return ''
  const raw = match[1].replace(/\\/g, '/')
  const base = raw.slice(raw.lastIndexOf('/') + 1).toLowerCase()
  return base.replace(/\.(exe|cmd|bat|ps1)$/i, '')
}

function isSafeSedScript(script: string): boolean {
  return script.trim() !== '' && SAFE_SED_SCRIPT.test(script)
}

/** 判断命令风险等级：只读白名单命中才允许 read-only 模式执行。 */
export function classifyCommand(command: string): RiskAssessment {
  const text = command.trim()
  if (text === '') return { level: 'read', reason: 'empty command' }
  for (const { pattern, reason } of HIGH_RISK_PATTERNS) {
    if (pattern.test(text)) return { level: 'high', reason }
  }
  if (hasUnsafeSubstitution(text) || /<\(/.test(text)) {
    return { level: 'write', reason: 'command contains substitution or process substitution' }
  }
  if (hasUnquotedRedirection(text)) {
    return { level: 'write', reason: 'command redirects output' }
  }
  for (const pattern of MUTATING_FLAG_PATTERNS) {
    if (pattern.test(text))
      return { level: 'write', reason: 'command appears to modify files or state' }
  }
  const segments = splitSegments(text)
  for (const segment of segments) {
    const head = firstWord(segment)
    if (head === '') return { level: 'write', reason: 'unparseable command' }
    const tokens = splitTokens(segment)
    if (head === 'env') {
      if (!tokens.slice(1).every((token) => token === '-0' || token === '--null')) {
        return { level: 'write', reason: 'env with arguments may execute another command' }
      }
      continue
    }
    if (head === 'uniq') {
      const operands = tokens.slice(1).filter((token) => !token.startsWith('-'))
      if (operands.length > 1) {
        return { level: 'write', reason: 'uniq may write its second file operand' }
      }
      continue
    }
    if (
      head === 'node' ||
      head === 'pnpm' ||
      head === 'npm' ||
      head === 'git' ||
      head === 'fastsh'
    ) {
      const rest = tokens.slice(1).join(' ')
      const allowed =
        /^(--version|-v|--help|-h)$/.test(rest) ||
        (head === 'git' && /^(status|log|diff|show|rev-parse|ls-files|blame)\b/.test(rest))
      if (!allowed) return { level: 'write', reason: `command "${head}" is not proven read-only` }
      continue
    }
    if (head === 'sed') {
      const args = tokens.slice(1)
      if (!args.includes('-n')) {
        return { level: 'write', reason: 'sed without -n is not proven read-only' }
      }
      if (args.some((arg) => /^(-i|--in-place|-f|--file|-e|--expression)/.test(arg))) {
        return { level: 'write', reason: 'sed option is not proven read-only' }
      }
      const scriptIndex = args.findIndex((arg) => !arg.startsWith('-'))
      if (scriptIndex === -1) return { level: 'write', reason: 'sed script is missing' }
      if (!isSafeSedScript(args[scriptIndex])) {
        return { level: 'write', reason: 'sed script is not proven read-only' }
      }
      if (args.slice(scriptIndex + 1).some((arg) => arg.startsWith('-'))) {
        return { level: 'write', reason: 'sed option after script is not proven read-only' }
      }
      continue
    }
    if (head === 'awk') return { level: 'write', reason: 'awk is not proven read-only' }
    if (!READ_ONLY_COMMANDS.has(head)) {
      return { level: 'write', reason: `command "${head}" is not in the read-only whitelist` }
    }
  }
  return { level: 'read', reason: 'all segments are read-only whitelisted commands' }
}

/** 合并多条命令的风险：取最高等级。 */
export function classifyCommands(commands: readonly string[]): RiskAssessment {
  let level: RiskLevel = 'read'
  let reason = 'all commands are read-only'
  for (const command of commands) {
    const next = classifyCommand(command)
    if (next.level === 'high') return next
    if (next.level === 'write' && level === 'read') {
      level = 'write'
      reason = next.reason
    }
  }
  return { level, reason }
}
