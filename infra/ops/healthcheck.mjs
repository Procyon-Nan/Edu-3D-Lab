#!/usr/bin/env node
// 检查经 Web 入口提供的 API 就绪、前端入口与跨源隔离响应头。
// 用法: node infra/ops/healthcheck.mjs [http://127.0.0.1]

const baseUrl = (process.argv[2] ?? process.env.HEALTHCHECK_URL ?? 'http://127.0.0.1').replace(
  /\/$/,
  '',
)

async function probe(path) {
  try {
    return await fetch(`${baseUrl}${path}`, { signal: AbortSignal.timeout(5000) })
  } catch (error) {
    failures.push(`${path} 无法连接: ${error.message}`)
    return undefined
  }
}

const failures = []

const health = await probe('/api/health')
if (health && health.status !== 200) {
  failures.push(`/api/health 返回 ${health.status}`)
}

const index = await probe('/')
if (index) {
  if (index.status !== 200) {
    failures.push(`/ 返回 ${index.status}`)
  }
  if (!index.headers.get('content-type')?.includes('text/html')) {
    failures.push('/ 未返回 HTML')
  }
  if (index.headers.get('cross-origin-opener-policy') !== 'same-origin') {
    failures.push('/ 缺少 COOP same-origin')
  }
  if (index.headers.get('cross-origin-embedder-policy') !== 'require-corp') {
    failures.push('/ 缺少 COEP require-corp')
  }
}

if (failures.length > 0) {
  for (const failure of failures) {
    console.error(`FAIL ${failure}`)
  }
  process.exit(1)
}

console.log(`OK ${baseUrl}/api/health 与 Web 静态入口就绪`)
