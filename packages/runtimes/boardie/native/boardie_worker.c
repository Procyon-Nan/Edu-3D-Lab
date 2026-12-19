/* Worker adaptation for the MicroBlocks Boardie VM.
 *
 * The upstream interpreter is synchronous and runs on wall-clock time. This
 * file owns the simulation clock, pending host-I/O handshake, wake time,
 * output callback and fault record used by the patched interpreter in
 * interp.c / runtime.c and the Boardie primitives.
 */

#include <math.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <emscripten.h>

#include "mem.h"
#include "interp.h"
#include "persist.h"
#include "boardie_worker.h"

enum {
	BOARDIE_OUTCOME_BOUNDARY = 0,
	BOARDIE_OUTCOME_IO = 1,
	BOARDIE_OUTCOME_SLEEP = 2,
	BOARDIE_OUTCOME_COMPLETE = 3,
	BOARDIE_OUTCOME_FAULT = 4
};

static uint64_t simNowUs = 0;
static uint64_t nextWakeUs = 0;
static int requestKind = BOARDIE_HOST_REQUEST_NONE;
static int requestPin = 0;
static int requestMode = 0;
static int requestBus = BOARDIE_BUS_I2C;
static double requestValue = 0;
static uint8_t *requestTransferBytes = NULL;
static int requestTransferCount = 0;
static int replyReady = 0;
static double replyValue = 0;
static uint8_t *transferReplyBytes = NULL;
static int transferReplyCount = 0;
static int transferReplyCapacity = 0;
static int faultOccurred = 0;
static int faultCode = 0;
static int faultTaskChunk = 0;
static int faultChunk = 0;
static int faultLocation = 0;

EM_JS(void, boardieEmitOutput, (const char *text, int length, int stream), {
	if (Module['boardieOutput']) {
		Module['boardieOutput'](UTF8ToString(text, length), stream === 2 ? 'stderr' : 'stdout');
	}
});

void boardieHostOutputText(const char *text, int length, int stream) {
	if (length <= 0) return;
	boardieEmitOutput(text, length, stream);
}

void boardieHostSetClock(double nowSeconds, double untilSeconds) {
	(void) untilSeconds;
	simNowUs = (uint64_t) llround(nowSeconds * 1000000.0);
	if (simNowUs < 0) simNowUs = 0;
}

uint64_t boardieHostNowUs(void) { return simNowUs; }
uint32_t boardieHostMicros32(void) { return (uint32_t) (simNowUs & 0xFFFFFFFFULL); }
uint32_t boardieHostMillis32(void) { return boardieHostMicros32() / 1000u; }

int boardieHostRequestKind(void) { return requestKind; }
int boardieHostRequestPin(void) { return requestPin; }
int boardieHostRequestMode(void) { return requestMode; }
double boardieHostRequestValue(void) { return requestValue; }
int boardieHostRequestBus(void) { return requestBus; }
const uint8_t *boardieHostRequestTransferData(void) { return requestTransferBytes; }
int boardieHostRequestTransferCount(void) { return requestTransferCount; }

int boardieHostReplyReady(void) { return replyReady; }
double boardieHostTakeReply(void) { return replyValue; }
const uint8_t *boardieHostTransferReplyData(void) { return transferReplyBytes; }
int boardieHostTransferReplyCount(void) { return transferReplyCount; }

static void clearPendingRequest(void) {
	requestKind = BOARDIE_HOST_REQUEST_NONE;
	requestPin = 0;
	requestMode = 0;
	requestBus = BOARDIE_BUS_I2C;
	requestValue = 0;
	free(requestTransferBytes);
	requestTransferBytes = NULL;
	requestTransferCount = 0;
}

void boardieHostDeliverReply(double value) {
	replyReady = 1;
	replyValue = value;
	transferReplyCount = 0;
	requestKind = BOARDIE_HOST_REQUEST_NONE;
}

void boardieHostDeliverTransferReply(int count) {
	transferReplyCount = count;
	replyReady = 1;
	replyValue = 0;
	requestKind = BOARDIE_HOST_REQUEST_NONE;
}

void boardieHostClearReply(void) {
	replyReady = 0;
	replyValue = 0;
	transferReplyCount = 0;
}

uint8_t *boardieHostTransferReplyBuffer(int count) {
	if (count < 0) return NULL;
	if (count > transferReplyCapacity) {
		uint8_t *grown = (uint8_t *) realloc(transferReplyBytes, (size_t) count);
		if (!grown) return NULL;
		transferReplyBytes = grown;
		transferReplyCapacity = count;
	}
	return transferReplyBytes;
}

void boardieHostBeginRead(int pin, int mode) {
	clearPendingRequest();
	requestKind = BOARDIE_HOST_REQUEST_READ;
	requestPin = pin;
	requestMode = mode;
}

void boardieHostBeginWrite(int pin, double value, int mode) {
	clearPendingRequest();
	requestKind = BOARDIE_HOST_REQUEST_WRITE;
	requestPin = pin;
	requestMode = mode;
	requestValue = value;
}

int boardieHostBeginTransfer(int bus, const uint8_t *bytes, int count) {
	if (count < 0) return 0;
	uint8_t *copy = NULL;
	if (count > 0) {
		copy = (uint8_t *) malloc((size_t) count);
		if (!copy) return 0;
		memcpy(copy, bytes, (size_t) count);
	}
	clearPendingRequest();
	requestKind = BOARDIE_HOST_REQUEST_TRANSFER;
	requestBus = bus;
	requestTransferBytes = copy;
	requestTransferCount = count;
	return 1;
}

void boardieHostRecordFault(int errorCode, int taskChunkIndex, int chunkIndex, int location) {
	faultOccurred = 1;
	faultCode = errorCode;
	faultTaskChunk = taskChunkIndex;
	faultChunk = chunkIndex;
	faultLocation = location;
}

int boardieHostFaultOccurred(void) { return faultOccurred; }
int boardieHostFaultCode(void) { return faultCode; }
int boardieHostFaultTaskChunk(void) { return faultTaskChunk; }
int boardieHostFaultChunk(void) { return faultChunk; }
int boardieHostFaultLocation(void) { return faultLocation; }

void boardieHostClearFault(void) {
	faultOccurred = 0;
	faultCode = 0;
	faultTaskChunk = 0;
	faultChunk = 0;
	faultLocation = 0;
}

uint64_t boardieHostNextWakeUs(void) { return nextWakeUs; }
void boardieHostSetNextWakeUs(uint64_t timeUs) { nextWakeUs = timeUs; }

static void resetHostState(void) {
	clearPendingRequest();
	replyReady = 0;
	replyValue = 0;
	transferReplyCount = 0;
	nextWakeUs = 0;
	boardieHostClearFault();
	boardieInterpreterResetHostIo();
}

// Exported lifecycle API

EMSCRIPTEN_KEEPALIVE
void boardieInit(void) {
	resetHostState();
	memInit();
	primsInit();
	restoreScripts();
}

EMSCRIPTEN_KEEPALIVE
void boardieResetProgram(void) {
	resetHostState();
	boardieVMClearProgram();
}

EMSCRIPTEN_KEEPALIVE
int boardieLoadChunk(int chunkIndex, int chunkType, const uint8_t *bytes, int byteCount) {
	if (chunkIndex < 0 || chunkIndex >= MAX_CHUNKS) return 0;
	if (chunkType <= unusedChunk || chunkType > buttonsAandBHat) return 0;
	if (byteCount < 0 || (byteCount % 4) != 0) return 0;
	return boardieVMLoadChunk(chunkIndex, chunkType, bytes, byteCount) ? 1 : 0;
}

EMSCRIPTEN_KEEPALIVE
void boardieStart(void) {
	resetHostState();
	boardieVMStartAll();
}

EMSCRIPTEN_KEEPALIVE
void boardieStop(void) {
	resetHostState();
	boardieVMStopAll();
}

EMSCRIPTEN_KEEPALIVE
void boardieDeliverReply(double value) {
	boardieHostDeliverReply(value);
}

EMSCRIPTEN_KEEPALIVE
int boardieStep(int budget) {
	return boardieRunTasks(budget);
}

EMSCRIPTEN_KEEPALIVE
double boardieGetNextWakeSeconds(void) {
	return (double) nextWakeUs / 1000000.0;
}
