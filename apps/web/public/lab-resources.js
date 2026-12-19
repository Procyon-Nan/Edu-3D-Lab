// 只存工具链和脚本。编辑中的项目、账号及所有 API 响应都不经过此缓存。
const cachePrefix = 'edu-lab-runtime-'
const version = new URL(self.location).searchParams.get('version')
const cacheName = cachePrefix + version

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    await self.clients.claim()
    for (const key of await caches.keys()) {
      if (key.startsWith(cachePrefix) && key !== cacheName) await caches.delete(key)
    }
  })())
})

function runtimeFile(path) {
  if (path.startsWith('/toolchain/')) return true
  if (path.startsWith('/assets/') && /\.(?:js|mjs|wasm)$/.test(path)) return true
  if (version !== 'dev') return false
  if (path === '/@vite/client' || path === '/@vite/env') return true
  return /^\/(?:@fs\/.+\/(?:packages|node_modules|assets)\/|node_modules\/).+\.(?:ts|js|mjs|wasm)$/.test(path)
}

async function resource(request) {
  const cache = await caches.open(cacheName)
  if (version !== 'dev') {
    const hit = await cache.match(request)
    if (hit) return hit
  }
  let response
  try {
    response = await fetch(request)
  } catch (error) {
    // Vite 调试时优先读取刚修改的文件，断网重建 Worker 才读取上次加载的版本。
    const saved = await cache.match(request)
    if (saved) return saved
    throw error
  }
  if (response.ok) await cache.put(request, response.clone())
  return response
}

self.addEventListener('fetch', event => {
  const { request } = event
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin === self.location.origin && runtimeFile(url.pathname)) {
    event.respondWith(resource(request))
  }
})
