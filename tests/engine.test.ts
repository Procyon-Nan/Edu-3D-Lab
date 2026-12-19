import { definitions, robotScene } from '@edu/assets'
import {
  parseProjectWrite,
  type Connection,
  type EffectivePolicy,
  type ProjectWrite,
} from '@edu/contracts'
import { createEngine, type EditContext } from '@edu/engine'
import { expect, it } from 'vitest'

const policy: EffectivePolicy = {
  products: robotScene.products,
  readOnly: false,
  assignment: {
    language: 'free',
    lockHardware: false,
    assistantMode: 'full',
    requireReport: false,
    aiReview: false,
    assessmentSeconds: 60,
  },
}

function agentCall(callId: string): EditContext {
  return { source: 'agent', turnId: 'turn-rewire-right-sensor', callId }
}

it('循迹机器人一轮助手编辑可整组撤销，并在契约序列化重开后保留多语言源码与接线', () => {
  const engine = createEngine(robotScene, definitions, policy)
  const original = engine.snapshot()

  const originalProgram = original.programs.find((program) => program.boardId === 'robot')
  if (originalProgram === undefined) {
    throw new Error('循迹机器人缺少控制板程序')
  }
  const originalMain = originalProgram.sources.micropython?.files['main.py']
  if (originalMain === undefined) {
    throw new Error('循迹机器人缺少 MicroPython 入口文件')
  }

  const wireId = 'w-sensor-right-ao'
  const originalWire = original.connections.find((connection) => connection.id === wireId)
  if (originalWire === undefined || originalWire.kind !== 'wire') {
    throw new Error('循迹机器人缺少右传感器模拟输出接线')
  }
  expect(originalWire.b.portId).toBe('IO35')

  const updatedMain = originalMain.replace('right = ADC(Pin(35))', 'right = ADC(Pin(39))')
  expect(updatedMain).not.toBe(originalMain)
  const arduinoSource = {
    entry: 'robot.ino',
    files: {
      'robot.ino': [
        '// 右传感器 AO 改接 IO39，左传感器保持 IO34',
        'void setup() {}',
        'void loop() {}',
        '',
      ].join('\n'),
    },
  }
  const rewired: Connection = {
    ...structuredClone(originalWire),
    b: { ...originalWire.b, portId: 'IO39' },
  }

  engine.beginGroup('turn-rewire-right-sensor')
  const changes = [
    engine.dispatch(
      {
        kind: 'program.write',
        boardId: 'robot',
        language: 'micropython',
        sources: {
          micropython: { entry: 'main.py', files: { 'main.py': updatedMain } },
        },
      },
      agentCall('call-write-micropython'),
    ),
    engine.dispatch(
      {
        kind: 'program.write',
        boardId: 'robot',
        language: 'arduino',
        sources: { arduino: arduinoSource },
      },
      agentCall('call-write-arduino'),
    ),
    engine.dispatch(
      { kind: 'disconnect', connectionId: wireId },
      agentCall('call-disconnect-sensor'),
    ),
    engine.dispatch(
      { kind: 'connect', connection: rewired },
      agentCall('call-connect-sensor'),
    ),
  ]
  engine.endGroup('turn-rewire-right-sensor')
  expect(changes.map((change) => change.editSeq)).toEqual([1, 2, 3, 4])

  const edited = engine.snapshot()
  const expectedSources = {
    blocks: originalProgram.sources.blocks,
    micropython: { entry: 'main.py', files: { 'main.py': updatedMain } },
    arduino: arduinoSource,
  }
  expect(edited.programs.find(program => program.boardId === 'robot')?.sources).toEqual(expectedSources)
  expect(edited.connections.find((connection) => connection.id === wireId)).toEqual(rewired)

  const undoChange = engine.undo()
  expect(engine.snapshot()).toEqual(original)
  expect(undoChange.editSeq).toBe(5)
  expect(undoChange.boardIds).toEqual(['robot'])
  expect(undoChange.connectionIds).toEqual([wireId])
  expect(engine.canUndo).toBe(false)

  engine.redo()
  expect(engine.snapshot()).toEqual(edited)
  engine.dispose()

  const write: ProjectWrite = { expectedRevision: 1, design: edited }
  const reopenedDesign = parseProjectWrite(
    JSON.parse(JSON.stringify(write)) as unknown,
  ).design
  const reopened = createEngine(reopenedDesign, definitions, policy)
  const restored = reopened.snapshot()
  // JSON 文本不保留 -0 的符号位，按序列化后的数据比较完整设计。
  expect(JSON.parse(JSON.stringify(restored))).toEqual(
    JSON.parse(JSON.stringify(edited)),
  )
  expect(restored.programs.find(program => program.boardId === 'robot')?.sources).toEqual(expectedSources)
  expect(restored.connections.find((connection) => connection.id === wireId)).toEqual(rewired)
  reopened.dispose()
})
