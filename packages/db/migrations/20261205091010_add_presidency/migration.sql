CREATE TABLE "elector_contests" (
	"id" uuid PRIMARY KEY,
	"source_key" text NOT NULL CONSTRAINT "elector_contests_source_key_key" UNIQUE,
	"office_id" uuid NOT NULL,
	"election_id" uuid,
	"election_date" date NOT NULL,
	"state" char(2) NOT NULL,
	"unit" text NOT NULL,
	"allocation" text NOT NULL,
	"electoral_votes" integer NOT NULL,
	"total_votes" integer,
	"winner_votes" integer,
	"margin_votes" integer,
	"candidates" jsonb,
	"certified" boolean DEFAULT false NOT NULL,
	"ballot_tracks" jsonb,
	"source_url" text,
	"checked_at" timestamp with time zone,
	"field_meta" jsonb DEFAULT '{}' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "elector_contests_contest_key" UNIQUE("office_id","election_date","state","unit"),
	CONSTRAINT "elector_contests_unit_check" CHECK ("unit" = 'state' or "unit" ~ '^cd:[0-9]{1,2}$'),
	CONSTRAINT "elector_contests_allocation_check" CHECK ("allocation" in ('statewide', 'district')),
	CONSTRAINT "elector_contests_electoral_votes_check" CHECK ("electoral_votes" between 1 and 60),
	CONSTRAINT "elector_contests_state_check" CHECK ("state" ~ '^[A-Z]{2}$'),
	CONSTRAINT "elector_contests_source_url_check" CHECK ("source_url" like 'https://%')
);
--> statement-breakpoint
CREATE INDEX "elector_contests_election" ON "elector_contests" ("election_id") WHERE "election_id" is not null;--> statement-breakpoint
ALTER TABLE "elector_contests" ADD CONSTRAINT "elector_contests_office_id_fkey" FOREIGN KEY ("office_id") REFERENCES "offices"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "elector_contests" ADD CONSTRAINT "elector_contests_election_id_fkey" FOREIGN KEY ("election_id") REFERENCES "elections"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "jurisdictions" DROP CONSTRAINT "jurisdictions_kind_check", ADD CONSTRAINT "jurisdictions_kind_check" CHECK ("kind" in ('state', 'county', 'city', 'township', 'school_district', 'special_district', 'coop', 'party', 'nation'));--> statement-breakpoint
insert into office_types (id, name, level, illustration, electorate, aliases) values
  ('us-president', 'President of the United States', 'federal', 'us-president', 'public', array['president of the united states', 'us president']::text[]),
  ('us-vice-president', 'Vice President of the United States', 'federal', 'us-vice-president', 'public', array['vice president of the united states', 'us vice president']::text[])
on conflict (id) do update set name = excluded.name, level = excluded.level, illustration = excluded.illustration, electorate = excluded.electorate, aliases = excluded.aliases;
