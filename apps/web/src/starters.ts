import type { ExperimentDesign, ProductId } from '@edu/contracts'
import { circuitScene, courseScene, industrialScene, robotScene } from '@edu/assets'
import circuitImg from './art/circuit.webp'
import robotImg from './art/robot.webp'
import industrialImg from './art/industrial.webp'
import bookImg from './art/book.webp'

export interface StarterMeta {
  id: string
  title: string
  description: string
  image: string
  design: ExperimentDesign
  products: readonly ProductId[]
}

export const STARTERS: readonly StarterMeta[] = [
  {
    id: 'circuit',
    title: '旋钮调光电路',
    description: '面包板上的 ESP32 调光电路：电位器分压接入 ADC，经 PWM 与限流电阻驱动 LED。',
    image: circuitImg,
    design: circuitScene,
    products: circuitScene.products,
  },
  {
    id: 'robot',
    title: '双传感器循迹小车',
    description: 'ESP32、双红外反射传感器与双电机驱动组成的循迹机器人，附带 MicroBlocks 积木循迹程序。',
    image: robotImg,
    design: robotScene,
    products: robotScene.products,
  },
  {
    id: 'industrial',
    title: '工业分拣机械臂',
    description: '四自由度机械臂、传送带、颜色传感器与电源组成的工业分拣工作站。',
    image: industrialImg,
    design: industrialScene,
    products: industrialScene.products,
  },
  {
    id: 'course',
    title: '机械臂拆装结构教材',
    description: '数字教材中的桌面机械臂场景：包含完整装配关系与拆装步骤。',
    image: bookImg,
    design: courseScene,
    products: courseScene.products,
  },
]
