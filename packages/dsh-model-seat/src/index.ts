/**
 * dsh-model-seat host 半。
 *
 * 本插件的行为绝大多数在浏览器端（遮蔽官方 conversation.input.model 座位并重画模型 /
 * 推理等级 / 团队协作三件套；三条斜杠命令也在 client 半补齐，见
 * client/commands.ts——host 命令描述符没有 icon 字段，菜单图标只能由客户端贡献带）。
 *
 * host 半负责两件事：
 * 1. 组合层设置 schema（三个控件的排列顺序 + 新会话默认启用团队协作，见 Config）；
 * 2. 「新会话默认启用团队协作」的执行：监听 agent/created，按设置给新根会话补一条
 *    `team/mode` 选择（决策逻辑在 default-team.ts，与 cordis 解耦、可单测）。
 *
 * 为什么用自己监听而不是官方 agent-team 行的 defaultEnabled：那是个装配期配置，
 * 只有重启宿主（fiber 重启）才变；而设置页改开关必须**保存即生效**。本插件自持设置，
 * 语义与官方 defaultEnabled 完全一致（只看新根会话、已保存的按会话选择一律不覆盖），
 * 但不必碰用户 profile 里的 cordis.patch.yml —— 卸载即干净。
 */
import type { Context, Volatile } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { applyDefaultTeam, type AgentCreatedPayload, type TeamServiceLike } from './default-team.js'
import { markVolatile, readBooleanField } from './volatile-field.js'

export const name = 'dsh-model-seat'

/** 「新会话默认启用团队协作」的出厂默认值：保持官方行为（新会话默认关闭）。 */
const DEFAULT_TEAM_ENABLED = false

/**
 * 组合层设置。
 *
 * - `order`：**顺序就是数组本身**（控件 id 的一个排列）——这样「两位都是第 1 名」
 *   这种自相矛盾的状态根本表达不出来，客户端只需 normalizeOrder() 一次清洗。
 *   默认值 = 官方原生渲染顺序（模型 → 推理等级 → 团队协作）。
 * - `defaultTeam`：新会话是否默认启用团队协作。只影响**此后新建的会话**，已有会话
 *   在会话内做过的开关选择保持原样（官方投影记得那次选择）。
 * - 字段**必须**带 volatile 标记：0.1.7 官方设置只收集 volatile 字段，否则整条
 *   描述符被丢弃、插件页恒显示「不可配置」（静默、无异常、typecheck 不报）。
 *   标记走 markVolatile() 而不是裸 .volatile()：宿主 schemastery < 3.18.3
 *   没有该方法，裸调用会在**模块顶层**抛错把整个插件炸成 "failed to import"。
 *
 * namespace 由官方 Loader 取 profile 插件条目 id（= cordis.patch.yml 的行 id
 * dsh-model-seat），客户端用 ctx.configForms.get('dsh-model-seat') 读，
 * 二者都不是包名——**不能从包名推导**。
 */
export const Config = z.object({
  order: markVolatile(z.array(z.string()).default(['model', 'effort', 'team'])),
  defaultTeam: markVolatile(z.boolean().default(DEFAULT_TEAM_ENABLED)),
})

/** Loader 校验后传进来的设置值（volatile 字段是 `Volatile<T>`，降级时是裸值）。 */
export interface ModelSeatConfig {
  order?: Volatile<string[] | undefined>
  defaultTeam?: Volatile<boolean | undefined>
}

/** 官方事件总线的最小面（避免 import dsh-session 包根污染 client 半的声明）。 */
interface EventBusLike {
  on(
    name: string,
    listener: (payload: AgentCreatedPayload) => unknown,
    options?: { global?: boolean },
  ): () => boolean
}

/**
 * host 半装配：挂一个 `agent/created` 监听器，按设置给新根会话补团队协作选择。
 *
 * 监听器无条件挂载、事件内现读开关：开关关着时它立刻返回（零副作用），因此不需要
 * ──也无法──靠读取配置决定挂不挂（那样保存开关后必须重启宿主才生效）。
 *
 * 为什么要 `{ global: true }`：官方 `agent/created` 是 serial 事件、按 scope 过滤，
 * 而本插件装配在全局 fiber 上，不加 global 收不到任何一个会话的事件。
 * @param ctx - host Context
 * @param config - Loader 校验后的设置值
 */
export function apply(ctx: Context, config?: ModelSeatConfig): void {
  const bus = ctx as unknown as EventBusLike
  if (typeof bus?.on !== 'function') return

  // 每次事件现读设置：volatile 字段的 `.get()` 拿到的是**当下**的值，保存开关后
  // 下一个新会话立刻生效，不需要重启宿主（这正是自持设置相对官方 defaultEnabled
  // 的唯一实质优势）。
  const enabled = (): boolean => readBooleanField(config?.defaultTeam, DEFAULT_TEAM_ENABLED)

  const teams = (): TeamServiceLike | undefined => {
    // ctx.get() 在服务未装配时会抛（不是返回 undefined），故必须包一层。
    try {
      const service = (ctx as unknown as { get(name: string): unknown }).get('agentTeams')
      return service !== null && typeof service === 'object'
        ? (service as TeamServiceLike)
        : undefined
    } catch {
      return undefined
    }
  }

  bus.on(
    'agent/created',
    (payload) =>
      applyDefaultTeam(
        {
          enabled,
          teams,
          warn: (message, error) => {
            // 只警告不抛出：这是 serial 监听器，抛错会让会话创建失败。
            const logger = (ctx as unknown as { logger?: { warn(...args: unknown[]): void } })
              .logger
            if (typeof logger?.warn === 'function') logger.warn(message, error)
            else console.warn(message, error)
          },
        },
        payload,
      ),
    { global: true },
  )
}
