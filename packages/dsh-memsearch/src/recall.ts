import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DEFAULT_AGENT_NAME } from './model.js'

/** ctx.skills 的最小结构化接口（dsh-skill duck-typing）。 */
export interface SkillRegistrar {
  register(skill: {
    name: string
    description: string
    whenToUse?: string
    content: string
    source: string
    invocation: { modelInvocable: boolean; userInvocable: boolean }
  }): unknown
}

export interface RecallOptions {
  skills: SkillRegistrar
  pluginDir: string
  agentName?: string
  memsearchCmd: string
  projectDir: string
  collection?: string
  milvusUri: string
  logger: { warn?: (msg: string) => void }
}

/** 注册 memory-recall 运行时 skill（search → expand → transcript）；模板缺失时返回 false。 */
export function registerMemoryRecallSkill(opts: RecallOptions): boolean {
  const skillPath = join(opts.pluginDir, 'skills', 'memory-recall', 'SKILL.md')
  let content: string
  try {
    content = readFileSync(skillPath, 'utf-8')
  } catch (error) {
    opts.logger.warn?.(`[memsearch] could not read memory-recall skill: ${String(error)}`)
    return false
  }
  const agentName = opts.agentName ?? DEFAULT_AGENT_NAME
  content = content
    .replace(/^\uFEFF?---[\s\S]*?---\s*/u, '')
    .replace(/^<!--[\s\S]*?-->\s*/u, '')
    .replaceAll('{{AGENT_NAME}}', agentName)
    .replaceAll('{{MEMSEARCH_CMD}}', opts.memsearchCmd)
    .replaceAll('{{PLUGIN_DIR}}', opts.pluginDir)
    .replaceAll('{{PROJECT_DIR}}', opts.projectDir)
    .replaceAll(
      '{{COLLECTION}}',
      opts.collection || `$(bash "${opts.pluginDir}/scripts/derive-collection.sh")`,
    )
    .replaceAll('{{MILVUS_FLAG}}', opts.milvusUri ? `--milvus-uri "${opts.milvusUri}" ` : '')
  opts.skills.register({
    name: 'memory-recall',
    description:
      "Search memsearch persistent memory for context relevant to the user's question. " +
      'Use when the question could benefit from past sessions, decisions, or work in this project.',
    whenToUse:
      'The user references past work, asks what was done before, or the task could reuse ' +
      'earlier context. Cheap to check; costs one index search.',
    content,
    source: 'runtime',
    invocation: { modelInvocable: true, userInvocable: true },
  })
  return true
}
