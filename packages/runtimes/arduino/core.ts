import { ESP32_RUNTIME, LEDC_HEADER, SLEEP_HEADER } from './esp32'

export interface ArduinoRuntimeFile {
  readonly path: string
  readonly content: string
}

export const ARDUINO_CORE_VERSION = '1.2.0'

const ARDUINO_H = String.raw`#ifndef ARDUINO_H
#define ARDUINO_H

#include <stdint.h>
#include <stddef.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include <stdio.h>
#include <stdarg.h>
#include <limits.h>
#include <stdbool.h>

#define ARDUINO 10819
#define ARDUINO_ESP32 1

#define HIGH 0x1
#define LOW 0x0

#define DEC 10
#define HEX 16
#define OCT 8
#define BIN 2

#define INPUT 0x0
#define OUTPUT 0x1
#define INPUT_PULLUP 0x2
#define INPUT_PULLDOWN 0x3
#define ANALOG 0x4

#define LED_BUILTIN 2

#define PI 3.1415926535897932384626433832795
#define HALF_PI 1.5707963267948966192313216916398
#define TWO_PI 6.283185307179586476925286766559
#define DEG_TO_RAD 0.017453292519943295769236907684886
#define RAD_TO_DEG 57.295779513082320876798154814105

#define bitRead(value, bit) (((value) >> (bit)) & 0x01)
#define bitSet(value, bit) ((value) |= (1UL << (bit)))
#define bitClear(value, bit) ((value) &= ~(1UL << (bit)))
#define bitWrite(value, bit, bitvalue) ((bitvalue) ? bitSet(value, bit) : bitClear(value, bit))
#define bit(b) (1UL << (b))

#define lowByte(w) ((uint8_t)((w) & 0xff))
#define highByte(w) ((uint8_t)((w) >> 8))
#define word(h, l) ((uint16_t)((((uint16_t)(h)) << 8) + (lowByte(l))))

typedef uint8_t byte;
typedef bool boolean;
typedef uint16_t word;

#define interrupts() ((void)0)
#define noInterrupts() ((void)0)
#define clockCyclesPerMicrosecond() (1L)
#define clockCyclesToMicroseconds(a) ((a) / clockCyclesPerMicrosecond())
#define microsecondsToClockCycles(a) ((a) * clockCyclesPerMicrosecond())

template <class A, class B>
constexpr auto min(A a, B b) -> decltype(a < b ? a : b) {
  return a < b ? a : b;
}

template <class A, class B>
constexpr auto max(A a, B b) -> decltype(a > b ? a : b) {
  return a > b ? a : b;
}

template <class T, class L, class H>
constexpr T constrain(T amount, L low, H high) {
  return amount < low ? static_cast<T>(low) : (amount > high ? static_cast<T>(high) : amount);
}

constexpr long map(long x, long inMin, long inMax, long outMin, long outMax) {
  return (inMax == inMin)
    ? outMin
    : (x - inMin) * (outMax - outMin) / (inMax - inMin) + outMin;
}

template <class T>
constexpr T sq(T x) {
  return x * x;
}

constexpr double radians(double degrees) {
  return degrees * DEG_TO_RAD;
}

constexpr double degrees(double radiansValue) {
  return radiansValue * RAD_TO_DEG;
}

#include "pgmspace.h"
#include "Print.h"
#include "WString.h"
#include "HardwareSerial.h"
#include "esp32-hal-ledc.h"

void pinMode(uint8_t pin, uint8_t mode);
void digitalWrite(uint8_t pin, uint8_t value);
int digitalRead(uint8_t pin);
int analogRead(uint8_t pin);
void analogWrite(uint8_t pin, int value);
void eduServoWrite(uint8_t pin, int pulseUs);
void analogReadResolution(uint8_t bits);
void analogWriteResolution(uint8_t bits);

void delay(unsigned long ms);
void delayMicroseconds(unsigned int us);
unsigned long millis();
unsigned long micros();
void yield();

long random();
long random(long maxValue);
long random(long minValue, long maxValue);
void randomSeed(unsigned long seed);

void setup();
void loop();

#endif
`

const PRINT_H = String.raw`#ifndef PRINT_H
#define PRINT_H

#include <stdint.h>
#include <stddef.h>
#include <stdarg.h>

class String;

class Print {
public:
  virtual ~Print();
  virtual size_t write(uint8_t value) = 0;
  virtual size_t write(const uint8_t* buffer, size_t size);
  size_t write(const char* text);
  virtual void flush();

  size_t print(const char* text);
  size_t print(const String& text);
  size_t print(char value);
  size_t print(unsigned char value, int base = 10);
  size_t print(int value, int base = 10);
  size_t print(unsigned int value, int base = 10);
  size_t print(long value, int base = 10);
  size_t print(unsigned long value, int base = 10);
  size_t print(long long value, int base = 10);
  size_t print(unsigned long long value, int base = 10);
  size_t print(double value, int digits = 2);

  size_t println();
  size_t println(const char* text);
  size_t println(const String& text);
  size_t println(char value);
  size_t println(unsigned char value, int base = 10);
  size_t println(int value, int base = 10);
  size_t println(unsigned int value, int base = 10);
  size_t println(long value, int base = 10);
  size_t println(unsigned long value, int base = 10);
  size_t println(long long value, int base = 10);
  size_t println(unsigned long long value, int base = 10);
  size_t println(double value, int digits = 2);

  size_t printf(const char* format, ...);
  size_t vprintf(const char* format, va_list args);

private:
  size_t printUnsigned(unsigned long long value, unsigned char base);
  size_t printSigned(long long value, unsigned char base);
};

#endif
`

const WSTRING_H = String.raw`#ifndef WSTRING_H
#define WSTRING_H

#include <stdint.h>
#include <stddef.h>

class String {
public:
  String();
  String(const char* text);
  String(const String& other);
  String(String&& other) noexcept;
  String(char value);
  String(unsigned char value, unsigned char base = 10);
  String(int value, unsigned char base = 10);
  String(unsigned int value, unsigned char base = 10);
  String(long value, unsigned char base = 10);
  String(unsigned long value, unsigned char base = 10);
  String(long long value, unsigned char base = 10);
  String(unsigned long long value, unsigned char base = 10);
  String(float value, unsigned int decimalPlaces = 2);
  String(double value, unsigned int decimalPlaces = 2);
  ~String();

  String& operator=(const String& other);
  String& operator=(String&& other) noexcept;
  String& operator=(const char* text);

  unsigned int length() const;
  bool isEmpty() const;
  const char* c_str() const;
  char charAt(unsigned int index) const;
  void setCharAt(unsigned int index, char value);
  char operator[](unsigned int index) const;
  char& operator[](unsigned int index);

  bool concat(const String& other);
  bool concat(const char* text);
  bool concat(char value);
  String& operator+=(const String& other);
  String& operator+=(const char* text);
  String& operator+=(char value);
  String& operator+=(unsigned char value);
  String& operator+=(int value);
  String& operator+=(unsigned int value);
  String& operator+=(long value);
  String& operator+=(unsigned long value);
  String& operator+=(long long value);
  String& operator+=(unsigned long long value);
  String& operator+=(float value);
  String& operator+=(double value);

  bool equals(const String& other) const;
  bool equals(const char* text) const;
  bool equalsIgnoreCase(const String& other) const;
  bool equalsIgnoreCase(const char* text) const;
  int compareTo(const String& other) const;
  bool operator==(const String& other) const;
  bool operator==(const char* text) const;
  bool operator!=(const String& other) const;
  bool operator!=(const char* text) const;
  bool operator<(const String& other) const;
  bool operator>(const String& other) const;
  bool operator<=(const String& other) const;
  bool operator>=(const String& other) const;

  bool startsWith(const String& prefix) const;
  bool startsWith(const char* prefix) const;
  bool endsWith(const String& suffix) const;
  bool endsWith(const char* suffix) const;

  int indexOf(char ch, unsigned int fromIndex = 0) const;
  int indexOf(const String& text, unsigned int fromIndex = 0) const;
  int indexOf(const char* text, unsigned int fromIndex = 0) const;
  int lastIndexOf(char ch, unsigned int fromIndex = 0) const;
  int lastIndexOf(char ch) const;
  int lastIndexOf(const String& text, unsigned int fromIndex = 0) const;
  int lastIndexOf(const char* text, unsigned int fromIndex = 0) const;

  String substring(unsigned int beginIndex) const;
  String substring(unsigned int beginIndex, unsigned int endIndex) const;

  long toInt() const;
  float toFloat() const;
  double toDouble() const;

  void toUpperCase();
  void toLowerCase();
  void trim();
  void replace(char find, char replacement);
  void replace(const String& find, const String& replacement);
  void remove(unsigned int index);
  void remove(unsigned int index, unsigned int count);
  void reserve(unsigned int size);

private:
  char* buffer_;
  unsigned int length_;
  unsigned int capacity_;

  void ensureCapacity(unsigned int required);
  void setLength(unsigned int newLength);
  static void appendNumber(String& target, unsigned long long value, unsigned char base);
  static void appendSigned(String& target, long long value, unsigned char base);
};

String operator+(const String& left, const String& right);

#endif
`

const HARDWARE_SERIAL_H = String.raw`#ifndef HARDWARE_SERIAL_H
#define HARDWARE_SERIAL_H

#include "Print.h"

class HardwareSerial : public Print {
public:
  explicit HardwareSerial(unsigned char port = 0);
  void begin(unsigned long baud);
  void end();
  int available();
  int read();
  int peek();
  void flush() override;
  size_t write(uint8_t value) override;
  size_t write(const uint8_t* buffer, size_t size) override;
  operator bool() const;

private:
  static const unsigned int TRANSFER_BUFFER_SIZE = 128;
  static const unsigned int RECEIVE_BUFFER_SIZE = 128;
  unsigned char port_;
  unsigned char txBuffer_[TRANSFER_BUFFER_SIZE];
  unsigned int txLength_;
  unsigned char rxBuffer_[RECEIVE_BUFFER_SIZE];
  unsigned int rxHead_;
  unsigned int rxTail_;
  unsigned int rxCount_;

  void flushBuffer();
  void pushReceived(const unsigned char* data, unsigned int length);
  void appendTransmit(unsigned char value);
};

extern HardwareSerial Serial;
extern HardwareSerial Serial1;
extern HardwareSerial Serial2;

#endif
`

const PGMSPACE_H = String.raw`#ifndef PGMSPACE_H
#define PGMSPACE_H

#include <stdint.h>
#include <string.h>

#define PROGMEM
#define PGM_P const char*
#define PGM_VOID_P const void*
#define PSTR(s) (s)
#define F(s) (s)

#define pgm_read_byte(addr) (*(const unsigned char*)(addr))
#define pgm_read_word(addr) (*(const uint16_t*)(addr))
#define pgm_read_dword(addr) (*(const uint32_t*)(addr))
#define pgm_read_float(addr) (*(const float*)(addr))
#define pgm_read_ptr(addr) (*(const void* const*)(addr))

#define strlen_P strlen
#define strcpy_P strcpy
#define strncpy_P strncpy
#define strcat_P strcat
#define strncat_P strncat
#define strcmp_P strcmp
#define strncmp_P strncmp
#define memcpy_P memcpy
#define memcmp_P memcmp
#define memchr_P memchr

#endif
`

const WIRE_H = String.raw`#ifndef WIRE_H
#define WIRE_H

#include <stdint.h>
#include <stddef.h>
#include "Print.h"

#define WIRE_BUFFER_LENGTH 256

class TwoWire : public Print {
public:
  explicit TwoWire(uint8_t bus = 0);

  bool begin(int sda = -1, int scl = -1, uint32_t frequency = 0);
  void end();
  void setClock(uint32_t frequency);

  void beginTransmission(uint8_t address);
  uint8_t endTransmission(bool sendStop = true);
  size_t requestFrom(uint8_t address, size_t quantity, bool sendStop = true);

  using Print::write;
  size_t write(uint8_t value) override;
  size_t write(int value);
  size_t write(const uint8_t* data, size_t quantity) override;
  int available();
  int read();
  int peek();
  void flush() override;

private:
  uint8_t bus_;
  uint8_t address_;
  uint8_t txBuffer_[WIRE_BUFFER_LENGTH];
  size_t txLength_;
  uint8_t rxBuffer_[WIRE_BUFFER_LENGTH];
  size_t rxHead_;
  size_t rxTail_;
  size_t rxCount_;
  bool transmitting_;
  uint32_t clock_;
};

extern TwoWire Wire;
extern TwoWire Wire1;

#endif
`

const SPI_H = String.raw`#ifndef SPI_H
#define SPI_H

#include <stdint.h>
#include <stddef.h>

#define LSBFIRST 0
#define MSBFIRST 1

#define SPI_MODE0 0x00
#define SPI_MODE1 0x01
#define SPI_MODE2 0x02
#define SPI_MODE3 0x03

class SPISettings {
public:
  SPISettings();
  SPISettings(uint32_t clock, uint8_t bitOrder, uint8_t dataMode);

  uint32_t clock;
  uint8_t bitOrder;
  uint8_t dataMode;
};

class SPIClass {
public:
  explicit SPIClass(uint8_t bus = 0);

  void begin(int8_t sck = -1, int8_t miso = -1, int8_t mosi = -1, int8_t ss = -1);
  void end();
  void beginTransaction(SPISettings settings);
  void endTransaction();
  void setBitOrder(uint8_t bitOrder);
  void setDataMode(uint8_t dataMode);
  void setFrequency(uint32_t frequency);

  uint8_t transfer(uint8_t data);
  uint16_t transfer16(uint16_t data);
  void transfer(void* data, size_t count);
  void transfer(const void* tx, void* rx, size_t count);

private:
  uint8_t bus_;
  SPISettings settings_;
};

extern SPIClass SPI;

#endif
`

const RUNTIME_CPP = String.raw`#include <Arduino.h>
#include "Wire.h"
#include "SPI.h"

extern "C" {
__attribute__((import_module("arduino"), import_name("now")))
double arduino_host_now();

__attribute__((import_module("arduino"), import_name("read")))
int arduino_host_read(int pin, int kind);

__attribute__((import_module("arduino"), import_name("write")))
void arduino_host_write(int pin, int pwmHz, double value);

__attribute__((import_module("arduino"), import_name("sleep")))
void arduino_host_sleep(double seconds);

__attribute__((import_module("arduino"), import_name("serial_transfer")))
int arduino_host_serial_transfer(int port, const unsigned char* tx, int txLength,
                                 unsigned char* rx, int rxMax);

__attribute__((import_module("arduino"), import_name("transfer")))
int arduino_host_transfer(int bus, int id, const unsigned char* tx, int txLength,
                          unsigned char* rx, int rxMax);

__attribute__((import_module("arduino"), import_name("boundary")))
void arduino_host_boundary();
}

static uint8_t g_pinModes[64];
static uint8_t g_analogReadBits = 12;
static uint8_t g_analogWriteBits = 8;
static uint32_t g_randomState = 0x8f3a51c7u;

static void flushAllSerial() {
  Serial.flush();
  Serial1.flush();
  Serial2.flush();
}

HardwareSerial Serial(0);
HardwareSerial Serial1(1);
HardwareSerial Serial2(2);
TwoWire Wire(0);
TwoWire Wire1(1);
SPIClass SPI(0);

TwoWire::TwoWire(uint8_t bus)
    : bus_(bus),
      address_(0),
      txBuffer_(),
      txLength_(0),
      rxBuffer_(),
      rxHead_(0),
      rxTail_(0),
      rxCount_(0),
      transmitting_(false),
      clock_(100000) {}

bool TwoWire::begin(int sda, int scl, uint32_t frequency) {
  (void)sda;
  (void)scl;
  if (frequency > 0) {
    clock_ = frequency;
  }
  return true;
}

void TwoWire::end() {
  transmitting_ = false;
  txLength_ = 0;
  rxHead_ = 0;
  rxTail_ = 0;
  rxCount_ = 0;
}

void TwoWire::setClock(uint32_t frequency) {
  if (frequency > 0) {
    clock_ = frequency;
  }
}

void TwoWire::beginTransmission(uint8_t address) {
  address_ = address;
  txLength_ = 0;
  transmitting_ = true;
}

size_t TwoWire::write(uint8_t value) {
  if (!transmitting_ || txLength_ >= WIRE_BUFFER_LENGTH) {
    return 0;
  }
  txBuffer_[txLength_++] = value;
  return 1;
}

size_t TwoWire::write(int value) {
  return write(static_cast<uint8_t>(value));
}

size_t TwoWire::write(const uint8_t* data, size_t quantity) {
  size_t written = 0;
  for (size_t index = 0; index < quantity; ++index) {
    written += write(data[index]);
  }
  return written;
}

uint8_t TwoWire::endTransmission(bool sendStop) {
  (void)sendStop;
  if (!transmitting_) {
    return 4;
  }
  flushAllSerial();
  unsigned char tx[1 + WIRE_BUFFER_LENGTH];
  tx[0] = static_cast<unsigned char>((address_ << 1) & 0xfe);
  for (size_t index = 0; index < txLength_; ++index) {
    tx[index + 1] = txBuffer_[index];
  }
  unsigned char rx[1];
  arduino_host_transfer(
      0,
      static_cast<int>(bus_),
      tx,
      static_cast<int>(txLength_ + 1),
      rx,
      0);
  txLength_ = 0;
  transmitting_ = false;
  return 0;
}

size_t TwoWire::requestFrom(uint8_t address, size_t quantity, bool sendStop) {
  (void)sendStop;
  flushAllSerial();
  rxHead_ = 0;
  rxTail_ = 0;
  rxCount_ = 0;
  if (quantity == 0) {
    return 0;
  }
  size_t requested = quantity > WIRE_BUFFER_LENGTH ? WIRE_BUFFER_LENGTH : quantity;
  unsigned char tx[1];
  tx[0] = static_cast<unsigned char>(((address << 1) | 1) & 0xff);
  int received = arduino_host_transfer(
      0,
      static_cast<int>(bus_),
      tx,
      1,
      rxBuffer_,
      static_cast<int>(requested));
  if (received <= 0) {
    return 0;
  }
  if (static_cast<size_t>(received) > requested) {
    received = static_cast<int>(requested);
  }
  rxCount_ = static_cast<size_t>(received);
  rxTail_ = rxCount_ % WIRE_BUFFER_LENGTH;
  return rxCount_;
}

int TwoWire::available() {
  return static_cast<int>(rxCount_);
}

int TwoWire::read() {
  if (rxCount_ == 0) {
    return -1;
  }
  unsigned char value = rxBuffer_[rxHead_];
  rxHead_ = (rxHead_ + 1) % WIRE_BUFFER_LENGTH;
  --rxCount_;
  return static_cast<int>(value);
}

int TwoWire::peek() {
  if (rxCount_ == 0) {
    return -1;
  }
  return static_cast<int>(rxBuffer_[rxHead_]);
}

void TwoWire::flush() {}

SPISettings::SPISettings()
    : clock(1000000), bitOrder(MSBFIRST), dataMode(SPI_MODE0) {}

SPISettings::SPISettings(uint32_t clockValue, uint8_t bitOrderValue, uint8_t dataModeValue)
    : clock(clockValue), bitOrder(bitOrderValue), dataMode(dataModeValue) {}

SPIClass::SPIClass(uint8_t bus) : bus_(bus), settings_() {}

void SPIClass::begin(int8_t sck, int8_t miso, int8_t mosi, int8_t ss) {
  (void)sck;
  (void)miso;
  (void)mosi;
  (void)ss;
}

void SPIClass::end() {}

void SPIClass::beginTransaction(SPISettings settings) {
  settings_ = settings;
}

void SPIClass::endTransaction() {}

void SPIClass::setBitOrder(uint8_t bitOrder) {
  settings_.bitOrder = bitOrder;
}

void SPIClass::setDataMode(uint8_t dataMode) {
  settings_.dataMode = dataMode;
}

void SPIClass::setFrequency(uint32_t frequency) {
  settings_.clock = frequency;
}

uint8_t SPIClass::transfer(uint8_t data) {
  flushAllSerial();
  unsigned char tx[1] = {data};
  unsigned char rx[1] = {0};
  int received = arduino_host_transfer(1, static_cast<int>(bus_), tx, 1, rx, 1);
  return received > 0 ? rx[0] : 0;
}

uint16_t SPIClass::transfer16(uint16_t data) {
  flushAllSerial();
  unsigned char tx[2];
  unsigned char rx[2] = {0, 0};
  if (settings_.bitOrder == LSBFIRST) {
    tx[0] = static_cast<unsigned char>(data & 0xff);
    tx[1] = static_cast<unsigned char>((data >> 8) & 0xff);
  } else {
    tx[0] = static_cast<unsigned char>((data >> 8) & 0xff);
    tx[1] = static_cast<unsigned char>(data & 0xff);
  }
  int received = arduino_host_transfer(1, static_cast<int>(bus_), tx, 2, rx, 2);
  if (received < 2) {
    return 0;
  }
  if (settings_.bitOrder == LSBFIRST) {
    return static_cast<uint16_t>((static_cast<uint16_t>(rx[1]) << 8) | rx[0]);
  }
  return static_cast<uint16_t>((static_cast<uint16_t>(rx[0]) << 8) | rx[1]);
}

void SPIClass::transfer(void* data, size_t count) {
  if (count == 0) {
    return;
  }
  flushAllSerial();
  unsigned char* buffer = static_cast<unsigned char*>(data);
  arduino_host_transfer(
      1,
      static_cast<int>(bus_),
      buffer,
      static_cast<int>(count),
      buffer,
      static_cast<int>(count));
}

void SPIClass::transfer(const void* tx, void* rx, size_t count) {
  if (count == 0) {
    return;
  }
  flushAllSerial();
  arduino_host_transfer(
      1,
      static_cast<int>(bus_),
      static_cast<const unsigned char*>(tx),
      static_cast<int>(count),
      static_cast<unsigned char*>(rx),
      static_cast<int>(count));
}

Print::~Print() {}

size_t Print::write(const uint8_t* buffer, size_t size) {
  if (buffer == nullptr) {
    return 0;
  }
  size_t written = 0;
  for (size_t index = 0; index < size; ++index) {
    written += write(buffer[index]);
  }
  return written;
}

size_t Print::write(const char* text) {
  if (text == nullptr) {
    return 0;
  }
  return write(reinterpret_cast<const uint8_t*>(text), strlen(text));
}

void Print::flush() {}

size_t Print::printUnsigned(unsigned long long value, unsigned char base) {
  if (base < 2 || base > 36) {
    base = 10;
  }
  char buffer[65];
  unsigned int index = 0;
  do {
    unsigned int digit = static_cast<unsigned int>(value % base);
    buffer[index++] = static_cast<char>(digit < 10 ? ('0' + digit) : ('a' + digit - 10));
    value /= base;
  } while (value != 0);
  size_t written = 0;
  while (index > 0) {
    written += write(static_cast<uint8_t>(buffer[--index]));
  }
  return written;
}

size_t Print::printSigned(long long value, unsigned char base) {
  if (base != 10) {
    return printUnsigned(static_cast<unsigned long long>(value), base);
  }
  if (value < 0) {
    size_t written = write(static_cast<uint8_t>('-'));
    unsigned long long magnitude = static_cast<unsigned long long>(-(value + 1)) + 1ULL;
    return written + printUnsigned(magnitude, base);
  }
  return printUnsigned(static_cast<unsigned long long>(value), base);
}

size_t Print::print(const char* text) {
  return write(text);
}

size_t Print::print(const String& text) {
  return write(reinterpret_cast<const uint8_t*>(text.c_str()), text.length());
}

size_t Print::print(char value) {
  return write(static_cast<uint8_t>(value));
}

size_t Print::print(unsigned char value, int base) {
  return printUnsigned(value, static_cast<unsigned char>(base));
}

size_t Print::print(int value, int base) {
  return printSigned(value, static_cast<unsigned char>(base));
}

size_t Print::print(unsigned int value, int base) {
  return printUnsigned(value, static_cast<unsigned char>(base));
}

size_t Print::print(long value, int base) {
  return printSigned(value, static_cast<unsigned char>(base));
}

size_t Print::print(unsigned long value, int base) {
  return printUnsigned(value, static_cast<unsigned char>(base));
}

size_t Print::print(long long value, int base) {
  return printSigned(value, static_cast<unsigned char>(base));
}

size_t Print::print(unsigned long long value, int base) {
  return printUnsigned(value, static_cast<unsigned char>(base));
}

size_t Print::print(double value, int digits) {
  if (digits < 0) {
    digits = 0;
  }
  if (digits > 10) {
    digits = 10;
  }
  char buffer[64];
  int written = snprintf(buffer, sizeof(buffer), "%.*f", digits, value);
  if (written <= 0) {
    return 0;
  }
  if (static_cast<size_t>(written) >= sizeof(buffer)) {
    written = static_cast<int>(sizeof(buffer) - 1);
  }
  return write(reinterpret_cast<const uint8_t*>(buffer), static_cast<size_t>(written));
}

size_t Print::println() {
  return write("\r\n");
}

size_t Print::println(const char* text) {
  return print(text) + println();
}

size_t Print::println(const String& text) {
  return print(text) + println();
}

size_t Print::println(char value) {
  return print(value) + println();
}

size_t Print::println(unsigned char value, int base) {
  return print(value, base) + println();
}

size_t Print::println(int value, int base) {
  return print(value, base) + println();
}

size_t Print::println(unsigned int value, int base) {
  return print(value, base) + println();
}

size_t Print::println(long value, int base) {
  return print(value, base) + println();
}

size_t Print::println(unsigned long value, int base) {
  return print(value, base) + println();
}

size_t Print::println(long long value, int base) {
  return print(value, base) + println();
}

size_t Print::println(unsigned long long value, int base) {
  return print(value, base) + println();
}

size_t Print::println(double value, int digits) {
  return print(value, digits) + println();
}

size_t Print::vprintf(const char* format, va_list args) {
  va_list copy;
  va_copy(copy, args);
  int needed = vsnprintf(nullptr, 0, format, copy);
  va_end(copy);
  if (needed < 0) {
    return 0;
  }
  char* buffer = static_cast<char*>(malloc(static_cast<size_t>(needed) + 1));
  if (buffer == nullptr) {
    return 0;
  }
  vsnprintf(buffer, static_cast<size_t>(needed) + 1, format, args);
  size_t written = write(reinterpret_cast<const uint8_t*>(buffer), static_cast<size_t>(needed));
  free(buffer);
  return written;
}

size_t Print::printf(const char* format, ...) {
  va_list args;
  va_start(args, format);
  size_t written = vprintf(format, args);
  va_end(args);
  return written;
}

void HardwareSerial::appendTransmit(unsigned char value) {
  txBuffer_[txLength_++] = value;
  if (value == '\n' || txLength_ >= TRANSFER_BUFFER_SIZE) {
    flushBuffer();
  }
}

size_t HardwareSerial::write(uint8_t value) {
  appendTransmit(value);
  return 1;
}

size_t HardwareSerial::write(const uint8_t* buffer, size_t size) {
  if (buffer == nullptr) {
    return 0;
  }
  for (size_t index = 0; index < size; ++index) {
    appendTransmit(buffer[index]);
  }
  return size;
}

void HardwareSerial::begin(unsigned long baud) {
  (void)baud;
}

void HardwareSerial::end() {
  flush();
}

HardwareSerial::operator bool() const {
  return true;
}

void HardwareSerial::flush() {
  flushBuffer();
}

void HardwareSerial::flushBuffer() {
  if (txLength_ == 0) {
    return;
  }
  unsigned char received[32];
  int receivedCount = arduino_host_serial_transfer(
      static_cast<int>(port_), txBuffer_, static_cast<int>(txLength_), received, 32);
  txLength_ = 0;
  if (receivedCount > 0) {
    pushReceived(received, static_cast<unsigned int>(receivedCount));
  }
}

void HardwareSerial::pushReceived(const unsigned char* data, unsigned int length) {
  for (unsigned int index = 0; index < length && rxCount_ < RECEIVE_BUFFER_SIZE; ++index) {
    rxBuffer_[rxTail_] = data[index];
    rxTail_ = (rxTail_ + 1) % RECEIVE_BUFFER_SIZE;
    ++rxCount_;
  }
}

int HardwareSerial::available() {
  return static_cast<int>(rxCount_);
}

int HardwareSerial::read() {
  if (rxCount_ == 0) {
    return -1;
  }
  unsigned char value = rxBuffer_[rxHead_];
  rxHead_ = (rxHead_ + 1) % RECEIVE_BUFFER_SIZE;
  --rxCount_;
  return static_cast<int>(value);
}

int HardwareSerial::peek() {
  if (rxCount_ == 0) {
    return -1;
  }
  return static_cast<int>(rxBuffer_[rxHead_]);
}

HardwareSerial::HardwareSerial(unsigned char port)
    : port_(port),
      txBuffer_(),
      txLength_(0),
      rxBuffer_(),
      rxHead_(0),
      rxTail_(0),
      rxCount_(0) {}

String::String() : buffer_(nullptr), length_(0), capacity_(0) {}

String::String(const char* text) : buffer_(nullptr), length_(0), capacity_(0) {
  *this = text;
}

String::String(const String& other) : buffer_(nullptr), length_(0), capacity_(0) {
  *this = other;
}

String::String(String&& other) noexcept
    : buffer_(other.buffer_), length_(other.length_), capacity_(other.capacity_) {
  other.buffer_ = nullptr;
  other.length_ = 0;
  other.capacity_ = 0;
}

String::String(char value) : buffer_(nullptr), length_(0), capacity_(0) {
  *this += value;
}

String::String(unsigned char value, unsigned char base) : buffer_(nullptr), length_(0), capacity_(0) {
  appendNumber(*this, value, base);
}

String::String(int value, unsigned char base) : buffer_(nullptr), length_(0), capacity_(0) {
  appendSigned(*this, value, base);
}

String::String(unsigned int value, unsigned char base) : buffer_(nullptr), length_(0), capacity_(0) {
  appendNumber(*this, value, base);
}

String::String(long value, unsigned char base) : buffer_(nullptr), length_(0), capacity_(0) {
  appendSigned(*this, value, base);
}

String::String(unsigned long value, unsigned char base) : buffer_(nullptr), length_(0), capacity_(0) {
  appendNumber(*this, value, base);
}

String::String(long long value, unsigned char base) : buffer_(nullptr), length_(0), capacity_(0) {
  appendSigned(*this, value, base);
}

String::String(unsigned long long value, unsigned char base)
    : buffer_(nullptr), length_(0), capacity_(0) {
  appendNumber(*this, value, base);
}

String::String(float value, unsigned int decimalPlaces)
    : buffer_(nullptr), length_(0), capacity_(0) {
  if (decimalPlaces > 10) {
    decimalPlaces = 10;
  }
  char formatted[64];
  int written = snprintf(formatted, sizeof(formatted), "%.*f", static_cast<int>(decimalPlaces),
                         static_cast<double>(value));
  if (written > 0) {
    if (static_cast<size_t>(written) >= sizeof(formatted)) {
      written = static_cast<int>(sizeof(formatted) - 1);
    }
    reserve(static_cast<unsigned int>(written) + 1);
    memcpy(buffer_, formatted, static_cast<size_t>(written));
    setLength(static_cast<unsigned int>(written));
  }
}

String::String(double value, unsigned int decimalPlaces)
    : buffer_(nullptr), length_(0), capacity_(0) {
  if (decimalPlaces > 10) {
    decimalPlaces = 10;
  }
  char formatted[64];
  int written = snprintf(formatted, sizeof(formatted), "%.*f", static_cast<int>(decimalPlaces), value);
  if (written > 0) {
    if (static_cast<size_t>(written) >= sizeof(formatted)) {
      written = static_cast<int>(sizeof(formatted) - 1);
    }
    reserve(static_cast<unsigned int>(written) + 1);
    memcpy(buffer_, formatted, static_cast<size_t>(written));
    setLength(static_cast<unsigned int>(written));
  }
}

String::~String() {
  free(buffer_);
}

void String::ensureCapacity(unsigned int required) {
  if (required <= capacity_) {
    return;
  }
  unsigned int next = capacity_ == 0 ? 16 : capacity_ * 2;
  while (next < required) {
    next *= 2;
  }
  char* resized = static_cast<char*>(realloc(buffer_, next));
  if (resized == nullptr) {
    abort();
  }
  buffer_ = resized;
  capacity_ = next;
}

void String::setLength(unsigned int newLength) {
  ensureCapacity(newLength + 1);
  length_ = newLength;
  buffer_[length_] = '\0';
}

void String::appendNumber(String& target, unsigned long long value, unsigned char base) {
  if (base < 2 || base > 36) {
    base = 10;
  }
  char digits[65];
  unsigned int count = 0;
  do {
    unsigned int digit = static_cast<unsigned int>(value % base);
    digits[count++] = static_cast<char>(digit < 10 ? ('0' + digit) : ('a' + digit - 10));
    value /= base;
  } while (value != 0);
  while (count > 0) {
    target += digits[--count];
  }
}

void String::appendSigned(String& target, long long value, unsigned char base) {
  if (base != 10) {
    appendNumber(target, static_cast<unsigned long long>(value), base);
    return;
  }
  if (value < 0) {
    target += '-';
    unsigned long long magnitude = static_cast<unsigned long long>(-(value + 1)) + 1ULL;
    appendNumber(target, magnitude, base);
    return;
  }
  appendNumber(target, static_cast<unsigned long long>(value), base);
}

String& String::operator=(const String& other) {
  if (this == &other) {
    return *this;
  }
  setLength(other.length_);
  if (length_ > 0) {
    memcpy(buffer_, other.buffer_, length_);
  }
  return *this;
}

String& String::operator=(String&& other) noexcept {
  if (this == &other) {
    return *this;
  }
  free(buffer_);
  buffer_ = other.buffer_;
  length_ = other.length_;
  capacity_ = other.capacity_;
  other.buffer_ = nullptr;
  other.length_ = 0;
  other.capacity_ = 0;
  return *this;
}

String& String::operator=(const char* text) {
  if (text == nullptr) {
    setLength(0);
    return *this;
  }
  unsigned int textLength = static_cast<unsigned int>(strlen(text));
  setLength(textLength);
  if (textLength > 0) {
    memcpy(buffer_, text, textLength);
  }
  return *this;
}

unsigned int String::length() const {
  return length_;
}

bool String::isEmpty() const {
  return length_ == 0;
}

const char* String::c_str() const {
  return buffer_ == nullptr ? "" : buffer_;
}

char String::charAt(unsigned int index) const {
  return index < length_ ? buffer_[index] : '\0';
}

void String::setCharAt(unsigned int index, char value) {
  if (index < length_) {
    buffer_[index] = value;
  }
}

char String::operator[](unsigned int index) const {
  return charAt(index);
}

char& String::operator[](unsigned int index) {
  ensureCapacity(length_ + 1);
  if (buffer_ == nullptr) {
    setLength(0);
  }
  if (index >= length_) {
    return buffer_[length_];
  }
  return buffer_[index];
}

void String::reserve(unsigned int size) {
  ensureCapacity(size);
}

bool String::concat(const String& other) {
  if (other.length_ == 0) {
    return true;
  }
  unsigned int originalLength = length_;
  setLength(length_ + other.length_);
  memmove(buffer_ + originalLength, other.buffer_, other.length_);
  buffer_[length_] = '\0';
  return true;
}

bool String::concat(const char* text) {
  if (text == nullptr) {
    return false;
  }
  return concat(String(text));
}

bool String::concat(char value) {
  char single[2] = {value, '\0'};
  return concat(String(single));
}

String& String::operator+=(const String& other) {
  concat(other);
  return *this;
}

String& String::operator+=(const char* text) {
  concat(text);
  return *this;
}

String& String::operator+=(char value) {
  concat(value);
  return *this;
}

String& String::operator+=(unsigned char value) {
  return *this += String(value);
}

String& String::operator+=(int value) {
  return *this += String(value);
}

String& String::operator+=(unsigned int value) {
  return *this += String(value);
}

String& String::operator+=(long value) {
  return *this += String(value);
}

String& String::operator+=(unsigned long value) {
  return *this += String(value);
}

String& String::operator+=(long long value) {
  return *this += String(value);
}

String& String::operator+=(unsigned long long value) {
  return *this += String(value);
}

String& String::operator+=(float value) {
  return *this += String(value);
}

String& String::operator+=(double value) {
  return *this += String(value);
}

bool String::equals(const String& other) const {
  return length_ == other.length_ &&
         (length_ == 0 || memcmp(buffer_, other.buffer_, length_) == 0);
}

bool String::equals(const char* text) const {
  if (text == nullptr) {
    return length_ == 0;
  }
  return equals(String(text));
}

static char lowerAscii(char value) {
  return (value >= 'A' && value <= 'Z') ? static_cast<char>(value - 'A' + 'a') : value;
}

bool String::equalsIgnoreCase(const String& other) const {
  if (length_ != other.length_) {
    return false;
  }
  for (unsigned int index = 0; index < length_; ++index) {
    if (lowerAscii(buffer_[index]) != lowerAscii(other.buffer_[index])) {
      return false;
    }
  }
  return true;
}

bool String::equalsIgnoreCase(const char* text) const {
  if (text == nullptr) {
    return length_ == 0;
  }
  return equalsIgnoreCase(String(text));
}

int String::compareTo(const String& other) const {
  unsigned int shared = length_ < other.length_ ? length_ : other.length_;
  int comparison = shared == 0 ? 0 : memcmp(buffer_, other.buffer_, shared);
  if (comparison != 0) {
    return comparison;
  }
  if (length_ == other.length_) {
    return 0;
  }
  return length_ < other.length_ ? -1 : 1;
}

bool String::operator==(const String& other) const {
  return equals(other);
}

bool String::operator==(const char* text) const {
  return equals(text);
}

bool String::operator!=(const String& other) const {
  return !equals(other);
}

bool String::operator!=(const char* text) const {
  return !equals(text);
}

bool String::operator<(const String& other) const {
  return compareTo(other) < 0;
}

bool String::operator>(const String& other) const {
  return compareTo(other) > 0;
}

bool String::operator<=(const String& other) const {
  return compareTo(other) <= 0;
}

bool String::operator>=(const String& other) const {
  return compareTo(other) >= 0;
}

bool String::startsWith(const String& prefix) const {
  return prefix.length_ <= length_ &&
         (prefix.length_ == 0 || memcmp(buffer_, prefix.buffer_, prefix.length_) == 0);
}

bool String::startsWith(const char* prefix) const {
  return prefix != nullptr && startsWith(String(prefix));
}

bool String::endsWith(const String& suffix) const {
  return suffix.length_ <= length_ &&
         (suffix.length_ == 0 ||
          memcmp(buffer_ + length_ - suffix.length_, suffix.buffer_, suffix.length_) == 0);
}

bool String::endsWith(const char* suffix) const {
  return suffix != nullptr && endsWith(String(suffix));
}

int String::indexOf(char ch, unsigned int fromIndex) const {
  if (fromIndex >= length_) {
    return -1;
  }
  for (unsigned int index = fromIndex; index < length_; ++index) {
    if (buffer_[index] == ch) {
      return static_cast<int>(index);
    }
  }
  return -1;
}

int String::indexOf(const String& text, unsigned int fromIndex) const {
  if (fromIndex > length_) {
    return -1;
  }
  if (text.length_ == 0) {
    return static_cast<int>(fromIndex);
  }
  const char* found = strstr(c_str() + fromIndex, text.c_str());
  return found == nullptr ? -1 : static_cast<int>(found - c_str());
}

int String::indexOf(const char* text, unsigned int fromIndex) const {
  return text == nullptr ? -1 : indexOf(String(text), fromIndex);
}

int String::lastIndexOf(char ch, unsigned int fromIndex) const {
  if (length_ == 0) {
    return -1;
  }
  unsigned int index = fromIndex < length_ ? fromIndex : length_ - 1;
  for (;;) {
    if (buffer_[index] == ch) {
      return static_cast<int>(index);
    }
    if (index == 0) {
      return -1;
    }
    --index;
  }
}

int String::lastIndexOf(char ch) const {
  return lastIndexOf(ch, length_ == 0 ? 0 : length_ - 1);
}

int String::lastIndexOf(const String& text, unsigned int fromIndex) const {
  if (text.length_ == 0) {
    return -1;
  }
  if (text.length_ > length_) {
    return -1;
  }
  unsigned int start = fromIndex < length_ ? fromIndex : length_ - 1;
  if (start + text.length_ > length_) {
    start = length_ - text.length_;
  }
  for (int index = static_cast<int>(start); index >= 0; --index) {
    if (memcmp(buffer_ + index, text.buffer_, text.length_) == 0) {
      return index;
    }
  }
  return -1;
}

int String::lastIndexOf(const char* text, unsigned int fromIndex) const {
  return text == nullptr ? -1 : lastIndexOf(String(text), fromIndex);
}

String String::substring(unsigned int beginIndex) const {
  return substring(beginIndex, length_);
}

String String::substring(unsigned int beginIndex, unsigned int endIndex) const {
  if (beginIndex > endIndex) {
    unsigned int swap = beginIndex;
    beginIndex = endIndex;
    endIndex = swap;
  }
  if (beginIndex >= length_) {
    return String();
  }
  if (endIndex > length_) {
    endIndex = length_;
  }
  String result;
  unsigned int count = endIndex - beginIndex;
  result.setLength(count);
  if (count > 0) {
    memcpy(result.buffer_, buffer_ + beginIndex, count);
  }
  return result;
}

long String::toInt() const {
  return strtol(c_str(), nullptr, 10);
}

float String::toFloat() const {
  return strtof(c_str(), nullptr);
}

double String::toDouble() const {
  return strtod(c_str(), nullptr);
}

void String::toUpperCase() {
  for (unsigned int index = 0; index < length_; ++index) {
    if (buffer_[index] >= 'a' && buffer_[index] <= 'z') {
      buffer_[index] = static_cast<char>(buffer_[index] - 'a' + 'A');
    }
  }
}

void String::toLowerCase() {
  for (unsigned int index = 0; index < length_; ++index) {
    if (buffer_[index] >= 'A' && buffer_[index] <= 'Z') {
      buffer_[index] = static_cast<char>(buffer_[index] - 'A' + 'a');
    }
  }
}

static bool isSpaceAscii(char value) {
  return value == ' ' || value == '\t' || value == '\n' || value == '\r' || value == '\f' || value == '\v';
}

void String::trim() {
  unsigned int start = 0;
  while (start < length_ && isSpaceAscii(buffer_[start])) {
    ++start;
  }
  unsigned int end = length_;
  while (end > start && isSpaceAscii(buffer_[end - 1])) {
    --end;
  }
  unsigned int count = end - start;
  if (start > 0 && count > 0) {
    memmove(buffer_, buffer_ + start, count);
  }
  setLength(count);
}

void String::replace(char find, char replacement) {
  for (unsigned int index = 0; index < length_; ++index) {
    if (buffer_[index] == find) {
      buffer_[index] = replacement;
    }
  }
}

void String::replace(const String& find, const String& replacement) {
  if (find.length_ == 0) {
    return;
  }
  String output;
  unsigned int index = 0;
  while (index < length_) {
    if (index + find.length_ <= length_ &&
        memcmp(buffer_ + index, find.buffer_, find.length_) == 0) {
      output += replacement;
      index += find.length_;
    } else {
      output += buffer_[index];
      ++index;
    }
  }
  *this = static_cast<String&&>(output);
}

void String::remove(unsigned int index) {
  remove(index, length_);
}

void String::remove(unsigned int index, unsigned int count) {
  if (index >= length_) {
    return;
  }
  if (count > length_ - index) {
    count = length_ - index;
  }
  memmove(buffer_ + index, buffer_ + index + count, length_ - index - count);
  setLength(length_ - count);
}

String operator+(const String& left, const String& right) {
  String result(left);
  result += right;
  return result;
}

void pinMode(uint8_t pin, uint8_t mode) {
  if (pin < sizeof(g_pinModes)) {
    g_pinModes[pin] = mode;
  }
}

void digitalWrite(uint8_t pin, uint8_t value) {
  flushAllSerial();
  arduino_host_write(static_cast<int>(pin), 0, value != LOW ? 1 : 0);
}

int digitalRead(uint8_t pin) {
  flushAllSerial();
  int value = arduino_host_read(static_cast<int>(pin), 0);
  return value != 0 ? HIGH : LOW;
}

int analogRead(uint8_t pin) {
  flushAllSerial();
  int raw = arduino_host_read(static_cast<int>(pin), 1);
  if (raw < 0) {
    raw = 0;
  }
  unsigned int value = static_cast<unsigned int>(raw);
  if (g_analogReadBits < 12) {
    value >>= (12 - g_analogReadBits);
  } else if (g_analogReadBits > 12) {
    value <<= (g_analogReadBits - 12);
  }
  unsigned int maxValue = (1u << g_analogReadBits) - 1u;
  if (value > maxValue) {
    value = maxValue;
  }
  return static_cast<int>(value);
}

void eduServoWrite(uint8_t pin, int pulseUs) {
  flushAllSerial();
  arduino_host_write(static_cast<int>(pin), 50, pulseUs / 20000.0);
}

void analogWrite(uint8_t pin, int value) {
  flushAllSerial();
  int maxValue = (1 << g_analogWriteBits) - 1;
  if (value < 0) {
    value = 0;
  }
  if (value > maxValue) {
    value = maxValue;
  }
  arduino_host_write(static_cast<int>(pin), 1000, static_cast<double>(value) / maxValue);
}

${ESP32_RUNTIME}

void analogReadResolution(uint8_t bits) {
  if (bits >= 1 && bits <= 20) {
    g_analogReadBits = bits;
  }
}

void analogWriteResolution(uint8_t bits) {
  if (bits >= 1 && bits <= 20) {
    g_analogWriteBits = bits;
  }
}

void delay(unsigned long ms) {
  if (ms == 0) {
    return;
  }
  flushAllSerial();
  arduino_host_sleep(static_cast<double>(ms) / 1000.0);
}

void delayMicroseconds(unsigned int us) {
  if (us == 0) {
    return;
  }
  flushAllSerial();
  arduino_host_sleep(static_cast<double>(us) / 1000000.0);
}

unsigned long micros() {
  double seconds = arduino_host_now();
  if (!(seconds > 0.0)) {
    return 0UL;
  }
  unsigned long long microsValue = static_cast<unsigned long long>(seconds * 1000000.0);
  return static_cast<unsigned long>(microsValue & 0xffffffffULL);
}

unsigned long millis() {
  double seconds = arduino_host_now();
  if (!(seconds > 0.0)) {
    return 0UL;
  }
  unsigned long long millisValue = static_cast<unsigned long long>(seconds * 1000.0);
  return static_cast<unsigned long>(millisValue & 0xffffffffULL);
}

void yield() {
  arduino_host_boundary();
}

long random() {
  uint32_t x = g_randomState;
  x ^= x << 13;
  x ^= x >> 17;
  x ^= x << 5;
  g_randomState = x;
  return static_cast<long>(x & 0x7fffffffUL);
}

long random(long maxValue) {
  if (maxValue <= 0) {
    return 0;
  }
  return static_cast<long>(static_cast<unsigned long>(random()) % static_cast<unsigned long>(maxValue));
}

long random(long minValue, long maxValue) {
  if (maxValue <= minValue) {
    return minValue;
  }
  unsigned long span = static_cast<unsigned long>(maxValue - minValue);
  return minValue + static_cast<long>(static_cast<unsigned long>(random()) % span);
}

void randomSeed(unsigned long seed) {
  if (seed != 0) {
    g_randomState = static_cast<uint32_t>(seed);
  }
}

alignas(8) static unsigned char g_asyncifyStack[262144];
alignas(8) static int g_asyncifyData[2];

extern "C" __attribute__((export_name("arduino_asyncify_stack"))) unsigned char* arduino_asyncify_stack() {
  return g_asyncifyStack;
}

extern "C" __attribute__((export_name("arduino_asyncify_stack_size"))) int arduino_asyncify_stack_size() {
  return static_cast<int>(sizeof(g_asyncifyStack));
}

extern "C" __attribute__((export_name("arduino_asyncify_data"))) int* arduino_asyncify_data() {
  return g_asyncifyData;
}

extern "C" __attribute__((export_name("arduino_run"))) void arduino_run() {
  setup();
  for (;;) {
    loop();
    arduino_host_boundary();
  }
}

__attribute__((weak)) void setup() {}
__attribute__((weak)) void loop() {}
`

export const ARDUINO_CORE_FILES: readonly ArduinoRuntimeFile[] = [
  { path: 'Arduino.h', content: ARDUINO_H },
  { path: 'Print.h', content: PRINT_H },
  { path: 'WString.h', content: WSTRING_H },
  { path: 'HardwareSerial.h', content: HARDWARE_SERIAL_H },
  { path: 'esp32-hal-ledc.h', content: LEDC_HEADER },
  { path: 'esp_sleep.h', content: SLEEP_HEADER },
  { path: 'Wire.h', content: WIRE_H },
  { path: 'SPI.h', content: SPI_H },
  { path: 'pgmspace.h', content: PGMSPACE_H },
  { path: 'avr/pgmspace.h', content: PGMSPACE_H },
  { path: 'arduino_runtime.cpp', content: RUNTIME_CPP },
]

export const ARDUINO_CORE_HEADERS: ReadonlySet<string> = new Set([
  'Arduino.h',
  'Print.h',
  'WString.h',
  'HardwareSerial.h',
  'esp32-hal-ledc.h',
  'esp_sleep.h',
  'Wire.h',
  'SPI.h',
  'pgmspace.h',
  'avr/pgmspace.h',
])

export const ARDUINO_CORE_SOURCES: readonly string[] = ['arduino_runtime.cpp']
