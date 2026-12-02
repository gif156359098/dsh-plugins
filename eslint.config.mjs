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
      'designs/**',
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
    ignores: ['**/src/client/**'],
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
  eslintConfigPrettier,
)
