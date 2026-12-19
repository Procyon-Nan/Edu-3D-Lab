/** 官方 settrace 构建的 WASM 在工作台中的默认部署地址。 */
export const DEFAULT_MICROPYTHON_WASM_URL = '/toolchain/micropython/micropython.wasm'

const WASM_SPECIFIER = '@micropython/micropython-webassembly-browser/settrace/micropython.wasm'

export interface MicroPythonResourceOptions {
  /** 官方 settrace 构建的 micropython.wasm 地址，默认使用工作台部署地址。 */
  readonly wasmUrl?: string | URL
}

interface NodeProcessLike {
  readonly pid?: number
  readonly versions?: { readonly node?: string }
  getBuiltinModule?(id: string): unknown
}

interface NodeWorkerThreads {
  readonly threadId: number
}

interface NodeFs {
  readFileSync(target: string | URL): Uint8Array
  writeFileSync(target: string, bytes: Uint8Array): void
  existsSync(target: string): boolean
  statSync(target: string): { size: number }
}

interface NodeOs {
  tmpdir(): string
}

interface NodePath {
  join(...parts: string[]): string
}

interface NodeHash {
  update(bytes: Uint8Array): NodeHash
  digest(encoding: 'hex'): string
}

interface NodeCrypto {
  createHash(algorithm: string): NodeHash
}

interface CachedWasm {
  readonly loaderUrl: string
}

const wasmResources = new Map<string, Promise<CachedWasm>>()

function nodeProcess(): NodeProcessLike | undefined {
  const candidate = (globalThis as { process?: unknown }).process
  if (typeof candidate !== 'object' || candidate === null) {
    return undefined
  }
  const proc = candidate as NodeProcessLike
  return typeof proc.versions?.node === 'string' ? proc : undefined
}

function nodeBuiltin<T>(proc: NodeProcessLike, id: string): T {
  if (proc.getBuiltinModule === undefined) {
    throw new Error(`当前 Node.js ${proc.versions?.node ?? ''} 不支持 process.getBuiltinModule`)
  }
  return proc.getBuiltinModule(id) as T
}

function isRemoteUrl(url: string): boolean {
  return /^(?:https?|data|blob):/i.test(url)
}

function canonicalWasmUrl(wasmUrl: string | URL): string {
  const raw = String(wasmUrl)
  const location = (globalThis as { location?: { href?: string } }).location
  if (location?.href === undefined) {
    return raw
  }
  return new URL(raw, location.href).href
}

/**
 * 解析本次运行使用的 WASM 地址。浏览器使用工作台部署路径；
 * Node 优先解析已安装的官方包，便于本地验证复用同一份 WASM。
 */
function resolveMicroPythonWasmUrl(wasmUrl?: string | URL): string {
  if (wasmUrl !== undefined) {
    return canonicalWasmUrl(wasmUrl)
  }
  const proc = nodeProcess()
  if (proc !== undefined) {
    const resolve = (import.meta as { resolve?: (specifier: string) => string }).resolve
    if (typeof resolve === 'function') {
      return resolve(WASM_SPECIFIER)
    }
  }
  return canonicalWasmUrl(DEFAULT_MICROPYTHON_WASM_URL)
}

/**
 * 官方 Emscripten 加载器在 Node 下通过 fs 读取 WASM 文件；把已缓存的字节
 * 写入按内容命名的临时文件，使 Node 环境同样只获取一次网络资源。
 */
function writeNodeWasmFile(proc: NodeProcessLike, bytes: Uint8Array): string {
  const fs = nodeBuiltin<NodeFs>(proc, 'node:fs')
  const os = nodeBuiltin<NodeOs>(proc, 'node:os')
  const path = nodeBuiltin<NodePath>(proc, 'node:path')
  const crypto = nodeBuiltin<NodeCrypto>(proc, 'node:crypto')
  const digest = crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 24)
  const threads = nodeBuiltin<NodeWorkerThreads>(proc, 'node:worker_threads')
  const scope = `${proc.pid ?? 'node'}-${threads.threadId}`
  const file = path.join(os.tmpdir(), `edu-micropython-${scope}-${digest}.wasm`)
  if (!fs.existsSync(file) || fs.statSync(file).size !== bytes.byteLength) {
    fs.writeFileSync(file, bytes)
  }
  return file
}

async function fetchWasmBytes(url: string): Promise<Uint8Array<ArrayBuffer>> {
  const response = await fetch(url)
  if (!response.ok) {
    throw new Error(`无法加载 MicroPython WASM（HTTP ${response.status}）：${url}`)
  }
  return new Uint8Array(await response.arrayBuffer())
}

async function createWasmResource(url: string): Promise<CachedWasm> {
  const proc = nodeProcess()
  if (proc !== undefined && !isRemoteUrl(url)) {
    const fs = nodeBuiltin<NodeFs>(proc, 'node:fs')
    const target = url.startsWith('file://') ? new URL(url) : url
    fs.readFileSync(target)
    return { loaderUrl: url }
  }
  const bytes = await fetchWasmBytes(url)
  if (proc !== undefined) {
    return { loaderUrl: writeNodeWasmFile(proc, bytes) }
  }
  const blob = new Blob([bytes], { type: 'application/wasm' })
  return { loaderUrl: URL.createObjectURL(blob) }
}

/**
 * 返回当前 Worker 内可交给官方加载器使用的 WASM 地址。
 * 首次调用读取或下载 WASM 并缓存；浏览器使用同源 blob URL，后续加载不再发起 HTTP 请求。
 */
async function loadMicroPythonWasm(wasmUrl?: string | URL): Promise<CachedWasm> {
  const key = resolveMicroPythonWasmUrl(wasmUrl)
  let pending = wasmResources.get(key)
  if (pending === undefined) {
    const created = createWasmResource(key).catch((error: unknown) => {
      if (wasmResources.get(key) === created) {
        wasmResources.delete(key)
      }
      throw error
    })
    wasmResources.set(key, created)
    pending = created
  }
  return pending
}

export async function getMicroPythonWasmUrl(wasmUrl?: string | URL): Promise<string> {
  const cached = await loadMicroPythonWasm(wasmUrl)
  return cached.loaderUrl
}

/**
 * 在当前程序 Worker 内预取官方 settrace WASM 并建立模块级缓存。
 * 传入与适配器相同的 `wasmUrl`（缺省为 `/toolchain/micropython/micropython.wasm`）；
 * 预取完成后可在断网状态下多次 prepare/start，不会再次发起网络请求。
 */
export async function preloadMicroPythonResources(
  options: MicroPythonResourceOptions = {},
): Promise<void> {
  await loadMicroPythonWasm(options.wasmUrl)
}
