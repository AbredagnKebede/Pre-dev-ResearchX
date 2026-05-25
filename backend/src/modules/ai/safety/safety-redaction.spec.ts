import {
  containsPii,
  containsSecret,
  redactForLogs,
  redactSensitiveText,
} from './safety-redaction';

describe('safety redaction', () => {
  it('redacts PII and secret-like strings', () => {
    const redacted = redactSensitiveText(
      'Contact jane@example.com or +1 415 555 1212 with api_key=super-secret-token-12345.'
    );

    expect(redacted).toContain('[REDACTED_EMAIL]');
    expect(redacted).toContain('[REDACTED_PHONE]');
    expect(redacted).toContain('[REDACTED_SECRET]');
    expect(containsPii('jane@example.com')).toBe(true);
    expect(containsSecret('api_key=super-secret-token-12345')).toBe(true);
  });

  it('recursively redacts sensitive log objects', () => {
    expect(
      redactForLogs({
        title: 'Email jane@example.com',
        nested: { token: 'abc123', notes: ['Call +1 415 555 1212'] },
      })
    ).toEqual({
      title: 'Email [REDACTED_EMAIL]',
      nested: { token: '[REDACTED]', notes: ['Call [REDACTED_PHONE]'] },
    });
  });

  it('passes through null and primitive values unchanged in redactForLogs', () => {
    expect(redactForLogs(null)).toBeNull();
    expect(redactForLogs(42)).toBe(42);
    expect(redactForLogs(true)).toBe(true);
  });
});
