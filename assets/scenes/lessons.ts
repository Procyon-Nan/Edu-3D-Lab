import type { CourseEdition } from '@edu/contracts'
import { circuitScene } from './circuit'
import { robotScene } from './robot'
import { industrialScene } from './industrial'

export const lineFollower: CourseEdition = {
  courseId: 'course-line-follower',
  version: '1.0.0',
  title: '循迹机器人',
  chapters: [{
    id: 'feedback',
    title: '用双探头控制左右轮速',
    design: robotScene,
    steps: [
      {
        id: 'identify',
        text: '找到车头下方的两只反射式探头。沿信号线检查左探头是否接到 IO34，右探头是否接到 IO35。预测某一侧压到黑线时，哪一路读数更小。',
        target: { deviceId: 'robot', partPath: ['sensor-left'] }
      },
      {
        id: 'observe',
        text: '运行后在入弯处暂停，对照车身偏移和左右探头读数。黑线反射率低。左侧读数更小时，记录程序中 l - r 的符号。',
        target: { deviceId: 'track', partPath: [] }
      },
      {
        id: 'compare',
        text: '在 MicroBlocks 中找到「比例系数」积木。把数值从 2 改为 0，重新运行到同一弯道，比较轨迹。说明控制器怎样利用探头读数调整两侧轮速。',
        target: { deviceId: 'robot', partPath: ['controller'] }
      },
      {
        id: 'adjust',
        text: '恢复差速控制，把「基准占空比」保持在 400，分别选择两组比例系数试跑。记录入弯、出弯和直线段的表现，选出一组能稳定沿线前进的参数。',
        target: { deviceId: 'robot', partPath: [] }
      }
    ]
  }]
}

export const analogControl: CourseEdition = {
  courseId: 'course-esp32-pwm',
  version: '1.0.0',
  title: 'ESP32 模拟采样与调光',
  chapters: [{
    id: 'analog-to-pwm',
    title: '从电位器到 LED',
    design: circuitScene,
    steps: [
      {
        id: 'divider',
        text: '沿面包板观察电位器两端的供电。转动旋钮时，抽头电压如何变化？找到连接抽头与 IO34 的信号线。',
        target: { deviceId: 'knob', partPath: [] }
      },
      {
        id: 'read',
        text: '在 main.py 的循环内加入 print(level)，保留相同缩进。分别把旋钮调至最小、中点和最大，记录 read_u16() 的三次结果。',
        target: { deviceId: 'board', partPath: [] }
      },
      {
        id: 'duty',
        text: '比较旋钮位置、IO2 高电平占比和 LED 亮度。保持 1 kHz 频率，将占空比改为 65535 - level，重新运行并检验亮度的变化方向。',
        target: { deviceId: 'led', partPath: [] }
      }
    ]
  }]
}

export const sorting: CourseEdition = {
  courseId: 'course-sorting',
  version: '1.0.0',
  title: '颜色识别与自动分拣',
  chapters: [{
    id: 'sorting-line',
    title: '协调输送、检测和抓取',
    design: industrialScene,
    steps: [
      {
        id: 'feed',
        text: '检查工件、传送带、颜色传感器和料箱的相对位置。先标出检测点和抓取点，再运行输送机构。',
        target: { deviceId: 'conveyor', partPath: [] }
      },
      {
        id: 'color',
        text: '在 classify 函数中找到红色和蓝色的判断条件。记录两种工件通过时的 R、G、B 分量，解释程序为何还要设置信号强度阈值。',
        target: { deviceId: 'sensor', partPath: [] }
      },
      {
        id: 'timing',
        text: '沿主循环检查停带、等待、抓取和放料的顺序。改变等待时间后复跑，比较夹爪合拢时工件相对夹爪的位置。',
        target: { deviceId: 'arm', partPath: [] }
      }
    ]
  }]
}
