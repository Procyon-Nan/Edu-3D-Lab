# 官方资产校验

本目录交付官方资产与课程清单校验入口。脚本不读取磁盘路径，直接导入工作区源码的公开入口和真实契约校验函数。

## 入口

```bash
node --import tsx tools/assets/verify.ts
```

- 源码依赖：`../../assets/src/index.ts`（`@edu/assets` 公开入口）与 `../../packages/contracts/src/index.ts`（`@edu/contracts` 校验函数）。
- 当前工作区没有 `tools/package.json`，脚本通过文件相对路径导入，执行时以仓库根目录或脚本绝对路径为准。
- 依赖：仅使用根 `devDependencies` 中已有的 `tsx` 与 Node 内置能力；不新增 npm 依赖，不修改锁文件。

## 校验内容

1. **清单资源完整**：对公开 `assets` 逐项调用 `parseAssetEntry`；核对 `assets`、`assetManifest`、`assetById`、`assetSources` 的 ref、kind、digest、dependencies、来源标识一致；拒绝重复 ref/assetId；核对每条依赖在清单中存在；对依赖图做环检测；核对设备、材质、显示配置、外观、库、行为/电气/机械模型、场景与官方课程全部出现在清单中且没有未登记项。
2. **设备定义**：对每个定义调用 `parseDeviceDefinition`；核对 `definitionById`；核对部件引用的设备定义与版本存在；检测部件引用循环。
3. **官方场景**：对每个场景调用 `parseDesign` 与 `validateAssembly(design, definitions)`；核对场景资源引用全部在清单中。
4. **官方课程**：对 `courseEditions` 每份课程调用 `parseCourseEdition`；核对每章 `validateAssembly`；核对章节资源在清单与课程清单依赖中；核对步骤 `target` 与 `offsets` 引用的设备存在于对应章节设计；核对 `courseEdition` 包含于 `courseEditions`。当前官方课程为 `course-line-follower@1.0.0`、`course-esp32-pwm@1.0.0`、`course-sorting@1.0.0`、`course-robot-arm-structure@1.0.0`。

失败时列出全部问题并以非零退出码结束；成功时输出设备定义、场景、官方课程与清单资源数量。

## 来源与许可

- `assets/` 下的设备定义、外观、材质、模型、场景与课程为本仓库源文件，许可与仓库一致。
- 校验逻辑复用 `packages/contracts` 的公开校验函数，不复制或替代契约类型。

## 复现与集成

```bash
# 仓库根目录执行校验
node --import tsx tools/assets/verify.ts

# 临时验证产物放在 tmp/，校验本身不写入任何文件
```

主控可在 Web 构建前或工作区构建任务中调用上述命令；校验通过后再执行 Vite 构建与 `verifyToolchains(webRoot)` 汇总校验。
