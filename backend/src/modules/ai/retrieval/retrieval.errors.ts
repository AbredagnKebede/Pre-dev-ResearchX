import { LLMOutputValidationError } from '../llm/errors/llm.errors';

export class RetrievalEvidenceUnavailableError extends LLMOutputValidationError {
  constructor(message: string, public readonly failureCode = 'RETRIEVAL_EVIDENCE_UNAVAILABLE') {
    super(message);
    this.name = 'RetrievalEvidenceUnavailableError';
  }
}

export class EvidenceGroundingValidationError extends LLMOutputValidationError {
  constructor(message: string, public readonly issues: string[]) {
    super(message);
    this.name = 'EvidenceGroundingValidationError';
  }
}
