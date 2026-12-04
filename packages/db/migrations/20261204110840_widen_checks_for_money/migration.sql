-- MIG-M14-04: widen_checks_for_money
alter table data_bundles drop constraint data_bundles_kind_check;
alter table data_bundles add constraint data_bundles_kind_check
  check (kind in ('full', 'filings', 'money', 'records'));
alter table removal_requests drop constraint removal_requests_kind_check;
alter table removal_requests add constraint removal_requests_kind_check check (kind in (
  'intimate_image', 'photo', 'address', 'wrong_match', 'correction', 'record', 'money'));
alter table removal_requests drop constraint removal_requests_target_type_check;
alter table removal_requests add constraint removal_requests_target_type_check check (target_type in (
  'post', 'post_media', 'message', 'person', 'office', 'candidacy', 'record_report'));
alter table app_flags drop constraint app_flags_key_check;
alter table app_flags add constraint app_flags_key_check check (key in (
  'signups_open', 'posting_open', 'uploads_open', 'web_video_open', 'dms_open', 'ai_screening_on',
  'feed_events_on', 'feed_features_on', 'safety_registrations_done', 'outside_media_seen',
  'funding_on', 'records_on', 'topic_lines_on'));
insert into app_flags (key, enabled) values ('funding_on', false) on conflict (key) do nothing;
