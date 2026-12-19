// 对已解包的发布目录逐文件核对交付清单。用法 node ops/verify.mjs
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..')
const { version, revision, files } = JSON.parse(await readFile(join(root, 'manifest.json'), 'utf8'))

for (const [name, { bytes, sha256 }] of Object.entries(files)) {
  const data = await readFile(join(root, name))
  if (data.length !== bytes || createHash('sha256').update(data).digest('hex') !== sha256) {
    throw new Error(`文件与交付清单不符 ${name}`)
  }
}

console.log(`Edu-3D-Lab ${version} (${revision}) 共 ${Object.keys(files).length} 个文件校验通过`)
