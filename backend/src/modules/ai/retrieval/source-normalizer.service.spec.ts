import { SourceNormalizerService } from './source-normalizer.service';

describe('SourceNormalizerService', () => {
  let service: SourceNormalizerService;

  beforeEach(() => {
    service = new SourceNormalizerService();
  });

  it('normalizes source metadata with stable IDs for the same URL and content', () => {
    const source = {
      title: '  Market report  ',
      url: 'https://www.example.gov/path?b=2&a=1#section',
      snippet: ' Evidence snippet ',
    };

    const first = service.normalize(source, {
      retrievedAt: '2026-05-08T00:00:00.000Z',
    });
    const second = service.normalize(source, {
      retrievedAt: '2026-05-08T00:00:00.000Z',
    });

    expect(first).toMatchObject({
      id: second.id,
      title: 'Market report',
      url: 'https://www.example.gov/path?a=1&b=2',
      publisher: 'example.gov',
      source_type: 'government',
      credibility_score: 0.95,
      snippet: 'Evidence snippet',
    });
  });

  it('changes source ID when extracted content changes', () => {
    const first = service.normalize(
      { title: 'Report', url: 'https://example.com/report' },
      { extractedText: 'first content' }
    );
    const second = service.normalize(
      { title: 'Report', url: 'https://example.com/report' },
      { extractedText: 'second content' }
    );

    expect(first.id).not.toBe(second.id);
    expect(first.content_hash).not.toBe(second.content_hash);
  });

  it('creates deterministic query fingerprints', () => {
    expect(service.fingerprintQuery('  Market   Size SaaS ')).toBe(
      service.fingerprintQuery('market size saas')
    );
  });

  it('classifies sec.gov as regulatory rather than generic government', () => {
    const source = service.normalize({
      title: 'SEC filing',
      url: 'https://www.sec.gov/edgar/filing',
    });
    expect(source.source_type).toBe('regulatory');
    expect(source.credibility_score).toBe(0.95);
  });

  it('classifies patent hosts and funding hosts distinctly', () => {
    expect(
      service.normalize({
        title: 'P',
        url: 'https://patents.google.com/patent/X',
      }).source_type
    ).toBe('patent');
    expect(
      service.normalize({ title: 'F', url: 'https://www.crunchbase.com/org/x' })
        .source_type
    ).toBe('funding');
  });

  it('scores .edu credibility above generic web', () => {
    const edu = service.normalize({
      title: 'E',
      url: 'https://mit.edu/research',
    });
    expect(edu.credibility_score).toBe(0.9);
    const web = service.normalize({
      title: 'W',
      url: 'https://blog.example.com/x',
    });
    expect(web.credibility_score).toBe(0.7);
  });

  it('degrades gracefully on a malformed URL instead of throwing', () => {
    const source = service.normalize({ title: 'Broken', url: 'not a url' });
    expect(source.url).toBe('not a url');
    expect(source.source_type).toBe('web');
    expect(source.credibility_score).toBe(0.7);
    expect(source.publisher).toBe('unknown');
    expect(source.id).toMatch(/^src-/);
  });
});
