import { defineConfig } from 'vitest/config'
import { primitivesClientAlias } from '../../scripts/lib/vitest-primitives.mjs'

const primitives = primitivesClientAlias()

export default defineConfig({
  resolve: { alias: primitives.alias },
  esbuild: { jsx: 'automatic' },
  test: {
    css: { include: [/\.(module\.)?css$/] },
    server: { deps: { inline: primitives.inline } },
  },
})
