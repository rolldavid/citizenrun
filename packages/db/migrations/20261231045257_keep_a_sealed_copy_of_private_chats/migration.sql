CREATE TABLE "chat_copies" (
	"id" uuid PRIMARY KEY,
	"account_id" uuid NOT NULL,
	"identity" bytea NOT NULL,
	"state" text DEFAULT 'current' NOT NULL,
	"version" integer NOT NULL,
	"key_hash" bytea NOT NULL,
	"highest" integer DEFAULT 0 NOT NULL,
	"bytes" bigint DEFAULT 0 NOT NULL,
	"turn_due" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"aside_at" timestamp with time zone,
	CONSTRAINT "chat_copies_state_check" CHECK ("state" in ('current', 'aside')),
	CONSTRAINT "chat_copies_aside_check" CHECK (("state" = 'aside') = ("aside_at" is not null)),
	CONSTRAINT "chat_copies_size_check" CHECK ("version" >= 1 and "highest" >= 0 and "bytes" >= 0),
	CONSTRAINT "chat_copies_key_hash_check" CHECK (octet_length("key_hash") = 48)
);
--> statement-breakpoint
CREATE TABLE "chat_copy_keys" (
	"copy_id" uuid,
	"to_id" uuid,
	"version" integer,
	"sealed" bytea NOT NULL,
	"gone_at" timestamp with time zone,
	CONSTRAINT "chat_copy_keys_pkey" PRIMARY KEY("copy_id","to_id","version")
);
--> statement-breakpoint
CREATE TABLE "chat_copy_pieces" (
	"id" uuid PRIMARY KEY,
	"copy_id" uuid,
	"number" integer NOT NULL,
	"revision" integer NOT NULL,
	"key_version" integer NOT NULL,
	"state" text NOT NULL,
	"device_id" uuid,
	"bytes" integer NOT NULL,
	"data" bytea,
	"object_key" text CONSTRAINT "chat_copy_pieces_object_key_key" UNIQUE,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"replaced_at" timestamp with time zone,
	CONSTRAINT "chat_copy_pieces_state_check" CHECK ("state" in ('held', 'stored', 'former', 'gone')),
	CONSTRAINT "chat_copy_pieces_former_check" CHECK ("state" <> 'former' or "replaced_at" is not null),
	CONSTRAINT "chat_copy_pieces_where_check" CHECK (("data" is null) <> ("object_key" is null)),
	CONSTRAINT "chat_copy_pieces_device_check" CHECK (("state" = 'held' or "number" = 0) = ("device_id" is not null)),
	CONSTRAINT "chat_copy_pieces_size_check" CHECK ("number" >= 0 and "revision" >= 1 and "bytes" > 0)
);
--> statement-breakpoint
CREATE TABLE "chat_passkey_keys" (
	"account_id" uuid,
	"identity" bytea,
	"key_id" uuid,
	"credential" bytea NOT NULL,
	"sealed" bytea NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"gone_at" timestamp with time zone,
	CONSTRAINT "chat_passkey_keys_pkey" PRIMARY KEY("account_id","identity","key_id")
);
--> statement-breakpoint
CREATE UNIQUE INDEX "chat_copies_current" ON "chat_copies" ("account_id") WHERE "state" = 'current';--> statement-breakpoint
CREATE INDEX "chat_copies_aside" ON "chat_copies" ("account_id","aside_at") WHERE "state" = 'aside';--> statement-breakpoint
CREATE INDEX "chat_copies_aside_at" ON "chat_copies" ("aside_at") WHERE "state" = 'aside';--> statement-breakpoint
CREATE INDEX "chat_copy_keys_gone" ON "chat_copy_keys" ("gone_at") WHERE "gone_at" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "chat_copy_pieces_number" ON "chat_copy_pieces" ("copy_id","number") WHERE "state" = 'stored';--> statement-breakpoint
CREATE UNIQUE INDEX "chat_copy_pieces_held" ON "chat_copy_pieces" ("copy_id","number","device_id") WHERE "state" = 'held';--> statement-breakpoint
CREATE INDEX "chat_copy_pieces_former" ON "chat_copy_pieces" ("copy_id","key_version") WHERE "state" = 'former';--> statement-breakpoint
CREATE INDEX "chat_copy_pieces_replaced" ON "chat_copy_pieces" ("replaced_at") WHERE "state" = 'former';--> statement-breakpoint
CREATE INDEX "chat_copy_pieces_copy" ON "chat_copy_pieces" ("copy_id");--> statement-breakpoint
CREATE INDEX "chat_copy_pieces_age" ON "chat_copy_pieces" ("created_at") WHERE "state" = 'held';--> statement-breakpoint
CREATE INDEX "chat_copy_pieces_gone" ON "chat_copy_pieces" ("id") WHERE "copy_id" is null;--> statement-breakpoint
CREATE INDEX "chat_passkey_keys_gone" ON "chat_passkey_keys" ("gone_at") WHERE "gone_at" is not null;--> statement-breakpoint
ALTER TABLE "chat_copies" ADD CONSTRAINT "chat_copies_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "chat_copy_keys" ADD CONSTRAINT "chat_copy_keys_copy_id_fkey" FOREIGN KEY ("copy_id") REFERENCES "chat_copies"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "chat_copy_pieces" ADD CONSTRAINT "chat_copy_pieces_copy_id_fkey" FOREIGN KEY ("copy_id") REFERENCES "chat_copies"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "chat_passkey_keys" ADD CONSTRAINT "chat_passkey_keys_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "passkey_copy_read_at" timestamp with time zone;--> statement-breakpoint
-- Encrypted bytes do not get smaller, so nobody tries.
ALTER TABLE "chat_copy_keys" ALTER COLUMN "sealed" SET STORAGE EXTERNAL;--> statement-breakpoint
ALTER TABLE "chat_passkey_keys" ALTER COLUMN "sealed" SET STORAGE EXTERNAL;--> statement-breakpoint
ALTER TABLE "chat_copy_pieces" ALTER COLUMN "data" SET STORAGE EXTERNAL;--> statement-breakpoint

-- Two keys more in the list that is there, whichever keys that has: another branch may have added one.
do $$
declare
  v_check text;
  v_key text;
begin
  foreach v_key in array array['protected_linking', 'protected_recovery'] loop
    select pg_get_constraintdef(oid) into strict v_check from pg_constraint
      where conrelid = 'app_flags'::regclass and conname = 'app_flags_key_check';
    if strpos(v_check, quote_literal(v_key)) > 0 then
      continue;
    end if;
    if strpos(v_check, 'ARRAY[') = 0 then
      raise exception 'app_flags_key_check is no list of keys';
    end if;
    execute 'alter table app_flags drop constraint app_flags_key_check, add constraint app_flags_key_check '
      || replace(v_check, 'ARRAY[', 'ARRAY[' || quote_literal(v_key) || '::text, ');
  end loop;
end
$$;--> statement-breakpoint

-- Both stay closed until somebody turns them on. The previous version does not know the keys.
insert into app_flags (key, enabled) values ('protected_linking', false), ('protected_recovery', false)
  on conflict (key) do nothing;
