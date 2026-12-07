// Lint (6 Dec 2026 housekeeping): correctness rules only, so it finds real mistakes and never argues about style.
// Style is Prettier's job (.prettierrc.json). Run: npm run lint
import tseslint from 'typescript-eslint';
import hooks from 'eslint-plugin-react-hooks';

export default tseslint.config(
  { ignores: ['**/dist/**', '**/dist-*/**', '**/node_modules/**', 'exports/**', 'artifacts/**', 'data/**', '**/*.d.ts'] },
  {
    files: ['apps/*/src/**/*.{ts,tsx}', 'packages/*/src/**/*.ts'],
    languageOptions: { parser: tseslint.parser, parserOptions: { ecmaFeatures: { jsx: true } } },
    plugins: { '@typescript-eslint': tseslint.plugin, 'react-hooks': hooks },
    rules: {
      'no-debugger': 'error',
      'no-dupe-keys': 'error',
      'no-duplicate-case': 'error',
      'no-unreachable': 'error',
      'no-self-assign': 'error',
      'no-self-compare': 'error',
      'no-unsafe-finally': 'error',
      'no-cond-assign': ['error', 'except-parens'],
      'no-dupe-else-if': 'error',
      'no-unsafe-negation': 'error',
      'no-sparse-arrays': 'error',
      'no-empty-pattern': 'error',
      'valid-typeof': 'error',
      'use-isnan': 'error',
      'no-fallthrough': 'error',
      'no-constant-binary-expression': 'error',
    },
    // The code carries disable notes for rules this light set does not load; they are not mistakes.
    linterOptions: { reportUnusedDisableDirectives: 'off' },
  },
  { files: ['apps/web/src/**/*.tsx'], rules: { 'react-hooks/rules-of-hooks': 'error' } },
);
