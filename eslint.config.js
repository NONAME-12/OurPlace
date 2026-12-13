import js from '@eslint/js'
import ts from 'typescript-eslint'
import globals from 'globals'
export default ts.config(
  {
    ignores: [
      'dist/**',
      'android/**',
      'ios/**',
      'release/**',
      'widgets/OurPlace.js',
      '**/.local/**',
      'test-results/**',
      'playwright-report/**',
      '**/.wrangler/**',
      'node_modules/**',
      '.firebase/**',
    ],
  },
  js.configs.recommended,
  ...ts.configs.recommended,
  { files: ['host/*.cjs'], rules: { '@typescript-eslint/no-require-imports': 'off' } },
  {
    languageOptions: { globals: { ...globals.browser, ...globals.node, ...globals.serviceworker } },
    rules: { '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }] },
  },
)
