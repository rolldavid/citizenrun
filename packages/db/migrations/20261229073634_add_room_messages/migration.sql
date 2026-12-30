-- T-room_messages, T-chat_attachments: the messages of a room, and the photo, video or file of one message.
-- Two new tables; the previous version neither reads nor writes them.
CREATE TABLE "chat_attachments" (
	"id" uuid PRIMARY KEY,
	"room_message_id" uuid CONSTRAINT "chat_attachments_room_message_id_key" UNIQUE,
	"message_id" uuid CONSTRAINT "chat_attachments_message_id_key" UNIQUE,
	"upload_id" uuid CONSTRAINT "chat_attachments_upload_id_key" UNIQUE,
	"kind" text NOT NULL,
	"state" text DEFAULT 'processing' NOT NULL,
	"object_key" text NOT NULL,
	"thumb_key" text,
	"poster_key" text,
	"name" text,
	"content_type" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"width" integer,
	"height" integer,
	"duration_ms" integer,
	"blurhash" text,
	"sha256" text,
	"dhash" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"object_deleted_at" timestamp with time zone,
	CONSTRAINT "chat_attachments_target_check" CHECK (num_nonnulls("room_message_id", "message_id") = 1),
	CONSTRAINT "chat_attachments_kind_check" CHECK ("kind" in ('photo', 'video', 'file')),
	CONSTRAINT "chat_attachments_state_check" CHECK ("state" in ('processing', 'ready', 'blocked')),
	CONSTRAINT "chat_attachments_name_check" CHECK (char_length("name") between 1 and 160),
	CONSTRAINT "chat_attachments_size_check" CHECK ("size_bytes" > 0),
	CONSTRAINT "chat_attachments_sha256_check" CHECK ("sha256" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "room_messages" (
	"id" uuid PRIMARY KEY,
	"room_id" uuid NOT NULL,
	"position" bigint,
	"revision" bigint NOT NULL,
	"sent_revision" bigint,
	"sender_id" uuid,
	"send_key" uuid NOT NULL,
	"body" text,
	"reply_to_id" uuid,
	"shared_type" text,
	"shared_id" uuid,
	"status" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"posted_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	"removed_by" text,
	"purged_at" timestamp with time zone,
	CONSTRAINT "room_messages_body_check" CHECK (char_length("body") between 1 and 2000),
	CONSTRAINT "room_messages_shared_type_check" CHECK ("shared_type" in ('office', 'person')),
	CONSTRAINT "room_messages_shared_pair_check" CHECK (("shared_type" is null) = ("shared_id" is null)),
	CONSTRAINT "room_messages_status_check" CHECK ("status" in ('processing', 'sent', 'held', 'blocked')),
	CONSTRAINT "room_messages_position_check" CHECK (("position" is null) = ("status" in ('processing', 'blocked')) and ("position" is null) = ("posted_at" is null)),
	CONSTRAINT "room_messages_removed_check" CHECK ("removed_by" in ('author', 'group_admin', 'platform') and ("removed_by" is null) = ("deleted_at" is null)),
	CONSTRAINT "room_messages_sent_check" CHECK ("status" <> 'sent' or "sent_revision" is not null)
);
--> statement-breakpoint
CREATE INDEX "chat_attachments_blocked" ON "chat_attachments" ("created_at") WHERE "state" = 'blocked' and "object_deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "room_messages_send" ON "room_messages" ("room_id","sender_id","send_key");--> statement-breakpoint
CREATE UNIQUE INDEX "room_messages_position" ON "room_messages" ("room_id","position");--> statement-breakpoint
CREATE INDEX "room_messages_revision" ON "room_messages" ("room_id","revision");--> statement-breakpoint
CREATE INDEX "room_messages_sender" ON "room_messages" ("sender_id","room_id","id");--> statement-breakpoint
CREATE INDEX "room_messages_held" ON "room_messages" ("room_id","id") WHERE "status" = 'held';--> statement-breakpoint
CREATE INDEX "room_messages_purge" ON "room_messages" ("deleted_at") WHERE "deleted_at" is not null and "purged_at" is null;--> statement-breakpoint
CREATE INDEX "room_messages_reply" ON "room_messages" ("reply_to_id") WHERE "reply_to_id" is not null;--> statement-breakpoint
ALTER TABLE "chat_attachments" ADD CONSTRAINT "chat_attachments_room_message_id_fkey" FOREIGN KEY ("room_message_id") REFERENCES "room_messages"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "chat_attachments" ADD CONSTRAINT "chat_attachments_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "messages"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "chat_attachments" ADD CONSTRAINT "chat_attachments_upload_id_fkey" FOREIGN KEY ("upload_id") REFERENCES "uploads"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "room_messages" ADD CONSTRAINT "room_messages_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "rooms"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "room_messages" ADD CONSTRAINT "room_messages_sender_id_fkey" FOREIGN KEY ("sender_id") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "room_messages" ADD CONSTRAINT "room_messages_reply_to_id_fkey" FOREIGN KEY ("reply_to_id") REFERENCES "room_messages"("id") ON DELETE SET NULL;
