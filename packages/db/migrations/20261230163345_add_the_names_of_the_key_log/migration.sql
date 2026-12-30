CREATE TABLE "chat_log_names" (
	"kind" text,
	"name" text,
	"is_logged" boolean DEFAULT false NOT NULL,
	"wanted" bigint,
	"wanted_at" timestamp with time zone,
	"refused" text,
	"refused_at" timestamp with time zone,
	CONSTRAINT "chat_log_names_pkey" PRIMARY KEY("kind","name"),
	CONSTRAINT "chat_log_names_kind_check" CHECK ("kind" in ('account', 'handle')),
	CONSTRAINT "chat_log_names_wanted_check" CHECK (("wanted" is null) = ("wanted_at" is null)),
	CONSTRAINT "chat_log_names_refused_check" CHECK (("refused" is null) = ("refused_at" is null))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "chat_log_names_wanted" ON "chat_log_names" ("wanted") WHERE "wanted" is not null;--> statement-breakpoint
CREATE INDEX "chat_log_names_refused" ON "chat_log_names" ("refused_at") WHERE "refused" is not null;--> statement-breakpoint

-- One key more in the list that is there, whichever keys that has: another branch may have added one.
do $$
declare
  v_check text;
begin
  select pg_get_constraintdef(oid) into strict v_check from pg_constraint
    where conrelid = 'app_flags'::regclass and conname = 'app_flags_key_check';
  if strpos(v_check, '''protected_key_log''') > 0 then
    return;
  end if;
  if strpos(v_check, 'ARRAY[') = 0 then
    raise exception 'app_flags_key_check is no list of keys';
  end if;
  execute 'alter table app_flags drop constraint app_flags_key_check, add constraint app_flags_key_check '
    || replace(v_check, 'ARRAY[', 'ARRAY[''protected_key_log''::text, ');
end
$$;--> statement-breakpoint

-- Nothing is logged until somebody turns this on. The previous version neither knows nor writes the key.
insert into app_flags (key, enabled) values ('protected_key_log', false)
  on conflict (key) do nothing;--> statement-breakpoint

-- Which change is to be logged, in the order of the changes.
create sequence chat_log_names_order as bigint owned by chat_log_names.wanted;--> statement-breakpoint

-- Whether an account, or whoever holds a handle, has a list of devices.
create function chat_log_is_there(p_kind text, p_name text) returns boolean
language sql stable
as $$
  select case when p_kind = 'account'
    then exists (
      select 1 from chat_identities where account_id = p_name::uuid and state = 'current')
    else exists (
      select 1 from users u join chat_identities i on i.account_id = u.id and i.state = 'current'
      where u.handle = p_name::citext)
  end
$$;--> statement-breakpoint

-- Notes that a name changed. What is true of it is read when it is logged. A name that is gone and never
-- went to the log is forgotten at once.
create function chat_log_want(p_kind text, p_name text) returns void
language plpgsql
as $$
begin
  if not chat_log_is_there(p_kind, p_name) then
    delete from chat_log_names where kind = p_kind and name = p_name and not is_logged;
    update chat_log_names
      set wanted = nextval('chat_log_names_order'), wanted_at = coalesce(wanted_at, now()),
          refused = null, refused_at = null
      where kind = p_kind and name = p_name;
    return;
  end if;
  insert into chat_log_names as n (kind, name, wanted, wanted_at)
    values (p_kind, p_name, nextval('chat_log_names_order'), now())
    on conflict (kind, name) do update
      set wanted = excluded.wanted, wanted_at = coalesce(n.wanted_at, excluded.wanted_at),
          refused = null, refused_at = null;
end
$$;--> statement-breakpoint

create function chat_log_identity() returns trigger
language plpgsql
as $$
declare
  v_account uuid := case when tg_op = 'DELETE' then old.account_id else new.account_id end;
  v_handle text;
begin
  perform chat_log_want('account', v_account::text);
  if tg_op <> 'UPDATE' then
    select lower(handle::text) into v_handle from users where id = v_account;
    if v_handle is not null then
      perform chat_log_want('handle', v_handle);
    end if;
  end if;
  return null;
end
$$;--> statement-breakpoint
create trigger chat_identities_log
  after insert or delete or update of identity, state, list_number, list_hash on chat_identities
  for each row execute function chat_log_identity();--> statement-breakpoint

create function chat_log_handle() returns trigger
language plpgsql
as $$
begin
  if old.handle is not null then
    perform chat_log_want('handle', lower(old.handle::text));
  end if;
  if tg_op = 'UPDATE' and new.handle is not null then
    perform chat_log_want('handle', lower(new.handle::text));
  end if;
  return null;
end
$$;--> statement-breakpoint
create trigger users_handle_log
  after update of handle on users
  for each row when (old.handle is distinct from new.handle) execute function chat_log_handle();--> statement-breakpoint
create trigger users_gone_log
  after delete on users
  for each row execute function chat_log_handle();--> statement-breakpoint

-- Whoever has a list already.
select chat_log_want('account', i.account_id::text), chat_log_want('handle', lower(u.handle::text))
  from chat_identities i join users u on u.id = i.account_id
  where i.state = 'current' and u.handle is not null;--> statement-breakpoint
select chat_log_want('account', i.account_id::text)
  from chat_identities i join users u on u.id = i.account_id
  where i.state = 'current' and u.handle is null;
