export {
  createSimulation,
  type SimulationClient,
  type SimulationOptions,
} from './client'
export { SimulationDiagnosticError } from './diagnostics'
export {
  MEASUREMENT_BUFFER_CAPACITY,
  SERVO_ANGLE_MAX_DEG,
  SERVO_ANGLE_MIN_DEG,
  SERVO_PULSE_MAX_US,
  SERVO_PULSE_MIN_US,
  SIMULATION_COUPLING_INTERVAL_NS,
  SIMULATION_COUPLING_INTERVAL_SECONDS,
  SIMULATION_SYNC_INTERVAL_NS,
  SIMULATION_SYNC_INTERVAL_SECONDS,
  servoAngleRadFromPulse,
  servoPulseUsFromDuty,
} from './conventions'
export {
  MeasurementRingBuffer,
  unitForChannel,
} from '@edu/device-model'
