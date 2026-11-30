/**
 * 搜索数据源预选算法（点击「AI 同步价格表」/「AI 生成」时执行，非报错后回退）：
 * 1. 解析各层 cordis.patch.yml 的 MCP 服务器条目（js-yaml load；只关心
 *    streamable-http + url 的远程服务器，stdio 无法直连）。
 * 2. 对每个候选端点做 tools/list 探测（SSE），识别可用的搜索入口：
 *    - **直连型**：工具名/描述本身带搜索语义（exa 的 web_search_exa 等）；
 *    - **元工具路由型**：聚合 MCP（magpie）只暴露 find_tools / call_tool，
 *      真正的搜索工具藏在路由后面 ⇒ 再用 find_tools 查出目标工具与参数
 *      schema，执行时走 call_tool（见 mcp-search.ts 的 probeRouterSearchSource）。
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
    /** tools/list 的 inputSchema：元工具路由要靠它构造目标工具的调用参数。 */
    inputSchema?: unknown;
}
/** 直连型搜索源：端点自己就暴露搜索工具。 */
export interface McpDirectSource {
    kind: 'mcp-direct';
    serverName: string;
    url: string;
    headers: Record<string, string>;
    toolName: string;
    score: number;
}
/** 元工具路由型搜索源（magpie 等聚合 MCP）：find_tools 查工具 → call_tool 执行。 */
export interface McpRouterSource {
    kind: 'mcp-router';
    serverName: string;
    url: string;
    headers: Record<string, string>;
    /** 查询工具清单的元工具名（如 find_tools）。 */
    finderTool: string;
    /** 执行任意工具的元工具名（如 call_tool）。 */
    callerTool: string;
    /** 被选中的真实搜索工具名（如 Exa__web_search_exa）。 */
    targetTool: string;
    args: RouterCallArgs;
    score: number;
}
export type SearchSource = McpDirectSource | McpRouterSource;
/** 目标搜索工具的参数形状（探测时从 inputSchema 推导）。 */
export interface RouterCallArgs {
    /** 承载查询文本的字段名（query / q / keyword …）。 */
    queryKey: string;
    /** schema 把 objective 列为必填（Exa 的 web_search_exa 就是这样）⇒ 用查询文本补齐。 */
    objectiveRequired: boolean;
    /** 结果条数字段名（schema 里有才写）。 */
    numResultsKey?: string;
}
/** 元工具路由探测结果（由 probeRouter 注入，避免算法层依赖 fetch）。 */
export interface RouterProbe {
    targetTool: string;
    args: RouterCallArgs;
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
 * patch 是用户层：`- insert: [ {id, name, config}, ... ]` 数组；name =
 * @deepseek-ai/dsh-mcp-client；config 含 serverName/transport/url/headers。
 * 非 mcp-client 条目忽略；无 url / stdio 跳过（无法直连）；YAML 解析失败
 * → 空数组（上层降级 ctx.web）。
 */
export declare function parseMcpEntries(patchText: string): McpPatchEntry[];
/** 该工具名是不是聚合 MCP 的元工具（不应被当作搜索工具本身）。 */
export declare function isRouterMetaTool(name: string): boolean;
/**
 * 识别聚合 MCP：同时暴露 find_tools 与 call_tool 才算（magpie 模式）。
 * 只认这一对，避免把普通的 call_* 工具误当路由器。
 */
export declare function routerPair(tools: readonly McpToolInfo[]): {
    finder: string;
    caller: string;
} | undefined;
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
/**
 * 聚合 MCP 回退直连挑选时的最低分：只接受名字里明确带 web_search 语义的
 * 工具（40 分起）。20/30 分的 memory_search、codegraph 之类不是联网搜索，
 * 路由失败时拿它们去生成只会喂错资料。
 */
export declare const ROUTER_MIN_SCORE = 40;
/** 从 tools/list 结果中选出最优搜索工具；无命中 → undefined。 */
export declare function pickSearchTool(tools: readonly {
    name: string;
    description?: string;
}[], minScore?: number): {
    name: string;
    score: number;
} | undefined;
/**
 * 从目标工具的 inputSchema 推导调用参数形状。没有可识别的查询字段
 * （例如只吃 url 的抓取工具）→ null，说明它不是搜索工具。
 */
export declare function buildRouterArgs(inputSchema: unknown): RouterCallArgs | null;
/** 预选依赖（fetch/探测全部注入，纯逻辑可测）。 */
export interface PreselectDeps {
    /** 单层 patch 文本（旧签名，保留兼容）。 */
    patchText?(): string | null;
    /** 多层 patch 文本（machine 层 + 各 profile 层）；优先于 patchText。 */
    patchTexts?(): Array<string | null>;
    probe(url: string, headers: Record<string, string>): Promise<McpToolInfo[] | null>;
    /** 元工具路由探测：对聚合 MCP 用 find_tools 查真实搜索工具。 */
    probeRouter?(url: string, headers: Record<string, string>): Promise<RouterProbe | null>;
    cache: SourceCache;
}
/**
 * 预选主流程：解析 patch → 探测各候选（tools/list）→ 选出最优搜索源。
 * 候选拉平后**并行**探测（各层 profile 可能各带服务器，串行会把最坏时延
 * 叠加到几十秒；探测结果缓存 10 分钟，后续点击零成本）。全失败 →
 * undefined，上层降级 ctx.web。
 */
export declare function preselectSearchSource(deps: PreselectDeps): Promise<SearchSource | undefined>;
