/** 插件与 host 共用的普通 fork 谱系契约；不依赖 Node，浏览器侧也可安全引用。 */

export type LineageConfidence = 'high' | 'medium'

export interface LineageLink {
  readonly parentId: string
  readonly confidence: LineageConfidence
}

export interface LineagePayload {
  readonly links: Readonly<Record<string, LineageLink>>
  readonly scannedAt: number
}
