/**
 * 草稿读取来源：**官方输入状态优先，DOM 仅兜底**；所有读取都过一道空白归一。
 *
 * 2026-09-20 事故（用户报告的「第二次 ↑/↓ 往返就不对」与「空行越来越多」，同源）：
 * 插件原先直接拿 `editable.innerText` 当草稿，而 Lexical 编辑面在**视觉为空**时
 * innerText 是 `"\n"`（官方草稿是 `""`，localStorage 的
 * `dsh.conversation.<id>` 镜像里就能看到 `{"draft":""}`）。于是导航把空草稿
 * 当成有内容：
 *   ① `liveDraft` 变成非空 → 在最新条目按 ↓ 落到「越过最新」哨兵位：徽标显示
 *      `0/n` 却仍显示最新条目，要再按一次 ↓ 才回空（用户说的「第二次有问题」）；
 *   ② 离开导航时把 `"\n"` 写回编辑面 → 每往返一轮多一个空段，输入框越按越高
 *      （实测 blocks 1 → 2 → 5、高度 36 → 52 → 124）。
 *
 * 官方读取面是 `SessionInput.state`（`InputState.draft`：编辑器的剪贴板文本
 * 投影，chips 展开成其剪贴板形态），空输入框就是空字符串——和官方草稿镜像同源。
 * 本模块把「读哪、怎么归一、要不要写回」三件事收成纯函数，便于单测钉死。
 */

/** 官方输入状态的最小视图（官方 SessionInput.state 是 SnapshotStore<InputState>）。 */
export interface DraftStateLike {
  /** store 缺席时（旧运行时/非官方表面）调用方退回 DOM 读取。 */
  readonly state?: { getSnapshot(): { readonly draft?: unknown } }
}

/** 空白草稿归一：视觉为空的编辑面（innerText 可能是 "\n"）按空草稿参与导航。 */
export function normalizeDraft(text: string): string {
  return text.trim() === '' ? '' : text
}

/**
 * 读取当前草稿：官方输入状态 → 提供的兜底读取（DOM）。两条路径都归一空白。
 * 官方 store 缺席、抛错或返回值不是字符串时静默退回兜底；兜底也失败则按空草稿处理。
 */
export function readDraft(input: DraftStateLike | undefined, fallback: () => string): string {
  try {
    const text = input?.state?.getSnapshot()?.draft
    if (typeof text === 'string') return normalizeDraft(text)
  } catch {
    /* store 未就绪 → 退回兜底读取 */
  }
  try {
    return normalizeDraft(fallback())
  } catch {
    return ''
  }
}

/**
 * 是否值得把 target 写回编辑面。目标与现状都是空草稿时**不写**：官方
 * `setDraft('')` 会重建空段，这种「把空写进空」在 2026-09-20 的事故里正是空行
 * 累积的执行者（每次多一个空段），且它本身没有任何用户可见效果。
 */
export function shouldWriteDraft(target: string, current: string): boolean {
  return target !== '' || current !== ''
}
