export const NS = 'dsh-subagent-models'

export const zh = {
  'view.subagent': '子代理',
  'section.title': '子代理模型',
  'section.current': '本会话当前可访问',
  'section.global': '全局最新配置',
  'section.empty': '本会话尚未固化子代理策略（新会话生效）',
  'badge.same': '已是最新',
  'badge.diff': '有新配置待同步',
  'action.sync': '同步为全局最新',
  'action.syncing': '同步中…',
  'action.refresh': '刷新',
  'state.disabled': '全局未启用子代理模型选择',
  'state.unavailable': '服务不可用',
  'state.updated': '已同步（本会话立即生效）',
  'state.skipped': '无需同步',
  'state.failed': '同步失败',
  loading: '加载中…',
}

export const en = {
  'view.subagent': 'Subagent',
  'section.title': 'Subagent models',
  'section.current': 'Accessible in this session',
  'section.global': 'Latest global configuration',
  'section.empty': 'No subagent policy recorded for this session (applies to new sessions)',
  'badge.same': 'Up to date',
  'badge.diff': 'New configuration available',
  'action.sync': 'Sync to latest',
  'action.syncing': 'Syncing…',
  'action.refresh': 'Refresh',
  'state.disabled': 'Subagent model selection is disabled globally',
  'state.unavailable': 'Service unavailable',
  'state.updated': 'Synced (effective in this session now)',
  'state.skipped': 'Nothing to sync',
  'state.failed': 'Sync failed',
  loading: 'Loading…',
}

export type SubagentModelsLocaleKey = keyof typeof zh

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    'dsh-subagent-models': SubagentModelsLocaleKey
  }
}
