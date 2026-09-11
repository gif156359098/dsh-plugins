// 多语言字典（与官方 locale 系统对齐）：
//  - 官方语言 ID 只有 "zh" / "en"（dsh-client-locale LOCALE_IDS），
//    字典必须用这两个键注册，否则 lookup 永远命中不了（active 是 "zh"/"en"，
//    注册成 "zh-CN"/"en-US" 会让所有文案显示成原始 key —— 0.1.0 的 bug，
//    本文件为修复版）；
//  - 点分 key 约定与 dsh-turn-status / dsh-at-file 一致，zh 为 key 权威源；
//  - LocaleNamespaceMap 类型增强让 slot/locale 的类型化重载生效（同款模式）。
export const NS = 'dsh-desktop'

export const zh = {
  // 设置卡片
  'card.title': '桌面客户端',
  'card.description': 'DSH 桌面壳（自定义标题栏 / 原生通知）',
  'card.shortcutStatus': '快捷方式',
  'card.shortcutCreated': '已创建',
  'card.shortcutMissing': '未创建',
  'card.btnCreate': '创建快捷方式',
  'card.btnRemove': '移除快捷方式',
  'card.groupServer': '服务',
  'card.serviceAddress': '当前服务地址',
  'card.serviceRunning': '运行中',
  'card.serviceNotRunning': '未启动',
  'card.serviceCopy': '复制',
  'card.copied': '已复制',
  'card.autoStart': '壳启动时自动拉起服务',
  'card.closeToTray': '关闭到托盘',
  'card.groupNotify': '通知',
  'card.notifyEnabled': '启用通知',
  'card.notifyApproval': '权限申请',
  'card.notifyQuestion': '问题询问',
  'card.notifyTaskDone': '任务完成',
  'card.notifyTaskFail': '任务失败',
  'card.notifyWaitSubagents': '等核验子代理结束后再提醒',
  'card.notifyChannel': '通知渠道',
  'card.channelShell': '仅壳',
  'card.channelBoth': '壳 + 浏览器',
  'card.groupSplash': '封面',
  'card.bingWallpaper': '必应壁纸封面背景',
  'card.saved': '已保存',
  'card.saveFailed': '保存失败',
  'card.actionFailed': '操作失败',
  'card.actionFailedReason': '快捷方式操作失败：{reason}',
  'card.shortcutCreateFailed': '快捷方式创建失败',
  'card.createFailed': '快捷方式创建失败：{reason}',
  // 首次运行弹窗
  'prompt.title': '创建桌面快捷方式？',
  'prompt.body': '为 DSH 在桌面创建快捷方式，下次一键启动桌面客户端（原生通知 / 自定义标题栏）。',
  'prompt.later': '暂不',
  'prompt.never': '不再询问',
  'prompt.close': '关闭',
  // 设置行版本徽标（settings.trigger 覆盖：行内容 = 图标 + 「设置」 + 右侧版本号）
  'version.trigger': '设置',
  'version.title': 'DeepSeek Harness {value}',
  // 会话通知（bridge → 壳原生通知）
  'notif.approvalTitle': '需要授权',
  'notif.approvalBody': '会话「{title}」正在等待授权',
  'notif.questionTitle': '需要你的回答',
  'notif.questionBody': '会话「{title}」有一个问题待回答',
  'notif.taskDoneTitle': '任务完成',
  'notif.taskDoneBody': '会话「{title}」已完成',
  'notif.taskDoneProgressBody': '会话「{title}」已完成（todo {done}/{total}）',
  'notif.taskDoneStuckBody': '会话「{title}」已结束，但仍有 {count} 个后台任务在运行',
  'notif.planReviewTitle': '需要你确认计划',
  'notif.planReviewBody': '会话「{title}」提交了计划待确认',
  'notif.taskFailTitle': '任务失败',
  'notif.taskFailBody': '会话「{title}」执行出错',
} as const

/** Dictionary key union of the `dsh-desktop` namespace (zh is the key source of truth). */
export type DesktopLocaleKey = keyof typeof zh

export const en = {
  // Settings card
  'card.title': 'Desktop Client',
  'card.description': 'DSH desktop shell (custom titlebar / native notifications)',
  'card.shortcutStatus': 'Shortcut',
  'card.shortcutCreated': 'Created',
  'card.shortcutMissing': 'Not created',
  'card.btnCreate': 'Create shortcut',
  'card.btnRemove': 'Remove shortcut',
  'card.groupServer': 'Server',
  'card.serviceAddress': 'Current service address',
  'card.serviceRunning': 'Running',
  'card.serviceNotRunning': 'Not running',
  'card.serviceCopy': 'Copy',
  'card.copied': 'Copied',
  'card.autoStart': 'Auto-start the server when the shell opens',
  'card.closeToTray': 'Close to tray',
  'card.groupNotify': 'Notifications',
  'card.notifyEnabled': 'Enable notifications',
  'card.notifyApproval': 'Approval requests',
  'card.notifyQuestion': 'Questions',
  'card.notifyTaskDone': 'Task done',
  'card.notifyTaskFail': 'Task failed',
  'card.notifyWaitSubagents': 'Wait for verification subagents',
  'card.notifyChannel': 'Channel',
  'card.channelShell': 'Shell only',
  'card.channelBoth': 'Shell + browser',
  'card.groupSplash': 'Splash screen',
  'card.bingWallpaper': 'Bing wallpaper splash background',
  'card.saved': 'Saved',
  'card.saveFailed': 'Failed to save',
  'card.actionFailed': 'Action failed',
  'card.actionFailedReason': 'Shortcut action failed: {reason}',
  'card.shortcutCreateFailed': 'Failed to create shortcut',
  'card.createFailed': 'Failed to create shortcut: {reason}',
  // First-run prompt
  'prompt.title': 'Create a desktop shortcut?',
  'prompt.body':
    'Create a desktop shortcut for DSH so the desktop client (native notifications / custom titlebar) launches with one click.',
  'prompt.later': 'Later',
  'prompt.never': "Don't ask again",
  'prompt.close': 'Close',
  // Settings-row version badge (settings.trigger override: icon + Settings + version)
  'version.trigger': 'Settings',
  'version.title': 'DeepSeek Harness {value}',
  // Session notifications (bridge → shell native notifications)
  'notif.approvalTitle': 'Approval needed',
  'notif.approvalBody': 'Session "{title}" is waiting for approval',
  'notif.questionTitle': 'Your answer is needed',
  'notif.questionBody': 'Session "{title}" has a question waiting',
  'notif.taskDoneTitle': 'Task done',
  'notif.taskDoneBody': 'Session "{title}" has completed',
  'notif.taskDoneProgressBody': 'Session "{title}" has completed (todo {done}/{total})',
  'notif.taskDoneStuckBody':
    'Session "{title}" has ended, but {count} background task(s) are still running',
  'notif.planReviewTitle': 'Plan needs your confirmation',
  'notif.planReviewBody': 'Session "{title}" submitted a plan for confirmation',
  'notif.taskFailTitle': 'Task failed',
  'notif.taskFailBody': 'Session "{title}" hit an error',
} satisfies Record<DesktopLocaleKey, string>

/**
 * Register the namespace so the typed locale/slot overloads apply (same
 * pattern as dsh-at-file's and dsh-turn-status's locales.ts).
 */
declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** dsh-desktop card / prompt / notification copy. */
    'dsh-desktop': DesktopLocaleKey
  }
}
