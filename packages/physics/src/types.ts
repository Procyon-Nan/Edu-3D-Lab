import type {
  BodyPose,
  Connection,
  Contact,
  Depth,
  ExperimentDesign,
  Id,
  Pose,
  Reading,
  Target,
  Vec3,
} from '@edu/contracts'
import type { Drive, ResolvedDevice, ResolvedPart } from '@edu/device-model'
import type {
  ColliderHandle,
  EventQueue,
  ImpulseJoint,
  RigidBody,
  RigidBodyHandle,
  World,
} from '@dimforge/rapier3d-compat'
import type {
  MechanicalColliderSpec,
  MechanicalJointSpec,
  MechanicalModelSpec,
} from './mechanicalModels'

export type JointConnection = Extract<Connection, { kind: 'joint' }>

export type { Contact } from '@edu/contracts'

export interface ProbeHit {
  target: Target
  distance: number
  point: Vec3
}

export interface Physics {
  advance(until: number, drives: Drive[]): void
  setPosition(target: Target, position: Vec3): void
  sampleSignals(): Reading[]
  sample(): { poses: BodyPose[]; contacts: Contact[]; signals: Reading[] }
  queryProbe(target: Target, maxDistance?: number): ProbeHit | null
  reset(): void
  dispose(): void
}

export interface PlannedBody {
  id: number
  partIndex: number
  label: string
  localPose: Pose
  restWorld: Pose
  initialWorld: Pose
  dynamic: boolean
  massKg: number
  centerOfMass: Vec3
  inertiaKgm2: Vec3 | undefined
  friction: number
  restitution: number
  angularDamping: number
  colliders: MechanicalColliderSpec[]
}

export interface PlannedPart {
  index: number
  key: string
  device: ResolvedDevice
  part: ResolvedPart
  model: MechanicalModelSpec
  target: Target
  primaryLabel: string
  bodyIds: number[]
  bodyIdByLabel: Map<string, number>
  portBodyId: Map<string, number>
  internalJointSpecs: MechanicalJointSpec[]
  secondaryPortId: string | undefined
}

export interface BodyRuntime {
  plan: PlannedBody
  part: PartRuntime
  body: RigidBody
  handle: RigidBodyHandle
}

export interface PartRuntime {
  plan: PlannedPart
  bodies: Map<string, BodyRuntime>
  primary: BodyRuntime
}

export interface InternalJointMeta {
  partKey: Id
  partPath: string[]
  specId: string
  portId: string | undefined
  mechanical: MechanicalJointSpec
}

export interface ProjectJointMeta {
  connection: JointConnection
  targetA: Target
  targetB: Target
}

export interface JointPlan {
  key: string
  source: 'internal' | 'project'
  kind: 'fixed' | 'revolute' | 'prismatic'
  bodyAId: number
  bodyBId: number
  anchorA: Pose
  anchorB: Pose
  axisA: Vec3
  axisB: Vec3
  limits: { min: number; max: number } | undefined
  deviceId: Id
  depth: Depth
  localName: string
  connectionId: string | undefined
  initialCoordinate: number
  internal: InternalJointMeta | null
  project: ProjectJointMeta | null
}

export type JointCommand =
  | { kind: 'none' }
  | { kind: 'torque'; torque: number }
  | { kind: 'position'; target: number }
  | { kind: 'velocity'; target: number }

export interface JointRuntime {
  plan: JointPlan
  joint: ImpulseJoint
  bodyA: BodyRuntime
  bodyB: BodyRuntime
  command: JointCommand
  motorMode: 'none' | 'velocity' | 'position'
  relativeSpeed: number
  previousRelativeRotation: Pose['rotation']
  previousLinearCoordinate: number
}

export interface SignalDescriptor {
  channelId: Id
  target: Target
  quantity: 'angle' | 'displacement' | 'shaftSpeed'
  joint: JointRuntime
}

export interface ColliderBinding {
  body: BodyRuntime
  part: PartRuntime
}

export interface PhysicsContext {
  world: World
  eventQueue: EventQueue
  gravity: number
  devicesById: Map<Id, ResolvedDevice>
  partsByKey: Map<string, PartRuntime>
  bodyById: Map<number, BodyRuntime>
  bodyByHandle: Map<RigidBodyHandle, BodyRuntime>
  colliderByHandle: Map<ColliderHandle, ColliderBinding>
  fixedClusterByBody: Map<number, number>
  jointsByKey: Map<string, JointRuntime>
  internalByPort: Map<string, JointRuntime>
  internalByPart: Map<string, JointRuntime>
  projectByAnchorPort: Map<string, JointRuntime>
  projectByChildBody: Map<number, JointRuntime>
  byLocalName: Map<string, JointRuntime>
  byConnectionId: Map<string, JointRuntime>
  wheelJoint: Map<string, JointRuntime>
  signals: SignalDescriptor[]
  initial: ExperimentDesign['initial']
  time: number
}

export interface ResolvedDrive {
  joint: JointRuntime
  mode: 'torque' | 'position' | 'velocity'
}
