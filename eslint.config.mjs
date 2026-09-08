import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import eslintConfigPrettier from 'eslint-config-prettier'
import globals from 'globals'

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/lib/**',
      '**/dist-tgz/**',
      '**/src-tauri/**',
      'docs/**',
      'packages-archived/**',
      '**/*.min.js',
      '.superpowers/**',
      '.tmp-apidiff/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{js,mjs,ts,tsx}'],
    ignores: ['**/src/client/**', 'packages/dsh-desktop-shell/ui/**'],
    languageOptions: {
      globals: { ...globals.node },
    },
  },
  {
    files: ['**/src/client/**/*.{ts,tsx}'],
    languageOptions: {
      globals: { ...globals.browser },
    },
  },
  {
    // dsh-desktop-shell 的浏览器注入脚本（content webview 初始化脚本，不在 src/client/ 下）
    files: ['packages/dsh-desktop-shell/ui/**/*.js'],
    languageOptions: {
      globals: { ...globals.browser },
    },
  },
  eslintConfigPrettier,
)
