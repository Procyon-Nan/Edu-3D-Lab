import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { cp, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { verifyToolchains } from '../wasm/verify.mjs'

const root = resolve(import.meta.dirname, '../..')
const output = join(root, 'dist')
const staging = join(root, 'tmp')
await mkdir(staging, { recursive: true })
const scratch = await mkdtemp(join(staging, 'release-'))
const next = join(scratch, 'dist')
const previous = join(scratch, 'previous')

const entries = {
  start: 'start.mjs',
  web: 'web/index.html',
  api: 'api/main.js',
  worker: 'worker/main.js',
  migrations: 'migrations/run.js',
}
const json = async path => JSON.parse(await readFile(path, 'utf8'))

async function copyUnit(source, destination) {
  await cp(join(root, source), join(next, destination), {
    recursive: true,
    filter: file => !/(^|[\\/])(?:\.env(?:\..*)?|node_modules|\.turbo|.*\.map)$/.test(file),
  })
}

function sourceRevision() {
  if (process.env.SOURCE_REVISION) return process.env.SOURCE_REVISION
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
  return git('rev-parse', 'HEAD') + (git('status', '--porcelain') ? '-dirty' : '')
}

async function collectFiles(path = '') {
  const files = []
  for (const entry of await readdir(join(next, path), { withFileTypes: true })) {
    const name = path + entry.name
    if (entry.isDirectory()) files.push(...await collectFiles(name + '/'))
    else if (entry.isFile()) files.push(name)
    else throw new Error(`发布产物必须为普通文件或目录，发现 ${name}`)
  }
  return files.sort()
}

async function assemble() {
  const pkg = await json(join(root, 'package.json'))
  await Promise.all([
    copyUnit('apps/web/dist', 'web'),
    copyUnit('apps/api/dist', 'api'),
    copyUnit('apps/worker/dist', 'worker'),
    copyUnit('server/dist', 'migrations'),
    copyUnit('infra/config/config.example', 'config.example'),
    copyUnit('tools/start/index.mjs', 'start.mjs'),
    copyUnit('infra/ops/verify.mjs', 'ops/verify.mjs'),
    copyUnit('infra/ops/healthcheck.mjs', 'ops/healthcheck.mjs'),
    copyUnit('infra/ops/运行手册.md', 'ops/README.md'),
    copyUnit('infra/config/README.md', 'ops/CONFIG.md'),
    copyUnit('infra/deploy/nginx', 'ops/nginx'),
    copyUnit('infra/deploy/systemd', 'ops/systemd'),
  ])

  const web = join(next, 'web')
  const emitted = await json(join(web, '.vite/files.json'))
  const vite = await json(join(web, '.vite/manifest.json'))
  const { migrations } = await json(join(next, 'migrations/manifest.json'))
  const required = new Set([...Object.values(entries), 'config.example'])
  for (const file of emitted) {
    if (!file.startsWith('.vite/')) required.add('web/' + file)
  }
  for (const item of Object.values(vite)) {
    for (const file of [item.file, ...item.css ?? [], ...item.assets ?? []]) required.add('web/' + file)
    for (const module of [...item.imports ?? [], ...item.dynamicImports ?? []]) {
      if (!Object.hasOwn(vite, module)) throw new Error(`模块 ${item.file} 缺少依赖 ${module}`)
    }
  }
  for (const item of migrations) required.add('migrations/' + item.file)
  await verifyToolchains(web)
  // Vite 两份索引已核对，交付只保留整包清单。
  await rm(join(web, '.vite'), { recursive: true })
  const files = {}
  for (const file of await collectFiles()) {
    const data = await readFile(join(next, file))
    files[file] = { bytes: data.length, sha256: createHash('sha256').update(data).digest('hex') }
  }
  for (const file of required) {
    if (!files[file]?.bytes) throw new Error(`缺少有效的交付文件 ${file}`)
  }
  for (const { file, checksum } of migrations) {
    if (files['migrations/' + file].sha256 !== checksum) throw new Error(`迁移摘要不一致 ${file}`)
  }
  const manifest = { version: pkg.version, revision: sourceRevision(), entries, files }
  await writeFile(join(next, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
  return manifest
}

const manifest = await assemble()
const replacing = existsSync(output)
if (replacing) await rename(output, previous)
try {
  await rename(next, output)
} catch (error) {
  if (replacing) await rename(previous, output)
  throw error
}
await rm(scratch, { recursive: true })
console.log(`发布目录 ${output} · ${manifest.version} · ${manifest.revision} · ${Object.keys(manifest.files).length} 个文件`)
