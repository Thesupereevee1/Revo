// ============================================================
// eslint.config.cjs — ESLint flat config
// ============================================================

/** @type {import('eslint').Linter.Config[]} */
module.exports = [
  {
    files: ['src/**/*.js'],
    languageOptions: {
      ecmaVersion: 2020,
      sourceType: 'module',
      globals: {
        // Browser APIs
        chrome: 'readonly',
        document: 'readonly',
        window: 'readonly',
        location: 'readonly',
        console: 'readonly',
        fetch: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        XMLHttpRequest: 'readonly',
        jQuery: 'readonly',
        $: 'readonly',
        Rickshaw: 'readonly',
        // Custom globals
        revo: 'writable',
        playpause: 'writable',
        realtime: 'writable',
        speedup_factor: 'writable',
        extracting: 'writable',
        fetchingAhead: 'writable',
        Sessions: 'writable',
        AuthorMap: 'writable',
        Timeline: 'writable',
        Revisions: 'writable',
        Extracts: 'writable',
        PasteEvents: 'writable',
        playTimeout: 'writable',
        stats: 'writable',
        playback: 'writable'
      }
    },
    rules: {
      'no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      'no-console': 'warn',
      'strict': 'off',
      'eqeqeq': ['error', 'always'],
      'curly': 'warn',
      'no-var': 'off', // Keep var for Chrome extension compatibility
      'prefer-const': 'warn'
    }
  },
  {
    files: ['tests/**/*.js'],
    languageOptions: {
      ecmaVersion: 2020,
      sourceType: 'module',
      globals: {
        describe: 'readonly',
        it: 'readonly',
        expect: 'readonly',
        beforeEach: 'readonly',
        afterEach: 'readonly',
        beforeAll: 'readonly',
        afterAll: 'readonly',
        jest: 'readonly'
      }
    },
    rules: {
      'no-console': 'off',
      'strict': 'off'
    }
  }
];
