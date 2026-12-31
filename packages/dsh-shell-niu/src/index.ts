/**
 * Host 入口（服务插件）：默认导出 NiuSandboxExecutor，由 Loader 读取静态 inject / Config 加载。
 * 只保留服务类、必要错误类与公开类型；探测、PATH 组装与诊断辅助由包内源码相对导入，不对外重导出。
 */
export { default, NiuSandboxExecutor } from './executor.js'
export type { NiuHealth } from './executor.js'
export type { NiuConfig } from './config.js'
export { NiuNotFoundError } from './detect.js'
