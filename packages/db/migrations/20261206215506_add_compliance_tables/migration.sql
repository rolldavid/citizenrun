CREATE TABLE "legal_holds" (
	"id" uuid PRIMARY KEY,
	"reason" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"target_type" text NOT NULL,
	"target_id" uuid NOT NULL,
	"user_id" uuid,
	"user_snapshot" jsonb,
	"object_keys" text[] DEFAULT '{}'::text[] NOT NULL,
	"report_ref" text,
	"reported_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"created_by" uuid,
	"destroyed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "legal_holds_reason_check" CHECK ("reason" in ('ncmec_report', 'preservation_request')),
	CONSTRAINT "legal_holds_status_check" CHECK ("status" in ('active', 'destroyed')),
	CONSTRAINT "legal_holds_target_type_check" CHECK ("target_type" in (
    'post', 'post_media', 'comment', 'message', 'user'))
);
--> statement-breakpoint
CREATE TABLE "media_hash_blocklist" (
	"id" uuid PRIMARY KEY,
	"sha256" text,
	"dhash" bigint,
	"reason" text DEFAULT 'intimate_image' NOT NULL,
	"request_id" uuid,
	"added_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "media_hash_blocklist_hash_check" CHECK ("sha256" is not null or "dhash" is not null),
	CONSTRAINT "media_hash_blocklist_sha256_check" CHECK ("sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "media_hash_blocklist_reason_check" CHECK ("reason" in ('intimate_image'))
);
--> statement-breakpoint
CREATE TABLE "copyright_strikes" (
	"id" uuid PRIMARY KEY,
	"user_id" uuid NOT NULL,
	"post_id" uuid,
	"notice_ref" text NOT NULL,
	"upheld_at" timestamp with time zone DEFAULT now() NOT NULL,
	"withdrawn_at" timestamp with time zone,
	"decided_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "banned_identities" (
	"identity_hash" text PRIMARY KEY,
	"kind" text NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "banned_identities_kind_check" CHECK ("kind" in ('subject', 'email')),
	CONSTRAINT "banned_identities_reason_check" CHECK ("reason" in (
    'content_policy', 'spam', 'impersonation', 'copyright', 'under_18', 'legal', 'other'))
);
--> statement-breakpoint
CREATE INDEX "legal_holds_user" ON "legal_holds" ("user_id") WHERE "status" = 'active';--> statement-breakpoint
CREATE INDEX "legal_holds_target" ON "legal_holds" ("target_type","target_id");--> statement-breakpoint
CREATE INDEX "legal_holds_expires" ON "legal_holds" ("expires_at") WHERE "status" = 'active';--> statement-breakpoint
CREATE UNIQUE INDEX "media_hash_blocklist_one_sha256" ON "media_hash_blocklist" ("sha256") WHERE "sha256" is not null;--> statement-breakpoint
CREATE INDEX "media_hash_blocklist_dhash" ON "media_hash_blocklist" ("dhash") WHERE "dhash" is not null;--> statement-breakpoint
CREATE INDEX "copyright_strikes_user" ON "copyright_strikes" ("user_id","upheld_at");--> statement-breakpoint
ALTER TABLE "media_hash_blocklist" ADD CONSTRAINT "media_hash_blocklist_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "removal_requests"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "media_hash_blocklist" ADD CONSTRAINT "media_hash_blocklist_added_by_fkey" FOREIGN KEY ("added_by") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "copyright_strikes" ADD CONSTRAINT "copyright_strikes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "copyright_strikes" ADD CONSTRAINT "copyright_strikes_decided_by_fkey" FOREIGN KEY ("decided_by") REFERENCES "users"("id") ON DELETE SET NULL;