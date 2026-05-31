import {
  LLMBaseError,
  LLMOutputValidationError,
} from '../llm/errors/llm.errors';

export class RetrievalEvidenceUnavailableError extends LLMOutputValidationError {
  constructor(
    message: string,
    public readonly failureCode = 'RETRIEVAL_EVIDENCE_UNAVAILABLE'
  ) {
    super(message);
    this.name = 'RetrievalEvidenceUnavailableError';
  }
}

export class EvidenceGroundingValidationError extends LLMOutputValidationError {
  constructor(
    message: string,
    public readonly issues: string[]
  ) {
    super(message);
    this.name = 'EvidenceGroundingValidationError';
  }
}

/**
 * Infrastructure-level retrieval failure (Brave timeout, 429, 5xx).
 *
 * Extends `LLMBaseError` — not `LLMOutputValidationError` — so
 * `ExpertAgentService.isRetryable` and `task.processor` BullMQ retry gates
 * treat it like an LLM outage. Distinct from `RetrievalEvidenceUnavailableError`,
 * which means "no evidence to cite" and must never be retried into a hallucination.
 */
export class RetrievalTransientError extends LLMBaseError {
  override readonly retryable = true;

  constructor(
    message: string,
    public readonly failureCode = 'RETRIEVAL_TRANSIENT',
    cause?: unknown
  ) {
    super(message);
    this.name = 'RetrievalTransientError';
    if (cause !== undefined) {
      (this as Error & { cause?: unknown }).cause = cause;
    }
  }
}
