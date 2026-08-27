import type { ReactNode } from 'react'

/**
 * 只读 Markdown 子集渲染器（React 元素，无 HTML 字符串 —— XSS 安全）。
 * 支持 .memsearch 文件实际使用的子集：ATX 标题、段落、粗斜体、行内/围栏代码、
 * 列表、链接（仅 http/https/mailto 与相对路径可点击）、hr、blockquote、表格。
 */
export function renderMarkdown(source: string): ReactNode {
  if (!source) return null
  const lines = source.replace(/\r\n/g, '\n').split('\n')
  const out: ReactNode[] = []
  let i = 0
  let key = 0

  const inline = (text: string): ReactNode[] => {
    const nodes: ReactNode[] = []
    const parts = text.split(/`([^`]+)`/g)
    for (let p = 0; p < parts.length; p++) {
      const part = parts[p]
      if (p % 2 === 1) {
        nodes.push(<code key={`c${key++}`}>{part}</code>)
        continue
      }
      const boldRe = /\*\*([^*]+)\*\*/g
      const pending: ReactNode[] = []
      let last = 0
      let m: RegExpExecArray | null
      while ((m = boldRe.exec(part)) !== null) {
        if (m.index > last) pending.push(part.slice(last, m.index))
        pending.push(<strong key={`b${key++}`}>{m[1]}</strong>)
        last = m.index + m[0].length
      }
      if (last < part.length) pending.push(part.slice(last))
      for (const node of pending) {
        if (typeof node !== 'string') {
          nodes.push(node)
          continue
        }
        const itParts = node.split(/(?<!\*)\*([^*]+)\*(?!\*)/g)
        for (let r = 0; r < itParts.length; r++) {
          if (r % 2 === 1) nodes.push(<em key={`i${key++}`}>{itParts[r]}</em>)
          else if (itParts[r]) nodes.push(itParts[r])
        }
      }
    }
    return nodes
  }

  const linkify = (text: string): ReactNode => {
    const nodes: ReactNode[] = []
    const linkRe = /\[([^\]]+)\]\(([^)\s]+)\)/g
    let last = 0
    let m: RegExpExecArray | null
    while ((m = linkRe.exec(text)) !== null) {
      nodes.push(...inline(text.slice(last, m.index)))
      const href = m[2]
      const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(href)
      const safe = /^(https?:|mailto:)/i.test(href) || (!hasScheme && !/^\/\//.test(href))
      if (safe) {
        nodes.push(
          <a key={`a${key++}`} href={href} target="_blank" rel="noreferrer">
            {inline(m[1])}
          </a>,
        )
      } else {
        nodes.push(...inline(m[0]))
      }
      last = m.index + m[0].length
    }
    nodes.push(...inline(text.slice(last)))
    return nodes.length === 0 ? null : nodes
  }

  while (i < lines.length) {
    const line = lines[i]
    const trimmed = line.trim()
    let m: RegExpExecArray | null
    if (/^```/.test(trimmed)) {
      const buf: string[] = []
      i++
      while (i < lines.length && !/^```/.test(lines[i].trim())) {
        buf.push(lines[i])
        i++
      }
      i++
      out.push(
        <pre key={`pre${key++}`}>
          <code>{buf.join('\n')}</code>
        </pre>,
      )
      continue
    }
    if ((m = /^(#{1,6})\s+(.*)$/.exec(trimmed))) {
      const level = m[1].length
      const Tag = `h${level}` as 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6'
      out.push(<Tag key={`h${key++}`}>{linkify(m[2])}</Tag>)
      i++
      continue
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      out.push(<hr key={`hr${key++}`} />)
      i++
      continue
    }
    if (/^>\s?/.test(trimmed)) {
      const qbuf: string[] = []
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
        qbuf.push(lines[i].trim().replace(/^>\s?/, ''))
        i++
      }
      out.push(<blockquote key={`q${key++}`}>{qbuf.join('\n')}</blockquote>)
      continue
    }
    if ((m = /^[-*+]\s+(.*)$/.exec(trimmed))) {
      const litems: ReactNode[] = []
      while (i < lines.length && (m = /^[-*+]\s+(.*)$/.exec(lines[i].trim()))) {
        litems.push(<li key={`li${key++}`}>{linkify(m[1])}</li>)
        i++
      }
      out.push(<ul key={`ul${key++}`}>{litems}</ul>)
      continue
    }
    if ((m = /^\d+\.\s+(.*)$/.exec(trimmed))) {
      const oitems: ReactNode[] = []
      while (i < lines.length && (m = /^\d+\.\s+(.*)$/.exec(lines[i].trim()))) {
        oitems.push(<li key={`oli${key++}`}>{linkify(m[1])}</li>)
        i++
      }
      out.push(<ol key={`ol${key++}`}>{oitems}</ol>)
      continue
    }
    if (
      lines[i + 1] &&
      /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1]) &&
      trimmed.includes('|')
    ) {
      const headerCells = trimmed
        .replace(/^\||\|$/g, '')
        .split('|')
        .map((s) => s.trim())
      i += 2
      const rows: ReactNode[] = []
      while (i < lines.length && lines[i].includes('|')) {
        const cells = lines[i]
          .replace(/^\||\|$/g, '')
          .split('|')
          .map((s) => s.trim())
        rows.push(
          <tr key={`tr${key++}`}>
            {cells.map((c, ci) => (
              <td key={ci}>{linkify(c)}</td>
            ))}
          </tr>,
        )
        i++
      }
      out.push(
        <table key={`tbl${key++}`}>
          <thead>
            <tr>
              {headerCells.map((c, ci) => (
                <th key={ci}>{linkify(c)}</th>
              ))}
            </tr>
          </thead>
          {rows.length > 0 ? <tbody>{rows}</tbody> : null}
        </table>,
      )
      continue
    }
    if (trimmed === '') {
      i++
      continue
    }
    const pbuf = [trimmed]
    i++
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^```/.test(lines[i]) &&
      !/^#{1,6}\s/.test(lines[i]) &&
      !/^[-*+]\s/.test(lines[i]) &&
      !/^\d+\.\s/.test(lines[i])
    ) {
      pbuf.push(lines[i].trim())
      i++
    }
    out.push(<p key={`p${key++}`}>{linkify(pbuf.join(' '))}</p>)
  }
  return out
}
