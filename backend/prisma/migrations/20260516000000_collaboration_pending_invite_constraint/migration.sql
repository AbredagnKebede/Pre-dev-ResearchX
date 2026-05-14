CREATE INDEX IF NOT EXISTS "idx_project_invites_pending_lookup"
  ON "project_invites" ("research_project_id", "email", "status", "expires_at");

CREATE UNIQUE INDEX IF NOT EXISTS "ux_project_invites_one_pending_active_email"
  ON "project_invites" ("research_project_id", "email")
  WHERE "status" = 'pending';
