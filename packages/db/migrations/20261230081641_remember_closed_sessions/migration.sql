CREATE TABLE "closed_sessions" (
	"token_hash" text PRIMARY KEY,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "closed_sessions_expires" ON "closed_sessions" ("expires_at");