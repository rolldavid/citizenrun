ALTER TABLE "chat_envelopes" ADD COLUMN "sender_id" uuid;--> statement-breakpoint
ALTER TABLE "chat_people" ADD COLUMN "role" text;--> statement-breakpoint
ALTER TABLE "chat_people" ADD COLUMN "since" bigint;--> statement-breakpoint
ALTER TABLE "chat_people" ADD COLUMN "renewals" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "chat_people" ADD COLUMN "renewals_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "chat_people" ADD COLUMN "changes" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "chat_people" ADD COLUMN "changes_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "chat_queues" ADD COLUMN "roster_top" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "chat_envelopes" ADD CONSTRAINT "chat_envelopes_sender_check" CHECK ("sender_id" is null or "kind" = 'change');--> statement-breakpoint
ALTER TABLE "chat_people" ADD CONSTRAINT "chat_people_role_check" CHECK (case when "role" is null then "since" is null else "role" in ('owner', 'admin', 'member', 'invited') and "since" is not null end);