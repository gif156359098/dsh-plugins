import { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { installSettingsSection, settingsNamespace } from '@deepseek-ai/dsh-settings'
import { DEFAULT_EXCLUDE, searchFiles } from './search.js'
import { createSearchHandler, type AtFileConfig } from './handler.js'

export const name = 'dsh-at-file'
export const inject = ['webServer']
export const NS = settingsNamespace('at-file')

export const Config = z.object({
  enabled: z.boolean().default(true),
  includeDirs: z.boolean().default(true),
  exclude: z.array(z.string()).default([...DEFAULT_EXCLUDE]),
});

export function apply(ctx: Context, config: AtFileConfig): void {
  let configSource: () => AtFileConfig = () => config;
  installSettingsSection(ctx, NS, Config, config, {
    setSource: (current) => { configSource = current; },
    onChange: () => {},
  });
  ctx.effect(() => ctx.webServer.register({
    kind: "prefix",
    path: "/dsh-at-file",
    handler: createSearchHandler({
      getConfig: () => configSource(),
      search: (root, query, options) => searchFiles(root, query, options),
    }),
  }), "dsh-at-file: search route");
}
