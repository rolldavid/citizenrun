create table feed_events (
  id bigint generated always as identity,
  user_id uuid not null,
  snapshot_id uuid,
  session_id uuid,
  item_key text not null,
  card_type text not null,
  position int,
  event text not null,
  value int,
  explore boolean not null default false,
  arm text,
  model_version text,
  platform text,
  created_at timestamptz not null default now(),
  constraint feed_events_pkey primary key (created_at, id),
  constraint feed_events_event_check check (event in (
    'impression', 'dwell', 'open', 'like', 'comment', 'repost', 'share',
    'follow', 'bookmark', 'run', 'hide', 'help')),
  constraint feed_events_arm_check check (arm in ('rules', 'model')),
  constraint feed_events_platform_check check (platform in ('ios', 'android', 'web'))
) partition by range (created_at);
create index feed_events_user on feed_events (user_id, created_at);

select os_ensure_month_partitions('feed_events', 2);

create table feed_features (
  snapshot_id uuid not null,
  item_key text not null,
  user_id uuid not null,
  arm text not null,
  model_version text,
  features jsonb not null,
  created_at timestamptz not null default now(),
  constraint feed_features_pkey primary key (snapshot_id, item_key, created_at),
  constraint feed_features_arm_check check (arm in ('rules', 'model'))
) partition by range (created_at);
create index feed_features_user on feed_features (user_id);

select os_ensure_month_partitions('feed_features', 2);
