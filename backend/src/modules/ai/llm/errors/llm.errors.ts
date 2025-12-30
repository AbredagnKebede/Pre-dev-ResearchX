export class LLMProviderError extends Error {
  constructor(
    message: string,
    public readonly provider: string,
    public readonly statusCode?: number,
    public readonly originalError?: Error,
  ) {
    super(message);
    this.name = 'LLMProviderError';
    Error.captureStackTrace(this, this.constructor);
  }
}

export class LLMTimeoutError extends LLMProviderError {
  constructor(provider: string, timeoutMs: number, originalError?: Error) {
    super(
      `Request to ${provider} timed out after ${timeoutMs}ms`,
      provider,
      undefined,
      originalError,
    );
    this.name = 'LLMTimeoutError';
  }
}

export class LLMRateLimitError extends LLMProviderError {
  constructor(provider: string, retryAfter?: number, originalError?: Error) {
    super(
      `Rate limit exceeded for ${provider}${retryAfter ? `. Retry after ${retryAfter}s` : ''}`,
      provider,
      429,
      originalError,
    );
    this.name = 'LLMRateLimitError';
    this.retryAfter = retryAfter;
  }

  retryAfter?: number;
}

export class LLMValidationError extends LLMProviderError {
  constructor(provider: string, message: string, statusCode: number, originalError?: Error) {
    super(`Validation error for ${provider}: ${message}`, provider, statusCode, originalError);
    this.name = 'LLMValidationError';
  }
}

export class LLMServiceUnavailableError extends LLMProviderError {
  constructor(provider: string, originalError?: Error) {
    super(`Service unavailable for ${provider}`, provider, 503, originalError);
    this.name = 'LLMServiceUnavailableError';
  }
}

export class LLMAllProvidersFailedError extends Error {
  constructor(
    public readonly errors: Array<{ provider: string; error: Error }>,
  ) {
    super(
      `All LLM providers failed. Errors: ${errors.map((e) => `${e.provider}: ${e.error.message}`).join('; ')}`,
    );
    this.name = 'LLMAllProvidersFailedError';
    Error.captureStackTrace(this, this.constructor);
  }
}

export function isRetryableError(error: Error): boolean {
  if (error instanceof LLMTimeoutError) {
    return true;
  }
  if (error instanceof LLMRateLimitError) {
    return true;
  }
  if (error instanceof LLMServiceUnavailableError) {
    return true;
  }
  if (error instanceof LLMProviderError && error.statusCode) {
    return error.statusCode >= 500;
  }
  return false;
}

export function shouldFailover(error: Error): boolean {
  if (error instanceof LLMValidationError) {
    const statusCode = error.statusCode;
    if (statusCode === 401 || statusCode === 403) {
      return true;
    }
    // Other validation errors (400, 422, etc.) shouldn't failover
    return false;
  }
  if (error instanceof LLMProviderError && error.statusCode) {
    return error.statusCode >= 500 || error.statusCode === 429;
  }
  if (error instanceof LLMTimeoutError) {
    return true;
  }
  if (error instanceof LLMServiceUnavailableError) {
    return true;
  }
  return false;
}

