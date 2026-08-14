import type { ClientContext } from '@deepseek-ai/dsh-client-runtime/client'
import { createFileSource } from './source.js'

export const inject = ['inputTriggers', 'sessions']

export function apply(ctx: ClientContext): void {
  const inputTriggers = ctx.inputTriggers;
  const source = createFileSource({ sessions: ctx.sessions });
  ctx.effect(() => inputTriggers.registerSource(source), 'dsh-at-file: @ source');
}
