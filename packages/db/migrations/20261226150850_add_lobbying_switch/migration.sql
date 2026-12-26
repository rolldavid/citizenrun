ALTER TABLE "app_flags" DROP CONSTRAINT "app_flags_key_check", ADD CONSTRAINT "app_flags_key_check" CHECK ("key" in (
    'signups_open', 'posting_open', 'uploads_open', 'web_video_open', 'dms_open', 'ai_screening_on',
    'feed_events_on', 'feed_features_on', 'safety_registrations_done', 'outside_media_seen',
    'funding_on', 'records_on', 'topic_lines_on', 'disclosures_on', 'lobbying_on'));--> statement-breakpoint

-- The state lobbying rows wait for their own switch.
insert into app_flags (key, enabled) values ('lobbying_on', false)
  on conflict (key) do nothing;
