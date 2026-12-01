export const NS = 'dsh-subagent-models'

export const zh = {
  'icon.label': '子代理模型',
  'icon.diff': '子代理模型与全局设置不一致，点击打开同步命令',
  'icon.globalDiff': '全局子代理模型列表与模型目录不一致，点击打开同步命令',
  'icon.bothDiff': '本会话与全局子代理模型均需同步，点击打开同步命令',
  'icon.busy': '会话处理中，稍后再试',
  'command.label': '子代理模型',
  'command.description': '同步子代理模型列表与模型目录',
  'command.option.both': '同步全局与本会话',
  'command.option.global': '只同步全局列表',
  'command.option.session': '只同步本会话快照',
  'command.option.bothDetail': '先按设置把全局对齐模型目录，再把本会话快照对齐全局',
  'command.option.noPolicy': '本会话无策略事件（新会话自动跟随全局）',
  'command.option.enable': '启用子代理模型选择并同步',
  'command.option.enableDetail': '当前未启用；执行后会自动开启，并把全局列表对齐到模型目录',
  'command.diff.count': '待同步',
  'command.diff.none': '已是最新',
  'command.search.placeholder': '搜索动作',
  'command.search.empty': '没有可执行的同步动作',
  'command.search.noResults': '没有匹配的动作',
  'card.unavailable': '配置尚未就绪（宿主未加载或未启用本插件）',
  'card.readOnly': '当前为只读配置，无法在此修改',
  'card.selection.label': '子代理模型选择',
  'card.selection.on': '已启用',
  'card.selection.off': '尚未启用——启用后才能同步子代理模型列表',
  'card.selection.unknown': '状态未知',
  'card.selection.enable': '启用并同步',
  'card.selection.enabling': '启用中…',
  'card.mode.label': '全局同步模式',
  'card.mode.add': '增补（推荐）',
  'card.mode.addHint': '保留你手工排除的模型，只追加新出现的，并剔除 provider 已下线的条目。',
  'card.mode.full': '全量覆盖',
  'card.mode.fullHint': '列表直接等于模型目录的全部模型，手工排除的会被加回来。',
  'card.autoSync.label': '自动跟随模型目录',
  'card.autoSync.hint': '模型目录变化时，按上面的模式自动更新全局子代理模型列表（默认关闭）。',
  'card.autoAlign.label': '会话打开时自动对齐',
  'card.autoAlign.hint': '已有策略的旧会话在打开时自动把快照刷新为全局最新（默认关闭）。',
  'card.save': '保存',
  'card.saving': '保存中…',
  'card.saveFailed': '保存失败，请重试',
}

export const en = {
  'icon.label': 'Subagent models',
  'icon.diff':
    "This session's subagent models differ from the global setting — click to open the sync command",
  'icon.globalDiff':
    'The global subagent model list differs from the model catalog — click to open the sync command',
  'icon.bothDiff':
    'Both this session and the global subagent models need syncing — click to open the sync command',
  'icon.busy': 'Session is busy, try again later',
  'command.label': 'Subagent models',
  'command.description': 'Sync subagent model lists with the model catalog',
  'command.option.both': 'Sync global and this session',
  'command.option.global': 'Sync the global list only',
  'command.option.session': 'Sync this session snapshot only',
  'command.option.bothDetail':
    'Align the global list to the catalog by the configured mode, then align this session to the global list',
  'command.option.noPolicy':
    'This session has no policy event (new sessions follow the global list)',
  'command.option.enable': 'Enable subagent model selection and sync',
  'command.option.enableDetail':
    'Currently disabled; running this turns it on and aligns the global list with the model catalog',
  'command.diff.count': 'pending',
  'command.diff.none': 'up to date',
  'command.search.placeholder': 'Search actions',
  'command.search.empty': 'No sync action available',
  'command.search.noResults': 'No matching action',
  'card.unavailable': 'Settings are not available yet (the host has not loaded this plugin)',
  'card.readOnly': 'This configuration is read-only',
  'card.selection.label': 'Subagent model selection',
  'card.selection.on': 'Enabled',
  'card.selection.off': 'Not enabled yet — enable it to sync subagent model lists',
  'card.selection.unknown': 'Unknown',
  'card.selection.enable': 'Enable and sync',
  'card.selection.enabling': 'Enabling…',
  'card.mode.label': 'Global sync mode',
  'card.mode.add': 'Additive (recommended)',
  'card.mode.addHint':
    'Keep the models you excluded by hand, append newly discovered ones, and drop routes whose provider is gone.',
  'card.mode.full': 'Full overwrite',
  'card.mode.fullHint': 'The list becomes exactly the catalog; models you excluded are added back.',
  'card.autoSync.label': 'Follow the model catalog automatically',
  'card.autoSync.hint':
    'Update the global subagent model list whenever the model catalog changes, using the mode above (off by default).',
  'card.autoAlign.label': 'Align sessions on open',
  'card.autoAlign.hint':
    'Refresh existing sessions to the latest global list when they are opened (off by default).',
  'card.save': 'Save',
  'card.saving': 'Saving…',
  'card.saveFailed': 'Save failed, please retry',
}

export type SubagentModelsLocaleKey = keyof typeof zh

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    'dsh-subagent-models': SubagentModelsLocaleKey
  }
}
