-- Two tables that each scoring run fills: the first offices of the list of one level of government, and
-- the day of the next vote on each office. No row of another table changes and no code before this one
-- reads or writes them, so the previous version runs on unchanged; until the next run a level's list
-- keeps the order of the scores and the filter by the next vote finds nothing. Each foreign key waits for
-- writers of offices and holds them only while it is added to an empty table.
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
CREATE INDEX "office_level_order_office" ON "office_level_order" ("office_id");--> statement-breakpoint
CREATE INDEX "office_next_votes_day" ON "office_next_votes" ("vote_on","office_id");--> statement-breakpoint
ALTER TABLE "office_level_order" ADD CONSTRAINT "office_level_order_office_id_fkey" FOREIGN KEY ("office_id") REFERENCES "offices"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "office_next_votes" ADD CONSTRAINT "office_next_votes_office_id_fkey" FOREIGN KEY ("office_id") REFERENCES "offices"("id") ON DELETE CASCADE;