// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createMenuInjector, type MenuInjectorDeps } from '../src/client/menu-injector.js'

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

function openMenuFor(row: ReturnType<typeof makeRow>) {
  const { btn } = row
  document.body.appendChild(row.row)
  const menu = document.createElement('div')
  menu.setAttribute('role', 'menu')
  menu.style.left = '10px'
  menu.style.top = '10px'
  const viewport = document.createElement('div')
  viewport.setAttribute('role', 'presentation')
  const official = document.createElement('button')
  official.setAttribute('role', 'menuitem')
  viewport.appendChild(official)
  menu.appendChild(viewport)
  document.body.appendChild(menu)
  // jsdom 26 未实现 PointerEvent 构造器：以 MouseEvent('pointerdown') 派发（事件名不变，锚定语义等价）。
  btn.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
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
})
