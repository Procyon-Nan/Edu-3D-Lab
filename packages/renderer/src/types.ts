import type {
  AssetRef,
  ChangeSet,
  ColliderSpec,
  Connection,
  CourseStep,
  DeviceDefinition,
  ExperimentDesign,
  Id,
  MountSpec,
  Pose,
  RunFrame,
  Target,
} from '@edu/contracts'

export type Dispose = () => void
export type ViewportBackend = 'webgpu' | 'webgl2'
export type DetailLevel = 'low' | 'medium' | 'high'
export type ViewDirection = 'iso' | 'top' | 'front' | 'side'

export type AssemblyPreview = {
  deviceId: Id
  pose: Pose
  connection: Extract<Connection, { kind: 'joint' }>
}

export type PickHit = Target & {
  local: Pose
  world: Pose
  mount?: MountSpec
}

export interface ScreenshotOptions {
  type?: 'image/png' | 'image/webp' | 'image/jpeg'
  quality?: number
  width?: number
  height?: number
}

export interface ViewportOptions {
  forceWebGL?: boolean
  detail?: DetailLevel
  shadows?: boolean
  maxPixelRatio?: number
  background?: string
  fov?: number
  resolveVisual?: (ref: AssetRef, definition: DeviceDefinition) => string | Promise<string> | undefined
  glbUrls?: Record<string, string>
  showTooltip?: boolean
  onSelectionChange?: (target: Target | null) => void
  onHover?: (hit: PickHit | null) => void
  onReady?: (backend: ViewportBackend) => void
}

export interface Viewport {
  loadScene(design: ExperimentDesign, definitions: DeviceDefinition[]): Promise<void>
  applyChanges(changes: ChangeSet, design: ExperimentDesign): void
  present(frame: RunFrame): void
  pick(point: { x: number, y: number }, mode?: 'snap' | 'free'): PickHit | null
  previewColliders(deviceId: Id, colliders: readonly ColliderSpec[]): void
  previewAssembly(preview: AssemblyPreview | null): void
  highlight(target: Target | null): void
  select(target: Target | null): void
  getSelection(): Target | null
  getViewPose(): Pose
  setViewPose(pose: Pose): void
  setVisible(target: Target, visible: boolean): void
  setCameraMode(mode: 'orbit' | 'pan'): void
  resetView(direction?: ViewDirection): void
  setViewPreset(preset: 'top' | 'front' | 'side' | 'reset'): void
  zoom(factor: number): void
  presentStep(step: CourseStep): Dispose
  clearRun(): void
  setDetail(detail: DetailLevel): void
  screenshot(options?: ScreenshotOptions): Promise<Blob>
  screenshotDataUrl(options?: ScreenshotOptions): Promise<string>
  getBackend(): ViewportBackend | null
  ready(): Promise<ViewportBackend>
  dispose(): void
}

export function cloneTargetValue(target: Target): Target {
  if (target.portId === undefined) {
    return { deviceId: target.deviceId, partPath: [...target.partPath] }
  }
  return { deviceId: target.deviceId, partPath: [...target.partPath], portId: target.portId }
}
