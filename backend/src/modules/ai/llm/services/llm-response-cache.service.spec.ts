import { LLMResponseCacheService } from './llm-response-cache.service';

const params = {
  messages: [{ role: 'user' as const, content: 'hello' }],
  temperature: 0.2,
  max_tokens: 100,
  response_format: { type: 'json_object' as const },
};

const response = {
  content: '{"ok":true}',
  provider: 'google' as const,
  model: 'gemini-test',
  usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 },
};

describe('LLMResponseCacheService', () => {
  it('changes cache key when prompt, params, schema, or retrieval input changes', () => {
    const cache = new LLMResponseCacheService();
    const base = cache.makeCacheKey({
      projectId: 'p1',
      provider: 'google',
      model: 'gemini-test',
      params,
      schemaVersion: 'schema-v1',
      retrievalInputHash: 'retrieval-a',
    });

    expect(
      cache.makeCacheKey({
        projectId: 'p1',
        provider: 'google',
        model: 'gemini-test',
        params: { ...params, temperature: 0.7 },
        schemaVersion: 'schema-v1',
        retrievalInputHash: 'retrieval-a',
      }),
    ).not.toBe(base);
    expect(
      cache.makeCacheKey({
        projectId: 'p1',
        provider: 'google',
        model: 'gemini-test',
        params,
        schemaVersion: 'schema-v2',
        retrievalInputHash: 'retrieval-a',
      }),
    ).not.toBe(base);
    expect(
      cache.makeCacheKey({
        projectId: 'p1',
        provider: 'google',
        model: 'gemini-test',
        params,
        schemaVersion: 'schema-v1',
        retrievalInputHash: 'retrieval-b',
      }),
    ).not.toBe(base);
  });

  it('caches valid responses and skips empty invalid responses', () => {
    const metrics = { increment: jest.fn() };
    const cache = new LLMResponseCacheService(metrics);
    const key = cache.makeCacheKey({
      provider: 'google',
      model: 'gemini-test',
      params,
      schemaVersion: 'schema-v1',
    });

    cache.set(key, response, 60);
    expect(cache.get(key)).toEqual(response);
    expect(cache.get(key)).not.toBe(response);

    const emptyKey = `${key}:empty`;
    cache.set(emptyKey, { ...response, content: '' }, 60);
    expect(cache.get(emptyKey)).toBeNull();
    expect(metrics.increment).toHaveBeenCalledWith(
      'llm_response_cache_skip_total',
      { reason: 'empty_response' },
    );
  });
});
