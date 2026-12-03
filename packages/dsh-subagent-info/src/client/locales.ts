/**
 * 本插件的文案字典。
 *
 * 为什么不复用官方 `subagent` 命名空间：槽位文案是官方插件的内部实现，不是对第三方
 * 开放的契约；直接 bind 别人的 NS 会在官方改名/禁用时静默退化成 key 原文。这里按
 * 官方 zh 字典逐条复制（复刻官方 section 的每个可见文案），自包含。
 */

import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'

/** 本插件拥有的文案命名空间。 */
export const NS = 'subagentInfo'

/** 文案函数：键域收窄到本命名空间字典（官方 TranslateNS 的同一份结构）。 */
export type Translate = TranslateNS<typeof NS>

/** 简体中文文案（键集合的事实来源）。 */
export const zh = {
  'section.title': '子智能体',
  'list.more': '显示其余 {count} 个',
  'list.less': '收起',
  'list.foldName': '{label}（子智能体）',
  'duration.seconds': '{seconds}秒',
  'duration.minutes': '{minutes}分{seconds}秒',
  'duration.hours': '{hours}小时{minutes}分{seconds}秒',
  'duration.days': '{days}天',
  'duration.daysHours': '{days}天{hours}小时',
  'duration.months': '约{months}个月',
  'duration.monthsDays': '约{months}个月{days}天',
  'duration.years': '约{years}年',
  'duration.yearsMonths': '约{years}年{months}个月',
  'duration.exactDays': '{days}天{hours}小时{minutes}分{seconds}秒',
  'tokens.thousand': '{value}K',
  'tokens.million': '{value}M',
  'tokens.total': '{value} tok',
  'hover.owner': '负责人：{name}',
  'hover.model': '模型：{model}',
  'loading.label': '正在加载子智能体…',
  'load.idle': '尚未加载子智能体',
  'load.error': '无法加载子智能体',
  retry: '重试',
  'mode.external': '外部任务',
  'mode.oneShot': '一次性',
  'mode.continuable': '可继续',
  'mode.unknown': '模式未知',
  'activity.running': '正在运行',
  'activity.completed': '已完成',
  'activity.inactive': '当前未运行',
  'branch.collapse': '收起 {label} 的下级子智能体',
  'branch.expand': '展开 {label} 的下级子智能体',
  'tree.aria': '子智能体会话',
  'switcher.aria': '切换子智能体会话：{title}',
  'open.sidebar': '在侧边栏打开',
  'open.sidebar.aria': '在侧边栏打开 {label}',
  'readonly.oneShot.title': '一次性子智能体记录',
  'readonly.title': '此子智能体暂时只读',
  'readonly.oneShot.body': '一次性任务不支持后续消息，可在这里查看完整执行记录。',
  'readonly.unknown.body': '读取子会话后才能确定是否可继续。',
  /** 触点 4：只读底栏里模型行的前缀（值本身是「模型名 · 推理等级」）。 */
  'readonly.model': '模型：{model}',
  'progress.completed': '{count} 已完成',
  'progress.active': '{count} 进行中',
  'progress.inactive': '{count} 未运行',
  'progress.external': '{count} 外部任务',
} as const

/** 本插件文案的键类型。 */
export type SubagentInfoKey = keyof typeof zh

/** English dictionary, key-identical to the Chinese source of truth. */
export const en: Record<SubagentInfoKey, string> = {
  'section.title': 'Subagents',
  'list.more': 'Show {count} more',
  'list.less': 'Show less',
  'list.foldName': '{label} (subagents)',
  'duration.seconds': '{seconds}s',
  'duration.minutes': '{minutes}m {seconds}s',
  'duration.hours': '{hours}h {minutes}m {seconds}s',
  'duration.days': '{days}d',
  'duration.daysHours': '{days}d {hours}h',
  'duration.months': '~{months}mo',
  'duration.monthsDays': '~{months}mo {days}d',
  'duration.years': '~{years}y',
  'duration.yearsMonths': '~{years}y {months}mo',
  'duration.exactDays': '{days}d {hours}h {minutes}m {seconds}s',
  'tokens.thousand': '{value}K',
  'tokens.million': '{value}M',
  'tokens.total': '{value} tok',
  'hover.owner': 'Owner: {name}',
  'hover.model': 'Model: {model}',
  'loading.label': 'Loading subagents…',
  'load.idle': 'Subagents not loaded yet',
  'load.error': 'Cannot load subagents',
  retry: 'Retry',
  'mode.external': 'External task',
  'mode.oneShot': 'One-shot',
  'mode.continuable': 'Continuable',
  'mode.unknown': 'Unknown mode',
  'activity.running': 'Running',
  'activity.completed': 'Completed',
  'activity.inactive': 'Not running',
  'branch.collapse': 'Collapse the subagents under {label}',
  'branch.expand': 'Expand the subagents under {label}',
  'tree.aria': 'Subagent sessions',
  'switcher.aria': 'Switch subagent session: {title}',
  'open.sidebar': 'Open in sidebar',
  'open.sidebar.aria': 'Open {label} in the sidebar',
  'readonly.oneShot.title': 'One-shot subagent record',
  'readonly.title': 'This subagent is read-only for now',
  'readonly.oneShot.body':
    'A one-shot task takes no follow-up messages; its full run is shown here.',
  'readonly.unknown.body':
    'Whether it accepts follow-ups is known only after the child session is read.',
  'readonly.model': 'Model: {model}',
  'progress.completed': '{count} completed',
  'progress.active': '{count} running',
  'progress.inactive': '{count} inactive',
  'progress.external': '{count} external',
}
