CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY,
	"user_id" uuid NOT NULL,
	"type" text NOT NULL,
	"actor_id" uuid,
	"target" jsonb,
	"group_key" text,
	"dedupe_key" text,
	"pinned" boolean DEFAULT false NOT NULL,
	"read_at" timestamp with time zone,
	"pushed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notifications_type_check" CHECK ("type" in ('like', 'comment', 'reply', 'repost', 'follow', 'tag', 'help_offer', 'new_filing', 'public_declaration', 'claim_prompt', 'deadline_reminder', 'deadline_changed', 'claim_decision', 'report_outcome', 'account_notice', 'admin_alert'))
);
--> statement-breakpoint
CREATE TABLE "push_tokens" (
	"token" text PRIMARY KEY,
	"user_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"platform" text NOT NULL,
	"timezone" text,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "push_tokens_platform_check" CHECK ("platform" in ('ios', 'android'))
);
--> statement-breakpoint
CREATE TABLE "push_tickets" (
	"id" uuid PRIMARY KEY,
	"ticket_id" text NOT NULL CONSTRAINT "push_tickets_ticket_id_key" UNIQUE,
	"token" text NOT NULL,
	"notification_id" uuid,
	"sent_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "notifications_user" ON "notifications" ("user_id","id" DESC);--> statement-breakpoint
CREATE INDEX "notifications_unread" ON "notifications" ("user_id") WHERE "read_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "notifications_one_dedupe" ON "notifications" ("user_id","dedupe_key") WHERE "dedupe_key" is not null;--> statement-breakpoint
CREATE INDEX "notifications_actor" ON "notifications" ("actor_id") WHERE "actor_id" is not null;--> statement-breakpoint
CREATE INDEX "push_tokens_user" ON "push_tokens" ("user_id");--> statement-breakpoint
CREATE INDEX "push_tokens_session" ON "push_tokens" ("session_id");--> statement-breakpoint
CREATE INDEX "push_tokens_last_seen" ON "push_tokens" ("last_seen_at");--> statement-breakpoint
CREATE INDEX "push_tickets_token" ON "push_tickets" ("token");--> statement-breakpoint
CREATE INDEX "push_tickets_notification" ON "push_tickets" ("notification_id") WHERE "notification_id" is not null;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "push_tokens" ADD CONSTRAINT "push_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "push_tokens" ADD CONSTRAINT "push_tokens_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "sessions"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "push_tickets" ADD CONSTRAINT "push_tickets_token_fkey" FOREIGN KEY ("token") REFERENCES "push_tokens"("token") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "push_tickets" ADD CONSTRAINT "push_tickets_notification_id_fkey" FOREIGN KEY ("notification_id") REFERENCES "notifications"("id") ON DELETE SET NULL;