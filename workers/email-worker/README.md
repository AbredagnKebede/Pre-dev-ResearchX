# email-worker

## Purpose

Renders and delivers all of ResearchX's transactional and notification emails. It
exists so the API and other workers never block on (or hold credentials for) an
email provider — they enqueue a typed `notifications-email` job and this worker
renders the template and sends it asynchronously, with a throttle that protects
the provider's rate limits.

## Responsibilities

**Owns:**

- Consuming `notifications-email` jobs.
- Selecting and rendering the template for the job `type`.
- Sending via **SendGrid** (when configured) or **SMTP** fallback.
- Outbound rate limiting and provider-failure surfacing for retry/DLQ.

**Does NOT own:**

- **Deciding when to email.** Producers (auth, billing, collaboration,
  monitoring, digest-worker) enqueue jobs.
- **Token/link generation.** Verification/reset/invite tokens are created by the
  backend and passed in the payload.

## Inputs and Outputs

### Input — `notifications-email` job (`send-email`)

Validated by `EmailJobPayloadSchema` (`@workers/shared`):

| Field            | Type     | Notes                                                                    |
| ---------------- | -------- | ------------------------------------------------------------------------ |
| `type`           | enum     | `email_verification`, `password_reset`, `invite`, `payment_failed`, `monitoring_alert`, `weekly_digest`. |
| `email`          | email    | Recipient. **Treated as PII — never logged on the success path.**        |
| `token`          | string?  | For verification/reset/invite links (URL-encoded into the link).         |
| `data`           | object?  | Template-specific fields (free-form; coerced defensively per template).  |
| `userId` / `correlation_id` / `job_id` / `traceparent` | optional | Identity/tracing. |

### Output

A delivered email (SendGrid API or SMTP). No DB writes. Returns
`{ success: true, type, email, sentAt }`; throws on send failure so BullMQ
retries and (after exhaustion) dead-letters.

### Template data shapes (the `data` field)

- `invite`: `researchTitle`, `role`, `inviteLink`/`inviteId`, `expiresAt` — **`researchTitle` and `role` are user-controlled and HTML-escaped** in the body.
- `monitoring_alert`: `title`, `description`, `severity`, `researchProjectId`, `researchTitle`, `sourceUrl` — all escaped.
- `weekly_digest`: `dateRange`, `alertCount`, `projectSummaries[]` (each with `projectTitle`, counts, `alerts[]`) — all escaped (produced by `digest-worker`).

## Dependencies

| Dependency          | How it is used                                                       |
| ------------------- | -------------------------------------------------------------------- |
| **Redis / BullMQ**  | Consumes `notifications-email`; routes exhausted jobs to `dead-letter`. |
| **SendGrid** (`@sendgrid/mail`) | Primary delivery when `SENDGRID_API_KEY` is set.         |
| **SMTP** (`nodemailer`) | Fallback delivery (and MailHog in local dev).                    |
| `@researchx/shared` | `redis`, `logger`, `metrics`, `dead-letter`, `feature-flags`, `worker-failure-listener`, job schema. |

## Configuration

| Variable                                    | Required | Default               | Purpose                                       |
| ------------------------------------------- | -------- | --------------------- | --------------------------------------------- |
| `REDIS_URL` or `REDIS_HOST`/`REDIS_PORT`    | yes      | `localhost:6379`      | Redis/BullMQ connection.                      |
| `SENDGRID_API_KEY`                          | one of   | —                     | Enables SendGrid delivery.                    |
| `SENDGRID_FROM_EMAIL` / `EMAIL_FROM`        | no       | `noreply@researchx.com` | From address.                               |
| `SMTP_HOST` / `SMTP_PORT`                   | one of   | `smtp.gmail.com`/`587` | SMTP fallback target (port 465 ⇒ TLS).        |
| `SMTP_USER` / `SMTP_PASSWORD`               | one of   | —                     | SMTP auth (required unless unauthenticated dev mode). |
| `SMTP_ALLOW_UNAUTHENTICATED`                | no       | `false`               | Dev-only: allow unauthenticated SMTP (MailHog). Non-prod only. |
| `EMAIL_ALLOW_NOOP`                          | no       | `false`               | Dev-only: skip send when no provider configured. Non-prod only. |
| `FRONTEND_URL`                              | no       | `http://localhost:5173` | Base URL for links in emails.               |
| `APP_NAME`                                  | no       | `ResearchX`           | Branding in templates.                        |
| `RESILIENCE_V1_DEAD_LETTER`                 | no       | `false`               | Copy exhausted-retry jobs to the dead-letter queue. |
| `LOG_LEVEL`                                 | no       | `info`                | `debug` enables debug logs.                   |

Config is loaded from the **root `.env`**.

## Error Behavior

- **Validation** — malformed payloads / unknown `type` throw before sending; the
  job fails and (after retries) dead-letters.
- **Provider not configured** — in production, a missing provider throws
  (`Email provider is not configured`). In non-production, `EMAIL_ALLOW_NOOP=true`
  turns the send into a logged no-op (`email_provider_noop_total`).
- **Send failure** — surfaced (thrown) so BullMQ retries; the recipient and full
  payload are preserved in the dead-letter entry for triage (and deliberately
  **not** logged inline, since the address is PII).
- **Rate limiting** — the worker caps outbound at 100 emails/minute across its
  pool (concurrency 20) so a digest fan-out cannot trip provider limits.
- **Graceful shutdown** — a single guarded handler for `SIGTERM`/`SIGINT` drains
  the in-flight send, then closes the worker, dead-letter queue, and Redis
  connection.

### Security

All user-controlled fields rendered into HTML bodies (`invite` title/role,
`monitoring_alert` and `weekly_digest` content) are HTML-escaped; link tokens are
URL-encoded. Subjects and plain-text bodies use raw values (non-HTML contexts).

### Metrics emitted

`email_sent_total{type}`, `email_failed_total{type}`,
`email_provider_send_total{provider}`, `email_provider_noop_total`,
`email_provider_config_missing_total{provider}`.

## Running Locally

```bash
docker-compose up -d                                # Redis + MailHog (SMTP)

# Local SMTP via MailHog (no provider creds needed):
SMTP_HOST=127.0.0.1 SMTP_PORT=1025 SMTP_ALLOW_UNAUTHENTICATED=true \
  npm run dev --workspace=workers/email-worker

npm run build     --workspace=workers/email-worker
npm run typecheck --workspace=workers/email-worker
npm run lint      --workspace=workers/email-worker
```

## Test Coverage

```bash
npm run test     --workspace=workers/email-worker
npm run test:cov --workspace=workers/email-worker
npm run test:integration --workspace=workers/email-worker   # MailHog SMTP smoke
```

Unit tests mock SendGrid/nodemailer and the send service (no network). Current
coverage: **99.2% statements / 99.2% lines / 100% functions / 96% branches**
(`email.processor.ts` and `email-templates.ts` are at 100%; the only sub-90
branch is a defensive, unreachable-via-`sendEmail` guard inside
`sendViaSendGrid`). All 25 tests pass. `index.ts` is excluded from coverage
(bootstrap).
