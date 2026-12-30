-- T-chat_devices to T-chat_welcomes: chats that only the devices of the people in them can read. Thirteen
-- new tables; no present table changes, so the previous version runs on unchanged.
CREATE TABLE "chat_cursors" (
	"queue_id" uuid,
	"device_id" uuid,
	"status" text DEFAULT 'active' NOT NULL,
	"fetched_place" bigint DEFAULT 0 NOT NULL,
	"send_number" bigint DEFAULT 0 NOT NULL,
	"paused_place" bigint,
	"skipped" int8multirange DEFAULT '{}' NOT NULL,
	"rejoin_package" bytea,
	CONSTRAINT "chat_cursors_pkey" PRIMARY KEY("queue_id","device_id"),
	CONSTRAINT "chat_cursors_status_check" CHECK ("status" in ('active', 'out'))
);
--> statement-breakpoint
CREATE TABLE "chat_device_lists" (
	"account_id" uuid,
	"identity" bytea,
	"number" integer,
	"hash" bytea NOT NULL,
	"entry" bytea NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_device_lists_pkey" PRIMARY KEY("account_id","identity","number"),
	CONSTRAINT "chat_device_lists_number_check" CHECK ("number" >= 1)
);
--> statement-breakpoint
CREATE TABLE "chat_device_proofs" (
	"session_id" uuid PRIMARY KEY,
	"account_id" uuid NOT NULL,
	"value" bytea NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "chat_device_proofs_size_check" CHECK (octet_length("value") = 32)
);
--> statement-breakpoint
CREATE TABLE "chat_devices" (
	"id" uuid PRIMARY KEY,
	"account_id" uuid NOT NULL,
	"device_class" text NOT NULL,
	"signature_key" bytea NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"session_id" uuid,
	"last_seen_on" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	CONSTRAINT "chat_devices_class_check" CHECK ("device_class" in ('ios', 'android', 'web')),
	CONSTRAINT "chat_devices_status_check" CHECK ("status" in ('active', 'removed')),
	CONSTRAINT "chat_devices_removed_check" CHECK (("status" = 'removed') = ("removed_at" is not null)),
	CONSTRAINT "chat_devices_session_check" CHECK ("status" = 'active' or "session_id" is null)
);
--> statement-breakpoint
CREATE TABLE "chat_envelopes" (
	"queue_id" uuid,
	"place" bigint,
	"period" integer NOT NULL,
	"epoch" bigint NOT NULL,
	"kind" text NOT NULL,
	"message_id" uuid,
	"remove_hash" bytea,
	"bytes" bytea,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_envelopes_pkey" PRIMARY KEY("queue_id","place"),
	CONSTRAINT "chat_envelopes_kind_check" CHECK ("kind" in ('text', 'change', 'start')),
	CONSTRAINT "chat_envelopes_text_check" CHECK (("kind" = 'text') = ("message_id" is not null and "remove_hash" is not null)),
	CONSTRAINT "chat_envelopes_bytes_check" CHECK (case "kind" when 'change' then "bytes" is not null when 'start' then "bytes" is null else true end)
);
--> statement-breakpoint
CREATE TABLE "chat_identities" (
	"account_id" uuid,
	"identity" bytea,
	"state" text DEFAULT 'current' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"list_number" integer NOT NULL,
	"list_hash" bytea NOT NULL,
	CONSTRAINT "chat_identities_pkey" PRIMARY KEY("account_id","identity"),
	CONSTRAINT "chat_identities_state_check" CHECK ("state" in ('current', 'replaced')),
	CONSTRAINT "chat_identities_number_check" CHECK ("list_number" >= 1)
);
--> statement-breakpoint
CREATE TABLE "chat_invitations" (
	"queue_id" uuid,
	"place" bigint,
	"welcome" bytea NOT NULL,
	"roster" bytea NOT NULL,
	"tree" bytea[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_invitations_pkey" PRIMARY KEY("queue_id","place"),
	CONSTRAINT "chat_invitations_tree_check" CHECK (cardinality("tree") >= 1)
);
--> statement-breakpoint
CREATE TABLE "chat_key_packages" (
	"id" uuid PRIMARY KEY,
	"device_id" uuid NOT NULL,
	"package" bytea NOT NULL,
	"last_resort" boolean DEFAULT false NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"claimed_at" timestamp with time zone,
	CONSTRAINT "chat_key_packages_claimed_check" CHECK ("last_resort" or "claimed_at" is null)
);
--> statement-breakpoint
CREATE TABLE "chat_pairings" (
	"id" uuid PRIMARY KEY,
	"account_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"offer" bytea NOT NULL,
	"answer" bytea,
	"place" bigint,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	CONSTRAINT "chat_pairings_used_check" CHECK (("answer" is null) = ("used_at" is null) and ("place" is null) = ("used_at" is null))
);
--> statement-breakpoint
CREATE TABLE "chat_queues" (
	"id" uuid PRIMARY KEY,
	"kind" text NOT NULL,
	"conversation_id" uuid,
	"room_id" uuid,
	"account_id" uuid,
	"period" integer DEFAULT 1 NOT NULL,
	"epoch" bigint DEFAULT 0 NOT NULL,
	"head_place" bigint DEFAULT 0 NOT NULL,
	"ended_place" bigint DEFAULT 0 NOT NULL,
	"ended_change" bigint DEFAULT 0 NOT NULL,
	"lists" bigint DEFAULT 1 NOT NULL,
	"change_due" text DEFAULT 'all' NOT NULL,
	"renewals_first" integer DEFAULT 0 NOT NULL,
	"renewals_on" date,
	"renewals" integer DEFAULT 0 NOT NULL,
	"changes_hour" timestamp with time zone,
	"changes" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_queues_kind_check" CHECK ("kind" in ('dm', 'group', 'own')),
	CONSTRAINT "chat_queues_due_check" CHECK ("change_due" in ('no', 'led', 'all')),
	CONSTRAINT "chat_queues_of_check" CHECK (case "kind" when 'dm' then "conversation_id" is not null and "room_id" is null and "account_id" is null when 'group' then "conversation_id" is null and "room_id" is not null and "account_id" is null else "conversation_id" is null and "room_id" is null and "account_id" is not null end),
	CONSTRAINT "chat_queues_places_check" CHECK ("period" >= 1 and "epoch" >= 0 and "ended_change" between 0 and "ended_place" and "ended_place" <= "head_place")
);
--> statement-breakpoint
CREATE TABLE "chat_sealed_files" (
	"id" uuid PRIMARY KEY,
	"queue_id" uuid,
	"message_id" uuid,
	"account_id" uuid,
	"object_key" text NOT NULL CONSTRAINT "chat_sealed_files_object_key_key" UNIQUE,
	"sealed_bytes" bigint NOT NULL,
	"state" text DEFAULT 'uploading' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_sealed_files_state_check" CHECK ("state" in ('uploading', 'ready', 'used', 'gone')),
	CONSTRAINT "chat_sealed_files_used_check" CHECK ("state" <> 'used' or "account_id" is null),
	CONSTRAINT "chat_sealed_files_size_check" CHECK ("sealed_bytes" > 0)
);
--> statement-breakpoint
CREATE TABLE "chat_tree_pieces" (
	"hash" bytea PRIMARY KEY,
	"body" bytea,
	"object_key" text CONSTRAINT "chat_tree_pieces_object_key_key" UNIQUE,
	"bytes" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_tree_pieces_where_check" CHECK (("body" is null) <> ("object_key" is null))
);
--> statement-breakpoint
CREATE TABLE "chat_welcomes" (
	"queue_id" uuid,
	"place" bigint,
	"device_id" uuid,
	"secrets" bytea NOT NULL,
	CONSTRAINT "chat_welcomes_pkey" PRIMARY KEY("queue_id","place","device_id")
);
--> statement-breakpoint
CREATE INDEX "chat_cursors_device" ON "chat_cursors" ("device_id","queue_id");--> statement-breakpoint
CREATE INDEX "chat_cursors_out" ON "chat_cursors" ("queue_id","device_id") WHERE "status" = 'out';--> statement-breakpoint
CREATE INDEX "chat_cursors_rejoin" ON "chat_cursors" ("queue_id") WHERE "rejoin_package" is not null;--> statement-breakpoint
CREATE INDEX "chat_device_proofs_account" ON "chat_device_proofs" ("account_id");--> statement-breakpoint
CREATE INDEX "chat_device_proofs_expires" ON "chat_device_proofs" ("expires_at");--> statement-breakpoint
CREATE INDEX "chat_devices_account" ON "chat_devices" ("account_id") WHERE "status" = 'active';--> statement-breakpoint
CREATE INDEX "chat_devices_account_all" ON "chat_devices" ("account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "chat_devices_session" ON "chat_devices" ("session_id") WHERE "session_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "chat_envelopes_message" ON "chat_envelopes" ("message_id","queue_id") WHERE "message_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "chat_identities_current" ON "chat_identities" ("account_id") WHERE "state" = 'current';--> statement-breakpoint
CREATE INDEX "chat_invitations_tree" ON "chat_invitations" USING gin ("tree");--> statement-breakpoint
CREATE INDEX "chat_invitations_age" ON "chat_invitations" ("created_at");--> statement-breakpoint
CREATE INDEX "chat_key_packages_next" ON "chat_key_packages" ("device_id","expires_at","id");--> statement-breakpoint
CREATE UNIQUE INDEX "chat_key_packages_last" ON "chat_key_packages" ("device_id") WHERE "last_resort";--> statement-breakpoint
CREATE INDEX "chat_key_packages_expires" ON "chat_key_packages" ("expires_at");--> statement-breakpoint
CREATE INDEX "chat_pairings_account" ON "chat_pairings" ("account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "chat_pairings_session" ON "chat_pairings" ("session_id");--> statement-breakpoint
CREATE INDEX "chat_pairings_expires" ON "chat_pairings" ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "chat_queues_conversation" ON "chat_queues" ("conversation_id") WHERE "conversation_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "chat_queues_room" ON "chat_queues" ("room_id") WHERE "room_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "chat_queues_account" ON "chat_queues" ("account_id") WHERE "account_id" is not null;--> statement-breakpoint
CREATE INDEX "chat_queues_unswept" ON "chat_queues" ("id") WHERE "ended_place" < "head_place";--> statement-breakpoint
CREATE INDEX "chat_queues_age" ON "chat_queues" ("created_at") WHERE "conversation_id" is not null;--> statement-breakpoint
CREATE INDEX "chat_sealed_files_message" ON "chat_sealed_files" ("message_id") WHERE "message_id" is not null;--> statement-breakpoint
CREATE INDEX "chat_sealed_files_queue" ON "chat_sealed_files" ("queue_id") WHERE "queue_id" is not null;--> statement-breakpoint
CREATE INDEX "chat_sealed_files_account" ON "chat_sealed_files" ("account_id") WHERE "account_id" is not null;--> statement-breakpoint
CREATE INDEX "chat_sealed_files_age" ON "chat_sealed_files" ("created_at") WHERE "state" <> 'gone';--> statement-breakpoint
CREATE INDEX "chat_sealed_files_gone" ON "chat_sealed_files" ("id") WHERE "state" = 'gone';--> statement-breakpoint
CREATE INDEX "chat_tree_pieces_age" ON "chat_tree_pieces" ("created_at");--> statement-breakpoint
CREATE INDEX "chat_welcomes_device" ON "chat_welcomes" ("device_id","queue_id");--> statement-breakpoint
ALTER TABLE "chat_cursors" ADD CONSTRAINT "chat_cursors_queue_id_fkey" FOREIGN KEY ("queue_id") REFERENCES "chat_queues"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "chat_device_lists" ADD CONSTRAINT "chat_device_lists_identity_fkey" FOREIGN KEY ("account_id","identity") REFERENCES "chat_identities"("account_id","identity") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "chat_device_proofs" ADD CONSTRAINT "chat_device_proofs_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "chat_devices" ADD CONSTRAINT "chat_devices_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "chat_envelopes" ADD CONSTRAINT "chat_envelopes_queue_id_fkey" FOREIGN KEY ("queue_id") REFERENCES "chat_queues"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "chat_identities" ADD CONSTRAINT "chat_identities_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "chat_invitations" ADD CONSTRAINT "chat_invitations_queue_id_fkey" FOREIGN KEY ("queue_id") REFERENCES "chat_queues"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "chat_key_packages" ADD CONSTRAINT "chat_key_packages_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "chat_devices"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "chat_pairings" ADD CONSTRAINT "chat_pairings_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "chat_queues" ADD CONSTRAINT "chat_queues_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "chat_queues" ADD CONSTRAINT "chat_queues_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "rooms"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "chat_queues" ADD CONSTRAINT "chat_queues_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "chat_sealed_files" ADD CONSTRAINT "chat_sealed_files_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "chat_sealed_files" ADD CONSTRAINT "chat_sealed_files_queue_id_fkey" FOREIGN KEY ("queue_id") REFERENCES "chat_queues"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "chat_welcomes" ADD CONSTRAINT "chat_welcomes_invitation_fkey" FOREIGN KEY ("queue_id","place") REFERENCES "chat_invitations"("queue_id","place") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "chat_welcomes" ADD CONSTRAINT "chat_welcomes_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "chat_devices"("id") ON DELETE CASCADE;