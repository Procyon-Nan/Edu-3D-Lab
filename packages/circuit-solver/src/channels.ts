import type { Id, Target } from '@edu/contracts';

const encode = encodeURIComponent;

/**
 * Stable key for a part target. `:` separates the optional port id and `/`
 * separates part path segments; every user supplied component is URI escaped.
 */
export function targetKey(target: Pick<Target, 'deviceId' | 'partPath' | 'portId'>): string {
  const path = target.partPath.map((part) => `/${encode(part)}`).join('');
  const port = target.portId === undefined ? '' : `:${encode(target.portId)}`;
  return `${encode(target.deviceId)}${path}${port}`;
}

export function partTargetKey(target: Pick<Target, 'deviceId' | 'partPath'>): string {
  return targetKey(target);
}

export function endpointKey(endpoint: {
  deviceId: Id;
  partPath: string[];
  portId: string;
}): string {
  return targetKey(endpoint);
}

export function branchIdForTarget(target: Pick<Target, 'deviceId' | 'partPath'>): Id {
  return `branch:${partTargetKey(target)}`;
}

export function nodeVoltageChannel(nodeId: Id): Id {
  return `voltage:${nodeId}`;
}

export function branchCurrentChannel(branchId: Id): Id {
  return `current:${branchId}`;
}

export function digitalChannel(target: Target): Id {
  return `digital:${targetKey(target)}`;
}

export function pwmChannel(target: Target): Id {
  return `pwm:${targetKey(target)}`;
}

/** Quantized ADC input voltage in volts. */
export function adcChannel(target: Target): Id {
  return `adc:${targetKey(target)}`;
}

/** Quantized ADC input ratio in 0..1. */
export function adcRatioChannel(target: Target): Id {
  return `adc-ratio:${targetKey(target)}`;
}

/** Raw ADC count in 0..(2^bits - 1). */
export function adcCodeChannel(target: Target): Id {
  return `adc-code:${targetKey(target)}`;
}

/** Normalized LED brightness in 0..1. */
export function ledBrightnessChannel(target: Pick<Target, 'deviceId' | 'partPath'>): Id {
  return `brightness:${partTargetKey(target)}`;
}
