const EMAIL_REGEX = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const PHONE_REGEX = /(?<!\w)\+?\d[\d\s().-]{7,}\d(?!\w)/g;
const SSN_REGEX = /\b\d{3}-\d{2}-\d{4}\b/g;
const CREDIT_CARD_REGEX = /\b(?:\d[ -]*?){13,19}\b/g;
const API_KEY_REGEX =
  /\b(?:sk-[A-Za-z0-9_-]{20,}|[A-Za-z0-9_]*(?:api[_-]?key|secret|token)[A-Za-z0-9_]*\s*[:=]\s*['"]?[A-Za-z0-9._/-]{12,})/gi;

const SENSITIVE_KEYS = new Set([
  'password',
  'passwordHash',
  'token',
  'accessToken',
  'refreshToken',
  'apiKey',
  'secret',
  'authorization',
  'cookie',
]);

export function redactSensitiveText(text: string): string {
  return text
    .replace(EMAIL_REGEX, '[REDACTED_EMAIL]')
    .replace(SSN_REGEX, '[REDACTED_SSN]')
    .replace(API_KEY_REGEX, '[REDACTED_SECRET]')
    .replace(CREDIT_CARD_REGEX, '[REDACTED_PAYMENT_CARD]')
    .replace(PHONE_REGEX, '[REDACTED_PHONE]');
}

export function redactForLogs<T>(value: T): T {
  if (typeof value === 'string') return redactSensitiveText(value) as T;
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(item => redactForLogs(item)) as T;

  const redacted: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEYS.has(key)) {
      redacted[key] = '[REDACTED]';
      continue;
    }
    redacted[key] = redactForLogs(item);
  }
  return redacted as T;
}

export function containsPii(text: string): boolean {
  return [EMAIL_REGEX, PHONE_REGEX, SSN_REGEX, CREDIT_CARD_REGEX].some(
    regex => {
      regex.lastIndex = 0;
      return regex.test(text);
    }
  );
}

export function containsSecret(text: string): boolean {
  API_KEY_REGEX.lastIndex = 0;
  return API_KEY_REGEX.test(text);
}
