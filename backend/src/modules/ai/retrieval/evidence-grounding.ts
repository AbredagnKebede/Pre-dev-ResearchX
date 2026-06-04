import type { RetrievedEvidence, RetrievalResult } from './retrieval.types';
import { EvidenceContractSchema } from '../validation/schemas/agent-output.schemas';

export interface EvidenceGroundingResult {
  valid: boolean;
  errors: string[];
}

type EvidenceSourceLike = {
  id?: unknown;
  title?: unknown;
  url?: unknown;
  publisher?: unknown;
  retrieved_at?: unknown;
};

type EvidenceClaimLike = {
  claim?: unknown;
  confidence?: unknown;
  evidence_ids?: unknown;
};

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : undefined;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function isUsableUrl(value: string): boolean {
  try {
    new URL(value);
    return true;
  } catch {
    return false;
  }
}

export function formatEvidenceForPrompt(sources: RetrievedEvidence[]): string {
  if (sources.length === 0) {
    return '';
  }

  return [
    '',
    'Retrieved Evidence Context:',
    'Use ONLY the evidence IDs below when supporting factual claims.',
    'Your JSON response must include:',
    '- "sources": cited source references from this evidence list, including id, title, url, publisher, and retrieved_at',
    '- "claims": [{ "claim": string, "confidence": "low|medium|high", "evidence_ids": string[] }]',
    '- "assumptions": unsupported but important assumptions that should NOT be listed as claims',
    '- "limitations": research limits, uncertainty, or missing source caveats',
    '- "data_freshness": concise date/range represented by the cited evidence',
    '- "confidence": "low|medium|high" for the overall evidence-backed section',
    '',
    ...sources.map(source =>
      [
        `Evidence ID: ${source.id}`,
        `Title: ${source.title}`,
        `URL: ${source.url}`,
        `Publisher: ${source.publisher}`,
        `Retrieved At: ${source.retrieved_at}`,
        `Snippet: ${source.snippet ?? source.extracted_text ?? 'No snippet available'}`,
      ].join('\n')
    ),
  ].join('\n\n');
}

export function validateEvidenceGrounding(
  output: Record<string, unknown>,
  sources: RetrievedEvidence[]
): EvidenceGroundingResult {
  const errors: string[] = [];
  const sourceById = new Map(sources.map(source => [source.id, source]));
  const allowedIds = new Set(sourceById.keys());

  if (allowedIds.size === 0) {
    return {
      valid: false,
      errors: ['No retrieved evidence IDs are available for grounding.'],
    };
  }

  const contract = EvidenceContractSchema.safeParse(output);
  if (!contract.success) {
    return {
      valid: false,
      errors: contract.error.issues.map(
        issue =>
          `${issue.path.join('.') || 'evidence_contract'}: ${issue.message}`
      ),
    };
  }

  contract.data.claims.forEach((claim, index) => {
    for (const evidenceId of claim.evidence_ids) {
      const source = sourceById.get(evidenceId);

      if (!source) {
        errors.push(
          `claims[${index}] references unknown evidence ID "${evidenceId}".`
        );
        continue;
      }

      if (!source.url || !isUsableUrl(source.url)) {
        errors.push(
          `claims[${index}] cites evidence ID "${evidenceId}" without a valid retrieved source URL.`
        );
      }
      if (!source.retrieved_at) {
        errors.push(
          `claims[${index}] cites evidence ID "${evidenceId}" without retrieved_at metadata.`
        );
      }
    }
  });

  contract.data.sources.forEach((source, index) => {
    const retrievedSource = sourceById.get(source.id);
    if (!retrievedSource) {
      errors.push(
        `sources[${index}] references unknown evidence ID "${source.id}".`
      );
      return;
    }

    if (source.url && source.url !== retrievedSource.url) {
      errors.push(
        `sources[${index}].url does not match retrieved source metadata for "${source.id}".`
      );
    }
  });

  return {
    valid: errors.length === 0,
    errors,
  };
}

export function attachRetrievalAudit(
  output: Record<string, unknown>,
  retrievalResult: RetrievalResult
): Record<string, unknown> {
  return {
    ...output,
    retrieval_audit: {
      ...retrievalResult.metadata,
      sources: retrievalResult.sources,
    },
  };
}

export function formatEvidenceContractMarkdown(
  output: Record<string, unknown>,
  options: { headingLevel?: number } = {}
): string {
  const headingLevel = Math.min(Math.max(options.headingLevel ?? 2, 2), 4);
  const heading = '#'.repeat(headingLevel);
  const sourceHeading = '#'.repeat(Math.min(headingLevel + 1, 5));
  const claims = asArray(output.claims) as EvidenceClaimLike[];
  const assumptions = asArray(output.assumptions).filter(
    (item): item is string => typeof item === 'string' && item.trim().length > 0
  );
  const limitations = asArray(output.limitations).filter(
    (item): item is string => typeof item === 'string' && item.trim().length > 0
  );
  const outputSources = asArray(output.sources) as EvidenceSourceLike[];
  const auditSources = asArray(
    asRecord(output.retrieval_audit)?.sources
  ) as EvidenceSourceLike[];
  const sourceById = new Map<string, EvidenceSourceLike>();

  for (const source of [...outputSources, ...auditSources]) {
    if (typeof source.id === 'string' && source.id.trim()) {
      sourceById.set(source.id, { ...sourceById.get(source.id), ...source });
    }
  }

  const claimLines = claims
    .filter(
      claim => typeof claim.claim === 'string' && claim.claim.trim().length > 0
    )
    .map(claim => {
      const evidenceIds = asArray(claim.evidence_ids).filter(
        (id): id is string => typeof id === 'string' && id.trim().length > 0
      );
      const confidence =
        typeof claim.confidence === 'string'
          ? `; confidence: ${claim.confidence}`
          : '';
      return `- ${claim.claim}${confidence}; evidence: ${evidenceIds.join(', ') || 'none'}`;
    });

  const sourceIds = new Set<string>();
  for (const claim of claims) {
    for (const evidenceId of asArray(claim.evidence_ids)) {
      if (typeof evidenceId === 'string' && evidenceId.trim()) {
        sourceIds.add(evidenceId);
      }
    }
  }
  for (const source of outputSources) {
    if (typeof source.id === 'string' && source.id.trim()) {
      sourceIds.add(source.id);
    }
  }

  const sourceLines = Array.from(sourceIds).map(sourceId => {
    const source = sourceById.get(sourceId);
    if (!source) return `- [${sourceId}] Source metadata unavailable`;
    const title = typeof source.title === 'string' ? source.title : sourceId;
    const publisher =
      typeof source.publisher === 'string' ? `, ${source.publisher}` : '';
    const retrievedAt =
      typeof source.retrieved_at === 'string'
        ? `, retrieved ${source.retrieved_at}`
        : '';
    const url = typeof source.url === 'string' ? ` - ${source.url}` : '';
    return `- [${sourceId}] ${title}${publisher}${retrievedAt}${url}`;
  });

  const dataFreshness =
    typeof output.data_freshness === 'string'
      ? output.data_freshness
      : undefined;
  const confidence =
    typeof output.confidence === 'string' ? output.confidence : undefined;

  if (
    claimLines.length === 0 &&
    sourceLines.length === 0 &&
    assumptions.length === 0 &&
    limitations.length === 0 &&
    !dataFreshness &&
    !confidence
  ) {
    return '';
  }

  const sections: string[] = [`${heading} Evidence And Source Notes`];

  if (confidence || dataFreshness) {
    sections.push(
      [
        confidence ? `**Evidence Confidence:** ${confidence}` : undefined,
        dataFreshness ? `**Data Freshness:** ${dataFreshness}` : undefined,
      ]
        .filter(Boolean)
        .join('\n\n')
    );
  }

  if (claimLines.length > 0) {
    sections.push(
      `${sourceHeading} Evidence-Backed Claims\n\n${claimLines.join('\n')}`
    );
  }
  if (assumptions.length > 0) {
    sections.push(
      `${sourceHeading} Assumptions\n\n${assumptions.map(item => `- ${item}`).join('\n')}`
    );
  }
  if (limitations.length > 0) {
    sections.push(
      `${sourceHeading} Limitations\n\n${limitations.map(item => `- ${item}`).join('\n')}`
    );
  }
  if (sourceLines.length > 0) {
    sections.push(`${sourceHeading} Sources\n\n${sourceLines.join('\n')}`);
  }

  return sections.join('\n\n');
}
