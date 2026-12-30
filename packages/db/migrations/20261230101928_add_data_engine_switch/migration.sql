-- T-app_flags, T-data_engine_state: the switch of the data engine, and what its valve last said.
set lock_timeout = '5s';--> statement-breakpoint
CREATE TABLE "data_engine_state" (
	"id" smallint PRIMARY KEY DEFAULT 1,
	"written_at" timestamp with time zone,
	"looked_at" timestamp with time zone,
	"problem" text,
	"report" jsonb,
	CONSTRAINT "data_engine_state_id_check" CHECK (id = 1)
);
--> statement-breakpoint
ALTER TABLE "app_flags" DROP CONSTRAINT "app_flags_key_check", ADD CONSTRAINT "app_flags_key_check" CHECK ("key" in (
    'signups_open', 'posting_open', 'uploads_open', 'web_video_open', 'dms_open', 'ai_screening_on',
    'feed_events_on', 'feed_features_on', 'safety_registrations_done', 'outside_media_seen',
    'funding_on', 'records_on', 'topic_lines_on', 'disclosures_on', 'lobbying_on',
    'shares_open', 'room_joins_open', 'room_sends_open', 'room_files_open', 'activity_reader_on',
    'data_engine_on'));--> statement-breakpoint

-- On, as the engine is today.
insert into app_flags (key, enabled) values ('data_engine_on', true)
  on conflict (key) do nothing;--> statement-breakpoint
insert into data_engine_state (id) values (1)
  on conflict (id) do nothing;
