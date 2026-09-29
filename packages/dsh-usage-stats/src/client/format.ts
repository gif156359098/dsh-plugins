// 数值格式化（P4 Task 4：从已删除的 charts.tsx 迁出 —— 那些函数与 recharts 无关，
// 只是恰好住在同一个文件里）。纯函数、无依赖，host 与 client 都能用。
export type ChartMetric = 'cost' | 'tokens'
export type TokenUnit = 'km' | 'cn'
export type ChartType = 'bar' | 'line'

export function formatTokens(n: number): string {
  if (n >= 1_000_000) {
    const m = n / 1_000_000
    return (Math.round(m * 100) / 100).toString() + 'M'
  }
  if (n >= 1000) {
    const k = n / 1000
    return (Math.round(k * 10) / 10).toString() + 'K'
  }
  return String(n)
}

export function formatYuan(n: number): string {
  return '¥' + n.toFixed(2)
}

/** Token 中文单位：≥1亿 → X.XX亿；≥1万 → X.XX万；<1万 → 原样数字。 */
export function formatTokensCn(n: number): string {
  if (n >= 1e8) return trimOne(n / 1e8) + '亿'
  if (n >= 1e4) return trimOne(n / 1e4) + '万'
  return String(n)
}

function trimOne(v: number): string {
  const r = Math.round(v * 10) / 10
  return Number.isInteger(r) ? String(r) : r.toFixed(1)
}

/** 侧边栏紧凑金额：<1万 两位小数；≥1万 万单位一位小数；≥1亿 亿单位一位小数。 */
export function formatCompactYuan(n: number): string {
  if (n >= 1e8) return '¥' + trimOne(n / 1e8) + '亿'
  if (n >= 1e4) return '¥' + trimOne(n / 1e4) + '万'
  return '¥' + n.toFixed(2)
}

/** Token 显示格式化，跟随单位模式：cn → 万/亿；km → K/M。 */
export function fmtTokens(n: number, unit: TokenUnit): string {
  return unit === 'cn' ? formatTokensCn(n) : formatTokens(n)
}
