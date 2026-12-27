import type { ParameterSchemaSpec, ValueSchemaSpec } from '@deepseek-ai/dsh-tools'

const META_SCHEMA = {
  type: 'object',
  properties: {
    tool: { type: 'string', required: true },
    durationMs: { type: 'number', required: true },
  },
  additionalProperties: false,
} as const satisfies ValueSchemaSpec

const ERROR_SCHEMA = {
  type: 'object',
  properties: {
    code: { type: 'string', required: true },
    message: { type: 'string', required: true },
    retryable: { type: 'boolean', required: true },
    details: { type: 'json' },
  },
  additionalProperties: false,
} as const satisfies ValueSchemaSpec

/** 构造 Outcome<T> 的 output.schema DSL（PTC 强类型返回与结果校验共用）。 */
export function outcomeSchema<const D extends ValueSchemaSpec>(data: D) {
  return {
    oneOf: [
      {
        type: 'object',
        properties: {
          ok: { type: 'boolean', const: true, required: true },
          data: { ...data, required: true },
          meta: { ...META_SCHEMA, required: true },
        },
        additionalProperties: false,
      },
      {
        type: 'object',
        properties: {
          ok: { type: 'boolean', const: false, required: true },
          error: { ...ERROR_SCHEMA, required: true },
        },
        additionalProperties: false,
      },
    ],
  } as const
}

/** 显式封闭对象 schema 的构造助手（保留字面量类型）。 */
export function objectSchema<const P extends ParameterSchemaSpec>(properties: P) {
  return { type: 'object', properties, additionalProperties: false } as const
}

/** 可空值：oneOf [spec, null]。 */
export function nullable<const S extends ValueSchemaSpec>(spec: S) {
  return { oneOf: [spec, { type: 'null' }] } as const
}
