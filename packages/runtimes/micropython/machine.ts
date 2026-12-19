import { ESP32_PIN_DEFINITIONS } from '@edu/assets/esp32'

export type BusKind = 'I2C' | 'SPI' | 'UART'

export interface PinCapabilities {
  input: boolean
  output: boolean
  adc: boolean
  pwm: boolean
  pull: boolean
}

export interface BoardInfo {
  pins: Record<string, PinCapabilities>
}

export interface MachineBridgeHooks {
  boardInfoJson: string
  entryInfoJson: string
  now(): number
  pinRead(gpio: number): Promise<number>
  pinWrite(gpio: number, value: number): Promise<void>
  pwmWrite(gpio: number, duty: number, pwmHz: number): Promise<void>
  adcRead(gpio: number): Promise<number>
  transfer(bus: BusKind, id: number, bytes: number[]): Promise<number[]>
  sleepUntil(time: number): Promise<void>
  yieldBoundary(): Promise<void>
  consumeLines(count: number): number
  timerStart(id: number, periodMs: number, periodic: boolean): void
  timerStop(id: number): void
  takeDueTimer(): number
  nextTimerDue(): number
}

export function createVirtualEsp32BoardInfo(): BoardInfo {
  const pins: Record<string, PinCapabilities> = {}
  for (const { id, kind, capabilities } of ESP32_PIN_DEFINITIONS) {
    if (kind !== 'gpio') continue
    const { input, output, pwm, adc } = capabilities
    pins[id.slice(2)] = { input, output, pwm, pull: !capabilities.inputOnly, adc: adc !== undefined }
  }
  return { pins }
}

export function createMachineBridge(hooks: MachineBridgeHooks): Record<string, unknown> {
  return {
    boardInfo: () => hooks.boardInfoJson,
    entryInfo: () => hooks.entryInfoJson,
    now: () => hooks.now(),
    pinRead: (gpio: number) => hooks.pinRead(gpio),
    pinWrite: (gpio: number, value: number) => hooks.pinWrite(gpio, value),
    pwmWrite: (gpio: number, duty: number, pwmHz: number) => hooks.pwmWrite(gpio, duty, pwmHz),
    adcRead: (gpio: number) => hooks.adcRead(gpio),
    transfer: (bus: BusKind, id: number, bytesJson: string) => {
      const bytes = JSON.parse(bytesJson) as number[]
      return hooks.transfer(bus, id, bytes)
    },
    sleepUntil: (time: number) => hooks.sleepUntil(time),
    yieldBoundary: () => hooks.yieldBoundary(),
    consumeLines: (count: number) => hooks.consumeLines(count),
    timerStart: (id: number, periodMs: number, periodic: boolean) =>
      hooks.timerStart(id, periodMs, periodic),
    timerStop: (id: number) => hooks.timerStop(id),
    takeDueTimer: () => hooks.takeDueTimer(),
    nextTimerDue: () => hooks.nextTimerDue(),
  }
}

/**
 * 官方 sys.settrace 构建在源码行号变化或函数调用时回调，用于执行计算预算、刷新到期定时器。
 * 行号保持不变的单行死循环不会触发回调，按运行时协议由宿主终止并重建程序 Worker。
 */
export const MACHINE_BOOTSTRAP_PY = String.raw`
import sys
import jsffi
import ujson
import _edu_bridge

_INFO = ujson.loads(_edu_bridge.boardInfo())
_PINS = _INFO['pins']

_TICKS_PERIOD = 0x40000000
_TICKS_MAX = 0x3fffffff
_TICKS_HALF = 0x20000000
_STEPS = 0
_IN_TIMER = False
_TIMERS = {}


def _settle(promise):
    try:
        return jsffi.run_sync(promise)
    except Exception as exc:
        if type(exc).__name__ == 'JsException':
            message = 'peripheral error'
            args = getattr(exc, 'args', ())
            if len(args) > 0:
                last = args[len(args) - 1]
                if isinstance(last, str):
                    message = last
            raise OSError(message)
        raise


def _parse_pin(pin):
    if isinstance(pin, Pin):
        return pin._number, pin._cap, pin
    if isinstance(pin, int):
        number = pin
    elif isinstance(pin, str):
        text = pin.upper()
        if text.startswith('GPIO'):
            text = text[4:]
        elif text.startswith('IO'):
            text = text[2:]
        try:
            number = int(text)
        except Exception:
            raise ValueError('invalid pin identifier: %s' % pin)
    else:
        raise ValueError('invalid pin identifier: %s' % str(pin))
    info = _PINS.get(str(number))
    if info is None:
        raise ValueError('GPIO%d is not available on this board' % number)
    return number, info, None


class Pin:
    IN = 1
    OUT = 3
    OPEN_DRAIN = 7
    PULL_UP = 1
    PULL_DOWN = 2
    IRQ_RISING = 1
    IRQ_FALLING = 2

    def __init__(self, id, mode=-1, pull=-1, *, value=None):
        number, cap, _ = _parse_pin(id)
        self._number = number
        self._cap = cap
        self._mode = -1
        self._pull = -1
        self._out = None
        self.init(mode=mode, pull=pull, value=value)

    def init(self, mode=-1, pull=-1, *, value=None):
        if mode == -1:
            if self._mode == -1:
                mode = self.OUT if value is not None else self.IN
            else:
                mode = self._mode
        if mode not in (self.IN, self.OUT, self.OPEN_DRAIN):
            raise ValueError('invalid pin mode')
        if mode != self.IN and not self._cap['output']:
            raise ValueError('GPIO%d does not support output' % self._number)
        if pull != -1:
            if pull not in (self.PULL_UP, self.PULL_DOWN):
                raise ValueError('invalid pull mode')
            if not self._cap['pull']:
                raise ValueError('GPIO%d does not support pull resistors' % self._number)
        self._mode = mode
        self._pull = pull
        if value is not None:
            if mode == self.IN:
                raise ValueError('cannot set value for input pin')
            self.value(value)
        return None

    def value(self, x=None):
        if x is None:
            if self._mode == self.IN:
                sample = _settle(_edu_bridge.pinRead(self._number))
                return 1 if sample else 0
            if self._out is None:
                return 0
            return self._out
        if self._mode == self.IN:
            raise ValueError('pin is configured as input')
        level = 1 if x else 0
        _settle(_edu_bridge.pinWrite(self._number, level))
        self._out = level
        return None

    def on(self):
        self.value(1)

    def off(self):
        self.value(0)

    def __call__(self, x=None):
        return self.value(x)


class ADC:
    ATTN_0DB = 0
    ATTN_2_5DB = 1
    ATTN_6DB = 2
    ATTN_11DB = 3
    WIDTH_9BIT = 0
    WIDTH_10BIT = 1
    WIDTH_11BIT = 2
    WIDTH_12BIT = 3

    def __init__(self, pin):
        if isinstance(pin, Pin):
            self._number = pin._number
            self._cap = pin._cap
        else:
            self._number, self._cap, _ = _parse_pin(pin)
        if not self._cap['adc']:
            raise ValueError('GPIO%d does not support ADC' % self._number)
        self._atten = self.ATTN_11DB
        self._width = self.WIDTH_12BIT

    def atten(self, value=None):
        if value is None:
            return self._atten
        if value not in (0, 1, 2, 3):
            raise ValueError('invalid ADC attenuation')
        self._atten = value
        return None

    def width(self, value=None):
        if value is None:
            return self._width
        if value not in (0, 1, 2, 3):
            raise ValueError('invalid ADC width')
        self._width = value
        return None

    def read(self):
        sample = _settle(_edu_bridge.adcRead(self._number))
        return round(sample * ((1 << (9 + self._width)) - 1))

    def read_u16(self):
        sample = _settle(_edu_bridge.adcRead(self._number))
        return round(sample * 65535)


class PWM:
    def __init__(self, pin, freq=5000, duty_u16=0, *, duty_ns=None, invert=False):
        if isinstance(pin, Pin):
            self._number = pin._number
            self._cap = pin._cap
        else:
            self._number, self._cap, _ = _parse_pin(pin)
        if not self._cap['pwm']:
            raise ValueError('GPIO%d does not support PWM' % self._number)
        self._freq = 5000
        self._duty = 0
        self._invert = bool(invert)
        self._configure(freq, duty_u16, duty_ns, invert)

    def _configure(self, freq, duty_u16, duty_ns, invert):
        freq = int(freq)
        if freq <= 0:
            raise ValueError('freq must be positive')
        self._freq = freq
        self._invert = bool(invert)
        if duty_ns is not None:
            period_ns = 1000000000.0 / freq
            if duty_ns < 0 or duty_ns > period_ns:
                raise ValueError('duty_ns out of range')
            duty_u16 = int(duty_ns * freq * 65535.0 / 1000000000.0)
        duty_u16 = int(duty_u16)
        if duty_u16 < 0 or duty_u16 > 65535:
            raise ValueError('duty_u16 out of range')
        self._duty = duty_u16
        self._write()

    def _write(self):
        ratio = self._duty / 65535.0
        if self._invert:
            ratio = 1.0 - ratio
        _settle(_edu_bridge.pwmWrite(self._number, ratio, self._freq))

    def init(self, freq=5000, duty_u16=0, *, duty_ns=None, invert=False):
        self._configure(freq, duty_u16, duty_ns, invert)
        return None

    def freq(self, value=None):
        if value is None:
            return self._freq
        value = int(value)
        if value <= 0:
            raise ValueError('freq must be positive')
        self._freq = value
        self._write()
        return None

    def duty_u16(self, value=None):
        if value is None:
            return self._duty
        value = int(value)
        if value < 0 or value > 65535:
            raise ValueError('duty_u16 out of range')
        self._duty = value
        self._write()
        return None

    def duty(self, value=None):
        if value is None:
            return (self._duty * 1023 + 32767) // 65535
        self.duty_u16(int(value) * 65535 // 1023)
        return None

    def duty_ns(self, value=None):
        if value is None:
            return int(self._duty * (1000000000.0 / self._freq) / 65535.0)
        value = int(value)
        period_ns = 1000000000.0 / self._freq
        if value < 0 or value > period_ns:
            raise ValueError('duty_ns out of range')
        self.duty_u16(int(value * self._freq * 65535.0 / 1000000000.0))
        return None

    def deinit(self):
        self._duty = 0
        self._write()
        return None


class Timer:
    ONE_SHOT = 0
    PERIODIC = 1

    def __init__(self, id=0, mode=-1, period=None, freq=None, callback=None):
        self._id = int(id)
        if self._id < 0:
            raise ValueError('invalid timer id')
        self._mode = self.PERIODIC
        self._active = False
        if mode != -1 or period is not None or freq is not None or callback is not None:
            if mode == -1:
                mode = self.PERIODIC
            self.init(mode=mode, period=period, freq=freq, callback=callback)

    def _period_from(self, period, freq):
        if period is None:
            if freq is None:
                raise ValueError('period or freq is required')
            freq = float(freq)
            if freq <= 0:
                raise ValueError('freq must be positive')
            return 1000.0 / freq
        period = float(period)
        if period <= 0:
            raise ValueError('period must be positive')
        return period

    def init(self, mode=PERIODIC, period=None, freq=None, callback=None):
        if mode not in (self.ONE_SHOT, self.PERIODIC):
            raise ValueError('invalid timer mode')
        if callback is not None and not callable(callback):
            raise ValueError('callback must be callable')
        period_ms = self._period_from(period, freq)
        self._mode = mode
        self._active = True
        _TIMERS[self._id] = (self, callback, mode == self.PERIODIC)
        _edu_bridge.timerStart(self._id, period_ms, mode == self.PERIODIC)
        return None

    def deinit(self):
        self._active = False
        _edu_bridge.timerStop(self._id)
        _TIMERS.pop(self._id, None)
        return None


class I2C:
    def __init__(self, id=0, *, scl=None, sda=None, freq=400000):
        self._id = int(id)
        self._freq = int(freq)
        self._scl = 22
        self._sda = 21
        self.init(scl=scl, sda=sda, freq=freq)

    def init(self, *, scl=None, sda=None, freq=400000):
        scl_number = self._scl if scl is None else _parse_pin(scl)[0]
        sda_number = self._sda if sda is None else _parse_pin(sda)[0]
        if scl_number == sda_number:
            raise ValueError('I2C scl and sda must use different pins')
        self._scl = scl_number
        self._sda = sda_number
        self._freq = int(freq)
        return None

    def writeto(self, addr, buf, stop=True):
        addr = int(addr)
        if addr < 0 or addr > 127:
            raise ValueError('invalid I2C address')
        data = bytes([addr << 1]) + _to_bytes(buf)
        _transfer('I2C', self._id, data)
        return len(data) - 1

    def readfrom(self, addr, nbytes, stop=True):
        addr = int(addr)
        nbytes = int(nbytes)
        if addr < 0 or addr > 127:
            raise ValueError('invalid I2C address')
        if nbytes < 0:
            raise ValueError('invalid read length')
        data = _transfer('I2C', self._id, bytes([(addr << 1) | 1]))
        return data[:nbytes]

    def writeto_mem(self, addr, memaddr, buf, addrsize=8):
        header = _register_bytes(memaddr, addrsize)
        data = bytes([int(addr) << 1]) + header + _to_bytes(buf)
        _transfer('I2C', self._id, data)
        return None

    def readfrom_mem(self, addr, memaddr, nbytes, addrsize=8):
        header = _register_bytes(memaddr, addrsize)
        _transfer('I2C', self._id, bytes([int(addr) << 1]) + header)
        data = _transfer('I2C', self._id, bytes([(int(addr) << 1) | 1]))
        return data[:int(nbytes)]


class SPI:
    def __init__(self, id=0, baudrate=1000000, *, polarity=0, phase=0, bits=8, firstbit=0, sck=None, mosi=None, miso=None):
        self._id = int(id)
        self._baudrate = int(baudrate)
        self._bits = int(bits)
        self._polarity = int(polarity)
        self._phase = int(phase)
        self._firstbit = int(firstbit)

    def write(self, buf):
        _transfer('SPI', self._id, _to_bytes(buf))
        return None

    def read(self, nbytes, write=0x00):
        nbytes = int(nbytes)
        if nbytes < 0:
            raise ValueError('invalid read length')
        fill = int(write) & 0xff
        data = _transfer('SPI', self._id, bytes([fill]) * nbytes)
        return data[:nbytes]

    def write_readinto(self, write_buf, read_buf):
        data = _transfer('SPI', self._id, _to_bytes(write_buf))
        length = len(data)
        if length > len(read_buf):
            length = len(read_buf)
        read_buf[:length] = data[:length]
        return None


class UART:
    def __init__(self, id=1, baudrate=115200, bits=8, parity=None, stop=1, *, tx=None, rx=None, rxbuf=None):
        self._id = int(id)
        self._baudrate = int(baudrate)
        self._bits = int(bits)
        self._parity = parity
        self._stop = int(stop)

    def write(self, buf):
        data = _to_bytes(buf)
        _transfer('UART', self._id, data)
        return len(data)

    def read(self, nbytes=None):
        data = _transfer('UART', self._id, b'')
        if len(data) == 0:
            return None
        if nbytes is None:
            return data
        return data[:int(nbytes)]

    def readinto(self, buf):
        data = _transfer('UART', self._id, b'')
        if len(data) == 0:
            return None
        length = len(data)
        if length > len(buf):
            length = len(buf)
        buf[:length] = data[:length]
        return length


def _to_bytes(data):
    if isinstance(data, str):
        return data.encode('utf-8')
    if isinstance(data, (bytes, bytearray)):
        return bytes(data)
    return bytes(data)


def _register_bytes(value, addrsize):
    value = int(value)
    if addrsize == 8:
        return bytes([value & 0xff])
    if addrsize == 16:
        return bytes([(value >> 8) & 0xff, value & 0xff])
    raise ValueError('addrsize must be 8 or 16')


def _transfer(bus, bus_id, data):
    payload = _settle(_edu_bridge.transfer(bus, bus_id, ujson.dumps(list(data))))
    return bytes(payload)


def _dispatch_timer(timer_id):
    global _IN_TIMER
    entry = _TIMERS.get(timer_id)
    if entry is None:
        _edu_bridge.timerStop(timer_id)
        return
    timer, callback, periodic = entry
    if not periodic:
        _TIMERS.pop(timer_id, None)
    if callback is not None:
        _IN_TIMER = True
        try:
            callback(timer)
        finally:
            _IN_TIMER = False


def _fire_due_timers():
    if _IN_TIMER:
        return
    while True:
        timer_id = _edu_bridge.takeDueTimer()
        if timer_id < 0:
            return
        _dispatch_timer(timer_id)


def _sleep_ms(ms):
    if ms <= 0:
        return
    target = _edu_bridge.now() + ms / 1000.0
    while True:
        _fire_due_timers()
        now = _edu_bridge.now()
        if now >= target - 1e-9:
            return
        due = _edu_bridge.nextTimerDue()
        deadline = target
        if due >= 0 and due < deadline and due > now:
            deadline = due
        if deadline <= now:
            deadline = target
        _settle(_edu_bridge.sleepUntil(deadline))


class _TimeModule:
    __name__ = 'time'

    def ticks_ms(self):
        return int(_edu_bridge.now() * 1000.0) & _TICKS_MAX

    def ticks_us(self):
        return int(_edu_bridge.now() * 1000000.0) & _TICKS_MAX

    def ticks_cpu(self):
        return self.ticks_us()

    def ticks_add(self, ticks, delta):
        return (ticks + delta) & _TICKS_MAX

    def ticks_diff(self, ticks1, ticks2):
        diff = (ticks1 - ticks2) & _TICKS_MAX
        if diff >= _TICKS_HALF:
            diff -= _TICKS_PERIOD
        return diff

    def sleep(self, seconds):
        _sleep_ms(seconds * 1000.0)

    def sleep_ms(self, ms):
        _sleep_ms(ms)

    def sleep_us(self, us):
        _sleep_ms(us / 1000.0)

    def time(self):
        return int(_edu_bridge.now())

    def time_ns(self):
        return int(_edu_bridge.now() * 1000000000.0)


class _MachineModule:
    __name__ = 'machine'

    Pin = Pin
    ADC = ADC
    PWM = PWM
    Timer = Timer
    I2C = I2C
    SPI = SPI
    UART = UART


def _trace_point():
    global _STEPS
    _STEPS += 1
    if _STEPS >= 16:
        count = _STEPS
        _STEPS = 0
        remaining = _edu_bridge.consumeLines(count)
        _fire_due_timers()
        if remaining <= 0:
            _settle(_edu_bridge.yieldBoundary())


def _trace(frame, event, arg):
    if event == 'call':
        if frame.f_code.co_filename.startswith('/user/'):
            _trace_point()
            return _trace
        return None
    if event != 'line':
        return _trace
    if not frame.f_code.co_filename.startswith('/user/'):
        return None
    _trace_point()
    return _trace


_MACHINE = _MachineModule()
_TIME = _TimeModule()
sys.modules['machine'] = _MACHINE
sys.modules['time'] = _TIME
sys.modules['utime'] = _TIME
sys.settrace(_trace)
`

export const PROGRAM_RUNNER_PY = String.raw`
import sys
import ujson
import _edu_bridge

_INFO = ujson.loads(_edu_bridge.entryInfo())
for _dir in _INFO['dirs']:
    sys.path.insert(0, _dir)
__import__(_INFO['module'])
`
