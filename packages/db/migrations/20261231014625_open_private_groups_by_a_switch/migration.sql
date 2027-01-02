ALTER TABLE "chat_queues" ADD COLUMN "last_text_at" timestamp with time zone;--> statement-breakpoint

-- One key more in the list that is there, whichever keys that has: another branch may have added one.
do $$
declare
  v_check text;
begin
  select pg_get_constraintdef(oid) into strict v_check from pg_constraint
    where conrelid = 'app_flags'::regclass and conname = 'app_flags_key_check';
  if strpos(v_check, '''protected_groups''') > 0 then
    return;
  end if;
  if strpos(v_check, 'ARRAY[') = 0 then
    raise exception 'app_flags_key_check is no list of keys';
  end if;
  execute 'alter table app_flags drop constraint app_flags_key_check, add constraint app_flags_key_check '
    || replace(v_check, 'ARRAY[', 'ARRAY[''protected_groups''::text, ');
end
$$;--> statement-breakpoint

-- Private groups stay readable until somebody turns this on. The previous version does not know the key.
insert into app_flags (key, enabled) values ('protected_groups', false)
  on conflict (key) do nothing;
