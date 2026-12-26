-- Two tables that each scoring run fills: the first offices of the list of one level of government, and
-- the day of the next vote on each office; and an index of the elections that a reader finds such a vote
-- by. No row of another table changes and no code before this one reads or writes the tables, so the
-- previous version runs on unchanged. The votes are filled here as well, by the rule of the scoring run
-- (nextVoteOf), so the filter by the next vote answers from the first minute; until the next run a
-- level's list keeps the order of the scores. The fill is the slow part and only reads the other tables,
-- so it stands before the index and the foreign keys, which hold back writers of elections and offices.
CREATE TABLE "office_level_order" (
	"level" text,
	"place" integer,
	"office_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "office_level_order_pkey" PRIMARY KEY("level","place"),
	CONSTRAINT "office_level_order_place_check" CHECK ("place" > 0),
	CONSTRAINT "office_level_order_level_check" CHECK ("level" in ('federal', 'state', 'county', 'local', 'special'))
);
--> statement-breakpoint
CREATE TABLE "office_next_votes" (
	"office_id" uuid PRIMARY KEY,
	"vote_on" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
INSERT INTO "office_next_votes" ("office_id", "vote_on")
SELECT e."office_id", min(e."election_date")
FROM "elections" e
JOIN "offices" o ON o."id" = e."office_id"
JOIN "jurisdictions" j ON j."id" = o."jurisdiction_id"
WHERE o."retired_at" IS NULL AND e."retired_at" IS NULL
	AND e."kind" IN ('primary', 'general', 'primary_runoff', 'general_runoff', 'special')
	AND jsonb_typeof(e."field_meta" -> 'election_date') = 'object'
	AND e."election_date" >= (now() AT TIME ZONE coalesce(j."timezone", 'America/New_York'))::date
	AND (j."ended_on" IS NULL OR e."election_date" <= j."ended_on")
GROUP BY e."office_id";
--> statement-breakpoint
CREATE INDEX "elections_votes" ON "elections" ("office_id","election_date") WHERE "retired_at" is null and "kind" in ('primary', 'general', 'primary_runoff', 'general_runoff', 'special') and jsonb_typeof("field_meta" -> 'election_date') = 'object';--> statement-breakpoint
CREATE INDEX "office_level_order_office" ON "office_level_order" ("office_id");--> statement-breakpoint
CREATE INDEX "office_next_votes_day" ON "office_next_votes" ("vote_on","office_id");--> statement-breakpoint
ALTER TABLE "office_level_order" ADD CONSTRAINT "office_level_order_office_id_fkey" FOREIGN KEY ("office_id") REFERENCES "offices"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "office_next_votes" ADD CONSTRAINT "office_next_votes_office_id_fkey" FOREIGN KEY ("office_id") REFERENCES "offices"("id") ON DELETE CASCADE;