CREATE TABLE "chat_people" (
	"queue_id" uuid,
	"account_id" uuid,
	"read_message" uuid,
	"cleared_place" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "chat_people_pkey" PRIMARY KEY("queue_id","account_id"),
	CONSTRAINT "chat_people_cleared_check" CHECK ("cleared_place" >= 0)
);
--> statement-breakpoint
ALTER TABLE "chat_queues" ADD COLUMN "last_text" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX "chat_people_account" ON "chat_people" ("account_id");--> statement-breakpoint
ALTER TABLE "chat_people" ADD CONSTRAINT "chat_people_queue_id_fkey" FOREIGN KEY ("queue_id") REFERENCES "chat_queues"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "chat_people" ADD CONSTRAINT "chat_people_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "users"("id") ON DELETE CASCADE;