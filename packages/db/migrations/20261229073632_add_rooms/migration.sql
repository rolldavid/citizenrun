-- T-rooms, T-room_seats, T-room_members, T-room_sanctions, T-room_invitations, T-room_join_intents: chats
-- of many. Six new tables; no present table changes, so the previous version runs on unchanged.
CREATE TABLE "room_invitations" (
	"id" uuid PRIMARY KEY,
	"room_id" uuid NOT NULL,
	"inviter_id" uuid NOT NULL,
	"invitee_id" uuid NOT NULL,
	"group_name" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"silent" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "room_invitations_pair_check" CHECK ("inviter_id" <> "invitee_id"),
	CONSTRAINT "room_invitations_status_check" CHECK ("status" in ('pending', 'accepted', 'declined', 'revoked', 'expired')),
	CONSTRAINT "room_invitations_name_check" CHECK (char_length("group_name") between 1 and 320)
);
--> statement-breakpoint
CREATE TABLE "room_join_intents" (
	"user_id" uuid,
	"subject_kind" text,
	"subject_id" uuid,
	"source" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "room_join_intents_pkey" PRIMARY KEY("user_id","subject_kind","subject_id"),
	CONSTRAINT "room_join_intents_kind_check" CHECK ("subject_kind" in ('office', 'person')),
	CONSTRAINT "room_join_intents_source_check" CHECK ("source" in ('follow', 'fill_in'))
);
--> statement-breakpoint
CREATE TABLE "room_members" (
	"room_id" uuid,
	"user_id" uuid,
	"ref" uuid DEFAULT gen_random_uuid() NOT NULL CONSTRAINT "room_members_ref_key" UNIQUE,
	"role" text DEFAULT 'member' NOT NULL,
	"role_since" timestamp with time zone DEFAULT now() NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"epoch" integer DEFAULT 1 NOT NULL,
	"entry" text NOT NULL,
	"via_subject_id" uuid,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	"history_floor" bigint DEFAULT 0 NOT NULL,
	"last_read_position" bigint DEFAULT 0 NOT NULL,
	"muted" boolean DEFAULT false NOT NULL,
	"last_sent_at" timestamp with time zone,
	"last_visible_at" timestamp with time zone,
	CONSTRAINT "room_members_pkey" PRIMARY KEY("room_id","user_id"),
	CONSTRAINT "room_members_role_check" CHECK ("role" in ('owner', 'admin', 'member')),
	CONSTRAINT "room_members_status_check" CHECK ("status" in ('active', 'left', 'removed')),
	CONSTRAINT "room_members_entry_check" CHECK ("entry" in ('follow', 'discuss', 'fill_in', 'invite', 'created')),
	CONSTRAINT "room_members_epoch_check" CHECK ("epoch" >= 1),
	CONSTRAINT "room_members_ended_check" CHECK (("status" = 'active') = ("ended_at" is null))
);
--> statement-breakpoint
CREATE TABLE "room_sanctions" (
	"id" uuid PRIMARY KEY,
	"room_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"until" timestamp with time zone,
	"reason" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"lifted_at" timestamp with time zone,
	"lifted_by" uuid,
	CONSTRAINT "room_sanctions_kind_check" CHECK ("kind" in ('ban', 'read_only')),
	CONSTRAINT "room_sanctions_reason_check" CHECK ("reason" ~ '^[a-z_]{1,40}$')
);
--> statement-breakpoint
CREATE TABLE "room_seats" (
	"room_id" uuid PRIMARY KEY,
	"member_limit" integer NOT NULL,
	"active_count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "room_seats_count_check" CHECK ("active_count" >= 0 and "member_limit" >= 0)
);
--> statement-breakpoint
CREATE TABLE "rooms" (
	"id" uuid PRIMARY KEY,
	"kind" text NOT NULL,
	"subject_kind" text,
	"subject_id" uuid,
	"name" text,
	"state" text DEFAULT 'open' NOT NULL,
	"slow_mode_seconds" integer DEFAULT 0 NOT NULL,
	"head_position" bigint DEFAULT 0 NOT NULL,
	"revision" bigint DEFAULT 0 NOT NULL,
	"reset_revision" bigint DEFAULT 0 NOT NULL,
	"last_message_id" uuid,
	"last_position" bigint,
	"last_message_at" timestamp with time zone,
	"last_sender_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rooms_kind_check" CHECK ("kind" in ('discussion', 'group')),
	CONSTRAINT "rooms_subject_kind_check" CHECK ("subject_kind" in ('office', 'person')),
	CONSTRAINT "rooms_shape_check" CHECK (case when "kind" = 'discussion'
      then "subject_kind" is not null and "subject_id" is not null and "name" is null
      else "subject_kind" is null and "subject_id" is null and "name" is not null end),
	CONSTRAINT "rooms_name_check" CHECK (char_length("name") between 1 and 320),
	CONSTRAINT "rooms_reset_check" CHECK ("reset_revision" between 0 and "revision"),
	CONSTRAINT "rooms_state_check" CHECK ("state" in ('open', 'read_only', 'archived', 'hidden')),
	CONSTRAINT "rooms_slow_check" CHECK ("slow_mode_seconds" between 0 and 3600),
	CONSTRAINT "rooms_numbers_check" CHECK ("head_position" >= 0 and "revision" >= "head_position")
);
--> statement-breakpoint
CREATE UNIQUE INDEX "room_invitations_pending" ON "room_invitations" ("room_id","invitee_id") WHERE "status" = 'pending';--> statement-breakpoint
CREATE INDEX "room_invitations_invitee" ON "room_invitations" ("invitee_id","created_at" DESC) WHERE "status" = 'pending';--> statement-breakpoint
CREATE INDEX "room_invitations_invitee_all" ON "room_invitations" ("invitee_id","room_id");--> statement-breakpoint
CREATE INDEX "room_invitations_inviter" ON "room_invitations" ("inviter_id","created_at");--> statement-breakpoint
CREATE INDEX "room_invitations_room" ON "room_invitations" ("room_id","status");--> statement-breakpoint
CREATE INDEX "room_invitations_expires" ON "room_invitations" ("expires_at");--> statement-breakpoint
CREATE INDEX "room_join_intents_next" ON "room_join_intents" ("next_at");--> statement-breakpoint
CREATE INDEX "room_members_user" ON "room_members" ("user_id","room_id") WHERE "status" = 'active';--> statement-breakpoint
CREATE INDEX "room_members_room" ON "room_members" ("room_id","role_since","user_id") WHERE "status" = 'active';--> statement-breakpoint
CREATE INDEX "room_members_ended" ON "room_members" ("user_id") WHERE "status" <> 'active';--> statement-breakpoint
CREATE UNIQUE INDEX "room_members_owner" ON "room_members" ("room_id") WHERE "role" = 'owner' and "status" = 'active';--> statement-breakpoint
CREATE UNIQUE INDEX "room_sanctions_one" ON "room_sanctions" ("room_id","user_id","kind") WHERE "lifted_at" is null;--> statement-breakpoint
CREATE INDEX "room_sanctions_user" ON "room_sanctions" ("user_id") WHERE "lifted_at" is null;--> statement-breakpoint
CREATE INDEX "room_sanctions_lifted" ON "room_sanctions" ("lifted_at") WHERE "lifted_at" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "rooms_subject" ON "rooms" ("subject_kind","subject_id") WHERE "subject_id" is not null;--> statement-breakpoint
ALTER TABLE "room_invitations" ADD CONSTRAINT "room_invitations_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "rooms"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "room_invitations" ADD CONSTRAINT "room_invitations_inviter_id_fkey" FOREIGN KEY ("inviter_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "room_invitations" ADD CONSTRAINT "room_invitations_invitee_id_fkey" FOREIGN KEY ("invitee_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "room_join_intents" ADD CONSTRAINT "room_join_intents_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "room_members" ADD CONSTRAINT "room_members_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "rooms"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "room_members" ADD CONSTRAINT "room_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "room_sanctions" ADD CONSTRAINT "room_sanctions_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "rooms"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "room_sanctions" ADD CONSTRAINT "room_sanctions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "room_sanctions" ADD CONSTRAINT "room_sanctions_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "room_sanctions" ADD CONSTRAINT "room_sanctions_lifted_by_fkey" FOREIGN KEY ("lifted_by") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "room_seats" ADD CONSTRAINT "room_seats_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "rooms"("id") ON DELETE CASCADE;--> statement-breakpoint
-- The two rows of a room that change all the time leave room on their page for the next version of
-- themselves, and are vacuumed after a few changes, not after one row in five.
ALTER TABLE "rooms" SET (fillfactor = 50, autovacuum_vacuum_threshold = 50, autovacuum_vacuum_scale_factor = 0.01);--> statement-breakpoint
ALTER TABLE "room_seats" SET (fillfactor = 50, autovacuum_vacuum_threshold = 50, autovacuum_vacuum_scale_factor = 0.01);
