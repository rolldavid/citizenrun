-- T-passkeys, T-auth_identities, T-closed_sessions, T-auth_challenges (D-1251): new columns with a default
-- or empty, and one more kind, so the code already running writes as before. A way that is there is as old
-- as it was.
ALTER TABLE "auth_identities" ADD COLUMN "ages_from" timestamp with time zone DEFAULT now();--> statement-breakpoint
ALTER TABLE "closed_sessions" ADD COLUMN "reason" text;--> statement-breakpoint
ALTER TABLE "passkeys" ADD COLUMN "ages_from" timestamp with time zone DEFAULT now();--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "links_providers" boolean DEFAULT true NOT NULL;--> statement-breakpoint
UPDATE "auth_identities" SET "ages_from" = "created_at";--> statement-breakpoint
UPDATE "passkeys" SET "ages_from" = "created_at";--> statement-breakpoint
CREATE INDEX "auth_identities_untold" ON "auth_identities" ("created_at") WHERE "ages_from" is null;--> statement-breakpoint
CREATE INDEX "passkeys_untold" ON "passkeys" ("created_at") WHERE "ages_from" is null;--> statement-breakpoint
ALTER TABLE "closed_sessions" ADD CONSTRAINT "closed_sessions_reason_check" CHECK ("reason" in ('way_in_removed'));--> statement-breakpoint
ALTER TABLE "auth_challenges" DROP CONSTRAINT "auth_challenges_kind_check", ADD CONSTRAINT "auth_challenges_kind_check" CHECK ("kind" in ('nonce', 'apple_handoff', 'ws_ticket', 'passkey_sign_in', 'passkey_sign_up', 'passkey_add', 'passkey_prove', 'not_me'));