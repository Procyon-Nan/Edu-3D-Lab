import type { Id, Network } from '@edu/contracts';

export {
  adcChannel,
  adcCodeChannel,
  adcRatioChannel,
  branchCurrentChannel,
  branchIdForTarget,
  digitalChannel,
  endpointKey,
  ledBrightnessChannel,
  nodeVoltageChannel,
  partTargetKey,
  pwmChannel,
  targetKey,
} from './channels';
export {
  createCircuit,
  readCircuitDiagnostics,
  setSignalGenerator,
  setVoltageSourceCurrentLimit,
  type Circuit,
  type CircuitCapture,
  type CircuitDiagnostic,
} from './circuit';
export { buildNetwork } from './netlist';
export type { BoardPortRole, ElectricalModelKind } from './modelSchema';

// Re-exported for consumers that derive node ids from a built network.
export type CircuitNetwork = Network;
export type CircuitId = Id;
