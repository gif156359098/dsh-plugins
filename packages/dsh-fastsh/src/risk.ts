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
  'uname',
  'slice',
  'outline',
  'compact',
  'wc',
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
  /(^|\s)>(?!>)/, // 单重定向
  />>/, // 追加重定向
  /\btee\b/,
  /\bsed\b[^\n]*\s-i\b/,
  /\bsed\b[^\n]*--in-place\b/,
  /\bawk\b[^\n]*\bsystem\s*\(/,
  /\bfind\b[^\n]*-(delete|exec|execdir|ok|fprint|fls)\b/,
  /\bfd\b[^\n]*(-x|--exec)\b/,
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

const SUBSTITUTION_PATTERNS: readonly RegExp[] = [
  /`/,
  /\$\(/,
  /\$\{/,
  /<\s*\(/,
  /\|\s*(sh|bash|node|python|iex)\b/,
]

function splitSegments(command: string): string[] {
  return command
    .split(/&&|\|\||;|\n/)
    .map((part) => part.trim())
    .filter((part) => part !== '')
}

function firstWord(segment: string): string {
  const match = /^\s*([A-Za-z0-9_./\\:-]+)/.exec(segment)
  if (match === null) return ''
  const raw = match[1].replace(/\\/g, '/')
  const base = raw.slice(raw.lastIndexOf('/') + 1).toLowerCase()
  return base.replace(/\.(exe|cmd|bat|ps1)$/i, '')
}

/** 判断命令风险等级：只读白名单命中才允许 read-only 模式执行。 */
export function classifyCommand(command: string): RiskAssessment {
  const text = command.trim()
  if (text === '') return { level: 'read', reason: 'empty command' }
  for (const { pattern, reason } of HIGH_RISK_PATTERNS) {
    if (pattern.test(text)) return { level: 'high', reason }
  }
  // 含命令替换/管道到解释器：无法静态判定为只读，降级为 write
  for (const pattern of SUBSTITUTION_PATTERNS) {
    if (pattern.test(text))
      return { level: 'write', reason: 'command contains substitution or pipe to interpreter' }
  }
  for (const pattern of MUTATING_FLAG_PATTERNS) {
    if (pattern.test(text))
      return { level: 'write', reason: 'command appears to modify files or state' }
  }
  const segments = splitSegments(text)
  for (const segment of segments) {
    const head = firstWord(segment)
    if (head === '') return { level: 'write', reason: 'unparseable command' }
    if (
      head === 'node' ||
      head === 'pnpm' ||
      head === 'npm' ||
      head === 'git' ||
      head === 'fastsh'
    ) {
      // 仅允许 --version / -v / status / log / diff / show / branch 查询形态
      const rest = segment.slice(segment.indexOf(head) + head.length).trim()
      const allowed =
        /^(--version|-v|--help|-h)$/.test(rest) ||
        (head === 'git' && /^(status|log|diff|show|rev-parse|ls-files|blame)\b/.test(rest))
      if (!allowed) return { level: 'write', reason: `command "${head}" is not proven read-only` }
      continue
    }
    if (head === 'sed' || head === 'awk') {
      if (!/\bsed\b[^\n]*\s-n\b/.test(segment) && head === 'sed') {
        // 无 -i 的 sed 只输出到 stdout，但可能用 w 命令写文件；保守按 write
        return { level: 'write', reason: 'sed without -n is not proven read-only' }
      }
      if (head === 'awk') return { level: 'write', reason: 'awk is not proven read-only' }
      continue
    }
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
