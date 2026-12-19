import { fileURLToPath } from 'node:url'
import vue from '@vitejs/plugin-vue'
import { defineConfig, loadEnv } from 'vite'

const workspace = fileURLToPath(new URL('../../', import.meta.url))

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, workspace, '')
  return {
    plugins: [
      vue(),
      {
        name: 'edu-release-files',
        apply: 'build',
        enforce: 'post',
        generateBundle(_, bundle) {
          // Vite 的入口清单只描述模块依赖，这份清单同时记录嵌套 Worker 等动态文件。
          this.emitFile({
            type: 'asset',
            fileName: '.vite/files.json',
            source: JSON.stringify(Object.keys(bundle).sort()),
          })
        },
      },
    ],
    envDir: workspace,
    server: {
      host: '127.0.0.1',
      port: Number(env.WEB_PORT ?? 5173),
      strictPort: true,
      proxy: { '/api': `http://127.0.0.1:${env.API_PORT ?? 3100}` },
      headers: {
        'Cross-Origin-Opener-Policy': 'same-origin',
        'Cross-Origin-Embedder-Policy': 'require-corp'
      }
    },
    worker: { format: 'es' },
    build: { target: 'es2023', manifest: true }
  }
})
