-- T-activity_reads, T-app_flags, T-notifications: how far Activity has read each load, the switch that lets
-- it, and five types of row. The switch starts closed, and the previous version ignores one it does not
-- know. The wider checks still allow all that version writes. `notifications` comes last: its check reads
-- the table once while it holds the lock.
CREATE TABLE "activity_reads" (
	"bundle_id" uuid PRIMARY KEY,
	"cursor" bigint DEFAULT 0 NOT NULL,
	"done_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "activity_reads_cursor_check" CHECK ("cursor" >= 0)
);--> statement-breakpoint
ALTER TABLE "activity_reads" ADD CONSTRAINT "activity_reads_bundle_id_fkey" FOREIGN KEY ("bundle_id") REFERENCES "data_bundles"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "app_flags" DROP CONSTRAINT "app_flags_key_check", ADD CONSTRAINT "app_flags_key_check" CHECK ("key" in (
    'signups_open', 'posting_open', 'uploads_open', 'web_video_open', 'dms_open', 'ai_screening_on',
    'feed_events_on', 'feed_features_on', 'safety_registrations_done', 'outside_media_seen',
    'funding_on', 'records_on', 'topic_lines_on', 'disclosures_on', 'lobbying_on',
    'shares_open', 'room_joins_open', 'room_sends_open', 'room_files_open', 'activity_reader_on'));--> statement-breakpoint
insert into app_flags (key, enabled) values ('activity_reader_on', false)
  on conflict (key) do nothing;--> statement-breakpoint
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_type_check", ADD CONSTRAINT "notifications_type_check" CHECK ("type" in ('like', 'comment', 'reply', 'repost', 'follow', 'tag', 'help_offer', 'new_filing', 'public_declaration', 'claim_prompt', 'deadline_reminder', 'deadline_changed', 'claim_decision', 'report_outcome', 'account_notice', 'admin_alert', 'new_registration', 'new_vote', 'new_money', 'government_ends', 'result_certified', 'holder_changed', 'candidacy_changed', 'new_chat', 'group_invited', 'discussion_added', 'room_reply'));
