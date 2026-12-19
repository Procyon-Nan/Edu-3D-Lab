import type { AssetEntry, BoardProgram, Id } from '@edu/contracts'
import {
  BrowserClangRuntime,
  parseRuntimeManifest,
  resolveRuntimeAssetUrls,
  type RuntimeManifestV1,
} from '@wasm-idle/llvm-core/clang'
import { applyArduinoAsyncify } from './asyncify'
import {
  ARDUINO_CORE_FILES,
  ARDUINO_CORE_HEADERS,
  ARDUINO_CORE_SOURCES,
  ARDUINO_CORE_VERSION,
} from './core'
import {
  createDiagnostic,
  formatArduinoDiagnostic,
  hasErrorDiagnostics,
  isProgramDiagnostic,
  toProgramDiagnostic,
  type ArduinoDiagnostic,
} from './diagnostics'
import {
  ARDUINO_LIBRARIES,
  ARDUINO_LIBRARY_CATALOG_VERSION,
  resolveArduinoLibraries,
} from './libraries'
import { preprocessSketch } from './sketch'

export type ArduinoOptimization = 'O0' | 'O1' | 'O2' | 'O3' | 'Os' | 'Oz'

export interface ArduinoCompilerOptions {
  readonly toolchainBaseUrl: string | URL
  readonly cppStandard?: string
  readonly optimization?: ArduinoOptimization
}

export interface ArduinoLibraryVersion {
  readonly assetId: string
  readonly version: string
  readonly name: string
}

export interface ArduinoUnit {
  readonly boardId: Id
  readonly cacheKey: string
  readonly toolchainVersion: string
  readonly module: WebAssembly.Module
  readonly sizes: {
    readonly linkedBytes: number
    readonly asyncifiedBytes: number
  }
  readonly libraries: readonly ArduinoLibraryVersion[]
  readonly warnings: readonly ArduinoDiagnostic[]
}

interface CompilerRuntime {
  readonly ready: Promise<void>
  readonly memfs: {
    addDirectory(path: string): void
    addFile(path: string, contents: string | ArrayBuffer | Uint8Array): void
    hasFile(path: string): boolean
    getFileContents(path: string): Uint8Array
    removeFile(path: string): boolean
  }
  getModule(name: string): Promise<WebAssembly.Module>
  run(module: WebAssembly.Module, out: boolean, ...args: string[]): Promise<unknown>
}

interface Toolchain {
  readonly key: string
  readonly baseUrl: string
  readonly manifest: RuntimeManifestV1
  readonly runtime: CompilerRuntime
  readonly assetUrls: {
    readonly clang: string
    readonly lld: string
  }
  readonly resourceDir: string
  readonly runtimeLibDir: string
  readonly output: { listener: ((chunk: string) => void) | null }
  queue: Promise<void>
}

interface CompiledArtifact {
  readonly cacheKey: string
  readonly toolchainVersion: string
  readonly module: WebAssembly.Module
  readonly sizes: {
    readonly linkedBytes: number
    readonly asyncifiedBytes: number
  }
  readonly libraries: readonly ArduinoLibraryVersion[]
  readonly warnings: readonly ArduinoDiagnostic[]
}

interface CompiledObject {
  readonly bytes: Uint8Array
}

const DEFAULT_CPP_STANDARD = 'gnu++17'
const DEFAULT_OPTIMIZATION: ArduinoOptimization = 'O2'
const WORKSPACE_ROOT = 'workspace'
const RUNTIME_ROOT = 'runtime'
const LIBRARY_ROOT = 'libraries'
const MAX_COMPILE_CACHE_ENTRIES = 8
const MAX_OBJECT_CACHE_ENTRIES = 64

const toolchains = new Map<string, Promise<Toolchain>>()
const compileCache = new Map<string, Promise<CompiledArtifact>>()
const objectCache = new Map<string, CompiledObject>()
let binaryenQueue: Promise<void> = Promise.resolve()

export async function compileArduinoProgram(
  source: BoardProgram,
  resources: readonly AssetEntry[],
  options: ArduinoCompilerOptions,
  editSeq?: number,
): Promise<ArduinoUnit> {
  if (source.activeLanguage !== 'arduino' || source.sources.arduino === undefined) {
    throw toProgramDiagnostic(source.boardId, [
      createDiagnostic({
        severity: 'error',
        category: 'sketch',
        message: '缺少 arduino 程序源',
      }),
    ], editSeq)
  }
  const program = source.sources.arduino
  let toolchain: Toolchain
  try {
    toolchain = await getToolchain(options)
  } catch (error) {
    throw toProgramDiagnostic(source.boardId, [
      createDiagnostic({
        severity: 'error',
        category: 'compile',
        message: `无法加载 Arduino 工具链：${errorText(error)}`,
      }),
    ], editSeq)
  }
  try {
    const key = await computeCacheKey(source, program, resources, options, toolchain)
    const cached = compileCache.get(key)
    if (cached !== undefined) {
      try {
        const artifact = await cached
        return toUnit(source.boardId, artifact)
      } catch (error) {
        if (compileCache.get(key) === cached) {
          compileCache.delete(key)
        }
        throw error
      }
    }
    const promise = compileWithLock(toolchain, source.boardId, program, resources, options, key, editSeq)
    compileCache.set(key, promise)
    trimCache(compileCache, MAX_COMPILE_CACHE_ENTRIES)
    try {
      const artifact = await promise
      return toUnit(source.boardId, artifact)
    } catch (error) {
      if (compileCache.get(key) === promise) {
        compileCache.delete(key)
      }
      throw error
    }
  } catch (error) {
    if (isProgramDiagnostic(error)) {
      throw error
    }
    throw toProgramDiagnostic(source.boardId, [
      createDiagnostic({
        severity: 'error',
        category: 'compile',
        message: `Arduino 编译失败：${errorText(error)}`,
      }),
    ], editSeq)
  }
}

async function getToolchain(options: ArduinoCompilerOptions): Promise<Toolchain> {
  const baseUrl = normalizeBaseUrl(options.toolchainBaseUrl)
  const existing = toolchains.get(baseUrl)
  if (existing !== undefined) {
    return existing
  }
  const promise = (async () => {
    const manifestUrl = new URL('runtime-manifest.v1.json', baseUrl)
    const response = await fetch(manifestUrl)
    if (!response.ok) {
      throw new Error(`无法获取 Arduino 工具链清单 ${manifestUrl}：HTTP ${response.status}`)
    }
    const manifest = parseRuntimeManifest(await response.json())
    const resourceDir = manifest.compiler.resourceDir
    const runtimeLibDir = manifest.compiler.compilerRuntimeLibDir
    if (resourceDir === undefined || runtimeLibDir === undefined) {
      throw new Error('Arduino 工具链清单缺少 resourceDir 或 compilerRuntimeLibDir')
    }
    const output: { listener: ((chunk: string) => void) | null } = { listener: null }
    const runtime = new BrowserClangRuntime({
      runtimeBaseUrl: baseUrl,
      manifest,
      log: false,
      stdout: (chunk: string) => {
        output.listener?.(chunk)
      },
    }) as unknown as CompilerRuntime
    await runtime.ready
    const assetUrls = resolveRuntimeAssetUrls(baseUrl, manifest)
    const toolchain: Toolchain = {
      key: baseUrl,
      baseUrl,
      manifest,
      runtime,
      assetUrls: { clang: assetUrls.clang, lld: assetUrls.lld },
      resourceDir,
      runtimeLibDir,
      output,
      queue: Promise.resolve(),
    }
    return toolchain
  })()
  toolchains.set(baseUrl, promise)
  try {
    return await promise
  } catch (error) {
    toolchains.delete(baseUrl)
    throw error
  }
}

async function computeCacheKey(
  source: BoardProgram,
  program: NonNullable<BoardProgram['sources']['arduino']>,
  resources: readonly AssetEntry[],
  options: ArduinoCompilerOptions,
  toolchain: Toolchain,
): Promise<string> {
  const files = Object.entries(program.files)
    .map(([path, content]) => [path, content] as const)
    .sort(([left], [right]) => left.localeCompare(right))
  const libraries = resources
    .filter((entry) => entry.kind === 'library')
    .map((entry) => `${entry.ref.assetId}@${entry.ref.version}`)
    .sort()
  const payload = JSON.stringify({
    entry: program.entry,
    files,
    libraries,
    cppStandard: options.cppStandard ?? DEFAULT_CPP_STANDARD,
    optimization: options.optimization ?? DEFAULT_OPTIMIZATION,
    coreVersion: ARDUINO_CORE_VERSION,
    catalogVersion: ARDUINO_LIBRARY_CATALOG_VERSION,
    toolchainVersion: toolchain.manifest.version,
    catalog: ARDUINO_LIBRARIES.map((library) => `${library.assetId}@${library.version}`),
    boardLanguage: source.activeLanguage,
  })
  return sha256Hex(payload)
}

async function compileWithLock(
  toolchain: Toolchain,
  boardId: Id,
  program: NonNullable<BoardProgram['sources']['arduino']>,
  resources: readonly AssetEntry[],
  options: ArduinoCompilerOptions,
  cacheKey: string,
  editSeq: number | undefined,
): Promise<CompiledArtifact> {
  return withToolchainLock(toolchain, () =>
    compileSketch(toolchain, boardId, program, resources, options, cacheKey, editSeq),
  )
}

async function withToolchainLock<T>(toolchain: Toolchain, work: () => Promise<T>): Promise<T> {
  const previous = toolchain.queue
  let release!: () => void
  toolchain.queue = new Promise<void>((resolve) => {
    release = resolve
  })
  await previous
  try {
    return await work()
  } finally {
    release()
  }
}

async function compileSketch(
  toolchain: Toolchain,
  boardId: Id,
  program: NonNullable<BoardProgram['sources']['arduino']>,
  resources: readonly AssetEntry[],
  options: ArduinoCompilerOptions,
  cacheKey: string,
  editSeq: number | undefined,
): Promise<CompiledArtifact> {
  const cppStandard = options.cppStandard ?? DEFAULT_CPP_STANDARD
  const optimization = options.optimization ?? DEFAULT_OPTIMIZATION
  const userRoot = '/workspace/user'
  const sketch = preprocessSketch(program, userRoot)
  if (hasErrorDiagnostics(sketch.diagnostics)) {
    throw toProgramDiagnostic(boardId, sketch.diagnostics, editSeq)
  }

  const runtime = toolchain.runtime
  const createdFiles: string[] = []
  try {
    mountStaticFiles(runtime, RUNTIME_ROOT, ARDUINO_CORE_FILES)
    const userFiles: { path: string; content: string }[] = []
    for (const [path, content] of Object.entries(sketch.files)) {
      userFiles.push({ path: `${WORKSPACE_ROOT}/user/${path}`, content })
    }
    if (sketch.combined !== null) {
      userFiles.push({
        path: `workspace/user/${sketch.combined.virtualPath.slice(userRoot.length + 1)}`,
        content: sketch.combined.content,
      })
    }
    for (const file of userFiles) {
      writeWorkspaceFile(runtime, file.path, file.content, createdFiles)
    }

    const libraryResolution = resolveArduinoLibraries({
      sketch,
      resources,
      libraryRoot: LIBRARY_ROOT,
      isSystemHeader: (header) => isSystemHeader(toolchain, header),
    })
    if (hasErrorDiagnostics(libraryResolution.diagnostics)) {
      throw toProgramDiagnostic(boardId, libraryResolution.diagnostics, editSeq)
    }
    for (const library of libraryResolution.libraries) {
      mountStaticFiles(runtime, '', library.mounts.map((mount) => ({
        path: mount.path,
        content: mount.content,
      })))
    }

    const includeDirs = [
      `/${RUNTIME_ROOT}`,
      userRoot,
      ...(sketch.entryDir.length > 0 ? [`${userRoot}/${sketch.entryDir}`] : []),
      ...libraryResolution.libraries.map((library) => `/${library.includeDir}`),
    ]
    const common = {
      toolchain,
      optimization,
      cppStandard,
      includeDirs,
    }
    const clangModule = await runtime.getModule(toolchain.assetUrls.clang)
    const lldModule = await runtime.getModule(toolchain.assetUrls.lld)
    const warnings: ArduinoDiagnostic[] = []
    const objects: string[] = []

    const runtimeObjectPath = `workspace/obj/runtime.o`
    const runtimeObject = await obtainObject(
      toolchain,
      runtime,
      clangModule,
      common,
      createdFiles,
      runtimeObjectPath,
      `core:${ARDUINO_CORE_RUNTIME_KEY}`,
      `runtime/${ARDUINO_CORE_SOURCES[0]}`,
      'c++',
      boardId,
      warnings,
      editSeq,
    )
    objects.push(runtimeObject)

    for (const library of libraryResolution.libraries) {
      for (const sourcePath of library.sources) {
        const objectPath = `workspace/obj/library-${sanitize(library.library.assetId)}-${sanitize(library.library.version)}-${sanitize(sourcePath)}.o`
        const sourceVirtual = sourcePath.replace(/^\/+/, '')
        const object = await obtainObject(
          toolchain,
          runtime,
          clangModule,
          common,
          createdFiles,
          objectPath,
          `lib:${library.library.assetId}@${library.library.version}:${sourcePath}`,
          sourceVirtual,
          'c++',
          boardId,
          warnings,
          editSeq,
        )
        objects.push(object)
      }
    }

    if (sketch.combined !== null) {
      const combinedRelative = sketch.combined.virtualPath.replace(/^\/+/, '')
      const combinedObjectPath = 'workspace/obj/sketch.o'
      const result = await compileTranslationUnit(
        toolchain,
        runtime,
        clangModule,
        common,
        combinedRelative,
        combinedObjectPath,
        'c++',
        createdFiles,
      )
      if (hasErrorDiagnostics(result.diagnostics)) {
        throw toProgramDiagnostic(boardId, [...warnings, ...result.diagnostics], editSeq)
      }
      warnings.push(...result.diagnostics)
      objects.push(combinedObjectPath)
    }

    for (let index = 0; index < sketch.sources.length; index += 1) {
      const source = sketch.sources[index]!
      const relative = source.virtualPath.replace(/^\/+/, '')
      const objectPath = `workspace/obj/source-${index}.o`
      const result = await compileTranslationUnit(
        toolchain,
        runtime,
        clangModule,
        common,
        relative,
        objectPath,
        source.language,
        createdFiles,
      )
      if (hasErrorDiagnostics(result.diagnostics)) {
        throw toProgramDiagnostic(boardId, [...warnings, ...result.diagnostics], editSeq)
      }
      warnings.push(...result.diagnostics)
      objects.push(objectPath)
    }

    const wasmPath = 'workspace/out/app.wasm'
    writeWorkspaceFile(runtime, wasmPath, new Uint8Array(0), createdFiles)
    const linkResult = await linkProgram(
      toolchain,
      lldModule,
      objects,
      wasmPath,
    )
    if (hasErrorDiagnostics(linkResult.diagnostics)) {
      throw toProgramDiagnostic(boardId, [...warnings, ...linkResult.diagnostics], editSeq)
    }
    const linked = new Uint8Array(runtime.memfs.getFileContents(wasmPath))
    const asyncified = await withBinaryenLock(() => applyArduinoAsyncify(linked))
    const moduleBytes = new Uint8Array(asyncified.byteLength)
    moduleBytes.set(asyncified)
    const module = await WebAssembly.compile(moduleBytes)
    return {
      cacheKey,
      toolchainVersion: toolchain.manifest.version,
      module,
      sizes: { linkedBytes: linked.byteLength, asyncifiedBytes: asyncified.byteLength },
      libraries: libraryResolution.libraries.map((library) => ({
        assetId: library.library.assetId,
        version: library.library.version,
        name: library.library.name,
      })),
      warnings,
    }
  } finally {
    cleanupWorkspaceFiles(runtime, createdFiles)
  }
}

const ARDUINO_CORE_RUNTIME_KEY = `${ARDUINO_CORE_VERSION}:${ARDUINO_CORE_SOURCES.join(',')}`

interface CommonCompileContext {
  readonly toolchain: Toolchain
  readonly optimization: ArduinoOptimization
  readonly cppStandard: string
  readonly includeDirs: readonly string[]
}

async function obtainObject(
  toolchain: Toolchain,
  runtime: CompilerRuntime,
  clangModule: WebAssembly.Module,
  common: CommonCompileContext,
  createdFiles: string[],
  objectPath: string,
  cacheIdentity: string,
  inputPath: string,
  language: 'c' | 'c++',
  boardId: Id,
  warnings: ArduinoDiagnostic[],
  editSeq: number | undefined,
): Promise<string> {
  const objectKey = objectCacheKey(toolchain, common.optimization, common.cppStandard, cacheIdentity)
  const cached = objectCache.get(objectKey)
  if (cached !== undefined) {
    writeWorkspaceFile(runtime, objectPath, cached.bytes, createdFiles)
    return objectPath
  }
  const result = await compileTranslationUnit(
    toolchain,
    runtime,
    clangModule,
    common,
    inputPath,
    objectPath,
    language,
    createdFiles,
  )
  if (hasErrorDiagnostics(result.diagnostics)) {
    throw toProgramDiagnostic(boardId, result.diagnostics, editSeq)
  }
  warnings.push(...result.diagnostics)
  const bytes = new Uint8Array(runtime.memfs.getFileContents(objectPath))
  objectCache.set(objectKey, { bytes })
  trimCache(objectCache, MAX_OBJECT_CACHE_ENTRIES)
  return objectPath
}

interface TranslationResult {
  readonly diagnostics: readonly ArduinoDiagnostic[]
  readonly raw: string
}

async function compileTranslationUnit(
  toolchain: Toolchain,
  runtime: CompilerRuntime,
  clangModule: WebAssembly.Module,
  common: CommonCompileContext,
  inputPath: string,
  objectPath: string,
  language: 'c' | 'c++',
  createdFiles: string[],
): Promise<TranslationResult> {
  writeWorkspaceFile(runtime, objectPath, new Uint8Array(0), createdFiles)
  const args = buildClangArgs(common, inputPath, objectPath, language)
  const output = await runCompilerStep(toolchain, clangModule, 'clang', args)
  const diagnostics = parseToolDiagnostics(output.raw, 'compile')
  if (output.failed && !diagnostics.some((diagnostic) => diagnostic.severity === 'error')) {
    diagnostics.push(createDiagnostic({
      severity: 'error',
      category: 'compile',
      message: cleanToolOutput(output.raw) || errorMessage(output.error) || 'Clang 编译失败',
    }))
  }
  return { diagnostics, raw: output.raw }
}

function buildClangArgs(
  common: CommonCompileContext,
  inputPath: string,
  objectPath: string,
  language: 'c' | 'c++',
): string[] {
  const { toolchain, optimization, cppStandard, includeDirs } = common
  const resourceDir = toolchain.resourceDir
  const internalIncludes = language === 'c++'
    ? [
        '/include/c++/v1',
        '/include/wasm32-wasi/c++/v1',
        `${resourceDir}/include`,
        '/include/wasm32-wasi',
        '/include',
      ]
    : [
        `${resourceDir}/include`,
        '/include/wasm32-wasi',
        '/include',
      ]
  const args = [
    '-cc1',
    '-triple', 'wasm32-wasi',
    '-emit-obj',
    '-disable-free',
    '-fgnuc-version=4.2.1',
    '-isysroot', '/',
    '-resource-dir', resourceDir,
  ]
  for (const includePath of internalIncludes) {
    args.push('-internal-isystem', includePath)
  }
  for (const includeDir of includeDirs) {
    args.push('-I', includeDir)
  }
  args.push(
    '-ferror-limit', '20',
    `-${optimization}`,
    '-ffunction-sections',
    '-fdata-sections',
    '-o', objectPath,
    `-std=${language === 'c++' ? cppStandard : 'gnu11'}`,
    '-x', language,
    inputPath,
  )
  return args
}

async function linkProgram(
  toolchain: Toolchain,
  lldModule: WebAssembly.Module,
  objects: readonly string[],
  wasmPath: string,
): Promise<TranslationResult> {
  const args = [
    '--no-entry',
    '--export=arduino_run',
    '--export=arduino_asyncify_stack',
    '--export=arduino_asyncify_stack_size',
    '--export=arduino_asyncify_data',
    '--export=__wasm_call_ctors',
    '--export-memory',
    '--gc-sections',
    '-z', 'stack-size=1048576',
    '-Llib/wasm32-wasi',
    ...objects,
    '-lwasi-emulated-mman',
    '-lc',
    '-lc++',
    '-lc++abi',
    '-lm',
    `-L${toolchain.runtimeLibDir}`,
    '-lclang_rt.builtins-wasm32',
    '-o', wasmPath,
  ]
  const output = await runCompilerStep(toolchain, lldModule, 'wasm-ld', args)
  const diagnostics = parseToolDiagnostics(output.raw, 'link')
  if (output.failed && !diagnostics.some((diagnostic) => diagnostic.severity === 'error')) {
    diagnostics.push(createDiagnostic({
      severity: 'error',
      category: 'link',
      message: cleanToolOutput(output.raw) || errorMessage(output.error) || 'wasm-ld 链接失败',
    }))
  }
  return { diagnostics, raw: output.raw }
}

async function runCompilerStep(
  toolchain: Toolchain,
  module: WebAssembly.Module,
  command: string,
  args: readonly string[],
): Promise<{ failed: boolean; raw: string; error: unknown }> {
  const chunks: string[] = []
  toolchain.output.listener = (chunk) => {
    chunks.push(chunk)
  }
  let failed = false
  let error: unknown = null
  try {
    await toolchain.runtime.run(module, true, command, ...args)
  } catch (caught) {
    failed = true
    error = caught
  } finally {
    toolchain.output.listener = null
  }
  return { failed, raw: chunks.join(''), error }
}

function errorMessage(error: unknown): string | null {
  return error instanceof Error ? error.message : null
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function parseToolDiagnostics(
  raw: string,
  category: 'compile' | 'link',
): ArduinoDiagnostic[] {
  const diagnostics: ArduinoDiagnostic[] = []
  const cleaned = raw.replace(/\u001b\[[0-9;]*m/g, '')
  for (const line of cleaned.split(/\r?\n/)) {
    const locationMatch = /^(.+?):(\d+):(\d+): (fatal error|error|warning|note): (.*)$/.exec(line)
    if (locationMatch !== null) {
      const severity = locationMatch[4]
      if (severity === 'note') {
        continue
      }
      const mapped = mapDiagnosticPath(locationMatch[1]!)
      const message = mapped.file === undefined
        ? `${locationMatch[1]}:${locationMatch[2]}:${locationMatch[3]}: ${locationMatch[5]}`
        : locationMatch[5]!
      diagnostics.push(createDiagnostic({
        severity: severity === 'warning' ? 'warning' : 'error',
        category,
        message,
        ...(mapped.file !== undefined ? { file: mapped.file } : {}),
        line: Number(locationMatch[2]),
        column: Number(locationMatch[3]),
        ...(mapped.library !== undefined ? { library: mapped.library } : {}),
      }))
      continue
    }
    const toolMatch = /^(?:wasm-ld|clang|lld): (error|warning): (.*)$/.exec(line)
    if (toolMatch !== null) {
      diagnostics.push(createDiagnostic({
        severity: toolMatch[1] === 'warning' ? 'warning' : 'error',
        category,
        message: toolMatch[2]!,
      }))
    }
  }
  return diagnostics
}

function mapDiagnosticPath(rawPath: string): { file?: string; library?: string } {
  const normalized = rawPath.replaceAll('\\', '/').replace(/^\/+/, '')
  if (normalized.startsWith('workspace/user/')) {
    return { file: normalized.slice('workspace/user/'.length) }
  }
  if (normalized.startsWith('libraries/')) {
    const segments = normalized.split('/')
    if (segments.length >= 2) {
      return { library: segments[1]! }
    }
  }
  return {}
}

function cleanToolOutput(raw: string): string {
  return raw
    .replace(/\u001b\[[0-9;]*m/g, '')
    .split(/\r?\n/)
    .filter((line) => {
      const trimmed = line.trim()
      return trimmed.length > 0 && !/^Error: process exited with code /.test(trimmed)
    })
    .join('\n')
    .trim()
}

function writeWorkspaceFile(
  runtime: CompilerRuntime,
  path: string,
  content: string | ArrayBuffer | Uint8Array,
  createdFiles: string[],
): void {
  const normalized = path.replace(/^\/+/, '')
  ensureDirectories(runtime, normalized)
  if (runtime.memfs.hasFile(normalized)) {
    runtime.memfs.removeFile(normalized)
  }
  runtime.memfs.addFile(normalized, content)
  createdFiles.push(normalized)
}

function mountStaticFiles(
  runtime: CompilerRuntime,
  root: string,
  files: readonly { readonly path: string; readonly content: string }[],
): void {
  for (const file of files) {
    const path = root.length > 0
      ? `${root}/${file.path}`.replace(/^\/+/, '')
      : file.path.replace(/^\/+/, '')
    if (runtime.memfs.hasFile(path)) {
      continue
    }
    ensureDirectories(runtime, path)
    runtime.memfs.addFile(path, file.content)
  }
}

function ensureDirectories(runtime: CompilerRuntime, path: string): void {
  const segments = path.split('/')
  let current = ''
  for (let index = 0; index < segments.length - 1; index += 1) {
    current = current.length === 0 ? segments[index]! : `${current}/${segments[index]!}`
    runtime.memfs.addDirectory(current)
  }
}

function isSystemHeader(toolchain: Toolchain, header: string): boolean {
  if (ARDUINO_CORE_HEADERS.has(header)) {
    return true
  }
  const runtime = toolchain.runtime
  const candidates = [
    `include/c++/v1/${header}`,
    `include/wasm32-wasi/c++/v1/${header}`,
    `${toolchain.resourceDir.replace(/^\/+/, '')}/include/${header}`,
    `include/wasm32-wasi/${header}`,
    `include/${header}`,
  ]
  return candidates.some((candidate) => runtime.memfs.hasFile(candidate))
}

async function withBinaryenLock<T>(work: () => T): Promise<T> {
  const previous = binaryenQueue
  let release!: () => void
  binaryenQueue = new Promise<void>((resolve) => {
    release = resolve
  })
  await previous
  try {
    return work()
  } finally {
    release()
  }
}

function toUnit(boardId: Id, artifact: CompiledArtifact): ArduinoUnit {
  return {
    boardId,
    cacheKey: artifact.cacheKey,
    toolchainVersion: artifact.toolchainVersion,
    module: artifact.module,
    sizes: artifact.sizes,
    libraries: artifact.libraries,
    warnings: artifact.warnings,
  }
}

function normalizeBaseUrl(input: string | URL): string {
  const base = typeof globalThis.location !== 'undefined'
    ? new URL(input, globalThis.location.href)
    : new URL(input)
  if (!base.pathname.endsWith('/')) {
    base.pathname += '/'
  }
  base.search = ''
  base.hash = ''
  return base.toString()
}

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
}

function sanitize(value: string): string {
  return value.replace(/[^A-Za-z0-9._-]/g, '_')
}

function objectCacheKey(
  toolchain: Toolchain,
  optimization: ArduinoOptimization,
  cppStandard: string,
  identity: string,
): string {
  return `${toolchain.key}|${optimization}|${cppStandard}|${identity}`
}

function cleanupWorkspaceFiles(runtime: CompilerRuntime, createdFiles: readonly string[]): void {
  for (const path of createdFiles) {
    const normalized = path.replace(/^\/+/, '')
    if (runtime.memfs.hasFile(normalized)) {
      runtime.memfs.removeFile(normalized)
    }
  }
}

function trimCache<K, V>(cache: Map<K, V>, maxEntries: number): void {
  while (cache.size > maxEntries) {
    const oldest = cache.keys().next()
    if (oldest.done === true) {
      return
    }
    cache.delete(oldest.value)
  }
}

export async function preloadArduinoCompiler(
  options: ArduinoCompilerOptions,
): Promise<{ readonly toolchainVersion: string }> {
  const toolchain = await getToolchain(options)
  const clangModule = await toolchain.runtime.getModule(toolchain.assetUrls.clang)
  await Promise.all([
    toolchain.runtime.getModule(toolchain.assetUrls.lld),
    import('binaryen'),
  ])
  const cppStandard = options.cppStandard ?? DEFAULT_CPP_STANDARD
  const optimization = options.optimization ?? DEFAULT_OPTIMIZATION
  await withToolchainLock(toolchain, async () => {
    const createdFiles: string[] = []
    try {
      mountStaticFiles(toolchain.runtime, RUNTIME_ROOT, ARDUINO_CORE_FILES)
      const common: CommonCompileContext = {
        toolchain,
        optimization,
        cppStandard,
        includeDirs: [`/${RUNTIME_ROOT}`],
      }
      const result = await compileTranslationUnit(
        toolchain,
        toolchain.runtime,
        clangModule,
        common,
        `runtime/${ARDUINO_CORE_SOURCES[0]}`,
        'workspace/obj/runtime.o',
        'c++',
        createdFiles,
      )
      if (hasErrorDiagnostics(result.diagnostics)) {
        throw new Error(
          `Arduino 核心预编译失败：${result.diagnostics.map(formatArduinoDiagnostic).join('; ')}`,
        )
      }
      const bytes = new Uint8Array(toolchain.runtime.memfs.getFileContents('workspace/obj/runtime.o'))
      objectCache.set(
        objectCacheKey(toolchain, optimization, cppStandard, `core:${ARDUINO_CORE_RUNTIME_KEY}`),
        { bytes },
      )
    } finally {
      cleanupWorkspaceFiles(toolchain.runtime, createdFiles)
    }
  })
  return { toolchainVersion: toolchain.manifest.version }
}

export function clearArduinoCompilerCache(): void {
  compileCache.clear()
  objectCache.clear()
}
