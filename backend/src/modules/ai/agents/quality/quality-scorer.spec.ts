/**
 * Step 16 — Quality scorer unit tests.
 *
 * Test matrix coverage:
 *   §7.14.a — quality scorer produces deterministic score for fixture inputs
 *   §7.14.b — score below threshold gives the processor an actionable quality gate signal
 *   §7.14.c — caller-side attempt guards can bound retries without changing scorer output
 */

import {
  createQualityFindings,
  scoreOutput,
  type QualityResult,
} from './quality-scorer';

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const GOOD_MARKDOWN = `
# Market Analysis

## Executive Summary

This section analyses the competitive landscape for a B2B SaaS product in the financial sector.

## Key Competitors

- Competitor A (https://competitora.com) — market leader with 40% share
- Competitor B (https://competitorb.com) — strong in EMEA region
- Competitor C (https://competitorc.com) — low-cost alternative

## Market Size

The total addressable market is estimated at $4.2B by 2026, growing at 12% CAGR.
Key growth drivers include regulatory pressure (https://regulation.example.com/details) and
enterprise digitisation initiatives.

## Regulatory Environment

Regulation ABC (https://abc-regulation.gov) requires firms to disclose...

## Strategic Recommendations

1. Focus on the mid-market segment ($10M–$100M ARR prospects)
2. Differentiate via compliance automation features
3. Expand APAC partnerships

## Conclusion

The market presents a strong opportunity for new entrants with a compliance-first approach.
`.repeat(3); // Repeat to get word count into the target range

const BAD_MARKDOWN = `
[INSERT CONTENT HERE]
TODO: add analysis
placeholder text goes here
`;

const LOW_STRUCTURE_MARKDOWN =
  'Some content without any headings or lists. '.repeat(50);

// ─── §7.14.a — deterministic scores ──────────────────────────────────────────

describe('Step 16.a §7.14.a — quality scorer is deterministic', () => {
  it('returns the same score for identical input called twice', () => {
    const result1 = scoreOutput(GOOD_MARKDOWN, 'market_analyst', {});
    const result2 = scoreOutput(GOOD_MARKDOWN, 'market_analyst', {});
    expect(result1.score).toBe(result2.score);
  });

  it('high-quality fixture scores above threshold (0.4)', () => {
    const result = scoreOutput(GOOD_MARKDOWN, 'market_analyst', {});
    expect(result.score).toBeGreaterThan(0.4);
    expect(result.belowThreshold).toBe(false);
  });

  it('placeholder fixture scores below threshold', () => {
    const result = scoreOutput(BAD_MARKDOWN, 'market_analyst', {});
    expect(result.score).toBeLessThan(0.4);
    expect(result.belowThreshold).toBe(true);
  });

  it('returns all five feature scores between 0 and 1', () => {
    const result = scoreOutput(GOOD_MARKDOWN, 'market_analyst', {});
    expect(result.features.length_score).toBeGreaterThanOrEqual(0);
    expect(result.features.length_score).toBeLessThanOrEqual(1);
    expect(result.features.completeness_score).toBeGreaterThanOrEqual(0);
    expect(result.features.completeness_score).toBeLessThanOrEqual(1);
    expect(result.features.placeholder_score).toBeGreaterThanOrEqual(0);
    expect(result.features.placeholder_score).toBeLessThanOrEqual(1);
    expect(result.features.citation_score).toBeGreaterThanOrEqual(0);
    expect(result.features.citation_score).toBeLessThanOrEqual(1);
    expect(result.features.structure_score).toBeGreaterThanOrEqual(0);
    expect(result.features.structure_score).toBeLessThanOrEqual(1);
  });

  it('stores the agentId on the result', () => {
    const result = scoreOutput(GOOD_MARKDOWN, 'tech_analyst', {});
    expect(result.agentId).toBe('tech_analyst');
  });
});

// ─── Length scoring ───────────────────────────────────────────────────────────

describe('Step 16.a — length_score feature', () => {
  it('penalises empty content with score 0', () => {
    const result = scoreOutput('', 'agent', {});
    expect(result.features.length_score).toBe(0);
  });

  it('gives score 1.0 when word count is within target range', () => {
    // ~600 words (in default range [300, 3000])
    const text = 'word '.repeat(600);
    const result = scoreOutput(text, 'agent', {});
    expect(result.features.length_score).toBe(1.0);
  });

  it('penalises very short content (< min)', () => {
    const text = 'word '.repeat(50); // 50 words, default min is 300
    const result = scoreOutput(text, 'agent', {});
    expect(result.features.length_score).toBeLessThan(1.0);
    expect(result.features.length_score).toBeGreaterThan(0);
  });

  it('penalises severely over-length content', () => {
    const text = 'word '.repeat(9000); // 3× the max (3000)
    const result = scoreOutput(text, 'agent', {});
    expect(result.features.length_score).toBeLessThan(1.0);
  });

  it('respects custom target word range', () => {
    const text = 'word '.repeat(100); // 100 words
    const inRange = scoreOutput(
      text,
      'agent',
      {},
      { targetWordRange: [50, 200] }
    );
    const outRange = scoreOutput(
      text,
      'agent',
      {},
      { targetWordRange: [300, 3000] }
    );
    expect(inRange.features.length_score).toBe(1.0);
    expect(outRange.features.length_score).toBeLessThan(1.0);
  });
});

// ─── Completeness scoring ─────────────────────────────────────────────────────

describe('Step 16.a — completeness_score feature', () => {
  it('returns 1.0 when no optional fields are configured', () => {
    const result = scoreOutput(GOOD_MARKDOWN, 'agent', { competitors: [] });
    expect(result.features.completeness_score).toBe(1.0);
  });

  it('returns 1.0 when all optional fields are populated', () => {
    const result = scoreOutput(
      GOOD_MARKDOWN,
      'agent',
      {
        competitors: ['A', 'B'],
        market_size: '4B',
      },
      {
        optionalFields: ['competitors', 'market_size'],
      }
    );
    expect(result.features.completeness_score).toBe(1.0);
  });

  it('returns 0.5 when half the optional fields are missing', () => {
    const result = scoreOutput(
      GOOD_MARKDOWN,
      'agent',
      {
        competitors: ['A', 'B'],
        market_size: null,
      },
      {
        optionalFields: ['competitors', 'market_size'],
      }
    );
    expect(result.features.completeness_score).toBe(0.5);
  });

  it('treats empty strings as missing', () => {
    const result = scoreOutput(
      GOOD_MARKDOWN,
      'agent',
      {
        title: '',
      },
      {
        optionalFields: ['title'],
      }
    );
    expect(result.features.completeness_score).toBe(0);
  });

  it('treats empty arrays as missing', () => {
    const result = scoreOutput(
      GOOD_MARKDOWN,
      'agent',
      {
        items: [],
      },
      {
        optionalFields: ['items'],
      }
    );
    expect(result.features.completeness_score).toBe(0);
  });
});

// ─── Placeholder scoring ──────────────────────────────────────────────────────

describe('Step 16.a — placeholder_score feature', () => {
  it('returns 1.0 for content with no placeholders', () => {
    const result = scoreOutput(GOOD_MARKDOWN, 'agent', {});
    expect(result.features.placeholder_score).toBe(1.0);
  });

  it('penalises [INSERT ...] placeholder', () => {
    const result = scoreOutput('[Insert your analysis here]', 'agent', {});
    expect(result.features.placeholder_score).toBeLessThan(1.0);
  });

  it('penalises LOREM IPSUM', () => {
    const result = scoreOutput('Lorem ipsum dolor sit amet', 'agent', {});
    expect(result.features.placeholder_score).toBeLessThan(1.0);
  });

  it('penalises [TBD]', () => {
    const result = scoreOutput('Market size: [TBD]', 'agent', {});
    expect(result.features.placeholder_score).toBeLessThan(1.0);
  });

  it('never goes below 0', () => {
    // Multiple placeholders in one document
    const manyPlaceholders = Array(20)
      .fill('[TODO] [INSERT] [TBD] [PLACEHOLDER]')
      .join('\n');
    const result = scoreOutput(manyPlaceholders, 'agent', {});
    expect(result.features.placeholder_score).toBeGreaterThanOrEqual(0);
  });
});

// ─── Citation scoring ─────────────────────────────────────────────────────────

describe('Step 16.a — citation_score feature', () => {
  it('returns 0 for content with no URLs', () => {
    const result = scoreOutput('no urls here', 'agent', {});
    expect(result.features.citation_score).toBe(0);
  });

  it('returns a positive score when URLs are present', () => {
    const text = 'See https://example.com for details. Also https://other.com.';
    const result = scoreOutput(text, 'agent', {});
    expect(result.features.citation_score).toBeGreaterThan(0);
  });

  it('caps at 1.0 for very citation-dense content', () => {
    const urls = Array(100).fill('https://example.com/ref').join(' ');
    const result = scoreOutput(urls, 'agent', {});
    expect(result.features.citation_score).toBeLessThanOrEqual(1.0);
  });
});

// ─── Structure scoring ────────────────────────────────────────────────────────

describe('Step 16.a — structure_score feature', () => {
  it('returns a low score for unstructured prose', () => {
    const result = scoreOutput(LOW_STRUCTURE_MARKDOWN, 'agent', {});
    expect(result.features.structure_score).toBeLessThan(0.5);
  });

  it('returns a high score for well-structured content', () => {
    const result = scoreOutput(GOOD_MARKDOWN, 'agent', {});
    expect(result.features.structure_score).toBeGreaterThan(0.4);
  });
});

// ─── §7.14.b — below-threshold detection for pre-completion gate ─────────────

describe('Step 16.b §7.14.b — belowThreshold flag drives quality-gate decisions', () => {
  it('sets belowThreshold=true when score < default threshold (0.4)', () => {
    const result = scoreOutput(BAD_MARKDOWN, 'agent', {});
    expect(result.belowThreshold).toBe(true);
  });

  it('sets belowThreshold=false when score >= default threshold', () => {
    const result = scoreOutput(GOOD_MARKDOWN, 'agent', {});
    expect(result.belowThreshold).toBe(false);
  });

  it('respects custom threshold override', () => {
    // LOW_STRUCTURE_MARKDOWN has citation_score=0 and structure_score=0,
    // giving an average of ~0.6. A threshold of 0.8 reliably catches it.
    const result = scoreOutput(
      LOW_STRUCTURE_MARKDOWN,
      'agent',
      {},
      { threshold: 0.8 }
    );
    expect(result.belowThreshold).toBe(true);
  });
});

describe('Step 8 — structured quality findings for targeted repair', () => {
  it('returns deterministic findings for missing sections, placeholders, sources, and empty fields', () => {
    const markdown =
      '# Market Analysis\n\n[TODO]\n\nRecommendation: consider improving growth.';
    const resultData = {
      competitors: [],
      sources: [],
      claims: [{ claim: 'Demand is rising.', evidence_ids: [] }],
    };
    const quality = scoreOutput(markdown, 'market_analyst', resultData, {
      threshold: 0.9,
      requiredFields: ['competitors', 'market_size'],
      expectedSections: ['Competitive Landscape', 'Market Size'],
      minSources: 2,
    });

    const findings = createQualityFindings(markdown, resultData, quality, {
      requiredFields: ['competitors', 'market_size'],
      expectedSections: ['Competitive Landscape', 'Market Size'],
      minSources: 2,
    });

    expect(findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'missing_section',
          path: 'markdown_sections.Competitive Landscape',
        }),
        expect.objectContaining({
          type: 'schema_field_missing',
          path: 'competitors',
        }),
        expect.objectContaining({
          type: 'schema_field_missing',
          path: 'market_size',
        }),
        expect.objectContaining({
          type: 'placeholder',
          path: 'markdown_report',
        }),
        expect.objectContaining({
          type: 'too_few_sources',
          path: 'sources',
        }),
        expect.objectContaining({
          type: 'unsupported_claim',
          path: 'claims.0.evidence_ids',
        }),
        expect.objectContaining({
          type: 'vague_recommendation',
          path: 'markdown_report.recommendations',
        }),
      ])
    );
  });
});

// ─── §7.14.c — caller attempt guard prevents infinite loops ──────────────────

describe('Step 16.c §7.14.c — caller-side guard: bound below-threshold retries', () => {
  /**
   * The guard logic lives in the task processor (not in the scorer), but we
   * verify the scorer's output shape is correct so the processor can implement:
   *   if (result.belowThreshold && attemptsMade < MAX) → retry before completion
   *   else → terminally fail the task
   */

  function shouldRerun(
    result: QualityResult,
    attemptsMade: number,
    maxAttempts: number
  ): boolean {
    return result.belowThreshold && attemptsMade < maxAttempts;
  }

  it('triggers re-run when below threshold and attempts remain', () => {
    const result = scoreOutput(BAD_MARKDOWN, 'agent', {});
    expect(shouldRerun(result, 1, 5)).toBe(true);
  });

  it('does NOT trigger re-run when attempts are exhausted (prevents infinite loop)', () => {
    const result = scoreOutput(BAD_MARKDOWN, 'agent', {});
    expect(shouldRerun(result, 5, 5)).toBe(false);
  });

  it('does NOT trigger re-run when score is above threshold', () => {
    const result = scoreOutput(GOOD_MARKDOWN, 'agent', {});
    expect(shouldRerun(result, 1, 5)).toBe(false);
  });
});

// ─── X15 — auto-rerun + per-task retry don't double-count attempts ────────────

describe('Step 16 X15 — quality gate and per-task retry share bounded attempts', () => {
  /**
   * Step 7 moves the quality decision before durable completion. The processor
   * owns retry/fail semantics; the scorer only returns stable numeric evidence
   * for that decision.
   *
   * This test verifies the scorer's output shape doesn't create ambiguity in
   * the processor's control flow.
   */

  it('scorer returns a numeric score (not boolean) so caller can log + act independently', () => {
    const bad = scoreOutput(BAD_MARKDOWN, 'agent', {});
    const good = scoreOutput(GOOD_MARKDOWN, 'agent', {});

    expect(typeof bad.score).toBe('number');
    expect(typeof good.score).toBe('number');
    // Both scores are distinct and not NaN
    expect(bad.score).not.toBeNaN();
    expect(good.score).not.toBeNaN();
    expect(bad.score).not.toBe(good.score);
  });
});
