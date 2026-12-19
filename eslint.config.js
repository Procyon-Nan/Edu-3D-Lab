import { readdirSync, readFileSync } from 'node:fs'
import ts from 'typescript-eslint'
import vue from 'eslint-plugin-vue'
import vueParser from 'vue-eslint-parser'

const boundaries = ['apps', 'products', 'packages', 'server'].flatMap(parent =>
  readdirSync(parent, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && !['node_modules', 'dist'].includes(entry.name))
    .filter(entry => readdirSync(`${parent}/${entry.name}`).includes('package.json'))
    .map(entry => {
      const dir = `${parent}/${entry.name}`
      const manifest = JSON.parse(readFileSync(`${dir}/package.json`, 'utf8'))
      const allowed = Object.keys(manifest.dependencies ?? {}).filter(name => name.startsWith('@edu/'))
      const imports = ['@edu/**', ...allowed.map(name => '!' + name)]
      if (allowed.includes('@edu/assets')) imports.push('!@edu/assets/models', '!@edu/assets/esp32')
      if (allowed.includes('@edu/ui')) imports.push('!@edu/ui/style.css')
      return {
        files: [`${dir}/**/*.{ts,vue}`],
        rules: {
          'no-restricted-imports': ['error', {
            patterns: [
              { group: imports, message: '按工作区依赖使用公开入口。' },
              { regex: '^([.][.]/){3,}(apps|packages|server|products|assets)/', message: '跨包导入使用公开包名。' }
            ]
          }]
        }
      }
    })
)

export default [
  { ignores: ['**/dist/**', '**/coverage/**', '**/.turbo/**', 'tmp/**', '.codegraph/**', 'packages/runtimes/boardie/assets/**', 'apps/web/public/toolchain/**'] },
  {
    files: ['**/*.ts', '**/*.vue'],
    languageOptions: { parser: ts.parser },
    plugins: { '@typescript-eslint': ts.plugin },
    rules: {
      'no-nested-ternary': 'error',
      'no-debugger': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', ignoreRestSiblings: true }]
    }
  },
  {
    files: ['**/*.vue'],
    languageOptions: { parser: vueParser, parserOptions: { parser: ts.parser, extraFileExtensions: ['.vue'] } },
    plugins: { vue },
    rules: {
      'vue/no-mutating-props': 'error',
      'vue/require-v-for-key': 'error',
      'vue/no-dupe-keys': 'error',
      'vue/no-unused-vars': 'error'
    }
  },
  ...boundaries
]
