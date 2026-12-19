# WebAssembly 工具链准备与校验

本目录交付 Web 端三种语言运行时的受控资源准备脚本和构建产物校验脚本。脚本使用 Node 24 ESM，只依赖 Node 内置模块；工作区安装与锁文件由根集成维护。

## 入口

| 入口 | 用途 |
| --- | --- |
| `node tools/wasm/prepare.mjs` | 在 Vite dev/build 之前运行，准备 Arduino 与 MicroPython 工具链并校验 Boardie 源资源。可在任意 cwd 执行，目标路径由脚本位置解析。 |
| `node tools/wasm/prepare.mjs --verify-only` | 不写文件，校验目标目录中已部署的 Arduino、MicroPython 文件和 Boardie 源资源。 |
| `node tools/wasm/prepare.mjs --public-root <目录>` | 临时验证时覆盖 `apps/web/public` 根目录，输出到 `tmp/` 等指定目录。 |
| `import { verifyToolchains } from './tools/wasm/verify.mjs'` | 校验 Vite 已打包的 `webRoot` 目录；任一项缺失或摘要不符时抛出错误。 |
| `node tools/wasm/verify.mjs <webRoot>` | 上述校验函数的命令行入口，用于独立验证。 |

`prepare.mjs` 的正常模式按以下顺序执行：

1. 以绝对路径调用 `packages/runtimes/arduino/scripts/prepare-toolchain.mjs <publicRoot>/toolchain/arduino`，复用其中的版本检查、SHA-256 校验、文件部署和 `asset-receipts.json` 生成；`--verify-only` 时向该脚本追加 `--verify-only`。
2. 检查已安装的 `@micropython/micropython-webassembly-browser@1.30.0-preview.323`，校验 `packages/runtimes/node_modules/@micropython/micropython-webassembly-browser/settrace/micropython.wasm` 的大小和 SHA-256，复制到 `<publicRoot>/toolchain/micropython/micropython.wasm`，并写入 `toolchain/micropython/asset-receipts.json`。
3. 读取 `packages/runtimes/boardie/assets/manifest.json`，校验 `packages/runtimes/boardie/assets` 下的三个原始文件与清单的大小、SHA-256 一致。Boardie 文件不复制到 public；Vite 处理 `vm.ts` 与 `compile.ts` 中的 `new URL('./assets/...', import.meta.url)` 时按内容哈希重命名并输出到构建产物。

`verifyToolchains(webRoot)` 检查 Vite 打包输出：

- `<webRoot>/toolchain/arduino`：通过 `packages/runtimes/arduino/scripts/prepare-toolchain.mjs <目录> --verify-only` 校验五个工具链文件。
- `<webRoot>/toolchain/micropython/micropython.wasm`：按固定大小与 SHA-256 校验。
- `<webRoot>` 下（跳过根级 `toolchain/` 公共目录）按文件大小和内容 SHA-256 查找 Vite 重命名的 `boardie-runtime.mjs`、`boardie-runtime.wasm`、`boardie-compiler.js`，三者必须全部存在；期望摘要取自 `packages/runtimes/boardie/assets/manifest.json`，并同时核对源目录原始文件与清单一致。

函数返回 `{ webRoot, arduino, micropython, boardie }`，其中包含匹配到的构建产物相对路径；失败时汇总全部缺失或损坏项后抛出 `Error`。

## 工具链来源、版本与许可

### Arduino C++ 工具链

- 来源包：`@live-codes/clang-wasm@0.3.0`（`packages/runtimes/package.json` 已声明）。
- 编译器版本：Clang 22.1.8 + wasm-ld + memfs + wasi sysroot，LLVM revision `ca7933e47d3a3451d81e72ac174dcb5aa28b59d1`。
- 输出位置：`<publicRoot>/toolchain/arduino/`，浏览器以 `/toolchain/arduino/` 加载；五个受控文件合计 29,000,772 字节，并由 `asset-receipts.json` 记录摘要。
- 许可：包内代码 MIT；随包运行时资产为 Apache-2.0 WITH LLVM-exception，并包含 stb（Unlicense/MIT）、wasi-libc 的多重许可（Apache-2.0、MIT、BSD-2-Clause、BSD-3-Clause、CC0-1.0）。完整逐文件清单见已安装包的 `THIRD-PARTY-NOTICES.md` 与 `LICENSE`。

### MicroPython 工具链

- 来源包：`@micropython/micropython-webassembly-browser@1.30.0-preview.323`（`packages/runtimes/package.json` 已声明）。
- 源文件：`settrace/micropython.wasm`（带 `sys.settrace` 支持的官方浏览器 WASM 构建）。
- 固定摘要：471,182 字节，SHA-256 `e1daf795d2242ad0fe20063a19cb1af0081e890a6200c01641ba7e855bbc3ba3`。
- 输出位置：`<publicRoot>/toolchain/micropython/micropython.wasm`，浏览器通过 `/toolchain/micropython/micropython.wasm` 加载。
- 许可：MIT；上游仓库 `https://github.com/micropython/micropython.git`。

### Boardie 工具链

- 源文件为 `boardie-runtime.mjs`、`boardie-runtime.wasm` 和 `boardie-compiler.js`。三份文件的实际大小与 SHA-256 由[运行时清单](../../packages/runtimes/boardie/assets/manifest.json)统一维护。
- 上游：`https://codeberg.org/MicroBlocks/smallvm.git` commit `bd95cde90aea6130565ceb5baf7db1a4331e694d`；Emscripten 4.0.15；内存 16 MiB；构建脚本 `packages/runtimes/boardie/scripts/build-boardie.mjs`，补丁 `packages/runtimes/boardie/native/patches/boardie-worker.patch`。完整元数据以 `packages/runtimes/boardie/assets/manifest.json` 为准。
- 许可：上游 MicroBlocks 引擎文件按文件头分别采用 MPL-2.0、MIT、AGPL-3.0（`boardie-compiler.js` 文件头注明 `MPL-2.0/MIT/AGPL-3.0`；`morphic.js`、`mb-*` 各自文件头载明许可与版权）；Worker 适配代码、构建脚本与生成入口位于仓库 `packages/runtimes/boardie/`。
- 输出方式：不复制到 `public/`；构建时由 Vite 根据 `new URL` 输出为 `assets/boardie-runtime-<hash>.mjs`、`assets/boardie-runtime-<hash>.wasm`、`assets/boardie-compiler-<hash>.js`，校验以内容 SHA-256 为准。

## 复现方式

前置条件：Node 24；根工作区已由根集成执行 `pnpm install` 安装依赖（`@live-codes/clang-wasm@0.3.0`、`@micropython/micropython-webassembly-browser@1.30.0-preview.323` 已在 `packages/runtimes/package.json` 声明）。

```bash
# 部署到默认目标 apps/web/public（任意 cwd）
node tools/wasm/prepare.mjs

# 校验默认目标
node tools/wasm/prepare.mjs --verify-only

# 在 tmp/ 中做无副作用验证
node tools/wasm/prepare.mjs --public-root tmp/toolchain-check/public
node tools/wasm/prepare.mjs --verify-only --public-root tmp/toolchain-check/public

# 校验 Vite 打包输出
node tools/wasm/verify.mjs apps/web/dist
```

Boardie 源资源由其构建脚本复现，需要 git、Node 24 与 Emscripten 4.0.15：

```bash
node packages/runtimes/boardie/scripts/build-boardie.mjs [--emsdk <emsdk目录>] [--upstream-dir <目录>]
```

`prepare.mjs` 与 `verify.mjs` 对 Boardie 只做源清单和内容摘要校验，源文件更新后应同步更新 `manifest.json`。

## 与 Web 构建的集成

- Web 的 dev/build 入口在启动 Vite 前运行 `node tools/wasm/prepare.mjs`。例如由主控在 `apps/web/package.json` 配置 `predev`、`prebuild`，或在 Vite 配置/构建脚本中以仓库根解析脚本绝对路径后执行；脚本本身不依赖 cwd。
- 汇总构建阶段在 Vite 输出目录上调用 `await verifyToolchains(webRoot)`（`webRoot` 例如 `apps/web/dist` 或暂存后的 `dist/web`）；校验失败会抛错并使构建失败。
- Boardie 三份文件由 Vite 的 `new URL(..., import.meta.url)` 处理，不需要也不应在 `public/` 放置副本。
- 本目录脚本不需要新增 npm 依赖；`tsx` 是根 devDependency，运行时依赖版本已在 `packages/runtimes/package.json` 与根锁中维护。
