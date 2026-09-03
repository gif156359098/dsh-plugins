/**
 * @gif156359098/dsh-search-lib —— DSH 插件共享搜索库。
 *
 * search-algorithm：数据源预选（cordis.patch.yml 解析 → MCP 探测 → 通用搜索类
 * 工具识别评分 → 缓存）。
 * mcp-search：MCP JSON-RPC SSE 直连执行器（tools/list / tools/call → sources）。
 * 两个插件（dsh-usage-stats / dsh-turn-status）共用；改动只需一处。
 */
export * from './search-algorithm.js';
export * from './mcp-search.js';
