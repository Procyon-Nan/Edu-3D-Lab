#!/usr/bin/env node
// Reproducible build for the offline MicroBlocks editor bundle.
//
// Usage:
//   node products/microblocks-lab/vendor/microblocks-editor/build-editor.mjs
//   node .../build-editor.mjs --source <path-to-smallvm-checkout>
//
// The source checkout must be at the pinned upstream commit. The output is a
// single self-contained editor.html plus manifest.json and upstream licenses.

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const PINNED_COMMIT = 'bd95cde90aea6130565ceb5baf7db1a4331e694d'
const here = path.dirname(fileURLToPath(import.meta.url))
const productRoot = path.resolve(here, '../..')
const repoRoot = path.resolve(productRoot, '../..')

function parseArgs(argv) {
  let sourceDir = path.join(repoRoot, 'tmp/smallvm')
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--source') {
      const value = argv[i + 1]
      if (!value) throw new Error('--source 需要一个目录')
      sourceDir = path.resolve(value)
      i += 1
    } else {
      throw new Error(`未知参数：${argv[i]}`)
    }
  }
  return { sourceDir }
}

function verifyCommit(sourceDir) {
  if (!existsSync(path.join(sourceDir, '.git'))) {
    throw new Error(`上游源码缺少 .git，无法核对提交：${sourceDir}`)
  }
  const head = execFileSync('git', ['-C', sourceDir, 'rev-parse', 'HEAD'], {
    encoding: 'utf8',
  }).trim()
  if (head !== PINNED_COMMIT) {
    throw new Error(`上游 MicroBlocks 提交不匹配：期望 ${PINNED_COMMIT}，实际 ${head}`)
  }
  return head
}

async function pathExists(filePath) {
  try {
    await stat(filePath)
    return true
  } catch {
    return false
  }
}

function mimeForImage(fileName) {
  const ext = path.extname(fileName).toLowerCase()
  if (ext === '.svg') return 'image/svg+xml'
  if (ext === '.png') return 'image/png'
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg'
  if (ext === '.gif') return 'image/gif'
  if (ext === '.ico') return 'image/x-icon'
  return 'application/octet-stream'
}

async function dataUriFor(filePath) {
  const bytes = await readFile(filePath)
  const mime = mimeForImage(filePath)
  return `data:${mime};base64,${bytes.toString('base64')}`
}

function escapeInlineScript(source) {
  return source
    .replace(/<\/script/gi, '<\\/script')
    .replace(/<!--/g, '\\x3c!--')
}

function escapeJsonForScript(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
}

function sortedObject(entries) {
  const result = {}
  for (const [key, value] of [...entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    result[key] = value
  }
  return result
}

async function inlineCss(appDir, hrefs) {
  const chunks = []
  for (const href of hrefs) {
    if (/^(?:https?:)?\/\//i.test(href)) {
      throw new Error(`上游样式引用了外部资源：${href}`)
    }
    const cssPath = path.join(appDir, href)
    let css = await readFile(cssPath, 'utf8')
    const replacements = []
    const urlPattern = /url\(\s*(['"]?)([^'")]+)\1\s*\)/g
    let match
    while ((match = urlPattern.exec(css)) !== null) {
      const rawUrl = match[2].trim()
      if (/^(?:data:|blob:|#)/i.test(rawUrl)) continue
      if (/^(?:https?:)?\/\//i.test(rawUrl)) {
        throw new Error(`上游样式 ${href} 包含外部 url()：${rawUrl}`)
      }
      const assetPath = path.resolve(path.dirname(cssPath), rawUrl)
      if (!(await pathExists(assetPath))) {
        throw new Error(`样式 ${href} 引用的资源不存在：${rawUrl}`)
      }
      const uri = await dataUriFor(assetPath)
      replacements.push({ from: match[0], to: `url("${uri}")` })
    }
    for (const replacement of replacements) {
      css = css.split(replacement.from).join(replacement.to)
    }
    chunks.push(`/* ${href} */\n${css}`)
  }
  return chunks.join('\n\n').replace(/<\/style/gi, '<\\/style')
}

async function collectAssets(sourceDir) {
  const appDir = path.join(sourceDir, 'app')
  const assets = new Map()

  const appFiles = (await readFile(path.join(appDir, 'files.txt'), 'utf8'))
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith('Libraries/') || line.startsWith('Examples/'))

  const missing = []
  const presentLines = []
  for (const line of appFiles) {
    const filePath = path.join(sourceDir, line)
    if (!(await pathExists(filePath))) {
      missing.push(line)
      continue
    }
    presentLines.push(line)
    assets.set(line, await readFile(filePath, 'utf8'))
  }
  if (missing.length > 0) {
    throw new Error(`files.txt 中列出的文件不存在：${missing.slice(0, 5).join(', ')}`)
  }
  assets.set('files.txt', presentLines.join('\n'))
  assets.set('versions', await readFile(path.join(appDir, 'versions'), 'utf8'))

  const translationsDir = path.join(sourceDir, 'translations')
  const translationNames = (await readdir(translationsDir)).sort()
  const poNames = translationNames.filter((name) => name.endsWith('.po'))
  const availableLocales = new Set(poNames.map((name) => name.slice(0, -3)))
  for (const name of poNames) {
    assets.set(`translations/${name}`, await readFile(path.join(translationsDir, name), 'utf8'))
  }
  if (translationNames.includes('locales.json')) {
    const rawLocales = JSON.parse(await readFile(path.join(translationsDir, 'locales.json'), 'utf8'))
    const filtered = Array.isArray(rawLocales)
      ? rawLocales.filter((entry) => Array.isArray(entry) && availableLocales.has(entry[1]))
      : []
    assets.set('translations/locales.json', JSON.stringify(filtered))
  }

  const imgDir = path.join(appDir, 'img')
  const imgNames = (await readdir(imgDir)).sort()
  const images = new Map()
  for (const name of imgNames) {
    const filePath = path.join(imgDir, name)
    const info = await stat(filePath)
    if (!info.isFile()) continue
    assets.set(`img/${name}`, await readFile(filePath, 'utf8'))
    images.set(`img/${name}`, await dataUriFor(filePath))
  }

  return { assets, images, appFiles: presentLines }
}

async function build() {
  const { sourceDir } = parseArgs(process.argv.slice(2))
  const commit = verifyCommit(sourceDir)
  const appDir = path.join(sourceDir, 'app')
  const htmlSource = await readFile(path.join(appDir, 'microblocks.html'), 'utf8')

  const { assets, images, appFiles } = await collectAssets(sourceDir)

  // Body markup between <body> and the "Snap Blocks" script block.
  const bodyMatch = htmlSource.match(/<body[^>]*>([\s\S]*?)<!--\s*Snap Blocks\s*-->/i)
  if (!bodyMatch) throw new Error('未在 microblocks.html 中找到 IDE 页面骨架')
  let bodyMarkup = bodyMatch[1]
  bodyMarkup = bodyMarkup.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
  bodyMarkup = bodyMarkup.replace(/<a\b([^>]*?)\shref="https?:\/\/[^"]*"([^>]*)>/gi, '<a$1$2>')
  bodyMarkup = bodyMarkup.replace(/\starget="_blank"/gi, '')
  const staticImagePattern = /src="(img\/[^"]+)"/g
  const staticReplacements = []
  let staticMatch
  while ((staticMatch = staticImagePattern.exec(bodyMarkup)) !== null) {
    const key = staticMatch[1]
    const uri = images.get(key)
    if (!uri) throw new Error(`页面引用的图片未打包：${key}`)
    staticReplacements.push({ from: staticMatch[0], to: `src="${uri}"` })
  }
  for (const replacement of staticReplacements) {
    bodyMarkup = bodyMarkup.split(replacement.from).join(replacement.to)
  }

  // Stylesheets in document order.
  const styleHrefs = []
  const linkPattern = /<link\b[^>]*>/gi
  let linkMatch
  while ((linkMatch = linkPattern.exec(htmlSource)) !== null) {
    const tag = linkMatch[0]
    if (!/\brel="stylesheet"/i.test(tag)) continue
    const hrefMatch = tag.match(/\bhref="([^"]+)"/i)
    if (hrefMatch) styleHrefs.push(hrefMatch[1])
  }
  const officialCss = await inlineCss(appDir, styleHrefs)
  const embedCss = await readFile(path.join(here, 'embed.css'), 'utf8')
  const css = `${officialCss}\n\n${embedCss.replace(/<\/style/gi, '<\\/style')}`

  // Scripts in document order, without comments, autosave or network loaders.
  // Deferred scripts run after the synchronous scripts, as in the upstream page.
  const withoutComments = htmlSource.replace(/<!--[\s\S]*?-->/g, '')
  const syncSrcs = []
  const deferredSrcs = []
  const scriptPattern = /<script\b([^>]*)\bsrc="([^"]+)"([^>]*)>\s*<\/script>/gi
  let scriptMatch
  while ((scriptMatch = scriptPattern.exec(withoutComments)) !== null) {
    const attributes = `${scriptMatch[1]} ${scriptMatch[3]}`
    const src = scriptMatch[2]
    if (src === 'engine/mb-autosave.js' || src === 'ui/devtools.js') continue
    if (/^(?:https?:)?\/\//i.test(src)) {
      throw new Error(`上游页面引用了外部脚本：${src}`)
    }
    if (/\bdefer\b/i.test(attributes)) deferredSrcs.push(src)
    else syncSrcs.push(src)
  }
  const scriptSrcs = [...syncSrcs, ...deferredSrcs]
  if (!scriptSrcs.includes('engine/mb-editor.js')) {
    throw new Error('未在 microblocks.html 中找到官方编辑器脚本')
  }

  const scriptChunks = []
  for (const src of scriptSrcs) {
    const scriptPath = path.join(appDir, src)
    if (!(await pathExists(scriptPath))) {
      throw new Error(`上游脚本不存在：${src}`)
    }
    const code = escapeInlineScript(await readFile(scriptPath, 'utf8'))
    scriptChunks.push(`<script data-upstream-src="${src}">\n${code}\n</script>`)
  }

  const prelude = escapeInlineScript(await readFile(path.join(here, 'prelude.js'), 'utf8'))
  const bridge = escapeInlineScript(await readFile(path.join(here, 'bridge.js'), 'utf8'))

  const csp = [
    "default-src 'none'",
    "script-src 'unsafe-inline'",
    "style-src 'unsafe-inline'",
    'img-src data: blob:',
    'font-src data:',
    'media-src data: blob:',
    "connect-src 'none'",
    "frame-src 'none'",
    "child-src 'none'",
    'worker-src blob:',
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ')

  const assetScript = [
    '<script>',
    `window.__MB_OFFLINE_ASSETS__ = ${escapeJsonForScript(sortedObject(assets))};`,
    `window.__MB_OFFLINE_IMAGES__ = ${escapeJsonForScript(sortedObject(images))};`,
    '</script>',
  ].join('\n')

  const editorHtml = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Type" content="text/html; charset=utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<title>MicroBlocks</title>
<style>
${css}
</style>
</head>
<body oncontextmenu="return false;">
${bodyMarkup.trim()}
${assetScript}
<script data-upstream-src="offline-prelude">
${prelude}
</script>
${scriptChunks.join('\n')}
<script data-upstream-src="offline-bridge">
${bridge}
</script>
</body>
</html>
`

  await mkdir(here, { recursive: true })
  const outputPath = path.join(here, 'editor.html')
  await writeFile(outputPath, editorHtml, 'utf8')

  const sha256 = createHash('sha256').update(editorHtml, 'utf8').digest('hex')
  const versions = assets.get('versions') || ''
  const ideLine = versions.split(/\r?\n/).find((line) => line.startsWith('IDE ')) || ''
  const manifest = {
    upstream: {
      repository: 'https://codeberg.org/MicroBlocks/smallvm',
      commit,
      ideVersion: ideLine.slice(4).trim(),
    },
    buildScript: 'vendor/microblocks-editor/build-editor.mjs',
    output: 'vendor/microblocks-editor/editor.html',
    sha256,
    bytes: Buffer.byteLength(editorHtml, 'utf8'),
    embedded: {
      scripts: scriptSrcs,
      excludedScripts: ['engine/mb-autosave.js'],
      translations: [...assets.keys()].filter((key) => key.startsWith('translations/')).length,
      builtInProjects: appFiles.filter((line) => line.endsWith('.ubp')).length,
      builtInLibraries: appFiles.filter((line) => line.endsWith('.ubl')).length,
      images: images.size,
    },
  }
  await writeFile(path.join(here, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')

  await writeFile(
    path.join(here, 'SOURCE.md'),
    `# MicroBlocks 编辑器离线包来源

- 上游仓库：https://codeberg.org/MicroBlocks/smallvm
- 固定提交：\`${commit}\`
- 上游 IDE 版本：\`${manifest.upstream.ideVersion}\`
- 构建脚本：\`vendor/microblocks-editor/build-editor.mjs\`
- 构建命令：\`node products/microblocks-lab/vendor/microblocks-editor/build-editor.mjs\`（默认读取仓库根目录 \`tmp/smallvm\`，可用 \`--source\` 指向同一提交的检出）
- 产物：\`editor.html\`（自包含离线页面，内联官方脚本、样式、翻译、示例、库与图片，不加载 \`engine/mb-autosave.js\`）

## 改动说明

- 官方页面骨架、脚本与样式内联到单个 HTML，并移除服务工作线程、自动保存与外部链接。
- 预置脚本把 \`localStorage\` 替换为 iframe 内存存储，将 \`fetch\` 限定在内嵌资源表，并以 CSP 禁止一切外部连接。
- 桥接脚本在独立 iframe 中启动官方编辑器，禁用串口、蓝牙、Boardie 面板与固件下载，仅通过宿主消息读写工程文本、定位积木和切换主题/只读状态。
- \`embed.css\` 只是窄面板布局覆盖（隐藏顶栏运行与连接控件、收窄分类栏），不修改官方引擎逻辑。

## 许可

上游编辑器源代码采用 Mozilla Public License 2.0（部分文件以 MIT 许可随 MicroBlocks 使用），原文件头的版权与许可声明均保留在 \`editor.html\` 内联脚本中。同目录附上游 \`LICENSE\` 与 \`Mozilla Public License, version 2.0.html\`。
`,
    'utf8',
  )

  const licenseFiles = [
    ['LICENSE', 'LICENSE'],
    ['Mozilla Public License, version 2.0.html', 'Mozilla Public License, version 2.0.html'],
  ]
  for (const [from, to] of licenseFiles) {
    const content = await readFile(path.join(sourceDir, from))
    await writeFile(path.join(here, to), content)
  }

  console.log(
    `Built ${path.relative(repoRoot, outputPath)} (${manifest.bytes} bytes, sha256 ${sha256.slice(0, 12)}…)`,
  )
  console.log(
    `Commit ${commit}; scripts ${scriptSrcs.length}; projects ${manifest.embedded.builtInProjects}; libraries ${manifest.embedded.builtInLibraries}; translations ${manifest.embedded.translations}; images ${manifest.embedded.images}`,
  )
}

build().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
