import { defineTool, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import { nullable, objectSchema, outcomeSchema } from '../outcome-schema.js'
import { renderOutcome } from '../render.js'
import type {
  ResultMeta,
  ResultPageData,
  ResultRecord,
  ResultReleaseData,
} from '../result-store.js'
import type { FastshRuntime } from '../runtime.js'
import type { Outcome } from '../types.js'
import { required, withOutcome } from './common.js'

const RESULT_META_SCHEMA = objectSchema({
  handle: required({ type: 'string' }),
  bytes: required({ type: 'integer' }),
  lines: required({ type: 'integer' }),
  preview: required({ type: 'string' }),
  createdAt: required({ type: 'number' }),
  source: required({ type: 'string' }),
})

const RESULT_RECORD_SCHEMA = objectSchema({
  handle: required({ type: 'string' }),
  bytes: required({ type: 'integer' }),
  lines: required({ type: 'integer' }),
  preview: required({ type: 'string' }),
  createdAt: required({ type: 'number' }),
  source: required({ type: 'string' }),
  content: required({ type: 'string' }),
})

const RESULT_PAGE_SCHEMA = objectSchema({
  handle: required({ type: 'string' }),
  totalLines: required({ type: 'integer' }),
  totalBytes: required({ type: 'integer' }),
  offsetLine: required({ type: 'integer' }),
  returnedLines: required({ type: 'integer' }),
  nextOffsetLine: required(nullable({ type: 'integer' })),
  hasMore: required({ type: 'boolean' }),
  filtered: required({ type: 'boolean' }),
  matchCount: required(nullable({ type: 'integer' })),
  text: required({ type: 'string' }),
})

const RESULT_RELEASE_SCHEMA = objectSchema({
  released: required({ type: 'array', items: { type: 'string' } }),
  missing: required({ type: 'array', items: { type: 'string' } }),
})

function renderMeta(meta: ResultMeta): string {
  return `result ${meta.handle} · ${meta.bytes} bytes · ${meta.lines} lines\n${meta.preview}`
}

function renderRecord(record: ResultRecord): string {
  const limit = 20000
  const content =
    record.content.length > limit
      ? `${record.content.slice(0, limit)}\n… [clipped ${record.content.length - limit} chars; use result_page to page through]`
      : record.content
  return `result ${record.handle} · ${record.bytes} bytes · ${record.lines} lines\n${content}`
}

function renderPage(data: ResultPageData): string {
  const header =
    `result ${data.handle} lines ${data.offsetLine}..${data.offsetLine + data.returnedLines - 1} of ${data.totalLines}` +
    (data.filtered ? ` (filtered, ${data.matchCount ?? 0} matches)` : '') +
    (data.hasMore ? ` · next offsetLine ${data.nextOffsetLine}` : ' · end')
  return data.text === '' ? header : `${header}\n${data.text}`
}

function renderRelease(data: ResultReleaseData): string {
  return (
    `released ${data.released.length}: ${data.released.join(', ') || '(none)'}` +
    (data.missing.length > 0 ? ` · missing ${data.missing.join(', ')}` : '')
  )
}

export function createResultPutTool(rt: FastshRuntime): ToolDefinition {
  return defineTool({
    name: 'result_put',
    guidance: {
      order: 'TOOL_READ',
      text: 'Use result_put to store large text and get a res_<hex> handle; page it with result_page instead of keeping it inline in context.',
    },
    description:
      'Store text in the session-scoped result store and return a res_<hex> handle. Large outputs (logs, command results, search dumps) can be put here and paged later with result_page instead of keeping them inline in context. TTL 30 minutes, LRU 128 MB per session.',
    parameters: {
      content: { type: 'string', required: true, description: 'Text to store (max 16 MB)' },
    },
    output: {
      schema: outcomeSchema(RESULT_META_SCHEMA),
      render: (_args, value) => renderOutcome(value as Outcome<ResultMeta>, renderMeta),
    },
    isConcurrencySafe: () => true,
    execute: withOutcome('result_put', async (args, exec) => {
      const info = await rt.execInfo(exec)
      return rt.results.put(info.sessionId, args.content, 'put')
    }),
  })
}

export function createResultGetTool(rt: FastshRuntime): ToolDefinition {
  return defineTool({
    name: 'result_get',
    description:
      'Fetch the full stored text and metadata for a result handle (res_<hex>). Prefer result_page for large results to avoid flooding context.',
    parameters: {
      handle: {
        type: 'string',
        required: true,
        description: 'Result handle returned by result_put or a tool resultRef',
      },
    },
    output: {
      schema: outcomeSchema(RESULT_RECORD_SCHEMA),
      render: (_args, value) => renderOutcome(value as Outcome<ResultRecord>, renderRecord),
    },
    isConcurrencySafe: () => true,
    execute: withOutcome('result_get', async (args, exec) => {
      const info = await rt.execInfo(exec)
      return rt.results.get(info.sessionId, args.handle)
    }),
  })
}

export function createResultPageTool(rt: FastshRuntime): ToolDefinition {
  return defineTool({
    name: 'result_page',
    guidance: {
      order: 'TOOL_READ',
      text: 'Use result_page to read large outputs returned as resultRef handles (or res_<hex> handles), paging with offsetLine/limitLines/filterRegex/maxBytes instead of re-running the command.',
    },
    description:
      'Page through a stored result by line offset. Supports limitLines, filterRegex (keep lines matching a regex; matchCount reports total matches) and maxBytes (cap page size). Returns text, nextOffsetLine and hasMore.',
    parameters: {
      handle: { type: 'string', required: true, description: 'Result handle (res_<hex>)' },
      offsetLine: {
        type: 'integer',
        description: 'Zero-based first line (or first filtered match) to return (default 0)',
      },
      limitLines: { type: 'integer', description: 'Maximum lines to return (default 200)' },
      filterRegex: {
        type: 'string',
        description: 'Keep only lines matching this regular expression',
      },
      maxBytes: {
        type: 'integer',
        description: 'Maximum bytes of text to return (default 16384, max 1 MB)',
      },
    },
    output: {
      schema: outcomeSchema(RESULT_PAGE_SCHEMA),
      render: (_args, value) => renderOutcome(value as Outcome<ResultPageData>, renderPage),
    },
    isConcurrencySafe: () => true,
    execute: withOutcome('result_page', async (args, exec) => {
      const info = await rt.execInfo(exec)
      return rt.results.page(info.sessionId, args.handle, {
        ...(args.offsetLine !== undefined ? { offsetLine: args.offsetLine } : {}),
        ...(args.limitLines !== undefined ? { limitLines: args.limitLines } : {}),
        ...(args.filterRegex !== undefined ? { filterRegex: args.filterRegex } : {}),
        ...(args.maxBytes !== undefined ? { maxBytes: args.maxBytes } : {}),
      })
    }),
  })
}

export function createResultReleaseTool(rt: FastshRuntime): ToolDefinition {
  return defineTool({
    name: 'result_release',
    description:
      'Release one or more stored results by handle, freeing session storage immediately. Reports released and missing handles.',
    parameters: {
      handles: {
        type: 'array',
        items: { type: 'string' },
        required: true,
        description: 'Result handles to release',
      },
    },
    output: {
      schema: outcomeSchema(RESULT_RELEASE_SCHEMA),
      render: (_args, value) => renderOutcome(value as Outcome<ResultReleaseData>, renderRelease),
    },
    isConcurrencySafe: () => true,
    execute: withOutcome('result_release', async (args, exec) => {
      const info = await rt.execInfo(exec)
      return rt.results.release(info.sessionId, args.handles)
    }),
  })
}

export function createResultTools(rt: FastshRuntime): ToolDefinition[] {
  return [
    createResultPutTool(rt),
    createResultGetTool(rt),
    createResultPageTool(rt),
    createResultReleaseTool(rt),
  ]
}
