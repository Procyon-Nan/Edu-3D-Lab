import { ESP32_PIN_DEFINITIONS } from '@edu/assets/esp32'

const pwmPins = ESP32_PIN_DEFINITIONS
  .filter(pin => pin.capabilities.pwm)
  .map(pin => Number(pin.id.slice(2)))

export const LEDC_HEADER = String.raw`#pragma once
#include <stdint.h>

bool ledcAttach(uint8_t pin, uint32_t freq, uint8_t resolution);
bool ledcAttachChannel(uint8_t pin, uint32_t freq, uint8_t resolution, uint8_t channel);
bool ledcWrite(uint8_t pin, uint32_t duty);
bool ledcWriteChannel(uint8_t channel, uint32_t duty);
uint32_t ledcRead(uint8_t pin);
uint32_t ledcReadFreq(uint8_t pin);
uint32_t ledcChangeFrequency(uint8_t pin, uint32_t freq, uint8_t resolution);
bool ledcDetach(uint8_t pin);
`

export const SLEEP_HEADER = String.raw`#pragma once
#include <stdint.h>

typedef int esp_err_t;
#define ESP_OK 0
#define ESP_ERR_INVALID_ARG 0x102
#define ESP_ERR_INVALID_STATE 0x103
enum esp_sleep_wakeup_cause_t { ESP_SLEEP_WAKEUP_UNDEFINED = 0, ESP_SLEEP_WAKEUP_TIMER = 4 };
esp_err_t esp_sleep_enable_timer_wakeup(uint64_t time_in_us);
esp_err_t esp_light_sleep_start();
esp_sleep_wakeup_cause_t esp_sleep_get_wakeup_cause();
`

export const ESP32_RUNTIME = String.raw`
#include "esp_sleep.h"

struct PwmChannel {
  uint32_t frequency;
  uint8_t bits;
  uint32_t duty;
  uint8_t pinCount;
};

static constexpr uint8_t pwmPins[] = { ${pwmPins.join(', ')} };
static constexpr uint8_t channelCount = 16;
static PwmChannel channels[channelCount];
static PwmChannel* attached[${Math.max(...pwmPins) + 1}];

static PwmChannel* channelAt(uint8_t pin) {
  return pin < sizeof(attached) / sizeof(attached[0]) ? attached[pin] : nullptr;
}

static void writePwm(uint8_t pin, const PwmChannel& channel) {
  flushAllSerial();
  const uint32_t top = (1u << channel.bits) - 1;
  arduino_host_write(pin, channel.frequency, static_cast<double>(channel.duty) / top);
}

bool ledcAttachChannel(uint8_t pin, uint32_t freq, uint8_t resolution, uint8_t channel) {
  if (channel >= channelCount || !freq || !resolution || resolution > 20 || channelAt(pin)) return false;
  for (const auto gpio : pwmPins) {
    if (gpio != pin) continue;
    auto& timer = channels[channel];
    if (!timer.pinCount) timer = {freq, resolution, 0, 0};
    ++timer.pinCount;
    attached[pin] = &timer;
    writePwm(pin, timer);
    return true;
  }
  return false;
}

bool ledcAttach(uint8_t pin, uint32_t freq, uint8_t resolution) {
  for (uint8_t i = 0; i < channelCount; ++i) {
    if (!channels[i].pinCount) return ledcAttachChannel(pin, freq, resolution, i);
  }
  return false;
}

static bool drive(PwmChannel& timer, uint32_t duty) {
  const uint32_t top = (1u << timer.bits) - 1;
  timer.duty = duty > top ? top : duty;
  for (const auto pin : pwmPins) {
    if (attached[pin] == &timer) writePwm(pin, timer);
  }
  return true;
}

bool ledcWrite(uint8_t pin, uint32_t duty) {
  auto* timer = channelAt(pin);
  return timer && drive(*timer, duty);
}

bool ledcWriteChannel(uint8_t channel, uint32_t duty) {
  return channel < channelCount && channels[channel].pinCount && drive(channels[channel], duty);
}

uint32_t ledcRead(uint8_t pin) {
  auto* timer = channelAt(pin);
  return timer ? timer->duty : 0;
}

uint32_t ledcReadFreq(uint8_t pin) {
  return ledcRead(pin) ? attached[pin]->frequency : 0;
}

uint32_t ledcChangeFrequency(uint8_t pin, uint32_t freq, uint8_t resolution) {
  auto* timer = channelAt(pin);
  if (!timer || !freq || !resolution || resolution > 20) return 0;
  timer->frequency = freq;
  timer->bits = resolution;
  drive(*timer, timer->duty);
  return freq;
}

bool ledcDetach(uint8_t pin) {
  auto* timer = channelAt(pin);
  if (!timer) return false;
  --timer->pinCount;
  attached[pin] = nullptr;
  digitalWrite(pin, LOW);
  return true;
}

static uint64_t wakeDelayUs;
static esp_sleep_wakeup_cause_t wakeCause = ESP_SLEEP_WAKEUP_UNDEFINED;

esp_err_t esp_sleep_enable_timer_wakeup(uint64_t time_in_us) {
  if (!time_in_us) return ESP_ERR_INVALID_ARG;
  wakeDelayUs = time_in_us;
  return ESP_OK;
}

esp_err_t esp_light_sleep_start() {
  if (!wakeDelayUs) return ESP_ERR_INVALID_STATE;
  flushAllSerial();
  arduino_host_sleep(wakeDelayUs / 1000000.0);
  wakeCause = ESP_SLEEP_WAKEUP_TIMER;
  return ESP_OK;
}

esp_sleep_wakeup_cause_t esp_sleep_get_wakeup_cause() {
  return wakeCause;
}
`
