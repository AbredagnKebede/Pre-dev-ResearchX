import {
  LLMOutputValidationError,
  isRetryableError,
} from '../llm/errors/llm.errors';
import {
  EvidenceGroundingValidationError,
  RetrievalEvidenceUnavailableError,
  RetrievalTransientError,
} from './retrieval.errors';

describe('retrieval errors', () => {
  it('RetrievalEvidenceUnavailableError carries a failure code and is an LLM validation error', () => {
    const err = new RetrievalEvidenceUnavailableError(
      'no evidence',
      'RETRIEVAL_NO_SOURCES'
    );
    expect(err).toBeInstanceOf(LLMOutputValidationError);
    expect(err.name).toBe('RetrievalEvidenceUnavailableError');
    expect(err.failureCode).toBe('RETRIEVAL_NO_SOURCES');
    expect(err.message).toBe('no evidence');
  });

  it('RetrievalEvidenceUnavailableError defaults its failure code', () => {
    const err = new RetrievalEvidenceUnavailableError('default code');
    expect(err.failureCode).toBe('RETRIEVAL_EVIDENCE_UNAVAILABLE');
  });

  it('EvidenceGroundingValidationError preserves the grounding issue list', () => {
    const err = new EvidenceGroundingValidationError('grounding failed', [
      'claims[0] references unknown evidence ID "x".',
    ]);
    expect(err).toBeInstanceOf(LLMOutputValidationError);
    expect(err.name).toBe('EvidenceGroundingValidationError');
    expect(err.issues).toHaveLength(1);
    expect(err.issues[0]).toContain('unknown evidence ID');
  });

  it('RetrievalTransientError is retryable via isRetryableError', () => {
    const err = new RetrievalTransientError(
      'Brave timeout',
      'RETRIEVAL_SEARCH_TRANSIENT'
    );
    expect(err.name).toBe('RetrievalTransientError');
    expect(err.retryable).toBe(true);
    expect(isRetryableError(err)).toBe(true);
    expect(err.failureCode).toBe('RETRIEVAL_SEARCH_TRANSIENT');
  });

  it('RetrievalTransientError defaults failureCode when omitted', () => {
    const err = new RetrievalTransientError('Brave timeout');
    expect(err.failureCode).toBe('RETRIEVAL_TRANSIENT');
    expect((err as Error & { cause?: unknown }).cause).toBeUndefined();
  });

  it('RetrievalTransientError preserves the axios cause for diagnostics', () => {
    const cause = new Error('ECONNABORTED');
    const err = new RetrievalTransientError(
      'Brave timeout',
      'RETRIEVAL_SEARCH_TRANSIENT',
      cause
    );
    expect((err as Error & { cause?: unknown }).cause).toBe(cause);
  });
});
