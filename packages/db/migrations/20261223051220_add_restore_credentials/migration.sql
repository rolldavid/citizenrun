-- T-restore_credentials (D-1078): one new table that ends with its session, so the code already
-- running reads and writes nothing new.
CREATE TABLE "restore_credentials" (
	"credential_id" text PRIMARY KEY,
	"session_id" uuid NOT NULL CONSTRAINT "restore_credentials_session_id_key" UNIQUE,
	"public_key" bytea NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "restore_credentials" ADD CONSTRAINT "restore_credentials_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "sessions"("id") ON DELETE CASCADE;