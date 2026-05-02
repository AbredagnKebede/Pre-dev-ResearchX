export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogContext {
  correlationId?: string;
  researchProjectId?: string;
  taskId?: string;
  worker?: string;
  jobId?: string;
  provider?: string;
  [key: string]: unknown;
}

const REDACTED = '[REDACTED]';
const SENSITIVE_KEY_PATTERN = /api[_-]?key|authorization|cookie|password|refresh[_-]?token|secret|token/i;

function normalizeError(error: Error): Record<string, unknown> {
  return {
    name: error.name,
    message: error.message,
    stack: error.stack,
    cause: error.cause instanceof Error ? normalizeError(error.cause) : error.cause,
  };
}

function redactSensitiveValue(key: string, value: unknown): unknown {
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
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([childKey, childValue]) => [
        childKey,
        redactSensitiveValue(childKey, childValue),
      ]),
    );
  }

  return value;
}

function sanitizeContext(context: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(context).map(([key, value]) => [key, redactSensitiveValue(key, value)]),
  );
}

export class StructuredLogger {
  constructor(private readonly baseContext: LogContext) {}

  child(additionalContext: LogContext): StructuredLogger {
    return new StructuredLogger({
      ...this.baseContext,
      ...additionalContext,
    });
  }

  debug(message: string, meta?: Record<string, unknown>): void {
    if ((process.env.LOG_LEVEL || 'info').toLowerCase() === 'debug') {
      this.log('debug', message, meta);
    }
  }

  info(message: string, meta?: Record<string, unknown>): void {
    this.log('info', message, meta);
  }

  warn(message: string, meta?: Record<string, unknown>): void {
    this.log('warn', message, meta);
  }

  error(message: string, meta?: Record<string, unknown>): void {
    this.log('error', message, meta);
  }

  private log(level: LogLevel, message: string, meta: Record<string, unknown> = {}): void {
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

export function createLogger(workerName: string, baseContext: LogContext = {}): StructuredLogger {
  return new StructuredLogger({
    worker: workerName,
    ...baseContext,
  });
}
