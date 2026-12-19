#!/usr/bin/env node
import { execFile } from 'node:child_process'
import { readdir, readFile, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import {
  ARDUINO,
  BOARDIE,
  MICROPYTHON,
  REPO_ROOT,
  readVerifiedFile,
  sha256Hex,
  verifyBoardieSources,
} from './toolchains.mjs'

const execFileAsync = promisify(execFile)

function errorText(error) {
  return error instanceof Error ? error.message : String(error)
}

function execErrorText(error) {
  const parts = []
  if (typeof error.stdout === 'string' && error.stdout.trim().length > 0) {
    parts.push(error.stdout.trim())
  }
  if (typeof error.stderr === 'string' && error.stderr.trim().length > 0) {
    parts.push(error.stderr.trim())
  }
  if (parts.length > 0) {
    return parts.join('；')
  }
  return errorText(error)
}

async function verifyArduino(webRoot) {
  const destination = join(webRoot, ARDUINO.toolchainRelative)
  try {
    const { stdout } = await execFileAsync(
      process.execPath,
      [ARDUINO.prepareScript, destination, '--verify-only'],
      { cwd: REPO_ROOT, encoding: 'utf8' },
    )
    return { destination, message: stdout.trim() }
  } catch (error) {
    throw new Error(execErrorText(error))
  }
}

async function verifyMicroPython(webRoot) {
  const filePath = join(webRoot, MICROPYTHON.destinationRelative)
  await readVerifiedFile(filePath, MICROPYTHON, 'MicroPython 工具链')
  return { filePath }
}

async function listBuildFiles(directory, prefix = '') {
  const entries = await readdir(directory, { withFileTypes: true })
  const files = []
  for (const entry of entries) {
    const relativePath = prefix.length === 0 ? entry.name : `${prefix}/${entry.name}`
    if (entry.isDirectory()) {
      if (prefix.length === 0 && entry.name === 'toolchain') {
        continue
      }
      files.push(...(await listBuildFiles(join(directory, entry.name), relativePath)))
    } else if (entry.isFile()) {
      files.push(relativePath)
    }
  }
  return files
}

async function verifyBoardieBundles(webRoot) {
  const expected = await verifyBoardieSources()
  const bySize = new Map()
  for (const fileName of BOARDIE.files) {
    const receipt = expected[fileName]
    const candidates = bySize.get(receipt.bytes) ?? []
    candidates.push({ fileName, sha256: receipt.sha256 })
    bySize.set(receipt.bytes, candidates)
  }

  const found = new Map()
  const files = await listBuildFiles(webRoot)
  for (const relativePath of files) {
    const filePath = join(webRoot, relativePath)
    const info = await stat(filePath)
    const candidates = bySize.get(info.size)
    if (candidates === undefined) {
      continue
    }
    const digest = sha256Hex(await readFile(filePath))
    for (const candidate of candidates) {
      if (candidate.sha256 === digest && !found.has(candidate.fileName)) {
        found.set(candidate.fileName, relativePath)
      }
    }
  }

  const missing = BOARDIE.files.filter((fileName) => !found.has(fileName))
  if (missing.length > 0) {
    const details = missing
      .map((fileName) => `${fileName}（sha256=${expected[fileName].sha256}）`)
      .join('、')
    throw new Error(`未在 ${webRoot} 找到 Vite 打包的 Boardie 文件：${details}`)
  }

  return { files: Object.fromEntries(found) }
}

/**
 * 校验 Vite 打包输出目录中的三种 WebAssembly 工具链资源：
 * public 下的 Arduino/MicroPython 固定文件，以及 Boardie 的 new URL 打包文件。
 * 任一项缺失或摘要不符即抛出错误。
 */
export async function verifyToolchains(webRoot) {
  const root = resolve(webRoot)
  let info
  try {
    info = await stat(root)
  } catch (error) {
    throw new Error(`无法读取 Web 打包目录 ${root}：${errorText(error)}`)
  }
  if (!info.isDirectory()) {
    throw new Error(`Web 打包路径不是目录：${root}`)
  }

  const result = {}
  const failures = []

  try {
    result.arduino = await verifyArduino(root)
  } catch (error) {
    failures.push(`Arduino 工具链：${errorText(error)}`)
  }
  try {
    result.micropython = await verifyMicroPython(root)
  } catch (error) {
    failures.push(`MicroPython 工具链：${errorText(error)}`)
  }
  try {
    result.boardie = await verifyBoardieBundles(root)
  } catch (error) {
    failures.push(`Boardie 工具链：${errorText(error)}`)
  }

  if (failures.length > 0) {
    throw new Error(`工具链校验失败（${root}）：\n- ${failures.join('\n- ')}`)
  }

  return {
    webRoot: root,
    arduino: result.arduino,
    micropython: result.micropython,
    boardie: result.boardie,
  }
}

const isCli =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href

if (isCli) {
  const target = process.argv[2]
  if (target === undefined) {
    console.error('用法: node tools/wasm/verify.mjs <Web 打包目录>')
    process.exitCode = 1
  } else {
    verifyToolchains(target)
      .then((report) => {
        console.log(`工具链打包校验通过：${report.webRoot}`)
        console.log(`  Arduino: ${report.arduino.destination}`)
        console.log(`  MicroPython: ${report.micropython.filePath}`)
        for (const [fileName, relativePath] of Object.entries(report.boardie.files)) {
          console.log(`  Boardie ${fileName}: ${relativePath}`)
        }
      })
      .catch((error) => {
        console.error(errorText(error))
        process.exitCode = 1
      })
  }
}
