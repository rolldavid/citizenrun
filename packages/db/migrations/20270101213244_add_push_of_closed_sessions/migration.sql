-- T-closed_sessions (D-1257): one empty column and its index, so the code already running writes as before.
ALTER TABLE "closed_sessions" ADD COLUMN "push_tokens" text[];--> statement-breakpoint
CREATE INDEX "closed_sessions_untold" ON "closed_sessions" ("expires_at") WHERE "push_tokens" is not null;