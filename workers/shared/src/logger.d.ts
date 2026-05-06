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
export declare class StructuredLogger {
    private readonly baseContext;
    constructor(baseContext: LogContext);
    child(additionalContext: LogContext): StructuredLogger;
    debug(message: string, meta?: Record<string, unknown>): void;
    info(message: string, meta?: Record<string, unknown>): void;
    warn(message: string, meta?: Record<string, unknown>): void;
    error(message: string, meta?: Record<string, unknown>): void;
    private log;
}
export declare function createLogger(workerName: string, baseContext?: LogContext): StructuredLogger;
//# sourceMappingURL=logger.d.ts.map