# Prisma Migrations

This directory is the **single source of truth** for the production database
schema. Without committed migrations, `prisma migrate deploy` is a no-op and
production schema drifts silently from the repo.

The `.gitignore` exclusion that previously hid this directory was removed on
2026-05-05 as part of the resilience-v1 operational hardening.

## Migrations in order

| Timestamp | Name | Purpose |
|-----------|------|---------|
| `0_20251221215246` | `init` | Original baseline (21 tables). |
| `1_20250110000000` | `add_benchmark_score_checks` | Score-range CHECK constraints. |
| `20251227190625` | `add_del_col` | Adds `users.deleted_at`. |
| `20251229194038` | `user_api_key_and_token_usage` | Creates `user_api_keys` + `llm_token_usage`. |
| `20260127102424` | `updated_v0_1` | Adds `attachments.status`. |
| `20260127112002` | `add_attachment_updated_at` | Adds `attachments.updated_at`. |
| `20260418220500` | `add_report_version_markdown_fields` | Adds markdown content + checksum to report versions. |
| `20260423000000` | `add_benchmark_score_unique_constraint` | Dedups + adds unique idx on `benchmark_scores.research_project_id`. |
| `20260502120000` | `add_refinement_version_to_tasks` | **Catch-up:** `research_tasks.refinement_version_id` (column was in `schema.prisma` and dev DBs from `db push` but missing from migration history; tier0 below depends on it). |
| `20260503000001` | `resilience_tier0` | Sprint 1 Steps 1/3/4: CAS columns on `research_tasks`, partial unique indexes for refinement idempotency, status sub-states comment. |
| `20260503000002` | `resilience_tier1` | Sprint 2 Steps 10/11/13: per-project budget counters, `coverage_tags` GIN, `synthesis_input_checksum`. |
| `20260505000000` | `resilience_v1_research_workflow_shadow` | Sprint 4 Step 18: `research_workflows` shadow table. |
| `20260505000001` | `align_partial_indexes_with_schema` | Drift-alignment: rebuilds the partial indexes from tier1 as full indexes so `prisma migrate diff` returns clean (Prisma's `@@index` cannot express `WHERE … IS NOT NULL`). |

## Applying migrations

### Fresh database (new environment, CI ephemerals, local dev from scratch)

```bash
DATABASE_URL=postgresql://... npx prisma migrate deploy --schema=backend/prisma/schema.prisma
```

This applies every migration in order. Safe.

### Existing production database that was previously built with `prisma db push`

The schema is already there; we only need to **mark migrations as applied**
without re-running their DDL (which would error on existing tables/indexes).

```bash
# 1. Mark the baseline as already applied (does NOT execute the SQL).
DATABASE_URL=postgresql://... npx prisma migrate resolve \
  --applied 20260505000000_resilience_v1_baseline \
  --schema=backend/prisma/schema.prisma

# 2. The partial-unique-index migration uses CREATE UNIQUE INDEX IF NOT EXISTS,
#    so it is safe to deploy normally even on an existing DB. If duplicate task
#    rows already exist (legacy S6 incidents), the index creation will FAIL —
#    run the cleanup script in docs/resilience_implementation_plan_v1/07_cleanup_consistency.md §1
#    first, then re-deploy.
DATABASE_URL=postgresql://... npx prisma migrate deploy \
  --schema=backend/prisma/schema.prisma
```

### Future migrations

When you change `schema.prisma`, generate a new migration with:

```bash
npx prisma migrate dev --name <descriptive_change> --schema=backend/prisma/schema.prisma
```

Commit the entire generated `migrations/<timestamp>_<name>/` directory.

## Rollback

Migrations are **forward-only** by design. To roll back:

1. Generate a new migration that reverses the change.
2. `prisma migrate resolve --rolled-back <name>` to remove a half-applied
   migration record from `_prisma_migrations` (does NOT undo schema changes).

For schema changes that require careful zero-downtime rollback (e.g.
`NOT NULL` on a populated column), follow the two-phase pattern from
`docs/resilience_implementation_plan_v1/02_implementation_roadmap.md` Step 1:
add nullable → backfill → set NOT NULL across two deploys.

## Pre-flight checks before any production deploy

```bash
# 1. Verify drift
npx prisma migrate diff \
  --from-url $DATABASE_URL \
  --to-schema-datamodel ./backend/prisma/schema.prisma \
  --exit-code

# 2. If drift exists, generate a migration BEFORE deploying app code:
npx prisma migrate dev --create-only --name <descriptive>
# Review the SQL, commit it, then `prisma migrate deploy` in the deploy job.
```

The CI workflow runs `prisma migrate diff --exit-code` on every PR; a non-zero
exit means the schema and migrations are out of sync and the PR is blocked.
