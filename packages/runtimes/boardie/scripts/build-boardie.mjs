#!/usr/bin/env node
/**
 * 可重现构建 MicroBlocks Boardie Worker 适配资源：
 *   assets/boardie-runtime.mjs + assets/boardie-runtime.wasm
 *   assets/boardie-compiler.js（官方无头编译器）
 *   assets/manifest.json（上游提交、工具链和摘要）
 *
 * 用法：
 *   node packages/runtimes/boardie/scripts/build-boardie.mjs [--emsdk <emsdk目录>] [--upstream-dir <目录>]
 * 需要 git、Node 24 和 Emscripten 4.0.15（可用 --emsdk 或 EMSDK 环境变量指定）。
 */

import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const UPSTREAM_REPOSITORY = 'https://codeberg.org/MicroBlocks/smallvm.git'
const UPSTREAM_COMMIT = 'bd95cde90aea6130565ceb5baf7db1a4331e694d'
const EMSCRIPTEN_VERSION = '4.0.15'
const ENGINE_FILES = [
  'morphic.js',
  'mb-support.js',
  'mb-blocks.js',
  'mb-slots.js',
  'mb-parser.js',
  'mb-specs.js',
  'mb-function.js',
  'mb-project.js',
  'mb-compiler.js',
  'mb-code-manager.js',
]
const BOARDIE_SOURCES = [
  'boardie.c',
  'boardieIOPrims.c',
  'boardieOutputPrims.c',
  'boardieTftPrims.c',
  'boardieNetPrims.c',
  'boardieSensorPrims.c',
  'boardieFilePrims.c',
  'boardieSerialPrims.c',
]
const EXPORTED_FUNCTIONS = [
  '_malloc',
  '_free',
  '_boardieInit',
  '_boardieResetProgram',
  '_boardieLoadChunk',
  '_boardieStart',
  '_boardieStop',
  '_boardieDeliverReply',
  '_boardieStep',
  '_boardieGetNextWakeSeconds',
  '_boardieHostSetClock',
  '_boardieHostRequestKind',
  '_boardieHostRequestPin',
  '_boardieHostRequestMode',
  '_boardieHostRequestValue',
  '_boardieHostRequestBus',
  '_boardieHostRequestTransferData',
  '_boardieHostRequestTransferCount',
  '_boardieHostTransferReplyBuffer',
  '_boardieHostDeliverTransferReply',
  '_boardieHostFaultOccurred',
  '_boardieHostFaultCode',
  '_boardieHostFaultTaskChunk',
  '_boardieHostFaultChunk',
  '_boardieHostFaultLocation',
  '_boardieHostNowUs',
]

const moduleDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const repoRoot = path.resolve(moduleDir, '../../..')
const nativeDir = path.join(moduleDir, 'native')
const assetsDir = path.join(moduleDir, 'assets')

function parseArgs(argv) {
  const result = {
    emsdk: process.env.EMSDK ?? null,
    upstreamDir: UPSTREAM_REPOSITORY,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--emsdk') {
      result.emsdk = argv[++i]
    } else if (arg === '--upstream-dir') {
      result.upstreamDir = path.resolve(argv[++i])
    } else {
      throw new Error(`未知参数：${arg}`)
    }
  }
  if (result.emsdk === null) {
    const localEmsdk = path.join(repoRoot, 'tmp', 'emsdk')
    if (fs.existsSync(localEmsdk)) result.emsdk = localEmsdk
  }
  return result
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? repoRoot,
    env: options.env ?? process.env,
    encoding: 'utf8',
    stdio: options.stdio ?? 'pipe',
  })
  if (result.status !== 0) {
    const detail = [result.stdout, result.stderr].filter(Boolean).join('\n')
    throw new Error(`命令失败：${command} ${args.join(' ')}\n${detail}`)
  }
  return result
}

// 每次从指定仓库取固定提交到新的临时目录，补丁只作用于构建副本。
function prepareUpstream(source) {
  const temp = path.join(repoRoot, 'tmp')
  fs.mkdirSync(temp, { recursive: true })
  const upstreamDir = fs.mkdtempSync(path.join(temp, 'boardie-build-'))
  run('git', ['init', '-q'], { cwd: upstreamDir })
  run('git', ['fetch', '-q', '--depth', '1', source, UPSTREAM_COMMIT], { cwd: upstreamDir })
  run('git', ['checkout', '-q', '--detach', 'FETCH_HEAD'], { cwd: upstreamDir })
  const head = run('git', ['rev-parse', 'HEAD'], { cwd: upstreamDir }).stdout.trim()
  if (head !== UPSTREAM_COMMIT) {
    throw new Error(`上游提交不匹配：期望 ${UPSTREAM_COMMIT}，实际 ${head}`)
  }
  const patch = path.join(nativeDir, 'patches', 'boardie-worker.patch')
  run('git', ['apply', '--whitespace=nowarn', patch], { cwd: upstreamDir })
  return upstreamDir
}


function pythonExecutable(entry) {
  const candidates = process.platform === 'win32'
    ? [path.join(entry, 'python.exe')]
    : [path.join(entry, 'bin', 'python3'), path.join(entry, 'python3')]
  return candidates.find((file) => fs.existsSync(file)) ?? null
}

function nodeExecutable(entry) {
  const candidates = process.platform === 'win32'
    ? [path.join(entry, 'node.exe'), path.join(entry, 'bin', 'node.exe')]
    : [path.join(entry, 'bin', 'node'), path.join(entry, 'node')]
  return candidates.find((file) => fs.existsSync(file)) ?? null
}

function resolveEmscripten(emsdk) {
  if (emsdk !== null) {
    const root = path.resolve(emsdk)
    const config = path.join(root, '.emscripten')
    if (!fs.existsSync(config)) {
      throw new Error(`Emscripten SDK 缺少 .emscripten 配置：${root}`)
    }
    const pythonRoot = path.join(root, 'python')
    const pythonDir = fs
      .readdirSync(pythonRoot)
      .map((name) => path.join(pythonRoot, name))
      .find((entry) => pythonExecutable(entry) !== null)
    const nodeRoot = path.join(root, 'node')
    const nodeDir = fs
      .readdirSync(nodeRoot)
      .map((name) => path.join(nodeRoot, name))
      .find((entry) => nodeExecutable(entry) !== null)
    if (pythonDir === undefined || nodeDir === undefined) {
      throw new Error(`Emscripten SDK 缺少 python 或 node：${root}`)
    }
    const python = pythonExecutable(pythonDir)
    const node = nodeExecutable(nodeDir)
    const emscripten = path.join(root, 'upstream', 'emscripten')
    const env = {
      ...process.env,
      EMSDK: root,
      EM_CONFIG: config,
      EMSDK_PYTHON: python,
      EMSDK_NODE: node,
      PATH: [
        emscripten,
        root,
        path.dirname(python),
        path.dirname(node),
        process.env.PATH ?? '',
      ].join(path.delimiter),
    }
    const emcc = path.join(emscripten, 'emcc.py')
    return withVerifiedVersion({
      command: python,
      argsPrefix: [emcc],
      env,
    })
  }
  return withVerifiedVersion({ command: 'emcc', argsPrefix: [], env: process.env })
}

function withVerifiedVersion(tool) {
  const probe = spawnSync(tool.command, [...tool.argsPrefix, '--version'], {
    env: tool.env,
    encoding: 'utf8',
  })
  if (probe.status !== 0) {
    throw new Error('未找到 emcc；请安装 Emscripten 4.0.15 或通过 --emsdk/EMSDK 指定 SDK 目录')
  }
  const line = probe.stdout.split('\n')[0].trim()
  const match = /(\d+\.\d+\.\d+)/.exec(line)
  if (match === null) {
    throw new Error(`无法识别 Emscripten 版本：${line}`)
  }
  if (match[1] !== EMSCRIPTEN_VERSION) {
    throw new Error(`需要 Emscripten ${EMSCRIPTEN_VERSION}，当前为 ${match[1]}：${line}`)
  }
  return { ...tool, version: match[1] }
}

function buildCompilerBundle(upstreamDir, outputFile) {
  const engineDir = path.join(upstreamDir, 'app', 'engine')
  const shim = fs.readFileSync(path.join(nativeDir, 'compiler-shim.js'), 'utf8')
  const exportsSource = fs.readFileSync(path.join(nativeDir, 'compiler-exports.js'), 'utf8')
    .replace(/\bexport\s+function\s+/g, 'function ')
  const parts = [
    '/* Generated by scripts/build-boardie.mjs. Upstream MicroBlocks engine files are MPL-2.0/MIT/AGPL-3.0 licensed; see upstream headers. */',
    shim,
  ]
  for (const name of ENGINE_FILES) {
    parts.push(`\n// ---- upstream app/engine/${name} ----\n`)
    parts.push(fs.readFileSync(path.join(engineDir, name), 'utf8'))
  }
  parts.push(`\n// ---- boardie compiler entry ----\n${exportsSource}`)
  parts.push('\nreturn { compileBoardieUbp, decodeBoardieUbp };\n')
  const bundle = [
    `// Generated from MicroBlocks/smallvm ${UPSTREAM_COMMIT}.`,
    'const __boardieCompilerApi = (function () {',
    ...parts,
    '})();',
    'export const compileBoardieUbp = __boardieCompilerApi.compileBoardieUbp;',
    'export const decodeBoardieUbp = __boardieCompilerApi.decodeBoardieUbp;',
    '',
  ].join('\n')
  fs.writeFileSync(outputFile, bundle, 'utf8')
}

function buildRuntime(upstreamDir, emscripten) {
  const boardieDir = path.join(upstreamDir, 'boardie')
  const vmDir = path.join(upstreamDir, 'vm')
  const vmSources = fs
    .readdirSync(vmDir)
    .filter((name) => name.endsWith('.c'))
    .sort()
    .map((name) => path.join('..', 'vm', name))
  const args = [
    ...emscripten.argsPrefix,
    '-std=gnu99',
    '-O3',
    '-Wall',
    '-Wno-shift-negative-value',
    '-Wno-format',
    '-Wno-unused-function',
    '-Wno-unused-const-variable',
    '-Wno-macro-redefined',
    '-D',
    'GNUBLOCKS',
    '-s',
    'TOTAL_MEMORY=16777216',
    '-s',
    'ALLOW_MEMORY_GROWTH=0',
    '-s',
    'WASM=1',
    '-s',
    'MODULARIZE=1',
    '-s',
    'EXPORT_ES6=1',
    '-s',
    'EXPORT_NAME=createBoardieModule',
    '-s',
    'ENVIRONMENT=web,worker,node',
    '-s',
    'INVOKE_RUN=0',
    '-s',
    'NO_EXIT_RUNTIME=1',
    '-s',
    `EXPORTED_FUNCTIONS=${JSON.stringify(EXPORTED_FUNCTIONS)}`,
    '-s',
    'EXPORTED_RUNTIME_METHODS=["ccall","cwrap","HEAPU8","HEAP32","UTF8ToString"]',
    '-I',
    path.join('..', 'vm'),
    '-I',
    nativeDir,
    ...BOARDIE_SOURCES,
    ...vmSources,
    path.join(nativeDir, 'boardie_worker.c'),
    '-o',
    path.join(assetsDir, 'boardie-runtime.mjs'),
  ]
  run(emscripten.command, args, { cwd: boardieDir, env: emscripten.env, stdio: 'inherit' })
}

function sha256(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  fs.mkdirSync(assetsDir, { recursive: true })
  const upstreamDir = prepareUpstream(args.upstreamDir)
  const emscripten = resolveEmscripten(args.emsdk)

  buildCompilerBundle(upstreamDir, path.join(assetsDir, 'boardie-compiler.js'))
  buildRuntime(upstreamDir, emscripten)

  const runtimeFile = path.join(assetsDir, 'boardie-runtime.mjs')
  const wasmFile = path.join(assetsDir, 'boardie-runtime.wasm')
  const compilerFile = path.join(assetsDir, 'boardie-compiler.js')
  for (const file of [runtimeFile, wasmFile, compilerFile]) {
    if (!fs.existsSync(file)) {
      throw new Error(`构建产物缺失：${file}`)
    }
  }
  const manifest = {
    upstream: {
      repository: UPSTREAM_REPOSITORY,
      commit: UPSTREAM_COMMIT,
    },
    emscripten: emscripten.version,
    memoryBytes: 16777216,
    build: {
      script: 'scripts/build-boardie.mjs',
      patch: 'native/patches/boardie-worker.patch',
    },
    files: {
      'boardie-runtime.mjs': {
        bytes: fs.statSync(runtimeFile).size,
        sha256: sha256(runtimeFile),
      },
      'boardie-runtime.wasm': {
        bytes: fs.statSync(wasmFile).size,
        sha256: sha256(wasmFile),
      },
      'boardie-compiler.js': {
        bytes: fs.statSync(compilerFile).size,
        sha256: sha256(compilerFile),
      },
    },
    workerAdaptation: {
      clock: 'host slice seconds -> C simulation microseconds; sleeps return exact host wake times',
      io: {
        available: [
          'digitalRead',
          'digitalWrite',
          'digitalSet',
          'digitalClear',
          'analogRead (BoardIO 0..1 ratio -> VM 0..1023 counts)',
          'analogWrite (VM 0..1023 -> BoardIO 0..1 duty at 78125 Hz)',
          '[io:hasServo]',
          '[io:setServo] (50 Hz, usecs/20000 duty; usecs <= 0 writes low without pwmHz)',
          'i2cSet/i2cGet and [sensors:i2cRead]/[sensors:i2cWrite] on I2C0',
          'spiSend/spiRecv and [sensors:spiExchange] on SPI0',
        ],
        suspendedBy: 'interpreter task status waiting_host; pending opcode/primitive re-executes after BoardIO read/write/transfer reply',
      },
      output: {
        callback: 'Module.boardieOutput -> BoardieAdapterOptions.onOutput (line-normalized)',
        sources: ['sayIt', 'graphIt/logData', 'outputString VM debug output', 'Emscripten print/printErr'],
        streams: ['stdout', 'stderr'],
      },
      unsupportedPrimitiveSets: ['file', 'net', 'serial', 'tft'],
      inertPrimitives: [
        'buttonA/buttonB',
        'tone/dac',
        'setUserLED',
        'analogPins/digitalPins (return 0)',
        '5x5 display primitives update internal bits only (no host surface)',
        'TFT display surface',
      ],
      unsupportedPrimitives: [
        'sensors:acceleration',
        'sensors:temperature',
        'sensors:tiltX',
        'sensors:tiltY',
        'sensors:tiltZ',
        'sensors:touchRead',
        'sensors:readDHT',
        'sensors:microphone',
        'sensors:i2cExists',
        'sensors:i2cSetClockSpeed',
        'sensors:i2cSetPins',
      ],
      notes: [
        'Core data/math/control/variable primitives and 5x5 display bit primitives remain registered; display state is not exposed to BoardIO.',
        'sensors primitive set registers only I2C/SPI blocks; acceleration, temperature, tiltX/Y/Z, touchRead, readDHT and microphone are omitted so calls fault with primitiveNotImplemented and a locatable runtime diagnostic instead of fixed readings.',
        'Unregistered primitive sets and primitives make programs fault with primitiveNotImplemented.',
        'I2C transfers start with address << 1 for writes and (address << 1) | 1 for reads; i2cGet performs a register-pointer write transfer followed by a read transfer.',
        'I2C read blocks determine the requested count from their list/byte array and slice the host reply; BoardRequest transfer has no length field.',
        'BoardRequest transfer has no I2C stop/repeated-start flag or SPI speed/mode/bit-order fields; i2cWrite stop is ignored and [sensors:spiSetup] is accepted as a no-op.',
        'Pin endpoints default to IO<pin>; bus endpoints are I2C0 and SPI0.',
        'say/log/debug output is delivered through the Worker callback; serial blocks remain unregistered and IDE serial frames are not bridged.',
        'A per-slice instruction budget suspends busy loops and returns boundary for pause/step/stop; the task waiting on a host reply is resumed before other runnable tasks.',
        'Compiled chunks use the upstream GNUBLOCKS RAM code store (48 KiB half-space).',
      ],
    },
  }
  const manifestFile = path.join(assetsDir, 'manifest.json')
  fs.writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  console.log(`Boardie 资源已生成：`)
  for (const [name, info] of Object.entries(manifest.files)) {
    console.log(`  ${name}: ${info.bytes} 字节 sha256=${info.sha256}`)
  }
}

main()
