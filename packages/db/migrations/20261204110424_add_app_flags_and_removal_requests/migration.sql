CREATE TABLE "app_flags" (
	"key" text PRIMARY KEY,
	"enabled" boolean DEFAULT true NOT NULL,
	"message" text,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "app_flags_key_check" CHECK ("key" in (
    'signups_open', 'posting_open', 'uploads_open', 'web_video_open', 'dms_open', 'ai_screening_on',
    'feed_events_on', 'feed_features_on',
    'safety_registrations_done', 'outside_media_seen'))
);
--> statement-breakpoint
CREATE TABLE "removal_requests" (
	"id" uuid PRIMARY KEY,
	"number" bigint CONSTRAINT "removal_requests_number_key" UNIQUE GENERATED ALWAYS AS IDENTITY (sequence name "removal_requests_number_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"kind" text NOT NULL,
	"requester_name" text,
	"requester_contact" text,
	"target_url" text,
	"description" text,
	"statement" text,
	"target_type" text,
	"target_id" uuid,
	"status" text DEFAULT 'open' NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"hidden_at" timestamp with time zone,
	"decided_at" timestamp with time zone,
	"decided_by" uuid,
	"outcome_sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "removal_requests_kind_check" CHECK ("kind" in (
    'intimate_image', 'photo', 'address', 'wrong_match', 'correction')),
	CONSTRAINT "removal_requests_status_check" CHECK ("status" in ('open', 'upheld', 'rejected')),
	CONSTRAINT "removal_requests_requester_check" CHECK ("decided_at" is not null or ("requester_name" is not null and "requester_contact" is not null)),
	CONSTRAINT "removal_requests_target_type_check" CHECK ("target_type" in (
    'post', 'post_media', 'message', 'person', 'office', 'candidacy'))
);
--> statement-breakpoint
CREATE TABLE "suppressions" (
	"id" uuid PRIMARY KEY,
	"target_table" text NOT NULL,
	"target_key" text NOT NULL,
	"field" text DEFAULT '*' NOT NULL,
	"reason" text NOT NULL,
	"request_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "suppressions_target_key" UNIQUE("target_table","target_key","field"),
	CONSTRAINT "suppressions_target_table_check" CHECK ("target_table" in (
    'people', 'offices', 'candidacies', 'officeholders')),
	CONSTRAINT "suppressions_reason_check" CHECK ("reason" in (
    'photo_removal', 'address_removal', 'wrong_match', 'legal', 'other'))
);
--> statement-breakpoint
CREATE INDEX "removal_requests_queue" ON "removal_requests" ("due_at") WHERE "status" = 'open';--> statement-breakpoint
ALTER TABLE "app_flags" ADD CONSTRAINT "app_flags_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "removal_requests" ADD CONSTRAINT "removal_requests_decided_by_fkey" FOREIGN KEY ("decided_by") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "suppressions" ADD CONSTRAINT "suppressions_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "removal_requests"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "suppressions" ADD CONSTRAINT "suppressions_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
insert into app_flags (key) values
  ('signups_open'), ('posting_open'), ('uploads_open'), ('web_video_open'), ('dms_open'), ('ai_screening_on'),
  ('feed_events_on'), ('feed_features_on');
--> statement-breakpoint
insert into app_flags (key, enabled) values
  ('safety_registrations_done', false), ('outside_media_seen', false);
