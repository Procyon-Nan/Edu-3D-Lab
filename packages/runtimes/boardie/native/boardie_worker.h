#ifndef BOARDIE_WORKER_H
#define BOARDIE_WORKER_H

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

// Clock set by the host before every slice (seconds).
void boardieHostSetClock(double nowSeconds, double untilSeconds);
uint64_t boardieHostNowUs(void);
uint32_t boardieHostMicros32(void);
uint32_t boardieHostMillis32(void);

// Host request kinds.
enum {
	BOARDIE_HOST_REQUEST_NONE = 0,
	BOARDIE_HOST_REQUEST_READ = 1,
	BOARDIE_HOST_REQUEST_WRITE = 2,
	BOARDIE_HOST_REQUEST_TRANSFER = 3
};

// Read modes (kind READ) and write modes (kind WRITE).
enum {
	BOARDIE_READ_DIGITAL = 0,
	BOARDIE_READ_ANALOG = 1
};

enum {
	BOARDIE_WRITE_DIGITAL = 0,
	BOARDIE_WRITE_PWM = 1,
	BOARDIE_WRITE_SERVO = 2
};

// Transfer buses.
enum {
	BOARDIE_BUS_I2C = 0,
	BOARDIE_BUS_SPI = 1
};

// Output streams for boardieHostOutputText.
enum {
	BOARDIE_OUTPUT_STDOUT = 1,
	BOARDIE_OUTPUT_STDERR = 2
};

// Pending host requests produced by the interpreter and primitives.
int boardieHostRequestKind(void);
int boardieHostRequestPin(void);
int boardieHostRequestMode(void);
double boardieHostRequestValue(void);
int boardieHostRequestBus(void);
const uint8_t *boardieHostRequestTransferData(void);
int boardieHostRequestTransferCount(void);

// Host replies.
int boardieHostReplyReady(void);
double boardieHostTakeReply(void);
const uint8_t *boardieHostTransferReplyData(void);
int boardieHostTransferReplyCount(void);
void boardieHostClearReply(void);
void boardieHostDeliverReply(double value);
void boardieHostDeliverTransferReply(int count);

void boardieHostBeginRead(int pin, int mode);
void boardieHostBeginWrite(int pin, double value, int mode);
int boardieHostBeginTransfer(int bus, const uint8_t *bytes, int count);
uint8_t *boardieHostTransferReplyBuffer(int count);

// Debug/serial output routed to the Worker callback.
void boardieHostOutputText(const char *text, int length, int stream);

// Fault reporting.
void boardieHostRecordFault(int errorCode, int taskChunkIndex, int chunkIndex, int location);
int boardieHostFaultOccurred(void);
int boardieHostFaultCode(void);
int boardieHostFaultTaskChunk(void);
int boardieHostFaultChunk(void);
int boardieHostFaultLocation(void);
void boardieHostClearFault(void);

// Next wake time in microseconds since simulation start (0 when none).
uint64_t boardieHostNextWakeUs(void);
void boardieHostSetNextWakeUs(uint64_t timeUs);

// Implemented by the patched Boardie primitives.
void boardiePrimsResetHostIo(void);

// Implemented by the patched upstream runtime.
void boardieVMClearProgram(void);
int boardieVMLoadChunk(int chunkIndex, int chunkType, const uint8_t *bytes, int byteCount);
void boardieVMStartAll(void);
void boardieVMStopAll(void);
int boardieRunTasks(int budget);
void boardieInterpreterResetHostIo(void);

#ifdef __cplusplus
}
#endif

#endif
