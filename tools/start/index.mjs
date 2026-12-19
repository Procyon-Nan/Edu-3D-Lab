import { fork } from 'node:child_process'
import { createReadStream } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { Agent, createServer, request } from 'node:http'
import { extname, join } from 'node:path'
import { pipeline } from 'node:stream'

const root = import.meta.dirname
const { entries, files, version } = JSON.parse(await readFile(join(root, 'manifest.json'), 'utf8'))
const webPort = Number(process.env.WEB_PORT ?? 5173)
const children = new Set()
let closing = false
let apiPort

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.gz': 'application/gzip',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
}

// 集中保存与提交共用到本机 API 的连接，长时间运行的助手流单独连接。
const apiConnections = new Agent({ keepAlive: true, maxSockets: 128 })

function proxy(req, res) {
  const upstream = request({
    hostname: '127.0.0.1',
    port: apiPort,
    agent: req.url === '/api/agent/turns' ? false : apiConnections,
    path: req.url,
    method: req.method,
    headers: { ...req.headers, 'x-forwarded-for': req.socket.remoteAddress },
  }, response => {
    res.writeHead(response.statusCode, response.headers)
    pipeline(response, res, () => {})
  })
  upstream.on('error', error => {
    if (res.destroyed) return
    console.error('API 转发失败', error.message)
    if (!res.headersSent) res.writeHead(502)
    res.end()
  })
  res.on('close', () => upstream.destroy())
  req.pipe(upstream)
}

const web = createServer((req, res) => {
  const path = req.url.split('?', 1)[0]
  if (path.startsWith('/api/')) return proxy(req, res)
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' }).end()
    return
  }

  let file = path === '/' ? entries.web : 'web' + path
  if (!Object.hasOwn(files, file)) {
    if (path.startsWith('/assets/') || path.startsWith('/toolchain/') || !req.headers.accept?.includes('text/html')) {
      res.writeHead(404).end()
      return
    }
    file = entries.web
  }
  const { sha256, bytes } = files[file]
  const tag = '"' + sha256 + '"'
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
  res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp')
  res.setHeader('ETag', tag)
  res.setHeader('Cache-Control', file.startsWith('web/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache')
  if (req.headers['if-none-match'] === tag) {
    res.writeHead(304).end()
    return
  }
  res.setHeader('Content-Type', mime[extname(file)] ?? 'application/octet-stream')
  res.setHeader('Content-Length', bytes)
  if (req.method === 'HEAD') return res.end()
  pipeline(createReadStream(join(root, file)), res, error => {
    if (error && error.code !== 'ERR_STREAM_PREMATURE_CLOSE') console.error(file, error.message)
  })
})

function stop() {
  if (closing) return
  closing = true
  web.close()
  apiConnections.destroy()
  for (const child of children) {
    if (child.connected) child.send('shutdown')
  }
  if (process.connected) process.disconnect()
}

function start(name) {
  const child = fork(join(root, entries[name]), [], { cwd: root, execArgv: [], windowsHide: true })
  children.add(child)
  return new Promise((resolve, reject) => {
    child.once('message', resolve)
    child.on('error', reject)
    child.once('exit', (code, signal) => {
      children.delete(child)
      resolve({})
      if (closing) return
      process.exitCode = 1
      console.error(`${name} 提前退出（${signal ?? code}）`)
      stop()
    })
  })
}

process.on('SIGINT', stop)
process.on('SIGTERM', stop)
process.on('message', message => {
  if (message === 'shutdown') stop()
})

web.on('error', error => {
  console.error('Web 服务启动失败', error.message)
  process.exitCode = 1
  stop()
})

try {
  const [api] = await Promise.all([start('api'), start('worker')])
  apiPort = api.port
  if (!closing) web.listen({ host: '127.0.0.1', port: webPort, backlog: 1024 }, () => {
    const port = web.address().port
    console.log(`Edu-3D-Lab ${version} 已就绪  http://127.0.0.1:${port}`)
    process.send?.({ ready: true, port })
  })
} catch (error) {
  console.error('启动失败', error.message)
  process.exitCode = 1
  stop()
}
