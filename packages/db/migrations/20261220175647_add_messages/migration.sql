CREATE TABLE "conversations" (
	"id" uuid PRIMARY KEY,
	"user_a" uuid NOT NULL,
	"user_b" uuid NOT NULL,
	"status" text NOT NULL,
	"requested_by" uuid NOT NULL,
	"declined_at" timestamp with time zone,
	"last_message_at" timestamp with time zone,
	"last_message_id" uuid,
	"last_sender_id" uuid,
	"last_preview" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "conversations_pair_key" UNIQUE("user_a","user_b"),
	CONSTRAINT "conversations_pair_order_check" CHECK ("user_a" < "user_b"),
	CONSTRAINT "conversations_status_check" CHECK ("status" in ('request', 'active', 'declined')),
	CONSTRAINT "conversations_requested_by_check" CHECK ("requested_by" in ("user_a", "user_b"))
);
--> statement-breakpoint
CREATE TABLE "conversation_members" (
	"conversation_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"last_read_id" uuid,
	"muted" boolean DEFAULT false NOT NULL,
	"cleared_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "conversation_members_pkey" PRIMARY KEY("conversation_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "messages" (
	"id" uuid PRIMARY KEY,
	"conversation_id" uuid NOT NULL,
	"sender_id" uuid NOT NULL,
	"body" text,
	"upload_id" uuid,
	"media_key" text,
	"media" jsonb,
	"shared_type" text,
	"shared_id" uuid,
	"status" text DEFAULT 'sent' NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "messages_shared_type_check" CHECK ("shared_type" in ('post', 'office', 'person', 'user')),
	CONSTRAINT "messages_shared_pair_check" CHECK (("shared_type" is null) = ("shared_id" is null)),
	CONSTRAINT "messages_status_check" CHECK ("status" in ('processing', 'sent', 'hidden', 'blocked'))
);
--> statement-breakpoint
CREATE INDEX "conversations_user_a" ON "conversations" ("user_a","last_message_at" DESC NULLS LAST,"id");--> statement-breakpoint
CREATE INDEX "conversations_user_b" ON "conversations" ("user_b","last_message_at" DESC NULLS LAST,"id");--> statement-breakpoint
CREATE INDEX "conversations_requested_by" ON "conversations" ("requested_by","id");--> statement-breakpoint
CREATE INDEX "conversation_members_user" ON "conversation_members" ("user_id");--> statement-breakpoint
CREATE INDEX "messages_thread" ON "messages" ("conversation_id","id");--> statement-breakpoint
CREATE INDEX "messages_purge" ON "messages" ("deleted_at") WHERE "deleted_at" is not null and ("body" is not null or "media_key" is not null);--> statement-breakpoint
CREATE INDEX "messages_sender" ON "messages" ("sender_id","id");--> statement-breakpoint
CREATE INDEX "messages_upload" ON "messages" ("upload_id") WHERE "upload_id" is not null;--> statement-breakpoint
CREATE INDEX "messages_media_unsettled" ON "messages" ("id") WHERE "status" in ('processing', 'blocked') and "media_key" is not null;--> statement-breakpoint
CREATE INDEX "messages_shared_user" ON "messages" ("shared_id") WHERE "shared_type" = 'user';--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_user_a_fkey" FOREIGN KEY ("user_a") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_user_b_fkey" FOREIGN KEY ("user_b") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_requested_by_fkey" FOREIGN KEY ("requested_by") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "conversation_members" ADD CONSTRAINT "conversation_members_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "conversation_members" ADD CONSTRAINT "conversation_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_sender_id_fkey" FOREIGN KEY ("sender_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_upload_id_fkey" FOREIGN KEY ("upload_id") REFERENCES "uploads"("id") ON DELETE SET NULL;
