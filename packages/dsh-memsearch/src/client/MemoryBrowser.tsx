import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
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

/**
 * 只读 .memsearch 文件浏览：左树右预览。树惰性加载（每目录缓存一份 listing），
 * 请求竞态用单调序号守卫；无任何写能力。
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

  // 递归树渲染（普通函数非组件，避免重渲染时整树卸载）
  const renderDir = (rel: string, name: string, depth: number): ReactNode => {
    const key = rel || '/'
    const isOpen = !!expanded[key]
    const listing = listings[key]
    let children: ReactNode = null
    if (isOpen && listing) {
      const dirChildren = (listing.dirs ?? []).map((d) =>
        renderDir(rel ? `${rel}/${d}` : d, d, depth + 1),
      )
      const fileChildren = (listing.files ?? []).map((f) => {
        const fRel = rel ? `${rel}/${f}` : f
        const dot = f.lastIndexOf('.')
        const ext = dot >= 0 ? f.slice(dot + 1).toLowerCase() : ''
        const previewable = PREVIEW_EXTS.includes(ext)
        const isSel = sel !== null && sel.rel === fRel
        return (
          <div
            key={fRel}
            role="button"
            tabIndex={0}
            className={
              styles.row +
              (isSel ? ' ' + styles.rowSel : '') +
              (previewable ? '' : ' ' + styles.rowMuted)
            }
            style={{ paddingLeft: 8 + (depth + 1) * 14 }}
            onClick={() => openFile(fRel, f, ext)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                openFile(fRel, f, ext)
              }
            }}
          >
            {/* 文件行无折叠图标（折叠语义专属目录）；空占位保持名字与目录行对齐 */}
            <span className={styles.icon} />
            <span className={styles.name}>{f}</span>
          </div>
        )
      })
      children = <div key="kids">{dirChildren.concat(fileChildren as ReactNode[])}</div>
    }
    return (
      <div key={key}>
        <div
          role="button"
          tabIndex={0}
          className={styles.row}
          style={{ paddingLeft: 8 + depth * 14 }}
          onClick={() => toggleDir(rel)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              toggleDir(rel)
            }
          }}
        >
          <span className={styles.icon}>
            <ChevronIcon className={isOpen && listing ? styles.chevronOpen : styles.chevron} />
          </span>
          <span className={styles.name}>{name}</span>
        </div>
        {children}
      </div>
    )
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
          <div key="root" className={styles.treeWrapper} ref={treeRef}>
            {renderDir('', '.memsearch/', 0)}
          </div>
        </div>
        {previewPane}
      </div>
    </div>
  )
}
