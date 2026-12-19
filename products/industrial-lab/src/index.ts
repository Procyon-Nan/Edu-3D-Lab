export { product } from './product'

export {
  COLOR_SENSOR_GAINS,
  DEFAULT_CONVEYOR_SPEED_FRACTION,
  DEFAULT_FEED_INTERVAL_S,
  DEFAULT_SENSOR_GAIN,
  DEFAULT_SENSOR_INTEGRATION_MS,
  INDUSTRIAL_PROCESS_KEY,
  INDUSTRIAL_PROCESS_VERSION,
  cloneJointTargets,
  cloneProcessConfig,
  defaultJointTargets,
  deriveJointLimits,
  deriveProcessConfig,
  missingArmLimitKeys,
  parseProcessConfig,
  parseStoredProcessConfig,
  serializeProcessConfig,
  validateProcessConfig,
} from './process/config'
export type {
  IndustrialProcessConfig,
  JointLimits,
  JointTargets,
  JointTargetKind,
  ProcessBinAssignment,
  ProcessValidation,
  ValidationIssue,
} from './process/config'

export { buildProcessCommands } from './process/commands'

export { resolveProcessPlan } from './process/plan'
export type {
  ResolvedArm,
  ResolvedBin,
  ResolvedConveyor,
  ResolvedMaterial,
  ResolvedProcessPlan,
  ResolvedSensor,
} from './process/plan'

export {
  INDUSTRIAL_STATISTIC_CHANNELS,
  IndustrialMonitorTracker,
  MATERIAL_STAGE_LABELS,
  emptyMonitorSnapshot,
  formatMonitorTime,
  statisticReadings,
} from './monitor/engine'
export type {
  IndustrialStatisticKey,
  IndustrialStatisticReading,
  MaterialMonitorState,
  MaterialStage,
  MonitorCounts,
  MonitorEvent,
  MonitorEventKind,
  MonitorSnapshot,
  MonitorSnapshotSource,
} from './monitor/engine'

export { createIndustrialController } from './shared/controller'
export type {
  IndustrialController,
  MonitorViewSnapshot,
} from './shared/controller'

export {
  beltFeedPose,
  definitionKey,
  findParentConnection,
  jointLimitsFromUiUnits,
  jointLimitsInUiUnits,
  listCatalogForHost,
  listCompatibleChildPorts,
  listJointConnections,
  listMountOptions,
  planAlignExisting,
  planJointEdit,
  planManualJoint,
  planMountNew,
  planeOffsetRange,
  preferredChildPort,
  readExistingPlaneOffset,
  uniqueConnectionId,
  uniqueDeviceId,
} from './layout/assembly'
export type {
  AlignExistingInput,
  AssemblyPlanResult,
  CatalogEntry,
  ChildPortOption,
  JointConnectionEntry,
  JointEditCandidate,
  JointEditInput,
  JointEditPlanResult,
  ManualJointCandidate,
  ManualJointInput,
  ManualJointPlanResult,
  MountCandidate,
  MountNewInput,
  MountPortOption,
  ParentLink,
  PlaneOffsetRange,
} from './layout/assembly'

export {
  ROLE_LABELS,
  behaviorFamily,
  collectDeviceRecords,
  createDefinitionCatalog,
  effectiveDefinitionParameters,
  effectiveDeviceParameters,
  findPartPort,
  parameterBoolean,
  parameterNumber,
  parameterString,
  refKey,
  resolveDeviceTree,
  roleOfDefinition,
  rootMechanicalPorts,
  rootMountPorts,
} from './shared/devices'
export type {
  DefinitionCatalog,
  DeviceRecord,
  IndustrialRole,
  PartPortLookup,
  ResolvedDevicePart,
  ResolvedDeviceTree,
} from './shared/devices'

export {
  axisFrameRotation,
  composePose,
  degToRad,
  identityPose,
  invertPose,
  quatMul,
  radToDeg,
  rotationX,
  rotationY,
  rotationZ,
} from './shared/geometry'
export type { AxisName, Quat } from './shared/geometry'
