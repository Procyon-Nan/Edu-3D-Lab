#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import {
  ARDUINO,
  DEFAULT_WEB_PUBLIC_ROOT,
  MICROPYTHON,
  REPO_ROOT,
  readVerifiedFile,
  verifyBoardieSources,
} from './toolchains.mjs'

function usage() {
  return [
    '用法: node tools/wasm/prepare.mjs [--verify-only] [--public-root <目录>]',
    '',
    '默认目标目录为 apps/web/public，可在任意工作目录执行。',
    '--verify-only  只校验已准备的 Arduino、MicroPython 产物和 Boardie 源资源，不写入文件。',
    '--public-root  覆盖 Web 静态资源根目录，用于临时目录验证。',
  ].join('\n')
}

function parseArgs(argv) {
  let verifyOnly = false
  let publicRoot = DEFAULT_WEB_PUBLIC_ROOT
  let help = false

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--verify-only') {
      verifyOnly = true
    } else if (arg === '--help' || arg === '-h') {
      help = true
    } else if (arg === '--public-root') {
      const value = argv[index + 1]
      if (value === undefined) {
        throw new Error('--public-root 需要一个目录参数')
      }
      publicRoot = resolve(value)
      index += 1
    } else if (arg.startsWith('--public-root=')) {
      const value = arg.slice('--public-root='.length)
      if (value.length === 0) {
        throw new Error('--public-root 需要一个目录参数')
      }
      publicRoot = resolve(value)
    } else {
      throw new Error(`未知参数：${arg}`)
    }
  }

  return { verifyOnly, publicRoot, help }
}

function runArduinoScript(destination, verifyOnly) {
  const args = [ARDUINO.prepareScript, destination]
  if (verifyOnly) {
    args.push('--verify-only')
  }
  const result = spawnSync(process.execPath, args, {
    cwd: REPO_ROOT,
    stdio: 'inherit',
  })
  if (result.error) {
    throw result.error
  }
  if (result.status !== 0) {
    throw new Error(`Arduino 工具链${verifyOnly ? '校验' : '准备'}失败（退出码 ${result.status}）`)
  }
}

async function assertMicroPythonPackage() {
  const packageJsonPath = join(MICROPYTHON.packageRoot, 'package.json')
  let parsed
  try {
    parsed = JSON.parse(await readFile(packageJsonPath, 'utf8'))
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new Error(
      `无法读取 ${MICROPYTHON.packageName} 包信息 ${packageJsonPath}（请先安装工作区依赖）：${reason}`,
    )
  }
  if (
    parsed.name !== MICROPYTHON.packageName ||
    parsed.version !== MICROPYTHON.packageVersion
  ) {
    throw new Error(
      `${MICROPYTHON.packageName} 版本为 ${parsed.name}@${parsed.version}，预期 ${MICROPYTHON.packageName}@${MICROPYTHON.packageVersion}`,
    )
  }
}

async function prepareMicroPython(publicRoot, destination) {
  await assertMicroPythonPackage()
  const sourcePath = join(MICROPYTHON.packageRoot, MICROPYTHON.sourceFile)
  await readVerifiedFile(sourcePath, MICROPYTHON, 'MicroPython 源文件')
  await mkdir(dirname(destination), { recursive: true })
  await copyFile(sourcePath, destination)
  await readVerifiedFile(destination, MICROPYTHON, 'MicroPython 部署文件')

  const receipt = {
    package: MICROPYTHON.packageName,
    packageVersion: MICROPYTHON.packageVersion,
    source: MICROPYTHON.sourceFile,
    license: MICROPYTHON.license,
    repository: MICROPYTHON.repository,
    assets: {
      'micropython.wasm': {
        bytes: MICROPYTHON.bytes,
        sha256: MICROPYTHON.sha256,
      },
    },
  }
  await writeFile(
    join(publicRoot, MICROPYTHON.receiptRelative),
    `${JSON.stringify(receipt, null, 2)}\n`,
  )
  console.log(
    `MicroPython 工具链已部署到 ${destination}（${MICROPYTHON.packageName}@${MICROPYTHON.packageVersion}，${MICROPYTHON.bytes} 字节 sha256=${MICROPYTHON.sha256}）`,
  )
}

async function main() {
  const { verifyOnly, publicRoot, help } = parseArgs(process.argv.slice(2))
  if (help) {
    console.log(usage())
    return
  }

  const arduinoDestination = join(publicRoot, ARDUINO.toolchainRelative)
  runArduinoScript(arduinoDestination, verifyOnly)

  const microPythonDestination = join(publicRoot, MICROPYTHON.destinationRelative)
  if (verifyOnly) {
    await readVerifiedFile(microPythonDestination, MICROPYTHON, 'MicroPython 部署文件')
    console.log(`MicroPython 工具链校验通过：${microPythonDestination}`)
  } else {
    await prepareMicroPython(publicRoot, microPythonDestination)
  }

  const boardieAssets = await verifyBoardieSources()
  console.log(
    `Boardie 源资源校验通过（${Object.keys(boardieAssets).length} 个文件，由 Vite 按 new URL 打包，不复制副本）`,
  )
  console.log(verifyOnly ? '工具链部署产物校验完成' : '工具链资源准备完成')
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
