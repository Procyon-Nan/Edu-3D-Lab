import {
  assetById,
  assetManifest,
  assetRef,
  assetSources,
  assets,
  behaviors,
  courseEdition,
  courseEditions,
  definitionById,
  definitions,
  displayConfigRef,
  electricals,
  libraries,
  materialRef,
  materials,
  mechanicals,
  sceneRef,
  scenes,
  visualModels,
} from '../../assets/src/index.ts'
import {
  parseAssetEntry,
  parseCourseEdition,
  parseDesign,
  parseDeviceDefinition,
  validateAssembly,
  type AssetRef,
} from '../../packages/contracts/src/index.ts'

function refKey(ref: AssetRef): string {
  return `${ref.assetId}@${ref.version}`
}

function toMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function verifyManifestCoverage(
  entries: Map<string, (typeof assetManifest)[number]>,
  failures: string[],
): void {
  const expected = new Map<string, string>()

  function add(ref: AssetRef, kind: string, label: string): void {
    const key = refKey(ref)
    const existingKind = expected.get(key)
    if (existingKind !== undefined && existingKind !== kind) {
      failures.push(`资源来源 ${label} 与已登记类别冲突：${key}`)
    }
    expected.set(key, kind)
    const entry = entries.get(key)
    if (entry === undefined) {
      failures.push(`清单缺少 ${label} 资源 ${key}`)
    } else if (entry.kind !== kind) {
      failures.push(`清单资源 ${key} 的类别为 ${entry.kind}，预期 ${kind}`)
    }
  }

  for (const material of materials) {
    add(materialRef(material.id), 'visual', `材质 ${material.id}`)
  }
  add(displayConfigRef(), 'visual', '显示配置 display-config')
  for (const [assetId, visual] of Object.entries(visualModels)) {
    add(assetRef(visual.assetId), 'visual', `外观 ${assetId}`)
  }
  for (const library of libraries) {
    add(assetRef(library.assetId), 'library', `库 ${library.assetId}`)
  }
  for (const behavior of behaviors) {
    add(assetRef(behavior.assetId), 'behavior', `行为模型 ${behavior.assetId}`)
  }
  for (const electrical of electricals) {
    add(assetRef(electrical.assetId), 'electrical', `电气模型 ${electrical.assetId}`)
  }
  for (const mechanical of mechanicals) {
    add(assetRef(mechanical.assetId), 'mechanical', `机械模型 ${mechanical.assetId}`)
  }
  for (const definition of definitions) {
    add(definition.ref, 'device', `设备 ${definition.ref.assetId}`)
  }
  for (const sceneKey of Object.keys(scenes)) {
    add(sceneRef(sceneKey), 'content', `场景 ${sceneKey}`)
  }
  for (const edition of courseEditions) {
    add(
      assetRef(edition.courseId, edition.version),
      'content',
      `课程 ${edition.courseId}@${edition.version}`,
    )
  }

  for (const [key, entry] of entries) {
    if (!expected.has(key)) {
      failures.push(`清单包含未登记的额外资源：${key}（${entry.kind}）`)
    }
  }
}

function verifyManifest(
  failures: string[],
): Map<string, (typeof assetManifest)[number]> {
  const entries = new Map<string, (typeof assetManifest)[number]>()

  if (assets.length !== assetManifest.length) {
    failures.push(
      `公开资源清单 assets 数量 ${assets.length} 与 assetManifest 数量 ${assetManifest.length} 不一致`,
    )
  }

  const count = Math.max(assets.length, assetManifest.length)
  for (let index = 0; index < count; index += 1) {
    const manifest = assetManifest[index]
    const asset = assets[index]
    if (manifest === undefined || asset === undefined) {
      continue
    }
    const key = refKey(manifest.ref)

    try {
      parseAssetEntry(asset)
    } catch (error) {
      failures.push(`清单资源 ${key} 不满足 AssetEntry 契约：${toMessage(error)}`)
    }

    if (
      manifest.ref.assetId !== asset.ref.assetId ||
      manifest.ref.version !== asset.ref.version ||
      manifest.kind !== asset.kind ||
      manifest.digest !== asset.digest ||
      JSON.stringify(manifest.dependencies) !== JSON.stringify(asset.dependencies)
    ) {
      failures.push(`清单资源 ${key} 在 assets 与 assetManifest 中不一致`)
    }

    if (entries.has(key)) {
      failures.push(`清单资源引用重复：${key}`)
    } else {
      entries.set(key, manifest)
    }

    const byId = assetById[manifest.ref.assetId]
    if (
      byId === undefined ||
      byId.ref.version !== manifest.ref.version ||
      byId.digest !== manifest.digest
    ) {
      failures.push(`assetById 缺少或未指向清单资源：${manifest.ref.assetId}`)
    }
    if (assetSources[manifest.ref.assetId] !== manifest.source) {
      failures.push(`assetSources 缺少或未指向清单资源：${manifest.ref.assetId}`)
    }
    if (typeof manifest.source !== 'string' || manifest.source.trim().length === 0) {
      failures.push(`清单资源 ${key} 缺少来源标识 source`)
    }
  }

  const ids = new Map<string, string>()
  for (const [key, entry] of entries) {
    const existing = ids.get(entry.ref.assetId)
    if (existing !== undefined) {
      failures.push(`清单资源 assetId 重复：${entry.ref.assetId}（${existing} 与 ${key}）`)
    } else {
      ids.set(entry.ref.assetId, key)
    }
  }

  for (const [key, entry] of entries) {
    for (const dependency of entry.dependencies) {
      const dependencyKey = refKey(dependency)
      if (!entries.has(dependencyKey)) {
        failures.push(`清单资源 ${key} 缺少依赖 ${dependencyKey}`)
      }
    }
  }

  const visiting = new Set<string>()
  const visited = new Set<string>()
  const stack: string[] = []

  function visit(key: string): void {
    if (visited.has(key)) {
      return
    }
    if (visiting.has(key)) {
      const start = stack.indexOf(key)
      failures.push(`清单依赖存在环：${[...stack.slice(start), key].join(' -> ')}`)
      return
    }
    visiting.add(key)
    stack.push(key)
    const entry = entries.get(key)
    if (entry !== undefined) {
      for (const dependency of entry.dependencies) {
        const dependencyKey = refKey(dependency)
        if (entries.has(dependencyKey)) {
          visit(dependencyKey)
        }
      }
    }
    stack.pop()
    visiting.delete(key)
    visited.add(key)
  }

  for (const key of entries.keys()) {
    visit(key)
  }

  verifyManifestCoverage(entries, failures)
  return entries
}

function verifyDefinitions(failures: string[]): void {
  const seen = new Set<string>()

  for (const definition of definitions) {
    const key = refKey(definition.ref)
    try {
      parseDeviceDefinition(definition)
    } catch (error) {
      failures.push(`设备定义 ${key} 不满足契约：${toMessage(error)}`)
    }
    if (seen.has(key)) {
      failures.push(`设备定义重复：${key}`)
    }
    seen.add(key)
    const indexed = definitionById[definition.ref.assetId]
    if (indexed === undefined || indexed.ref.version !== definition.ref.version) {
      failures.push(`definitionById 缺少或未指向设备定义：${definition.ref.assetId}`)
    }
  }

  for (const definition of definitions) {
    for (const part of definition.parts) {
      const target = definitionById[part.definition.assetId]
      if (target === undefined) {
        failures.push(
          `设备 ${definition.ref.assetId} 的部件 ${part.key} 引用了不存在的定义 ${refKey(part.definition)}`,
        )
      } else if (target.ref.version !== part.definition.version) {
        failures.push(
          `设备 ${definition.ref.assetId} 的部件 ${part.key} 引用了版本 ${part.definition.version}，定义版本为 ${target.ref.version}`,
        )
      }
    }
  }

  const visiting = new Set<string>()
  const visited = new Set<string>()
  const stack: string[] = []

  function visit(assetId: string): void {
    if (visited.has(assetId)) {
      return
    }
    if (visiting.has(assetId)) {
      const start = stack.indexOf(assetId)
      failures.push(`设备部件存在循环引用：${[...stack.slice(start), assetId].join(' -> ')}`)
      return
    }
    const definition = definitionById[assetId]
    if (definition === undefined) {
      return
    }
    visiting.add(assetId)
    stack.push(assetId)
    for (const part of definition.parts) {
      visit(part.definition.assetId)
    }
    stack.pop()
    visiting.delete(assetId)
    visited.add(assetId)
  }

  for (const definition of definitions) {
    visit(definition.ref.assetId)
  }
}

function verifyScenes(
  failures: string[],
  manifestEntries: Map<string, (typeof assetManifest)[number]>,
): void {
  for (const [sceneKey, scene] of Object.entries(scenes)) {
    try {
      const design = parseDesign(scene)
      validateAssembly(design, definitions)
      for (const ref of design.assets) {
        const key = refKey(ref)
        if (!manifestEntries.has(key)) {
          failures.push(`场景 ${sceneKey} 引用的资源不在清单中：${key}`)
        }
      }
    } catch (error) {
      failures.push(`场景 ${sceneKey} 校验失败：${toMessage(error)}`)
    }
  }
}

function verifyCourses(
  failures: string[],
  manifestEntries: Map<string, (typeof assetManifest)[number]>,
): void {
  if (!courseEditions.includes(courseEdition)) {
    failures.push('courseEditions 缺少导出的 courseEdition')
  }

  for (const edition of courseEditions) {
    const editionKey = `${edition.courseId}@${edition.version}`
    try {
      const parsed = parseCourseEdition(edition)
      const manifestEntry = manifestEntries.get(
        refKey(assetRef(parsed.courseId, parsed.version)),
      )
      if (manifestEntry === undefined) {
        failures.push(`课程 ${editionKey} 未出现在资源清单中`)
      }
      const manifestDependencies = new Set(
        (manifestEntry?.dependencies ?? []).map((ref) => refKey(ref)),
      )

      for (const chapter of parsed.chapters) {
        validateAssembly(chapter.design, definitions)
        const deviceIds = new Set(chapter.design.devices.map((device) => device.id))
        for (const ref of chapter.design.assets) {
          const key = refKey(ref)
          if (!manifestEntries.has(key)) {
            failures.push(`课程 ${editionKey} 章节 ${chapter.id} 引用的资源不在清单中：${key}`)
          }
          if (manifestEntry !== undefined && !manifestDependencies.has(key)) {
            failures.push(`课程 ${editionKey} 的清单依赖缺少章节资源：${key}`)
          }
        }
        for (const step of chapter.steps) {
          if (step.target !== undefined && !deviceIds.has(step.target.deviceId)) {
            failures.push(
              `课程 ${editionKey} 章节 ${chapter.id} 步骤 ${step.id} 引用了不存在的设备：${step.target.deviceId}`,
            )
          }
          for (const offset of step.offsets ?? []) {
            if (!deviceIds.has(offset.deviceId)) {
              failures.push(
                `课程 ${editionKey} 章节 ${chapter.id} 步骤 ${step.id} 的偏移引用了不存在的设备：${offset.deviceId}`,
              )
            }
          }
        }
      }
    } catch (error) {
      failures.push(`课程 ${editionKey} 校验失败：${toMessage(error)}`)
    }
  }
}

function main(): void {
  const failures: string[] = []
  const manifestEntries = verifyManifest(failures)
  verifyDefinitions(failures)
  verifyScenes(failures, manifestEntries)
  verifyCourses(failures, manifestEntries)

  if (failures.length > 0) {
    console.error(`资产校验失败（${failures.length} 项）：`)
    for (const failure of failures) {
      console.error(`- ${failure}`)
    }
    process.exitCode = 1
    return
  }

  const courseList = courseEditions
    .map((edition) => `${edition.courseId}@${edition.version}`)
    .join('、')
  console.log(
    `资产校验通过：${definitions.length} 个设备定义，${Object.keys(scenes).length} 个场景，${courseEditions.length} 个官方课程（${courseList}），${assetManifest.length} 个清单资源。`,
  )
}

main()
