import { locateBoardieSite, type BoardieFaultSite, type BoardieUnit } from '@edu/runtimes'

/**
 * 将 Boardie 编译产物里的块路径还原为官方故障位置。
 * 按块路径找到源码映射区间，以对应的字偏移和块编号调用官方解码器，
 * 使诊断定位使用与虚拟机一致的映射规则。
 */
export function resolveBoardieSite(
  unit: BoardieUnit | null,
  blockPath: string,
): BoardieFaultSite | null {
  if (unit === null) return null
  for (const chunk of unit.chunks) {
    if (chunk.id < 0 || chunk.id > 0xff) continue
    for (const range of chunk.sourceMap) {
      if (range.count <= 0 || range.blockPath !== blockPath) continue
      if (range.start < 0 || range.start > 0xffff - 5) continue
      const location = ((((range.start + 5) & 0xffff) << 8) | chunk.id) >>> 0
      const site = locateBoardieSite(unit, location)
      if (site !== null && site.blockPath === blockPath) return site
    }
  }
  return null
}
