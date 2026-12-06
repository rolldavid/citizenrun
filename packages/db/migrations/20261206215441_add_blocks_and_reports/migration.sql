CREATE TABLE "blocks" (
	"blocker_id" uuid,
	"blocked_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "blocks_pkey" PRIMARY KEY("blocker_id","blocked_id"),
	CONSTRAINT "blocks_not_self_check" CHECK ("blocker_id" <> "blocked_id")
);
--> statement-breakpoint
CREATE TABLE "reports" (
	"id" uuid PRIMARY KEY,
	"reporter_id" uuid,
	"target_type" text NOT NULL,
	"target_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"note" text,
	"context" jsonb,
	"reporter_addr_hash" text,
	"counts_toward_hide" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"context_cleared_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reports_reporter_target_key" UNIQUE("reporter_id","target_type","target_id"),
	CONSTRAINT "reports_target_type_check" CHECK ("target_type" in (
    'post', 'comment', 'user', 'message', 'person',
    'conversation', 'declaration', 'candidacy')),
	CONSTRAINT "reports_reason_check" CHECK ("reason" in (
    'harassment', 'threat', 'doxxing', 'impersonation', 'sexual', 'violence', 'voting_misinfo',
    'spam', 'copyright', 'intimate_image', 'under_18', 'child_safety', 'manipulated_media', 'other')),
	CONSTRAINT "reports_status_check" CHECK ("status" in ('open', 'actioned', 'dismissed'))
);
--> statement-breakpoint
CREATE TABLE "moderation_flags" (
	"id" uuid PRIMARY KEY,
	"target_type" text NOT NULL,
	"target_id" uuid NOT NULL,
	"field" text,
	"source" text NOT NULL,
	"label" text,
	"verdict" text NOT NULL,
	"reason" text,
	"blurred" boolean DEFAULT false NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by" uuid,
	"resolution" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "moderation_flags_target_type_check" CHECK ("target_type" in (
    'post', 'post_media', 'comment', 'user', 'person')),
	CONSTRAINT "moderation_flags_field_check" CHECK ("field" in (
    'caption', 'bio', 'name', 'handle', 'avatar', 'photo')),
	CONSTRAINT "moderation_flags_source_check" CHECK ("source" in ('keyword', 'image', 'ai', 'reports', 'hash')),
	CONSTRAINT "moderation_flags_verdict_check" CHECK ("verdict" in ('hold', 'allow')),
	CONSTRAINT "moderation_flags_resolution_check" CHECK ("resolution" in ('released', 'removed'))
);
--> statement-breakpoint
CREATE INDEX "blocks_blocked" ON "blocks" ("blocked_id","blocker_id");--> statement-breakpoint
CREATE INDEX "reports_target" ON "reports" ("target_type","target_id","status");--> statement-breakpoint
CREATE INDEX "reports_queue" ON "reports" ("id") WHERE "status" = 'open';--> statement-breakpoint
CREATE INDEX "reports_decided" ON "reports" ("decided_at") WHERE "decided_at" is not null;--> statement-breakpoint
CREATE INDEX "moderation_flags_target" ON "moderation_flags" ("target_type","target_id");--> statement-breakpoint
CREATE INDEX "moderation_flags_open" ON "moderation_flags" ("id") WHERE "resolved_at" is null and "verdict" = 'hold';--> statement-breakpoint
CREATE INDEX "moderation_flags_resolved" ON "moderation_flags" ("resolved_at") WHERE "resolved_at" is not null;--> statement-breakpoint
ALTER TABLE "blocks" ADD CONSTRAINT "blocks_blocker_id_fkey" FOREIGN KEY ("blocker_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "blocks" ADD CONSTRAINT "blocks_blocked_id_fkey" FOREIGN KEY ("blocked_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_reporter_id_fkey" FOREIGN KEY ("reporter_id") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_decided_by_fkey" FOREIGN KEY ("decided_by") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "moderation_flags" ADD CONSTRAINT "moderation_flags_resolved_by_fkey" FOREIGN KEY ("resolved_by") REFERENCES "users"("id") ON DELETE SET NULL;