# Research-Access Module

## Overview

The platform's **authorization kernel for research projects**. It answers one
question for every protected research-project operation: *"may this user perform
this action on this project?"* Roles (`owner`, `editor`, `viewer`, `commenter`)
are mapped to fine-grained **capabilities** (e.g. `attachment:upload`,
`research:delete`, `comment:moderate`), and the service enforces them with
`assertCan*` methods that throw on denial. It exists so that access policy lives
in exactly one place instead of being re-implemented across the `research`,
`files`, `collaboration`, and `chat` modules.

## Responsibilities

**Owns:**

- The **role → capability** policy table (`research-access.types.ts`).
- Resolving a user's effective role on a project (owner via ownership, otherwise
  via an *active* team membership).
- Capability enforcement: the `assertCan*` methods throw `ForbiddenException`
  (insufficient capability) or `NotFoundException` (project absent / hidden).
- The `deletion_pending` visibility rule (a project pending deletion is invisible
  to everything except an owner's delete request).
- Comment-mutation predicates (`canUpdateComment` / `canDeleteComment`) combining
  ownership of the comment with moderation capability.

**Does not own:**

- Authentication / identity (that is the `auth` module; this module receives a
  trusted `userId`).
- The actions themselves — it authorizes, it does not upload, delete, comment, or
  refine. Callers perform the side effect after a successful assertion.
- Membership/invite *mutation* (creating/removing members). That is the
  `collaboration` module; this module only *reads* membership to resolve role.

## Architecture

```
ResearchProjectAccessService
  ├─ getAccessContext / getUserRole        (resolve role)
  ├─ assertCan*(projectId, userId[, role]) ─┐
  │                                         ├─> assertCapability (enforcement core)
  │                                         │      ├─ findProjectMembership  (the ONE query)
  │                                         │      ├─ resolveRole            (owner | membership | null)
  │                                         │      └─ capabilitiesForRole    (policy lookup)
  └─ canUpdateComment / canDeleteComment    (pure predicates over a context)

research-access.types.ts  ── pure policy: ROLE_CAPABILITIES, capabilitiesForRole,
                              isProjectRole, grantCapabilityForRole, types/interfaces
```

- `findProjectMembership` is the **single source of truth** for the
  security-sensitive Prisma projection (project + caller's active membership).
  `loadProjectMembership` wraps it to throw `NotFound`; `getUserRole` uses it
  directly to return `null`. Keeping the `select` in one place prevents drift.
- `assertCapability` is the shared enforcement path used by every `assertCan*`
  wrapper, so the `deletion_pending` and role-resolution rules cannot diverge
  between operations.
- `research-access.types.ts` holds **only** pure functions and types — no I/O —
  so the policy is trivially unit-testable and reusable.

## Interfaces

This module exposes a **service**, not HTTP endpoints. All methods take
`(researchProjectId, userId, ...)`.

| Method | Returns | Throws |
| ------ | ------- | ------ |
| `getAccessContext(projectId, userId)` | `ProjectAccessContext` | `NotFound` (missing / deletion_pending), `Forbidden` (no role) |
| `getUserRole(projectId, userId)` | `ProjectRole \| null` | — (returns `null` for missing project; **does not** suppress `deletion_pending`) |
| `assertCanReadProject` / `…UploadAttachment` / `…ReadAttachment` / `…DownloadAttachment` / `…DownloadReport` / `…CreateComment` / `…RequestRefinement` / `…ManageMembers` / `…DeleteProject` / `…RollbackVersion` | `ProjectAccessContext` | `NotFound`, `Forbidden` |
| `assertCanGrantInviteRole(projectId, userId, inviteRole)` | `ProjectAccessContext` | `Forbidden` if caller cannot invite at that role |
| `canUpdateComment(context, authorId)` | `boolean` | — |
| `canDeleteComment(context, authorId)` | `boolean` | — |

**`ProjectAccessContext`** (returned by successful assertions):

```ts
{
  researchProjectId: string;
  ownerId: string;
  userId: string;
  role: 'owner' | 'editor' | 'viewer' | 'commenter';
  isOwner: boolean;
  capabilities: ReadonlySet<ProjectCapability>;
}
```

**Capability contract** — the role grants (source of truth in `types.ts`):
- `owner`: all capabilities.
- `editor`: read/attachments/report/comments(+own), refine, invite viewer &
  commenter — **not** rollback, member-manage, delete, moderate, invite-editor.
- `viewer`: read, attachment read/download, report download.
- `commenter`: read, create/update-own/delete-own comments.

## Dependencies

| Dependency      | Source           | How it is used                                  |
| --------------- | ---------------- | ----------------------------------------------- |
| `PrismaService` | `common/prisma`  | One `researchProject.findUnique` with a nested, `take: 1`, `status:'active'`-filtered `teamMembers` select. |

No queues, no external services, no network. A single indexed point-read per
authorization check.

## Configuration

None. This module reads no environment variables and has no tunables; the policy
is compile-time data in `research-access.types.ts`.

## Error Handling

- **Project missing** → `NotFoundException('Research project not found')`.
- **Project `deletion_pending`** → `NotFoundException` for every capability
  except `research:delete` (an owner may still finalize deletion). This
  deliberately hides the project rather than leaking its existence.
- **No role on project** → `ForbiddenException('You do not have access…')`.
- **Role lacks the capability** → `ForbiddenException('You do not have permission…')`.
- **Invite above the caller's grant level** → `ForbiddenException`.
- Unknown/garbage role strings from the DB are treated as **no access**
  (`isProjectRole` type-guard), failing closed.

There are no silent paths: every method either returns an authorized context (or
explicit boolean/`null`) or throws a typed exception.

## Running Locally

This is a library service with no endpoint; exercise it via its unit tests or
through a consuming module (e.g. `files`, `research`). To run it against a real
database it only needs `PrismaService` wired (`DATABASE_URL`).

```bash
docker-compose up -d            # postgres (from repo root)
# Consumed transitively when running the API:
npm run dev:backend
```

## Test Coverage

```bash
npx jest --coverage \
  --collectCoverageFrom='modules/research-access/**/*.ts' \
  --collectCoverageFrom='!modules/research-access/**/*.spec.ts' \
  modules/research-access
```

- **22 tests, all passing.** Covers every role's capability boundaries
  (owner/editor/viewer/commenter), `NotFound` vs `Forbidden` distinction,
  `deletion_pending` suppression (and the owner-delete exception), invite-grant
  ceilings, and **all branches** of the comment-mutation predicates
  (author-owns-and-permitted, author-owns-but-lacks-capability, moderator on
  another's comment, non-author without moderation).
- **Coverage: 100% statements / 100% functions / 100% lines / 96% branches.**
- **Not covered (and why):** the only residual branch is the DI constructor
  parameter metadata (line 31), already annotated `/* istanbul ignore next */`
  because a Nest constructor parameter property has no runtime branch. Every
  authorization decision branch is covered.
