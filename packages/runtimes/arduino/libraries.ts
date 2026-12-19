import type { AssetEntry, AssetRef } from '@edu/contracts'
import { ARDUINO_CORE_HEADERS, type ArduinoRuntimeFile } from './core'
import { createDiagnostic, type ArduinoDiagnostic } from './diagnostics'
import type { PreprocessedSketch, SketchInclude } from './sketch'

export interface ArduinoLibrary {
  readonly assetId: string
  readonly version: string
  readonly name: string
  readonly headers: readonly string[]
  readonly includeDir: string
  readonly files: readonly ArduinoRuntimeFile[]
  readonly sources: readonly string[]
}

const SERVO_HEADER = String.raw`#ifndef SERVO_H
#define SERVO_H

#include <Arduino.h>

class Servo {
public:
  Servo();
  uint8_t attach(int pin);
  uint8_t attach(int pin, int minMicroseconds, int maxMicroseconds);
  void detach();
  void write(int angle);
  void writeMicroseconds(int microseconds);
  int read();
  int readMicroseconds();
  bool attached() const;

private:
  int pin_;
  int minMicroseconds_;
  int maxMicroseconds_;
  int angle_;
  int pulseMicroseconds_;
  bool attached_;
};

#endif
`

const SERVO_SOURCE = String.raw`#include "Servo.h"

// 舵机使用 20 ms 周期，目标角度决定高电平脉宽。
Servo::Servo()
    : pin_(-1),
      minMicroseconds_(544),
      maxMicroseconds_(2400),
      angle_(0),
      pulseMicroseconds_(544),
      attached_(false) {}

uint8_t Servo::attach(int pin) {
  return attach(pin, 544, 2400);
}

uint8_t Servo::attach(int pin, int minMicroseconds, int maxMicroseconds) {
  if (pin < 0 || minMicroseconds >= maxMicroseconds) {
    return 0;
  }
  pin_ = pin;
  minMicroseconds_ = minMicroseconds;
  maxMicroseconds_ = maxMicroseconds;
  angle_ = 0;
  pulseMicroseconds_ = minMicroseconds;
  attached_ = true;
  pinMode(static_cast<uint8_t>(pin), OUTPUT);
  return 1;
}

void Servo::detach() {
  attached_ = false;
  pin_ = -1;
}

void Servo::write(int angle) {
  if (!attached_) {
    return;
  }
  if (angle < 0) {
    angle = 0;
  }
  if (angle > 180) {
    angle = 180;
  }
  angle_ = angle;
  int span = maxMicroseconds_ - minMicroseconds_;
  pulseMicroseconds_ = minMicroseconds_ + (angle * span + 90) / 180;
  eduServoWrite(static_cast<uint8_t>(pin_), pulseMicroseconds_);
}

void Servo::writeMicroseconds(int microseconds) {
  if (!attached_) {
    return;
  }
  if (microseconds < minMicroseconds_) {
    microseconds = minMicroseconds_;
  }
  if (microseconds > maxMicroseconds_) {
    microseconds = maxMicroseconds_;
  }
  pulseMicroseconds_ = microseconds;
  int span = maxMicroseconds_ - minMicroseconds_;
  angle_ = ((microseconds - minMicroseconds_) * 180 + span / 2) / span;
  eduServoWrite(static_cast<uint8_t>(pin_), pulseMicroseconds_);
}

int Servo::read() {
  return angle_;
}

int Servo::readMicroseconds() {
  return pulseMicroseconds_;
}

bool Servo::attached() const {
  return attached_;
}
`

export const ARDUINO_LIBRARY_CATALOG_VERSION = '1.0.1'

const PLATFORM_LIBRARY_IDS = new Set(['library-esp32-arduino', 'library-esp32-micropython'])

export const ARDUINO_LIBRARIES: readonly ArduinoLibrary[] = [
  {
    assetId: 'library-esp32-servo',
    version: '1.0.0',
    name: 'Servo',
    headers: ['Servo.h'],
    includeDir: '',
    files: [
      { path: 'Servo.h', content: SERVO_HEADER },
      { path: 'Servo.cpp', content: SERVO_SOURCE },
    ],
    sources: ['Servo.cpp'],
  },
]

export interface ResolvedLibrary {
  readonly library: ArduinoLibrary
  readonly includeDir: string
  readonly sources: readonly string[]
  readonly mounts: readonly { readonly path: string; readonly content: string }[]
}

export interface LibraryResolutionInput {
  readonly sketch: PreprocessedSketch
  readonly resources: readonly AssetEntry[]
  readonly libraryRoot: string
  readonly isSystemHeader: (header: string) => boolean
}

export interface LibraryResolution {
  readonly libraries: readonly ResolvedLibrary[]
  readonly diagnostics: readonly ArduinoDiagnostic[]
}

interface LockedLibrary {
  readonly ref: AssetRef
  readonly supported: ArduinoLibrary | null
}

export function resolveArduinoLibraries(input: LibraryResolutionInput): LibraryResolution {
  const { sketch, resources, libraryRoot } = input
  const diagnostics: ArduinoDiagnostic[] = []
  const locked = collectLockedLibraries(resources)
  const supportedLocked = locked.filter(
    (entry): entry is LockedLibrary & { supported: ArduinoLibrary } => entry.supported !== null,
  )
  const unsupportedLocked = locked.filter((entry) => entry.supported === null)
  const reportedUnsupported = new Set<string>()

  const usedLibraries = new Map<string, ArduinoLibrary>()

  for (const include of sketch.includes) {
    if (includeResolvedByUserOrCore(sketch, include)) {
      continue
    }
    if (input.isSystemHeader(include.header)) {
      continue
    }
    const supported = supportedLocked.find((entry) =>
      entry.supported.headers.includes(include.header),
    )
    if (supported !== undefined) {
      usedLibraries.set(libraryKey(supported.supported), supported.supported)
      continue
    }
    const unsupported = unsupportedLocked.find((entry) =>
      assetMatchesHeader(entry.ref.assetId, include.header),
    )
    if (unsupported !== undefined) {
      const key = `${unsupported.ref.assetId}@${unsupported.ref.version}`
      if (!reportedUnsupported.has(key)) {
        reportedUnsupported.add(key)
        diagnostics.push(unsupportedLibraryDiagnostic(unsupported.ref, include))
      }
      continue
    }
    const catalogMatch = ARDUINO_LIBRARIES.find((library) =>
      library.headers.includes(include.header),
    )
    if (catalogMatch !== undefined) {
      diagnostics.push(createDiagnostic({
        severity: 'error',
        category: 'library',
        message: `库 ${catalogMatch.assetId}@${catalogMatch.version} 未在实验资源中锁定`,
        file: include.file,
        line: include.line,
        library: catalogMatch.assetId,
      }))
      continue
    }
    diagnostics.push(createDiagnostic({
      severity: 'error',
      category: 'library',
      message: `找不到目标库 ${headerStem(include.header)} 的兼容版本（头文件 ${include.header}）`,
      file: include.file,
      line: include.line,
    }))
  }

  for (const entry of unsupportedLocked) {
    const key = `${entry.ref.assetId}@${entry.ref.version}`
    if (reportedUnsupported.has(key)) {
      continue
    }
    const referenced = sketch.includes.find((include) =>
      assetMatchesHeader(entry.ref.assetId, include.header),
    )
    diagnostics.push(unsupportedLibraryDiagnostic(entry.ref, referenced))
  }

  // Resolve transitive includes between selected libraries.
  const queue = [...usedLibraries.values()]
  while (queue.length > 0) {
    const library = queue.shift()!
    for (const file of library.files) {
      for (const include of scanLibraryIncludes(file)) {
        if (includeResolvedForLibrary(input, library, include)) {
          continue
        }
        const target = supportedLocked.find((entry) =>
          entry.supported.headers.includes(include.header),
        )
        if (target !== undefined) {
          const key = libraryKey(target.supported)
          if (!usedLibraries.has(key)) {
            usedLibraries.set(key, target.supported)
            queue.push(target.supported)
          }
          continue
        }
        const unsupported = unsupportedLocked.find((entry) =>
          assetMatchesHeader(entry.ref.assetId, include.header),
        )
        if (unsupported !== undefined) {
          const key = `${unsupported.ref.assetId}@${unsupported.ref.version}`
          if (!reportedUnsupported.has(key)) {
            reportedUnsupported.add(key)
            diagnostics.push(createDiagnostic({
              severity: 'error',
              category: 'library',
              message: `找不到目标库 ${unsupported.ref.assetId}@${unsupported.ref.version} 的兼容版本（引用位置 ${library.assetId}/${file.path}:${include.line}）`,
              library: unsupported.ref.assetId,
            }))
          }
          continue
        }
        const catalogMatch = ARDUINO_LIBRARIES.find((candidate) =>
          candidate.headers.includes(include.header),
        )
        if (catalogMatch !== undefined) {
          diagnostics.push(createDiagnostic({
            severity: 'error',
            category: 'library',
            message: `库 ${catalogMatch.assetId}@${catalogMatch.version} 未在实验资源中锁定（引用位置 ${library.assetId}/${file.path}:${include.line}）`,
            library: catalogMatch.assetId,
          }))
          continue
        }
        diagnostics.push(createDiagnostic({
          severity: 'error',
          category: 'library',
          message: `找不到目标库 ${headerStem(include.header)} 的兼容版本（头文件 ${include.header}，引用位置 ${library.assetId}/${file.path}:${include.line}）`,
          library: library.assetId,
        }))
      }
    }
  }

  if (diagnostics.some((diagnostic) => diagnostic.severity === 'error')) {
    return { libraries: [], diagnostics }
  }

  const resolved: ResolvedLibrary[] = [...usedLibraries.values()].map((library) => {
    const base = `${libraryRoot}/${library.assetId}/${library.version}`
    const includeDir = library.includeDir.length > 0 ? `${base}/${library.includeDir}` : base
    return {
      library,
      includeDir,
      sources: library.sources.map((source) => `${base}/${source}`),
      mounts: library.files.map((file) => ({ path: `${base}/${file.path}`, content: file.content })),
    }
  })
  return { libraries: resolved, diagnostics }
}

function collectLockedLibraries(resources: readonly AssetEntry[]): LockedLibrary[] {
  const result: LockedLibrary[] = []
  const seen = new Set<string>()
  for (const resource of resources) {
    if (resource.kind !== 'library') {
      continue
    }
    const key = `${resource.ref.assetId}@${resource.ref.version}`
    if (seen.has(key)) {
      continue
    }
    seen.add(key)
    if (PLATFORM_LIBRARY_IDS.has(resource.ref.assetId)) {
      continue
    }
    const supported = ARDUINO_LIBRARIES.find((library) =>
      library.assetId === resource.ref.assetId && library.version === resource.ref.version,
    )
    result.push({
      ref: resource.ref,
      supported: supported ?? null,
    })
  }
  return result
}

function unsupportedLibraryDiagnostic(
  ref: AssetRef,
  referenced: SketchInclude | undefined,
): ArduinoDiagnostic {
  const headerDetail = referenced !== undefined ? `（头文件 ${referenced.header}）` : ''
  return createDiagnostic({
    severity: 'error',
    category: 'library',
    message: `找不到目标库 ${ref.assetId}@${ref.version} 的兼容版本${headerDetail}`,
    ...(referenced !== undefined ? { file: referenced.file, line: referenced.line } : {}),
    library: ref.assetId,
  })
}

function includeResolvedByUserOrCore(
  sketch: PreprocessedSketch,
  include: SketchInclude,
): boolean {
  if (ARDUINO_CORE_HEADERS.has(include.header)) {
    return true
  }
  if (sketch.files[include.header] !== undefined) {
    return true
  }
  const entryCandidate = sketch.entryDir.length > 0
    ? `${sketch.entryDir}/${include.header}`
    : include.header
  if (sketch.files[entryCandidate] !== undefined) {
    return true
  }
  const relative = resolveRelative(include.file, include.header)
  return relative !== null && sketch.files[relative] !== undefined
}

function includeResolvedForLibrary(
  input: LibraryResolutionInput,
  library: ArduinoLibrary,
  include: SketchInclude,
): boolean {
  if (
    ARDUINO_CORE_HEADERS.has(include.header) ||
    input.sketch.files[include.header] !== undefined
  ) {
    return true
  }
  if (library.headers.includes(include.header)) {
    return true
  }
  if (library.files.some((file) => file.path === include.header)) {
    return true
  }
  return input.isSystemHeader(include.header)
}

function scanLibraryIncludes(file: ArduinoRuntimeFile): SketchInclude[] {
  const includes: SketchInclude[] = []
  const lines = file.content.split(/\r?\n/)
  for (let index = 0; index < lines.length; index += 1) {
    const match = /^\s*#\s*include\s*([<"])([^>"]+)[>"]/.exec(lines[index]!)
    if (match === null) {
      continue
    }
    includes.push({
      file: file.path,
      line: index + 1,
      header: match[2]!,
      quoted: match[1] === '"',
    })
  }
  return includes
}

function resolveRelative(fromFile: string, header: string): string | null {
  if (header.startsWith('/')) {
    return null
  }
  const slash = fromFile.lastIndexOf('/')
  const base = slash < 0 ? [] : fromFile.slice(0, slash).split('/')
  const segments = [...base, ...header.replaceAll('\\', '/').split('/')]
  const normalized: string[] = []
  for (const segment of segments) {
    if (segment.length === 0 || segment === '.') {
      continue
    }
    if (segment === '..') {
      if (normalized.length === 0) {
        return null
      }
      normalized.pop()
      continue
    }
    normalized.push(segment)
  }
  return normalized.length === 0 ? null : normalized.join('/')
}

function libraryKey(library: ArduinoLibrary): string {
  return `${library.assetId}@${library.version}`
}

function headerStem(header: string): string {
  const slash = header.lastIndexOf('/')
  const name = slash < 0 ? header : header.slice(slash + 1)
  const dot = name.lastIndexOf('.')
  return dot <= 0 ? name : name.slice(0, dot)
}

function normalizeLibraryName(name: string): string {
  return name.toLowerCase().replace(/^arduino[-_]/, '').replace(/[-_]/g, '')
}

function assetMatchesHeader(assetId: string, header: string): boolean {
  return normalizeLibraryName(assetId) === normalizeLibraryName(headerStem(header))
}
