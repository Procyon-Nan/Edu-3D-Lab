import { build } from 'esbuild'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { tsImport } from 'tsx/esm/api'

const pkg = JSON.parse(await readFile('package.json', 'utf8'))
const migrations = pkg.name === '@edu/server'
const entry = migrations ? 'migrations/run.ts' : 'src/main.ts'
const output = resolve('dist')
await rm(output, { recursive: true, force: true })
await mkdir(output)
await build({
  entryPoints: [entry],
  platform: 'node',
  target: 'node24',
  bundle: true,
  format: 'esm',
  outdir: output,
  keepNames: true,
  // 仅 Node 的可选原生驱动和未使用的 Nest 传输模块留在包外。
  external: [
    'pg-native', '@nestjs/microservices', '@nestjs/websockets',
    'class-transformer', 'class-validator'
  ],
  banner: {
    js: `import { createRequire as __createRequire } from 'node:module';
const require = __createRequire(import.meta.url);
const __dirname = import.meta.dirname, __filename = import.meta.filename;`
  },
  legalComments: 'linked'
})
await writeFile(resolve(output, 'package.json'), JSON.stringify({
  name: pkg.name, private: true, version: pkg.version, type: 'module'
}, null, 2) + '\n')
if (migrations) {
  const runner = pathToFileURL(resolve('migrations/src/runner.ts')).href
  const { writeMigrationBundle } = await tsImport(runner, import.meta.url)
  await writeMigrationBundle({ serverRoot: process.cwd(), outDir: output })
}
console.log(`${pkg.name} 已构建至 ${output}`)
