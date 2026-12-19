export {
  IDENTITY_POSE,
  IDENTITY_QUATERNION,
  clamp,
  clonePose,
  composePose,
  createPose,
  crossVec3,
  degToRad,
  eulerXYZToQuat,
  invertPose,
  normalizeVec3,
  poseFromPointAndAxis,
  quatConjugate,
  quatFromAxisAngle,
  quatMultiply,
  quatNormalize,
  quatToEulerXYZ,
  radToDeg,
  rotateVec3,
  rotationX,
  rotationY,
  rotationZ,
  solveAlignedPose,
  transformPoint,
  yawFromQuat,
} from './geometry'
export type { Quat } from './geometry'

export {
  buildDefinitionIndex,
  effectiveParameters,
  findResolvedDevice,
  findResolvedPart,
  isPrefixPath,
  isSamePartPath,
  isStrictDescendantPath,
  definitionKey,
  requireDefinition,
  resolveAssembly,
  resolveAssemblyDevice,
} from './resolve'
export type {
  AssemblyAccess,
  ResolvedAssemblyDevice,
  ResolvedAssemblyPart,
} from './resolve'

export {
  definitionRefOf,
  findMechanicalPort,
  listMechanicalPorts,
  listMountPorts,
  listMountTargets,
  mountTargetKey,
} from './mounts'
export type {
  MechanicalPortSpec,
  MountPort,
  ResolvedMountTarget,
} from './mounts'

export {
  assertJointSpec,
  assertPose,
  buildAddDeviceCommands,
  createJointConnection,
  createWireConnection,
  deviceInstance,
  mountAnchorPose,
  solveManualAlignment,
  solveMountAlignment,
  targetOfAnchor,
} from './snap'
export type {
  AnchorRef,
  AssemblySolution,
  AssemblySolveInput,
  AddDeviceInput,
  JointConnection,
  ManualAlignmentInput,
  PlaneOffset,
  WireConnection,
} from './snap'

export {
  buildConnectionReplacementCommands,
  jointKindLabel,
  partAccessRequired,
  previewConnectionChange,
  previewDeviceMove,
  previewPartChange,
  previewPartPoseChange,
  uniqueConnectionId,
  uniqueDeviceId,
} from './replace'
export type {
  ConnectionChangePreview,
  DeviceMovePreview,
  PartChangeAction,
  PartChangeKind,
  PartChangePreview,
  PartPoseChangeOptions,
  PoseChangePreview,
} from './replace'
