import type {
  AssignmentPolicy,
  Depth,
  Language,
  ProductId,
} from '@edu/contracts'

export const PRODUCT_NAMES: Record<ProductId, string> = {
  'circuit-lab': '电路实验室',
  'robot-lab': '机器人实验室',
  'microblocks-lab': 'MicroBlocks 实验室',
  'esp32-lab': 'ESP32 实验室',
  'industrial-lab': '工业实验室',
  course: '3D 数字教材',
}

export const LANGUAGE_NAMES: Record<Language | 'free', string> = {
  free: '不限语言',
  blocks: 'MicroBlocks 积木',
  micropython: 'MicroPython',
  arduino: 'Arduino C++',
}

export const DEPTH_NAMES: Record<Depth, string> = {
  basic: '基础仿真',
  standard: '标准仿真',
  advanced: '进阶仿真',
}

export const ASSISTANT_MODE_NAMES: Record<AssignmentPolicy['assistantMode'], string> = {
  off: '关闭',
  guide: '仅指导',
  full: '完整',
}
