#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'

const PACKAGE_NAME = '@live-codes/clang-wasm'
const PACKAGE_VERSION = '0.3.0'
const DEFAULT_DESTINATION = 'apps/web/public/toolchain/arduino'

// 摘要固定对应 @live-codes/clang-wasm@0.3.0（LLVM 22.1.8，revision ca7933e47d3a3451d81e72ac174dcb5aa28b59d1）。
const ASSETS = {
  'runtime-manifest.v1.json': {
    bytes: 876,
    sha256: '1420808d0391ff2d8a2fdf2a9f6bbce8f728e06b1ed1651029ed80b226101444',
  },
  'bin/memfs.wasm.gz': {
    bytes: 38702,
    sha256: 'cbca9e27ceafbca840603a39fc71e4f83bfb085237c8eab84fd0401ac76806c7',
  },
  'bin/clang.wasm.gz': {
    bytes: 15721977,
    sha256: 'b1174438d9a67b7ff11e623541b9a0572c024a9e798084b9b021dd9da2da0874',
  },
  'bin/lld.wasm.gz': {
    bytes: 7837837,
    sha256: 'f842a9b5df3c6d326f0260bfd313c11c2e22bc8b8ae0387deede9a4af55779cd',
  },
  'bin/sysroot.tar.gz': {
    bytes: 5401380,
    sha256: '195e8083bace1baf86014f134a210db354cd77825988eaac7d262161cf496c4f',
  },
}

const TOOLCHAIN_METADATA = {
  package: PACKAGE_NAME,
  packageVersion: PACKAGE_VERSION,
  llvmVersion: '22.1.8',
  llvmCommit: 'ca7933e47d3a3451d81e72ac174dcb5aa28b59d1',
  license: 'MIT AND (Apache-2.0 WITH LLVM-exception)',
}

function usage() {
  return [
    '用法: node packages/runtimes/arduino/scripts/prepare-toolchain.mjs [目标目录] [--verify-only]',
    '',
    `目标目录默认 ${DEFAULT_DESTINATION}；部署后通过 URL /toolchain/arduino/ 提供静态访问。`,
    '脚本从已安装的 @live-codes/clang-wasm@0.3.0 复制 Clang、LLD、memfs、sysroot 与运行清单，并校验 SHA-256。',
  ].join('\n')
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

function locatePackageRoot() {
  const require = createRequire(import.meta.url)
  let entry
  try {
    entry = require.resolve(PACKAGE_NAME)
  } catch (error) {
    throw new Error(
      `找不到 ${PACKAGE_NAME}@${PACKAGE_VERSION}，请先在工作区安装依赖。原始错误：${error.message}`,
    )
  }
  let directory = dirname(entry)
  while (true) {
    const candidate = join(directory, 'package.json')
    if (existsSync(candidate)) {
      const parsed = JSON.parse(readFileSync(candidate, 'utf8'))
      if (parsed.name === PACKAGE_NAME) {
        return { root: directory, packageJson: parsed }
      }
    }
    const parent = dirname(directory)
    if (parent === directory) {
      throw new Error(`无法定位 ${PACKAGE_NAME} 的包根目录（入口 ${entry}）`)
    }
    directory = parent
  }
}

async function verifyFile(path, receipt) {
  if (!existsSync(path)) {
    throw new Error(`缺少工具链文件 ${path}`)
  }
  const bytes = await readFile(path)
  if (bytes.byteLength !== receipt.bytes) {
    throw new Error(`${path} 大小为 ${bytes.byteLength} 字节，预期 ${receipt.bytes} 字节`)
  }
  const digest = sha256(bytes)
  if (digest !== receipt.sha256) {
    throw new Error(`${path} 的 SHA-256 为 ${digest}，预期 ${receipt.sha256}`)
  }
  return bytes
}

async function main() {
  const args = process.argv.slice(2)
  if (args.includes('--help') || args.includes('-h')) {
    console.log(usage())
    return
  }
  const verifyOnly = args.includes('--verify-only')
  const positional = args.filter((argument) => !argument.startsWith('-'))
  const destination = resolve(positional[0] ?? DEFAULT_DESTINATION)

  if (verifyOnly) {
    let total = 0
    for (const [relativePath, receipt] of Object.entries(ASSETS)) {
      await verifyFile(join(destination, relativePath), receipt)
      total += receipt.bytes
    }
    console.log(`工具链校验通过：${destination}（${Object.keys(ASSETS).length} 个文件，${total} 字节）`)
    return
  }

  const { root, packageJson } = locatePackageRoot()
  if (packageJson.version !== PACKAGE_VERSION) {
    throw new Error(`工具链包版本为 ${packageJson.version}，本脚本的摘要清单仅支持 ${PACKAGE_VERSION}`)
  }
  const assetsDirectory = join(root, 'assets')
  let total = 0
  for (const [relativePath, receipt] of Object.entries(ASSETS)) {
    await verifyFile(join(assetsDirectory, relativePath), receipt)
    total += receipt.bytes
  }

  await mkdir(join(destination, 'bin'), { recursive: true })
  for (const relativePath of Object.keys(ASSETS)) {
    await copyFile(join(assetsDirectory, relativePath), join(destination, relativePath))
    await verifyFile(join(destination, relativePath), ASSETS[relativePath])
  }
  await writeFile(
    join(destination, 'asset-receipts.json'),
    `${JSON.stringify({ ...TOOLCHAIN_METADATA, assets: ASSETS }, null, 2)}\n`,
  )
  console.log(`Arduino 工具链已部署到 ${destination}`)
  console.log(`来源：${PACKAGE_NAME}@${packageJson.version}（LLVM ${TOOLCHAIN_METADATA.llvmVersion}）`)
  for (const [relativePath, receipt] of Object.entries(ASSETS)) {
    console.log(`  ${relativePath} ${receipt.bytes} 字节 sha256=${receipt.sha256}`)
  }
  console.log(`合计 ${total} 字节；浏览器以 baseUrl=/toolchain/arduino/ 加载。`)
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
