import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import type { DirListing, MemsearchApi } from './api.js'
import { ChevronIcon } from './icons.js'
import { renderMarkdown } from './markdown.js'
import styles from './memory-browser.module.css'

export interface MemoryBrowserProps {
  api: MemsearchApi
  sessionId: string
  /**
   * 项目根目录（host 解析其 .memsearch）。留空时 host 按 sessionId 的会话 cwd 定位
   * —— 会话「记忆」tab 直接传 sessionId 即可；设置页场景才显式传 dir。
   */
  dir?: string
  /** 铺满父容器可用高度（会话 tab 场景，官方 viewArea flex 子项）；默认内容高度（设置中心卡片） */
  fill?: boolean
  t: (key: string, params?: Record<string, string>) => string
}

const PREVIEW_EXTS = [
  'md',
  'markdown',
  'json',
  'txt',
  'toml',
  'yml',
  'yaml',
  'sh',
  'py',
  'js',
  'ts',
]

interface Preview {
  text?: string
  ext?: string
  err?: string
}

/** 树扁平化后的可见行（仅展开的目录含子项）。rel 为路径（根为 ''），全局唯一。 */
interface TreeRow {
  rel: string
  name: string
  kind: 'dir' | 'file'
  depth: number
  ext?: string
  previewable?: boolean
}

/**
 * 只读 .memsearch 文件浏览：左树右预览。树惰性加载（每目录缓存一份 listing），
 * 请求竞态用单调序号守卫；无任何写能力。树为 ARIA tree 语义：roving tabindex
 * （仅当前行可 Tab）+ ↑/↓/←/→/Home/End 键盘导航 + aria-expanded/aria-selected。
 */
export function MemoryBrowser({ api, sessionId, dir, fill, t }: MemoryBrowserProps) {
  const [listings, setListings] = useState<Record<string, DirListing>>({})
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [sel, setSel] = useState<{ rel: string; name: string; ext: string } | null>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [loading, setLoading] = useState(false)
  const reqSeq = useRef(0)
  const treeRef = useRef<HTMLDivElement | null>(null)
  const previewRef = useRef<HTMLDivElement | null>(null)
  // roving tabindex：当前可 Tab 的行（初始为根目录行）
  const [activeRel, setActiveRel] = useState<string>('')

  // 独立滚动区兜底：树/预览各自滚动，滚动到边界时阻止默认动作（防浏览器滚动链
  // 带动另一侧/外层）。React 18 合成 onWheel 是 passive，preventDefault 无效，
  // 必须用原生非 passive 监听。ref 挂在实际滚动容器（.treeWrapper/.previewContent）
  // 上，二者在组件生命周期内恒定存在，useEffect 安装一次即可。
  useEffect(() => {
    const install = (el: HTMLDivElement | null): (() => void) | undefined => {
      if (!el) return undefined
      const onWheel = (e: WheelEvent): void => {
        if (e.deltaY === 0 || el.scrollHeight <= el.clientHeight) return
        const atTop = el.scrollTop <= 0
        const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 1
        if ((e.deltaY < 0 && atTop) || (e.deltaY > 0 && atBottom)) e.preventDefault()
      }
      el.addEventListener('wheel', onWheel, { passive: false })
      return () => el.removeEventListener('wheel', onWheel)
    }
    const cleanTree = install(treeRef.current)
    const cleanPreview = install(previewRef.current)
    return () => {
      cleanTree?.()
      cleanPreview?.()
    }
  }, [])

  const loadDir = useCallback(
    (rel: string) => {
      setLoading(true)
      api
        .listDir(sessionId, rel, dir)
        .then((listing) => {
          setListings((prev) => ({ ...prev, [rel || '/']: listing }))
        })
        .catch((err: Error) => {
          setListings((prev) => ({
            ...prev,
            [rel || '/']: {
              path: '',
              rel,
              dirs: [],
              files: [],
              err: String(err.message || err),
            } as DirListing & { err?: string },
          }))
        })
        .finally(() => setLoading(false))
    },
    [api, sessionId, dir],
  )

  // 首次进入加载根目录；切换项目时清空缓存并重载（loadDir 依赖 dir，变化即重跑）
  useEffect(() => {
    setListings({})
    setExpanded({})
    setSel(null)
    setPreview(null)
    setActiveRel('')
  }, [dir])

  useEffect(() => {
    loadDir('')
  }, [loadDir])

  const toggleDir = (rel: string): void => {
    const key = rel || '/'
    setExpanded((prev) => ({ ...prev, [key]: !prev[key] }))
    if (!listings[key]) loadDir(rel)
  }

  const openFile = (rel: string, name: string, ext: string): void => {
    const seq = ++reqSeq.current
    setSel({ rel, name, ext })
    if (!PREVIEW_EXTS.includes(ext)) {
      if (seq === reqSeq.current) {
        setPreview({ err: t('browser.unsupported', { ext }) })
      }
      return
    }
    setPreview({ text: undefined })
    api
      .readFile(sessionId, rel, dir)
      .then((file) => {
        if (seq !== reqSeq.current) return
        setPreview({ text: file.content, ext: file.ext })
      })
      .catch((err: Error) => {
        if (seq !== reqSeq.current) return
        setPreview({ err: String(err.message || err) })
      })
  }

  /** 树扁平化：DFS 可见行序列（仅展开目录包含子项）。 */
  const visibleRows = useMemo<TreeRow[]>(() => {
    const out: TreeRow[] = []
    const walk = (rel: string, name: string, depth: number): void => {
      out.push({ rel, name, kind: 'dir', depth })
      const key = rel || '/'
      const listing = listings[key]
      if (!expanded[key] || listing === undefined) return
      for (const d of listing.dirs ?? []) walk(rel ? `${rel}/${d}` : d, d, depth + 1)
      for (const f of listing.files ?? []) {
        const fRel = rel ? `${rel}/${f}` : f
        const dot = f.lastIndexOf('.')
        const ext = dot >= 0 ? f.slice(dot + 1).toLowerCase() : ''
        out.push({
          rel: fRel,
          name: f,
          kind: 'file',
          depth: depth + 1,
          ext,
          previewable: PREVIEW_EXTS.includes(ext),
        })
      }
    }
    walk('', '.memsearch/', 0)
    return out
  }, [listings, expanded])

  // roving tabindex 兜底：activeRel 因折叠等原因不可见时，回退到首行（保证恰好一行可 Tab）
  const effectiveActive = visibleRows.some((r) => r.rel === activeRel)
    ? activeRel
    : (visibleRows[0]?.rel ?? '')

  // 键盘导航后把焦点移到目标行（roving tabindex 的 focus 管理）
  useEffect(() => {
    const el = treeRef.current
    if (el === null) return
    const target = Array.from(el.querySelectorAll<HTMLElement>('[data-rel]')).find(
      (n) => n.dataset.rel === effectiveActive,
    )
    target?.focus()
  }, [effectiveActive])

  /** 树键盘导航（ARIA tree 交互子集）：↑/↓ 移动、← 折叠/回父级、→ 展开/进子项、Home/End。 */
  const onTreeKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    const el = e.target as HTMLElement
    const cur = el.closest('[data-rel]')?.getAttribute('data-rel') ?? ''
    const idx = visibleRows.findIndex((r) => r.rel === cur)
    if (idx < 0) return
    const row = visibleRows[idx]
    switch (e.key) {
      case 'Enter':
      case ' ': {
        e.preventDefault()
        if (row.kind === 'dir') toggleDir(row.rel)
        else openFile(row.rel, row.name, row.ext ?? '')
        break
      }
      case 'ArrowDown': {
        e.preventDefault()
        if (idx + 1 < visibleRows.length) setActiveRel(visibleRows[idx + 1].rel)
        break
      }
      case 'ArrowUp': {
        e.preventDefault()
        if (idx > 0) setActiveRel(visibleRows[idx - 1].rel)
        break
      }
      case 'ArrowRight': {
        e.preventDefault()
        if (row.kind === 'dir' && !expanded[row.rel || '/']) {
          toggleDir(row.rel)
        } else if (idx + 1 < visibleRows.length) {
          setActiveRel(visibleRows[idx + 1].rel) // 已展开 → 进入第一个子项
        }
        break
      }
      case 'ArrowLeft': {
        e.preventDefault()
        if (row.kind === 'dir' && expanded[row.rel || '/']) {
          toggleDir(row.rel) // 折叠当前目录
        } else {
          // 文件/未展开目录 → 回父级（向上找第一个更浅的行）
          for (let j = idx - 1; j >= 0; j--) {
            if (visibleRows[j].depth < row.depth) {
              setActiveRel(visibleRows[j].rel)
              break
            }
          }
        }
        break
      }
      case 'Home': {
        e.preventDefault()
        if (visibleRows.length > 0) setActiveRel(visibleRows[0].rel)
        break
      }
      case 'End': {
        e.preventDefault()
        if (visibleRows.length > 0) setActiveRel(visibleRows[visibleRows.length - 1].rel)
        break
      }
    }
  }

  // 预览统一结构：.preview（相对定位）> .previewContent（绝对定位滚动容器）> 内容。
  // 滚动容器恒定存在，previewRef 不随 err/text/empty 分支切换而更换元素。
  const previewPane: ReactNode = (
    <div className={styles.preview}>
      <div ref={previewRef} className={styles.previewContent}>
        {preview && preview.err ? (
          <div className={styles.previewErr}>{preview.err}</div>
        ) : preview && preview.text !== undefined ? (
          <div className={styles.md}>
            {preview.ext === 'md' || preview.ext === 'markdown' ? (
              renderMarkdown(preview.text)
            ) : (
              <pre>{preview.text}</pre>
            )}
          </div>
        ) : (
          <div className={styles.previewEmpty}>
            {loading ? t('browser.loading') : t('browser.empty')}
          </div>
        )}
      </div>
    </div>
  )

  return (
    <div className={styles.browser + (fill ? ' ' + styles.fill : '')}>
      <div className={styles.body}>
        <div className={styles.tree}>
          <div
            role="tree"
            aria-label={t('browser.tree')}
            className={styles.treeWrapper}
            ref={treeRef}
            onKeyDown={onTreeKeyDown}
          >
            {visibleRows.map((row) => {
              const isActive = row.rel === effectiveActive
              const isSel = row.kind === 'file' && sel !== null && sel.rel === row.rel
              const isOpen = row.kind === 'dir' && !!expanded[row.rel || '/']
              return (
                <div
                  key={row.rel}
                  data-rel={row.rel}
                  role="treeitem"
                  aria-level={row.depth + 1}
                  aria-expanded={row.kind === 'dir' ? isOpen : undefined}
                  aria-selected={row.kind === 'file' ? isSel : undefined}
                  tabIndex={isActive ? 0 : -1}
                  className={
                    styles.row +
                    (isSel ? ' ' + styles.rowSel : '') +
                    (row.kind === 'file' && row.previewable === false ? ' ' + styles.rowMuted : '')
                  }
                  style={{ paddingLeft: 8 + row.depth * 14 }}
                  onClick={() =>
                    row.kind === 'dir'
                      ? toggleDir(row.rel)
                      : openFile(row.rel, row.name, row.ext ?? '')
                  }
                >
                  {/* 目录行放 chevron，文件行空占位（保持名字对齐） */}
                  <span className={styles.icon}>
                    {row.kind === 'dir' ? (
                      <ChevronIcon className={isOpen ? styles.chevronOpen : styles.chevron} />
                    ) : null}
                  </span>
                  <span className={styles.name}>{row.name}</span>
                </div>
              )
            })}
          </div>
        </div>
        {previewPane}
      </div>
    </div>
  )
}
