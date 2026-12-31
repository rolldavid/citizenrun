-- T-passkeys (D-1231): a new table, columns that may be empty and two wider checks, so the code already
-- running reads and writes nothing new.
CREATE TABLE "passkeys" (
	"credential_id" text PRIMARY KEY,
	"user_id" uuid NOT NULL,
	"user_handle" bytea NOT NULL,
	"public_key" bytea NOT NULL,
	"algorithm" integer NOT NULL,
	"counter" bigint DEFAULT 0 NOT NULL,
	"transports" text[] NOT NULL,
	"backup_eligible" boolean NOT NULL,
	"backed_up" boolean NOT NULL,
	"aaguid" uuid,
	"gives_secret" boolean,
	"last_used_at" timestamp with time zone,
	"removed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "passkeys_algorithm_check" CHECK ("algorithm" in (-7, -257)),
	CONSTRAINT "passkeys_counter_check" CHECK ("counter" >= 0)
);
--> statement-breakpoint
ALTER TABLE "auth_challenges" ADD COLUMN "passkey_handle" bytea;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "passkey_credential_id" text;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "passkey_proved_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "passkeys_user" ON "passkeys" ("user_id");--> statement-breakpoint
CREATE INDEX "passkeys_removed" ON "passkeys" ("removed_at") WHERE "removed_at" is not null;--> statement-breakpoint
CREATE INDEX "sessions_passkey" ON "sessions" ("passkey_credential_id") WHERE "passkey_credential_id" is not null;--> statement-breakpoint
ALTER TABLE "passkeys" ADD CONSTRAINT "passkeys_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_passkey_credential_id_fkey" FOREIGN KEY ("passkey_credential_id") REFERENCES "passkeys"("credential_id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "auth_challenges" DROP CONSTRAINT "auth_challenges_kind_check", ADD CONSTRAINT "auth_challenges_kind_check" CHECK ("kind" in ('nonce', 'apple_handoff', 'ws_ticket', 'passkey_sign_in', 'passkey_sign_up', 'passkey_add', 'passkey_prove'));--> statement-breakpoint
ALTER TABLE "auth_challenges" DROP CONSTRAINT "auth_challenges_session_id_check", ADD CONSTRAINT "auth_challenges_session_id_check" CHECK ("session_id" is null or "kind" in ('ws_ticket', 'passkey_add', 'passkey_prove'));