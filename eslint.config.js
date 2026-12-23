import js from '@eslint/js'
import { defineConfig, globalIgnores } from 'eslint/config'
import tseslint from 'typescript-eslint'

const sqliteOnlyInStorage = {
  name: 'node:sqlite',
  message: 'Only the storage module talks to SQLite.',
}

export default defineConfig(
  globalIgnores(['.agents/', '.claude/', 'data/']),
  js.configs.recommended,
  {
    files: ['**/*.ts'],
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: { parserOptions: { projectService: true } },
    rules: {
      // node:test's describe and it return promises the runner handles itself.
      '@typescript-eslint/no-floating-promises': [
        'error',
        { allowForKnownSafeCalls: [{ from: 'package', name: ['describe', 'it', 'test'], package: 'node:test' }] },
      ],
      'no-restricted-imports': ['error', { paths: [sqliteOnlyInStorage] }],
    },
  },
  // The type checker already finds undefined names here, and it knows the browser's own.
  { files: ['src/assets/*.js'], rules: { 'no-undef': 'off' } },
  { files: ['src/storage.ts'], rules: { 'no-restricted-imports': 'off' } },
)
