-- Two keys more, which the previous version neither knows nor writes.
ALTER TABLE "app_flags" DROP CONSTRAINT "app_flags_key_check", ADD CONSTRAINT "app_flags_key_check" CHECK ("key" in (
    'signups_open', 'posting_open', 'uploads_open', 'web_video_open', 'dms_open', 'ai_screening_on',
    'feed_events_on', 'feed_features_on', 'safety_registrations_done', 'outside_media_seen',
    'funding_on', 'records_on', 'topic_lines_on', 'disclosures_on', 'lobbying_on',
    'shares_open', 'room_joins_open', 'room_sends_open', 'room_files_open', 'activity_reader_on',
    'data_engine_on', 'protected_chats', 'protected_files'));--> statement-breakpoint

-- Chats stay as they are until somebody turns the first on, and carry words alone until the second is on.
insert into app_flags (key, enabled) values ('protected_chats', false), ('protected_files', false)
  on conflict (key) do nothing;
