import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
export const DEFAULT_WEB_PUBLIC_ROOT = join(REPO_ROOT, 'apps', 'web', 'public')

export const ARDUINO = Object.freeze({
  packageName: '@live-codes/clang-wasm',
  packageVersion: '0.3.0',
  llvmVersion: '22.1.8',
  llvmCommit: 'ca7933e47d3a3451d81e72ac174dcb5aa28b59d1',
  prepareScript: join(
    REPO_ROOT,
    'packages',
    'runtimes',
    'arduino',
    'scripts',
    'prepare-toolchain.mjs',
  ),
  toolchainRelative: join('toolchain', 'arduino'),
})

export const MICROPYTHON = Object.freeze({
  packageName: '@micropython/micropython-webassembly-browser',
  packageVersion: '1.30.0-preview.323',
  packageRoot: join(
    REPO_ROOT,
    'packages',
    'runtimes',
    'node_modules',
    '@micropython',
    'micropython-webassembly-browser',
  ),
  sourceFile: 'settrace/micropython.wasm',
  destinationRelative: join('toolchain', 'micropython', 'micropython.wasm'),
  receiptRelative: join('toolchain', 'micropython', 'asset-receipts.json'),
  bytes: 471182,
  sha256: 'e1daf795d2242ad0fe20063a19cb1af0081e890a6200c01641ba7e855bbc3ba3',
  license: 'MIT',
  repository: 'https://github.com/micropython/micropython.git',
})

export const BOARDIE = Object.freeze({
  assetsDirectory: join(REPO_ROOT, 'packages', 'runtimes', 'boardie', 'assets'),
  manifestFile: 'manifest.json',
  files: Object.freeze([
    'boardie-runtime.mjs',
    'boardie-runtime.wasm',
    'boardie-compiler.js',
  ]),
})

export function sha256Hex(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

export async function readVerifiedFile(filePath, receipt, label) {
  let bytes
  try {
    bytes = await readFile(filePath)
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      throw new Error(`缺少 ${label}：${filePath}`)
    }
    throw error
  }
  if (bytes.byteLength !== receipt.bytes) {
    throw new Error(
      `${label}大小为 ${bytes.byteLength} 字节，预期 ${receipt.bytes} 字节：${filePath}`,
    )
  }
  const digest = sha256Hex(bytes)
  if (digest !== receipt.sha256) {
    throw new Error(`${label} SHA-256 为 ${digest}，预期 ${receipt.sha256}：${filePath}`)
  }
  return bytes
}

export async function verifyBoardieSources() {
  const manifestPath = join(BOARDIE.assetsDirectory, BOARDIE.manifestFile)
  let manifest
  try {
    manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new Error(`无法读取 Boardie 清单 ${manifestPath}：${reason}`)
  }
  if (typeof manifest !== 'object' || manifest === null || typeof manifest.files !== 'object') {
    throw new Error(`Boardie 清单缺少 files 记录：${manifestPath}`)
  }

  const verified = {}
  for (const fileName of BOARDIE.files) {
    const receipt = manifest.files[fileName]
    if (
      typeof receipt !== 'object' ||
      receipt === null ||
      typeof receipt.bytes !== 'number' ||
      typeof receipt.sha256 !== 'string'
    ) {
      throw new Error(`Boardie 清单缺少 ${fileName} 的摘要记录：${manifestPath}`)
    }
    await readVerifiedFile(
      join(BOARDIE.assetsDirectory, fileName),
      receipt,
      `Boardie 源资源 ${fileName}`,
    )
    verified[fileName] = { bytes: receipt.bytes, sha256: receipt.sha256 }
  }
  return verified
}
