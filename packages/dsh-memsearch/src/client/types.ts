/** skill-candidates/meta.json 的解析结果（与 host routes.ts 结构一致）。 */
export interface Candidate {
  name: string
  status: string
  description: string
  occurrences: number
  sources: string[]
  reason: string
  installedPaths: string[]
  updatedAt: string
}
