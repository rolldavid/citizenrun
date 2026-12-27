-- T-posts, T-app_flags: a thing of the app shared to one's followers (D-1160). The columns are nullable
-- with no default, so no table is rewritten, and the previous version writes its posts as before: every
-- wider check still allows what it writes. A check is added `not valid` and then validated.
ALTER TABLE "posts" ADD COLUMN "share_type" text;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "share_key" text;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "share_person_id" uuid;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "share_office_id" uuid;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "share_digest" text;--> statement-breakpoint
ALTER TABLE "posts" ADD CONSTRAINT "posts_share_person_id_fkey" FOREIGN KEY ("share_person_id") REFERENCES "people"("id") NOT VALID;--> statement-breakpoint
ALTER TABLE "posts" ADD CONSTRAINT "posts_share_office_id_fkey" FOREIGN KEY ("share_office_id") REFERENCES "offices"("id") NOT VALID;--> statement-breakpoint
ALTER TABLE "posts" ADD CONSTRAINT "posts_share_type_check" CHECK ("share_type" in ('person', 'vote', 'money', 'result')) NOT VALID;--> statement-breakpoint
ALTER TABLE "posts" ADD CONSTRAINT "posts_share_key_check" CHECK (char_length("share_key") between 1 and 300) NOT VALID;--> statement-breakpoint
ALTER TABLE "posts" ADD CONSTRAINT "posts_share_digest_check" CHECK ("share_digest" ~ '^[0-9a-f]{64}$') NOT VALID;--> statement-breakpoint
ALTER TABLE "posts" ADD CONSTRAINT "posts_share_target_check" CHECK ("kind" <> 'share' or ("share_type" is not null and "share_key" is not null
    and "share_digest" is not null
    and case when "share_type" = 'result' then "share_office_id" is not null
             else "share_person_id" is not null end)) NOT VALID;--> statement-breakpoint
ALTER TABLE "posts" DROP CONSTRAINT "posts_kind_check", ADD CONSTRAINT "posts_kind_check" CHECK ("kind" in ('post', 'repost', 'share')) NOT VALID;--> statement-breakpoint
ALTER TABLE "posts" DROP CONSTRAINT "posts_repost_target_check", ADD CONSTRAINT "posts_repost_target_check" CHECK ("kind" in ('post', 'share') or "repost_of" is not null or "shared_office_id" is not null) NOT VALID;--> statement-breakpoint
ALTER TABLE "posts" VALIDATE CONSTRAINT "posts_share_person_id_fkey", VALIDATE CONSTRAINT "posts_share_office_id_fkey",
  VALIDATE CONSTRAINT "posts_share_type_check", VALIDATE CONSTRAINT "posts_share_key_check",
  VALIDATE CONSTRAINT "posts_share_digest_check", VALIDATE CONSTRAINT "posts_share_target_check",
  VALIDATE CONSTRAINT "posts_kind_check", VALIDATE CONSTRAINT "posts_repost_target_check";--> statement-breakpoint
CREATE UNIQUE INDEX "posts_one_shared_thing" ON "posts" ("author_id","share_type","share_key") WHERE "share_type" is not null;--> statement-breakpoint
ALTER TABLE "app_flags" DROP CONSTRAINT "app_flags_key_check", ADD CONSTRAINT "app_flags_key_check" CHECK ("key" in (
    'signups_open', 'posting_open', 'uploads_open', 'web_video_open', 'dms_open', 'ai_screening_on',
    'feed_events_on', 'feed_features_on', 'safety_registrations_done', 'outside_media_seen',
    'funding_on', 'records_on', 'topic_lines_on', 'disclosures_on', 'lobbying_on',
    'shares_open'));--> statement-breakpoint

-- Sharing waits for its own switch.
insert into app_flags (key, enabled) values ('shares_open', false)
  on conflict (key) do nothing;
