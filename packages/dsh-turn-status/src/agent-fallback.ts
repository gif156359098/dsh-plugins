/**
 * Agent 兜底路径（方案 B）：直连搜索源都不可用时，起一个后台 Agent 会话，
 * 让它用**当前环境里实际可用的工具**（MCP 的 find_tools/call_tool、web_search、
 * web_fetch…）自己检索，再产出 JSON 短语数组。
 *
 * 为什么放在最后：这条路径要付一次完整 Agent 轮次的代价（多轮工具调用，
 * 量级 20~60s）。确定性直连（MCP / ctx.web）只要能用就先用它们，agent 只在
 * 「探测不到搜索源 / 搜索调用失败 / 没有 ctx.web」时兜底，保证按钮在千奇百怪
 * 的用户环境里不会彻底不可用。
 */
import {
  clampCount,
  DEFAULT_COUNT,
  parsePhraseJson,
  validateRequest,
  type GenerateLocale,
  type GenerateOutcome,
  type GenerateRequest,
} from './generate.js'

/** 后台 agent 的兜底上限：超过就放弃（避免按钮永远转圈）。 */
export const AGENT_FALLBACK_TIMEOUT_MS = 90_000

/** 起一个后台 agent 并拿到它的最终文本（真实实现注入；测试注入 fake）。 */
export interface AgentRunDeps {
  run(prompt: string): Promise<string>
}

/** 后台 agent 的任务提示词：先检索、再产 JSON 数组。 */
export function agentPrompt(locale: GenerateLocale, count: number): string {
  if (locale === 'zh') {
    return (
      '你运行在 DeepSeek Harness 里。请**先用当前环境里可用的联网检索工具**' +
      '（MCP 提供的搜索工具、web_search、web_fetch 等，凡是已启用且能用的都行）' +
      '检索「DeepSeek 热梗 / 网络流行语 2026」，然后基于检索到的真实内容生成 ' +
      count +
      ' 条关于 DeepSeek 的趣味状态提示语。要求：' +
      '1. 最终回复只输出一个 JSON 字符串数组，不要解释、不要 Markdown 代码块；' +
      '2. 每条一句话，不超过 25 个字；' +
      '3. 优先采用检索资料里真实出现的梗或流行语，不要凭空编造；' +
      '4. 风格幽默、口语化，适合作为 AI 工作时的状态提示语（如「摸鱼中」「推理到一半饿了」）。' +
      '如果当前环境没有任何可用的联网检索工具，就基于你已有的知识生成，照样输出 JSON 数组。'
    )
  }
  return (
    'You run inside DeepSeek Harness. First use any web-search capability available in this ' +
    'environment (MCP search tools, web_search, web_fetch — whichever is enabled) to look up ' +
    'current DeepSeek memes and internet slang, then produce ' +
    count +
    ' playful status phrases about DeepSeek based on what you found. Requirements: ' +
    '1. reply with ONLY a JSON array of strings, no prose and no Markdown fences; ' +
    '2. one sentence per phrase, at most 40 characters; ' +
    '3. prefer memes that actually appeared in the search results; do not invent; ' +
    '4. humorous, casual, suitable as an AI working-status label (e.g. "Slacking off..."). ' +
    'If no web-search capability is available, generate from your own knowledge and still reply with the array.'
  )
}

/**
 * 从后台 agent 的会话事件里取最后一条非空 assistant 文本。
 * 事件形状（@deepseek-ai/dsh-session）：`{ type: 'assistant/message', data: { message: { content } } }`；
 * 工具调用步骤没有可见文本，因此从后往前找第一条有 text block 的。
 */
export function lastAssistantText(events: readonly unknown[]): string {
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i] as { type?: unknown; data?: { message?: { content?: unknown } } }
    if (event?.type !== 'assistant/message') continue
    const content = event.data?.message?.content
    if (!Array.isArray(content)) continue
    const text = content
      .map((block) => {
        const b = block as { type?: unknown; text?: unknown }
        return b?.type === 'text' && typeof b.text === 'string' ? b.text : ''
      })
      .join('')
    if (text.trim() !== '') return text
  }
  return ''
}

/** 兜底生成：跑一次后台 agent，把它最后的文本按 JSON 数组解析成短语。 */
export async function generateViaAgent(
  deps: AgentRunDeps,
  request: GenerateRequest,
): Promise<GenerateOutcome> {
  const invalid = validateRequest(request)
  if (invalid !== null) return { ok: false, error: invalid }
  const count = clampCount(request.count ?? DEFAULT_COUNT)
  let output: string
  try {
    output = await deps.run(agentPrompt(request.locale, count))
  } catch (err) {
    return {
      ok: false,
      error: { code: 'agent-failed', message: err instanceof Error ? err.message : String(err) },
    }
  }
  if (output.trim() === '') {
    return { ok: false, error: { code: 'agent-failed', message: 'agent produced no output' } }
  }
  const phrases = parsePhraseJson(output)
  if (phrases === null || phrases.length === 0) {
    return {
      ok: false,
      error: {
        code: 'agent-failed',
        message: 'agent output is not a valid JSON phrase array',
      },
    }
  }
  return { ok: true, value: { phrases, sources: [] } }
}
