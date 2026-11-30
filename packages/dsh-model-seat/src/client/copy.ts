/**
 * 命令结果与 UI 提示共用的文案。
 *
 * host 半（斜杠命令的结果文本）与 client 半（团队开关的成功 toast）必须是同一句话，
 * 所以文案放这里共用：client 构建会把 `src/client` 整目录复制到 `lib/.css-src` 再打包，
 * 跨到该目录之外的相对 import 在产物里会断，故由 host 半反过来 import 本文件
 * （host bundle 会把相对路径打进来）。
 *
 * 只放纯字符串常量：host 半不加载 React/客户端运行时。
 */

/** 团队协作开启时的结果文案（= 座位开关的成功 toast）。 */
export const TEAM_ENABLED_TEXT = {
  zh: '已开启智能体团队协作',
  en: 'Agent teamwork enabled',
} as const

/** 团队协作停用时的结果文案（= 座位开关的成功 toast）。 */
export const TEAM_DISABLED_TEXT = {
  zh: '已停用智能体团队协作',
  en: 'Agent teamwork disabled',
} as const

/** 推理等级结果文案模板（= 座位等级浮层的 `effort.value`）。 */
export const EFFORT_VALUE_TEXT = {
  zh: '{name}（{index}/{total}）',
  en: '{name} ({index}/{total})',
} as const
