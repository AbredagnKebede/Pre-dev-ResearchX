-- Multi-key rotation: per-key cost attribution.
--
-- Adds a nullable `key_id` column (8-char SHA-256 prefix of the API key) to
-- `llm_token_usage` so operators can answer `SELECT key_id, SUM(total_tokens)`
-- queries directly. Pre-rollout rows remain NULL — that is the correct
-- backfill because those calls did not have a key_id concept (single-client
-- provider). The metric `llm_keypool_tokens_total` continues to emit the same
-- attribution in real time; this column is the historical-query channel.
--
-- The composite (key_id, created_at) index supports the canonical "spend per
-- key over a time window" query. A NULL-friendly index is correct here:
-- PostgreSQL B-tree indexes include NULL entries, but `key_id IS NULL` rows
-- are usually filtered out by the operator query, so the index is small in
-- the steady state.

ALTER TABLE "llm_token_usage"
    ADD COLUMN "key_id" VARCHAR(16);

CREATE INDEX "idx_llm_token_usage_key_created"
    ON "llm_token_usage" ("key_id", "created_at");
