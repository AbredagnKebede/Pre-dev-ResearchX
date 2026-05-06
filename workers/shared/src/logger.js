"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.StructuredLogger = void 0;
exports.createLogger = createLogger;
const REDACTED = '[REDACTED]';
const SENSITIVE_KEY_PATTERN = /api[_-]?key|authorization|cookie|password|refresh[_-]?token|secret|token/i;
function normalizeError(error) {
    return {
        name: error.name,
        message: error.message,
        stack: error.stack,
        cause: error.cause instanceof Error ? normalizeError(error.cause) : error.cause,
    };
}
function redactSensitiveValue(key, value) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
        return REDACTED;
    }
    if (value instanceof Error) {
        return normalizeError(value);
    }
    if (Array.isArray(value)) {
        return value.map((item) => redactSensitiveValue(key, item));
    }
    if (value && typeof value === 'object') {
        return Object.fromEntries(Object.entries(value).map(([childKey, childValue]) => [
            childKey,
            redactSensitiveValue(childKey, childValue),
        ]));
    }
    return value;
}
function sanitizeContext(context) {
    return Object.fromEntries(Object.entries(context).map(([key, value]) => [key, redactSensitiveValue(key, value)]));
}
class StructuredLogger {
    baseContext;
    constructor(baseContext) {
        this.baseContext = baseContext;
    }
    child(additionalContext) {
        return new StructuredLogger({
            ...this.baseContext,
            ...additionalContext,
        });
    }
    debug(message, meta) {
        if ((process.env.LOG_LEVEL || 'info').toLowerCase() === 'debug') {
            this.log('debug', message, meta);
        }
    }
    info(message, meta) {
        this.log('info', message, meta);
    }
    warn(message, meta) {
        this.log('warn', message, meta);
    }
    error(message, meta) {
        this.log('error', message, meta);
    }
    log(level, message, meta = {}) {
        const entry = sanitizeContext({
            timestamp: new Date().toISOString(),
            level,
            message,
            ...this.baseContext,
            ...meta,
        });
        const output = `${JSON.stringify(entry)}\n`;
        if (level === 'error') {
            process.stderr.write(output);
            return;
        }
        process.stdout.write(output);
    }
}
exports.StructuredLogger = StructuredLogger;
function createLogger(workerName, baseContext = {}) {
    return new StructuredLogger({
        worker: workerName,
        ...baseContext,
    });
}
//# sourceMappingURL=logger.js.map