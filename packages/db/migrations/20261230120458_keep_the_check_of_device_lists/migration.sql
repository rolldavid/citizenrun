ALTER TABLE "chat_identities" ADD COLUMN "list_state" bytea;--> statement-breakpoint
ALTER TABLE "chat_identities" ADD COLUMN "has_recovery_key" boolean DEFAULT false NOT NULL;