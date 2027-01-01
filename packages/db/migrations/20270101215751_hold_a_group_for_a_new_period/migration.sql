ALTER TABLE "chat_people" ADD COLUMN "moved" bigint;--> statement-breakpoint
ALTER TABLE "chat_queues" ADD COLUMN "held_for" uuid;--> statement-breakpoint
ALTER TABLE "chat_queues" ADD COLUMN "held_since" timestamp with time zone;