/**
 * 搜索数据源预选算法（点击「AI 同步价格表」时执行，非报错后回退）：
 * 1. 解析 $DSH_HOME/cordis.patch.yml 的 MCP 服务器条目（js-yaml load；
 *    只关心 streamable-http + url 的远程服务器，stdio 无法直连）。
 * 2. 对每个候选端点做 tools/list 探测（SSE），识别「搜索类」工具——不硬编码
 *    exa：工具名含 search/web-search，或描述含 web search/联网检索等语义。
 * 3. 得分排序选中最优数据源；探测结果缓存（默认 10 分钟），后续点击复用。
 * 纯逻辑：fetch/时间全部可注入，便于测试。
 */
export interface McpPatchEntry {
    id: string;
    serverName: string;
    transport: string;
    url?: string;
    headers: Record<string, string>;
}
export interface McpToolInfo {
    name: string;
    description?: string;
}
export interface SearchSource {
    kind: 'mcp-direct';
    serverName: string;
    url: string;
    headers: Record<string, string>;
    toolName: string;
    score: number;
}
export interface SearchDetection {
    at: number;
    sources: SearchSource[];
}
export declare const SOURCE_CACHE_TTL_MS: number;
export declare const MCP_CLIENT_NAME = "@deepseek-ai/dsh-mcp-client";
/** 探测结果缓存（键 = 端点 URL；默认 10 分钟有效，测试可注入 now / 清零）。 */
export declare class SourceCache {
    private ttlMs;
    private nowFn;
    private map;
    constructor(ttlMs?: number, nowFn?: () => number);
    /** 当前时间（与过期判定同一来源；写入缓存的时间戳也用它）。 */
    now(): number;
    get(url: string): SearchDetection | undefined;
    set(url: string, detection: SearchDetection): void;
    clear(): void;
}
/**
 * 解析 cordis.patch.yml 文本 → streamable-http + url 的 MCP 条目。
 * patch 是 machine-level 用户层：`- insert: [ {id, name, config}, ... ]`
 * 数组；name = @deepseek-ai/dsh-mcp-client；config 含 serverName/transport/
 * url/headers。非 mcp-client 条目忽略；无 url / stdio 跳过（无法直连）；
 * YAML 解析失败 → 空数组（上层降级 ctx.web）。
 */
export declare function parseMcpEntries(patchText: string): McpPatchEntry[];
/**
 * 搜索类工具识别：不硬编码 exa，识别通用搜索语义。
 * 得分规则（高者优先）：
 *  - 工具名精确 web_search_exa            → 50（exa 官方命名，确定性强）
 *  - 工具名含 web_search / web-search     → 40
 *  - 工具名含 search 且描述含 web/联网     → 30
 *  - 工具名含 search                      → 20
 *  - 描述含 web search / search the web   → 10
 */
export declare function searchScore(tool: McpToolInfo): number;
/** 从 tools/list 结果中选出最优搜索工具；无命中 → undefined。 */
export declare function pickSearchTool(tools: readonly {
    name: string;
    description?: string;
}[]): {
    name: string;
    score: number;
} | undefined;
/**
 * 预选主流程：解析 patch → 探测各候选（tools/list）→ 选出最优搜索源。
 * 候选拉平后挨个探测（候选数通常 1-3，串行足够；全失败 → undefined，
 * 上层降级 ctx.web）。缓存命中直接复用，不再连接。
 */
export declare function preselectSearchSource(deps: {
    patchText(): string | null;
    probe(url: string, headers: Record<string, string>): Promise<McpToolInfo[] | null>;
    cache: SourceCache;
}): Promise<SearchSource | undefined>;
