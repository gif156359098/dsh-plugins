/**
 * @gif156359098/dsh-search-lib —— DSH 插件共享搜索库。
 *
 * search-algorithm：数据源预选（machine 层 + 各 profile 层 cordis.patch.yml 解析
 * → 并行 MCP 探测 → 直连/元工具路由两种搜索源识别评分 → 缓存）。
 * mcp-search：MCP JSON-RPC SSE 直连执行器（tools/list / tools/call · find_tools
 * + call_tool 路由 → sources）。
 * 两个插件（dsh-usage-stats / dsh-turn-status）共用；改动只需一处。
 */
export * from './search-algorithm.js';
export * from './mcp-search.js';
