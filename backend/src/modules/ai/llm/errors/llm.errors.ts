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

export class LLMResourceLimitError extends LLMProviderError {
  constructor(
    provider: string,
    public readonly limitType: 'size' | 'tokens' | 'credits' | 'quota',
    public override readonly statusCode: number,
    originalError?: Error,
  ) {
    const limitTypeMessages = {
      size: 'Request too large',
      tokens: 'Token limit exceeded',
      credits: 'Insufficient credits',
      quota: 'Quota exceeded',
    };

    super(
      `${limitTypeMessages[limitType]} for ${provider}`,
      provider,
      statusCode,
      originalError,
    );
    this.name = 'LLMResourceLimitError';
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
  // Resource limit errors → always failover (provider can't handle request)
  if (error instanceof LLMResourceLimitError) {
    return true;
  }

  // Rate limit errors → failover
  if (error instanceof LLMRateLimitError) {
    return true;
  }

  // Timeout errors → failover
  if (error instanceof LLMTimeoutError) {
    return true;
  }

  // Service unavailable → failover
  if (error instanceof LLMServiceUnavailableError) {
    return true;
  }

  // Validation errors - check specific status codes
  if (error instanceof LLMValidationError) {
    const statusCode = error.statusCode;
    // Auth errors → failover (try other provider with different credentials)
    if (statusCode === 401 || statusCode === 403) {
      return true;
    }
    if (statusCode === 404) return true;
    if (statusCode === 408) return true; // Request timeout from server
    // Resource limit status codes → failover
    if (statusCode === 413 || statusCode === 402 || statusCode === 409) {
      return true;
    }
    // True validation errors (400, 422, etc.) → no failover (request is malformed)
    return false;
  }

  // Generic provider errors
  if (error instanceof LLMProviderError && error.statusCode) {
    // 5xx errors → failover (server issues)
    if (error.statusCode >= 500) {
      return true;
    }
    // 429 rate limit → failover
    if (error.statusCode === 429) {
      return true;
    }
    if (error.statusCode === 404) return true;
    if (error.statusCode === 408) return true;
    // Resource limit status codes → failover
    if (error.statusCode === 413 || error.statusCode === 402 || error.statusCode === 409) {
      return true;
    }
    // 504 Gateway Timeout → failover
    if (error.statusCode === 504) {
      return true;
    }
  }

  return false;
}

