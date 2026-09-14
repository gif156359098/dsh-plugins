// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createMenuInjector, type MenuInjectorDeps } from '../src/client/menu-injector.js'
import { ICON_PATHS, nativeMenuItem } from './official-icons.js'

/** 官方会话行菜单项顺序（dsh-client-ui-workspace 的 sessionMenuItems）：重命名 / 分叉 / 归档。 */
function officialSessionItems(): HTMLButtonElement[] {
  return [
    nativeMenuItem(document, ICON_PATHS.edit, '重命名'),
    nativeMenuItem(document, ICON_PATHS.branch, '分叉会话'),
    nativeMenuItem(document, ICON_PATHS.archive, '归档会话'),
  ]
}

function makeRow(kind: 'session' | 'workspace', label: string) {
  const row = document.createElement('div')
  row.setAttribute('role', 'treeitem')
  const title = document.createElement('span')
  title.className = 'title'
  title.textContent = label
  row.appendChild(title)
  const actions = document.createElement('span')
  const btn = document.createElement('button')
  btn.type = 'button'
  const aria = kind === 'session' ? '会话“' + label + '”的操作' : '工作区“' + label + '”的操作'
  btn.setAttribute('aria-label', aria)
  actions.appendChild(btn)
  row.appendChild(actions)
  return { row, btn }
}

function makeDeps(overrides: Partial<MenuInjectorDeps> = {}): MenuInjectorDeps {
  const byId: Record<
    string,
    { id: string; displayTitle: string; running: boolean; blank: boolean }
  > = {
    'session-1': { id: 'session-1', displayTitle: '唯一标题', running: false, blank: false },
  }
  return {
    root: document,
    localeHelpers: {
      isSessionAria: (v: string) => v.startsWith('会话“') || v.startsWith('Session actions for'),
      isWorkspaceAria: (v: string) =>
        v.startsWith('工作区“') || v.startsWith('Workspace actions for'),
      sessionNameOf: (v: string) => {
        const m = v.match(/^会话“(.+)”的操作$/) ?? v.match(/^Session actions for (.+)$/)
        return m?.[1] ?? ''
      },
      workspaceNameOf: (v: string) => {
        const m = v.match(/^工作区“(.+)”的操作$/) ?? v.match(/^Workspace actions for (.+)$/)
        return m?.[1] ?? ''
      },
      timeLabel: () => '刚刚',
    },
    sessions: { getSnapshot: () => ({ byId }) as never },
    workspaces: { getSnapshot: () => ({ items: [], archivedSessionIds: [] }) as never },
    labels: { aiRename: 'AI 重命名', clearWorkspace: '清空会话' },
    onAiRename: vi.fn(),
    onClearWorkspace: vi.fn(),
    ...overrides,
  }
}

function openMenuFor(row: ReturnType<typeof makeRow>, options: { pointerdown?: boolean } = {}) {
  const { btn } = row
  document.body.appendChild(row.row)
  const menu = document.createElement('div')
  menu.setAttribute('role', 'menu')
  menu.style.left = '10px'
  menu.style.top = '10px'
  const viewport = document.createElement('div')
  viewport.setAttribute('role', 'presentation')
  // 真实形态：官方菜单项带图标（注入器按官方重命名图标 path 定位插入点）
  for (const item of officialSessionItems()) viewport.appendChild(item)
  menu.appendChild(viewport)
  document.body.appendChild(menu)
  // jsdom 26 未实现 PointerEvent 构造器：以 MouseEvent('pointerdown') 派发（事件名不变，锚定语义等价）。
  // pointerdown: false 模拟键盘（Tab+Enter）打开菜单——无 pointerdown 锚定。
  if (options.pointerdown !== false) {
    btn.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
  }
  return menu
}

/** 注入发生在 rAF 回调：jsdom 中 rAF 帧晚于 setTimeout(0)，断言前须先等一帧。 */
function settle() {
  return new Promise<void>((resolve) => {
    requestAnimationFrame(() => setTimeout(resolve, 0))
  })
}

describe('createMenuInjector', () => {
  let injector: ReturnType<typeof createMenuInjector>
  beforeEach(() => {
    injector = createMenuInjector(makeDeps())
    injector.start()
  })
  afterEach(() => {
    injector.dispose()
    document.body.innerHTML = ''
  })

  it('会话行菜单打开时注入「AI 重命名」', async () => {
    const row = makeRow('session', '唯一标题')
    const menu = openMenuFor(row)
    await settle()
    const item = menu.querySelector('[data-dst-injected]') as HTMLButtonElement | null
    expect(item).not.toBeNull()
    expect(item?.getAttribute('role')).toBe('menuitem')
    expect(item?.disabled).toBe(false)
  })

  it('运行中会话的 AI 重命名项为 disabled', async () => {
    injector.dispose()
    injector = createMenuInjector(
      makeDeps({
        sessions: {
          getSnapshot: () =>
            ({
              byId: {
                'session-1': {
                  id: 'session-1',
                  displayTitle: '唯一标题',
                  running: true,
                  blank: false,
                },
              },
            }) as never,
        },
      }),
    )
    injector.start()
    const row = makeRow('session', '唯一标题')
    const menu = openMenuFor(row)
    await settle()
    const item = menu.querySelector('[data-dst-injected]') as HTMLButtonElement
    expect(item?.disabled).toBe(true)
  })

  it('清空会话项在工作区有运行中会话时禁用', async () => {
    injector.dispose()
    injector = createMenuInjector(
      makeDeps({
        workspaces: {
          getSnapshot: () =>
            ({
              items: [
                {
                  workspaceId: 'ws-1',
                  title: '工作区A',
                  path: 'C:/a',
                  createdAt: '2026-09-05',
                  sessionIds: ['session-1'],
                },
              ],
              archivedSessionIds: [],
            }) as never,
        },
        sessions: {
          getSnapshot: () =>
            ({
              byId: {
                'session-1': {
                  id: 'session-1',
                  displayTitle: '唯一标题',
                  running: true,
                  blank: false,
                },
              },
            }) as never,
        },
      }),
    )
    injector.start()
    const row = makeRow('workspace', '工作区A')
    const menu = openMenuFor(row)
    await settle()
    const item = menu.querySelector('[data-dst-injected]') as HTMLButtonElement
    expect(item?.disabled).toBe(true)
    expect(item?.textContent).toContain('清空会话')
  })

  it('同一菜单重复注入守卫（data 标记）', async () => {
    const row = makeRow('session', '唯一标题')
    const menu = openMenuFor(row)
    await settle()
    expect(menu.querySelectorAll('[data-dst-injected]').length).toBe(1)
    // 同一已注入菜单上再 append 子节点：构造第二条 childList mutation，触发 onMutations
    // 再次 rAF 注入尝试；若 data-dst-injected 守卫被删除，本用例会因第二次注入而失败
    // （该 mutation 的 target 即 role=menu 节点本体，正是实现里重试注入的入口）。
    const extra = document.createElement('div')
    menu.appendChild(extra)
    await settle()
    expect(menu.querySelectorAll('[data-dst-injected]').length).toBe(1)
  })

  it('菜单节点移除后锚定失效：键盘打开的下一行菜单不注入', async () => {
    const rowA = makeRow('session', '唯一标题')
    const menuA = openMenuFor(rowA)
    await settle()
    expect(menuA.querySelectorAll('[data-dst-injected]').length).toBe(1)
    // 模拟 React 关闭 A 菜单：role=menu 节点本体从 body 移除 → 锚定应失效
    menuA.remove()
    // 键盘（Tab+Enter）打开 B 行菜单：无 pointerdown；若锚定残留会把 A 行的项注入 B
    const rowB = makeRow('session', '唯一标题')
    document.body.appendChild(rowB.row)
    const menuB = openMenuFor(rowB, { pointerdown: false })
    await settle()
    expect(menuB.querySelectorAll('[data-dst-injected]').length).toBe(0)
    // 对照组：pointerdown 重新锚定后打开的菜单仍正常注入（未注入源于锚定失效而非注入器损坏）
    const rowC = makeRow('session', '唯一标题')
    const menuC = openMenuFor(rowC)
    await settle()
    expect(menuC.querySelectorAll('[data-dst-injected]').length).toBe(1)
  })

  it('换行 pointerdown 刷新锚定：注入新行目标并点击回调到正确会话', async () => {
    injector.dispose()
    const deps = makeDeps({
      sessions: {
        getSnapshot: () =>
          ({
            byId: {
              'session-1': {
                id: 'session-1',
                displayTitle: '会话甲',
                running: false,
                blank: false,
              },
              'session-2': {
                id: 'session-2',
                displayTitle: '会话乙',
                running: false,
                blank: false,
              },
            },
          }) as never,
      },
    })
    injector = createMenuInjector(deps)
    injector.start()
    // A 行（会话甲）：pointerdown 打开并注入
    const rowA = makeRow('session', '会话甲')
    const menuA = openMenuFor(rowA)
    await settle()
    expect(menuA.querySelectorAll('[data-dst-injected]').length).toBe(1)
    // A 菜单关闭与 B 菜单打开同批提交：旧菜单的移除不得误杀已 pointerdown 换锚到 B 行的新锚定
    menuA.remove()
    const rowB = makeRow('session', '会话乙')
    const menuB = openMenuFor(rowB)
    await settle()
    const item = menuB.querySelector('[data-dst-injected]') as HTMLButtonElement | null
    expect(item).not.toBeNull()
    expect(item?.textContent).toContain('AI 重命名')
    item?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    const calls = (deps.onAiRename as unknown as { mock: { calls: unknown[][] } }).mock.calls
    expect(calls).toHaveLength(1)
    expect(calls[0][0]).toBe('session-2')
  })

  it('非官方菜单（无 menuitem）不注入', async () => {
    const row = makeRow('session', '唯一标题')
    document.body.appendChild(row.row)
    const menu = document.createElement('div')
    menu.setAttribute('role', 'menu')
    document.body.appendChild(menu)
    row.btn.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    await settle()
    expect(menu.querySelector('[data-dst-injected]')).toBeNull()
  })

  it('「AI 重命名」紧跟官方「重命名」（同类交互不得分居菜单两端）', async () => {
    const row = makeRow('session', '唯一标题')
    const menu = openMenuFor(row)
    await settle()
    const viewport = menu.querySelector('[role="presentation"]') as HTMLElement
    const labels = Array.from(viewport.querySelectorAll('button[role="menuitem"]')).map(
      (b) => b.textContent ?? '',
    )
    // 官方顺序：重命名 / 分叉会话 / 归档会话
    expect(labels).toEqual(['重命名', 'AI 重命名', '分叉会话', '归档会话'])
  })

  it('官方菜单无重命名项时退回追加末尾（不误插到其他项中间）', async () => {
    const row = makeRow('session', '唯一标题')
    document.body.appendChild(row.row)
    const menu = document.createElement('div')
    menu.setAttribute('role', 'menu')
    const viewport = document.createElement('div')
    viewport.setAttribute('role', 'presentation')
    // 仅有序号类项（无官方重命名图标）
    viewport.appendChild(nativeMenuItem(document, ICON_PATHS.branch, '分叉会话'))
    viewport.appendChild(nativeMenuItem(document, ICON_PATHS.archive, '归档会话'))
    menu.appendChild(viewport)
    document.body.appendChild(menu)
    row.btn.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    await settle()
    const labels = Array.from(viewport.querySelectorAll('button[role="menuitem"]')).map(
      (b) => b.textContent ?? '',
    )
    expect(labels).toEqual(['分叉会话', '归档会话', 'AI 重命名'])
  })

  it('工作区菜单的「清空会话」追加在末尾（与官方「删除工作区」同类）', async () => {
    injector.dispose()
    injector = createMenuInjector(
      makeDeps({
        workspaces: {
          getSnapshot: () =>
            ({
              items: [{ workspaceId: 'ws-1', title: '工作区A', sessionIds: [] }],
              archivedSessionIds: [],
            }) as never,
        },
      }),
    )
    injector.start()
    const row = makeRow('workspace', '工作区A')
    document.body.appendChild(row.row)
    const menu = document.createElement('div')
    menu.setAttribute('role', 'menu')
    const viewport = document.createElement('div')
    viewport.setAttribute('role', 'presentation')
    viewport.appendChild(nativeMenuItem(document, ICON_PATHS.edit, '重命名'))
    viewport.appendChild(nativeMenuItem(document, ICON_PATHS.trash, '删除工作区'))
    menu.appendChild(viewport)
    document.body.appendChild(menu)
    row.btn.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    await settle()
    const labels = Array.from(viewport.querySelectorAll('button[role="menuitem"]')).map(
      (b) => b.textContent ?? '',
    )
    expect(labels).toEqual(['重命名', '删除工作区', '清空会话'])
  })

  it('锚定按钮断连（从 DOM 移除）后打开的菜单不注入（残留锚定兜底）', async () => {
    const rowA = makeRow('session', '唯一标题')
    const menuA = openMenuFor(rowA)
    await settle()
    expect(menuA.querySelectorAll('[data-dst-injected]').length).toBe(1)
    // 官方复用行 DOM：锚定按钮被移除而锚定残留（removedNodes 失效逻辑只清 role=menu 本体移除）
    rowA.btn.remove()
    // 复用/新开的官方菜单（含官方 menuitem，结构校验会通过）→ 断连锚定不得注入
    const menuB = document.createElement('div')
    menuB.setAttribute('role', 'menu')
    const viewport = document.createElement('div')
    viewport.setAttribute('role', 'presentation')
    const official = document.createElement('button')
    official.setAttribute('role', 'menuitem')
    viewport.appendChild(official)
    menuB.appendChild(viewport)
    document.body.appendChild(menuB)
    await settle()
    expect(menuB.querySelector('[data-dst-injected]')).toBeNull()
  })
})
