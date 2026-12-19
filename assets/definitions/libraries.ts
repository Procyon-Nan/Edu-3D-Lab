import type { AssetEntry } from '@edu/contracts'
import { contentDigest } from '../src/digest'
import type { LibrarySpec } from '../src/types'
import { LIBRARY_ASSET_IDS, assetRef } from '../src/refs'

export const libraries: LibrarySpec[] = [
  {
    assetId: LIBRARY_ASSET_IDS.micropython,
    name: 'ESP32 MicroPython board bridge',
    runtime: 'micropython',
    modules: ['machine', 'time', 'utime', 'sys'],
    notes: '平台登记的虚拟 ESP32 MicroPython 模块接口定义，覆盖 Pin、ADC、PWM、I2C、SPI、UART 与休眠唤醒；不包含解释器二进制。',
  },
  {
    assetId: LIBRARY_ASSET_IDS.arduino,
    name: 'ESP32 Arduino core bindings',
    runtime: 'arduino',
    modules: ['Arduino.h', 'Wire', 'SPI', 'ledc', 'esp_sleep'],
    notes: '平台登记的虚拟 ESP32 Arduino 核心接口定义，供 Arduino C++ 适配器映射 GPIO、ADC、LEDC PWM 与总线外设。',
  },
  {
    assetId: LIBRARY_ASSET_IDS.servo,
    name: 'Servo',
    runtime: 'arduino',
    modules: ['Servo.h'],
    notes: '虚拟 ESP32 的 Servo 适配库，按 50 Hz 产生驱动舵机的脉冲。',
  },
]

export const libraryEntries: AssetEntry[] = libraries.map(library => ({
  ref: assetRef(library.assetId),
  kind: 'library',
  digest: contentDigest(library),
  dependencies: [],
}))

export const libraryRefs = libraryEntries.map(entry => entry.ref)
