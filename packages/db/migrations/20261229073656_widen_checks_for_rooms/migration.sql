-- T-uploads, T-app_flags, T-moderation_flags, T-reports, T-legal_holds: files, room messages and rooms join
-- what the five checks allow, and three switches. Every wider check still allows what the previous version
-- writes, and that version ignores a switch it does not know. Each statement reads its table once while it
-- holds the lock.
ALTER TABLE "uploads" DROP CONSTRAINT "uploads_kind_check", ADD CONSTRAINT "uploads_kind_check" CHECK ("kind" in ('photo', 'video', 'file'));--> statement-breakpoint
ALTER TABLE "uploads" DROP CONSTRAINT "uploads_purpose_check", ADD CONSTRAINT "uploads_purpose_check" CHECK ("purpose" in ('avatar', 'post', 'message', 'person_photo', 'chat'));--> statement-breakpoint
ALTER TABLE "uploads" DROP CONSTRAINT "uploads_content_type_check", ADD CONSTRAINT "uploads_content_type_check" CHECK ("content_type" in ('image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/quicktime', 'video/webm',
    'application/pdf', 'text/plain', 'text/csv',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation'));--> statement-breakpoint
ALTER TABLE "app_flags" DROP CONSTRAINT "app_flags_key_check", ADD CONSTRAINT "app_flags_key_check" CHECK ("key" in (
    'signups_open', 'posting_open', 'uploads_open', 'web_video_open', 'dms_open', 'ai_screening_on',
    'feed_events_on', 'feed_features_on', 'safety_registrations_done', 'outside_media_seen',
    'funding_on', 'records_on', 'topic_lines_on', 'disclosures_on', 'lobbying_on',
    'shares_open', 'room_joins_open', 'room_sends_open', 'room_files_open'));--> statement-breakpoint
ALTER TABLE "moderation_flags" DROP CONSTRAINT "moderation_flags_target_type_check", ADD CONSTRAINT "moderation_flags_target_type_check" CHECK ("target_type" in (
    'post', 'post_media', 'comment', 'user', 'person', 'room_message', 'room'));--> statement-breakpoint
ALTER TABLE "reports" DROP CONSTRAINT "reports_target_type_check", ADD CONSTRAINT "reports_target_type_check" CHECK ("target_type" in (
    'post', 'comment', 'user', 'message', 'person',
    'conversation', 'declaration', 'candidacy', 'room_message', 'room'));--> statement-breakpoint
ALTER TABLE "legal_holds" DROP CONSTRAINT "legal_holds_target_type_check", ADD CONSTRAINT "legal_holds_target_type_check" CHECK ("target_type" in (
    'post', 'post_media', 'comment', 'message', 'user', 'room_message', 'room'));--> statement-breakpoint

-- Nothing of chats is live before it is opened: joining, sending, and files and videos.
insert into app_flags (key, enabled) values
  ('room_joins_open', false), ('room_sends_open', false), ('room_files_open', false)
  on conflict (key) do nothing;
