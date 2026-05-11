/**
 * DI tokens for the multi-key rotation pool. Kept in a dedicated file (rather
 * than in `llm.module.ts`) to avoid a circular import between the module and
 * the provider classes that consume the token.
 */
export const KEY_POOL_CONFIG = Symbol('KEY_POOL_CONFIG');
