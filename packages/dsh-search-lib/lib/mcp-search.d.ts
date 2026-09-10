/**
 * MCP 直连搜索执行器（配合 search-algorithm 的预选结果）：
 * - probe(url, headers)：tools/list（SSE）→ 工具清单（识别搜索类输入）
 * - search(url, headers, toolName, query)：tools/call → 文本结果 →
 *   SyncPriceSource[]（从搜索结果文本提取 标题/URL/摘要）
 * SSE 解析：响应为 text/event-stream，每事件 `event: message\ndata: {...}`；
 * data 行 JSON 含 `result`（MCP 成功）或 `error`（MCP 错误信封）。
 * 超时/字节上限兜底：端点不结束流时截断解析已有 data 行。
 * fetch 可注入（测试），生产用全局 fetch（Node 18+）。
 */
import type { McpToolInfo } from './search-algorithm.js';
/** 搜索结果条目（url/title/摘要）；与 search-algorithm 的 SearchSource（预选数据源）区分。 */
export interface SearchResult {
    url: string;
    title?: string;
    snippet?: string;
}
export interface McpRawResponse {
    status: number;
    body: AsyncIterable<Uint8Array> | null;
    headers: {
        get(name: string): string | null;
    };
}
export interface McpFetchDeps {
    fetch?(url: string, init: {
        method: string;
        headers: Record<string, string>;
        body: string;
        signal?: AbortSignal;
    }): Promise<McpRawResponse>;
    timeoutMs?: number;
    maxBytes?: number;
}
/** 默认超时与字节上限。 */
export declare const MCP_TIMEOUT_MS = 15000;
export declare const MCP_MAX_BYTES: number;
/** 发起一次 MCP JSON-RPC（SSE）并收集全部响应文本。 */
export declare function mcpCall(deps: McpFetchDeps, url: string, headers: Record<string, string>, payload: Record<string, unknown>): Promise<string>;
/** 解析 SSE 文本：提取每个 data: 事件行，返回 JSON 值数组（容忍非 data 行/注释）。 */
export declare function parseSseData(text: string): unknown[];
/** 从 MCP tools/list 响应文本提取工具清单（[name, description] 丢弃陌生字段）。 */
export declare function parseToolList(text: string): McpToolInfo[] | null;
/** tools/list 探测（fetch 可注入；失败抛错由上层捕获降级）。 */
export declare function probeMcpTools(deps: McpFetchDeps, url: string, headers: Record<string, string>): Promise<McpToolInfo[] | null>;
export interface McpSearchResult {
    content: {
        text?: string;
    }[];
}
/** 解析 tools/call 响应：提取 content[].text 数组（可多个）。 */
export declare function parseCallTexts(text: string): string[] | null;
/**
 * MCP 搜索调用 → SyncPriceSource[]。
 * 搜索结果文本通常是「Title: xxx \n URL: xxx \n Highlights: ...」格式；
 * 解析出 url（第一行 URL: / https://）与 title，snippet 取 Highlights 片段。
 * 解析不出结构化字段时整段作为 snippet（LLM 仍可用）。
 */
export declare function callSearchTool(deps: McpFetchDeps, url: string, headers: Record<string, string>, toolName: string, query: string): Promise<string[]>;
/**
 * 单条 source 的摘要上限（字符）。按「每条结果」独立计算：一条结果再长也不会
 * 吃掉后续结果的预算（此前整段截断 2000 字符，exa 一次返回 10 条结果时后 8 条
 * 全部被丢弃，实测 payload 16842 字符只送进 11.9%）。
 */
export declare const MAX_SNIPPET_CHARS = 2000;
/**
 * 从搜索结果文本提取 sources：单段文本含多条结果时**逐条切分**，每条独立限长
 * （见 {@link MAX_SNIPPET_CHARS}）；单条结果或无结构文本保持「整段一条 source」。
 */
export declare function searchTextToSources(texts: readonly string[]): SearchResult[];
/** 便捷入口：一次调用返回 sources（供 sync-prices 的 search 依赖）。 */
export declare function mcpSearch(deps: McpFetchDeps, source: {
    url: string;
    headers: Record<string, string>;
    toolName: string;
}, query: string): Promise<SearchResult[]>;
