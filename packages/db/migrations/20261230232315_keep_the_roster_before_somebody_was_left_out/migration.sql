ALTER TABLE "chat_people" ADD COLUMN "first_role" text;--> statement-breakpoint
ALTER TABLE "chat_people" ADD COLUMN "first_since" bigint;--> statement-breakpoint
ALTER TABLE "chat_queues" ADD COLUMN "split_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "chat_queues" ADD COLUMN "first_top" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX "chat_queues_split" ON "chat_queues" ("split_at") WHERE "split_at" is not null;--> statement-breakpoint
ALTER TABLE "chat_people" ADD CONSTRAINT "chat_people_first_check" CHECK (case when "first_role" is null then "first_since" is null else "first_role" in ('owner', 'admin', 'member', 'invited') and "first_since" is not null end);