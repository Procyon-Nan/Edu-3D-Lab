import type { DigitalChipKind } from '@edu/contracts';

export type ActiveModelKind = 'diode' | 'npn' | 'opamp' | DigitalChipKind;

export const ACTIVE_PORT_ORDER: Readonly<Record<ActiveModelKind, readonly string[]>> = {
  diode: ['anode', 'cathode'],
  npn: ['B', 'C', 'E'],
  opamp: ['IN+', 'IN-', 'OUT', 'V+', 'V-'],
  'logic-gate': ['A', 'B', 'Y', 'VCC', 'GND'],
  'd-flip-flop': ['D', 'CLK', 'Q', 'QN', 'VCC', 'GND'],
  'counter-2bit': ['CLK', 'RST', 'Q0', 'Q1', 'VCC', 'GND'],
  'decoder-2to4': ['A0', 'A1', 'Y0', 'Y1', 'Y2', 'Y3', 'VCC', 'GND'],
};

export function isActiveModelKind(kind: string): kind is ActiveModelKind {
  return Object.prototype.hasOwnProperty.call(ACTIVE_PORT_ORDER, kind);
}

export function powerPortsOf(kind: ActiveModelKind): readonly string[] {
  switch (kind) {
    case 'opamp':
      return ['V+', 'V-'];
    case 'logic-gate':
    case 'd-flip-flop':
    case 'counter-2bit':
    case 'decoder-2to4':
      return ['VCC', 'GND'];
    case 'diode':
    case 'npn':
      return [];
  }
}

export function signalPortsOf(kind: ActiveModelKind): readonly string[] {
  const power = new Set(powerPortsOf(kind));
  return ACTIVE_PORT_ORDER[kind].filter((portId) => !power.has(portId));
}

export function inputPortsOf(kind: ActiveModelKind, gate?: string): readonly string[] {
  switch (kind) {
    case 'opamp':
      return ['IN+', 'IN-'];
    case 'logic-gate':
      return gate === 'not' ? ['A'] : ['A', 'B'];
    case 'd-flip-flop':
      return ['D', 'CLK'];
    case 'counter-2bit':
      return ['CLK', 'RST'];
    case 'decoder-2to4':
      return ['A0', 'A1'];
    case 'diode':
    case 'npn':
      return [];
  }
}

export function outputPortsOf(kind: ActiveModelKind): readonly string[] {
  switch (kind) {
    case 'opamp':
      return ['OUT'];
    case 'logic-gate':
      return ['Y'];
    case 'd-flip-flop':
      return ['Q', 'QN'];
    case 'counter-2bit':
      return ['Q0', 'Q1'];
    case 'decoder-2to4':
      return ['Y0', 'Y1', 'Y2', 'Y3'];
    case 'diode':
    case 'npn':
      return [];
  }
}
