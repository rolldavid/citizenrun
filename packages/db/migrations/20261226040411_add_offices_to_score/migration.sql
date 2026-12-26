-- T-offices_to_score: the offices whose scores wait for the scoring job (D-1140). A load adds to it, the
-- job takes from it. No foreign key to offices, so nothing here waits for a writer of that table. The
-- previous code neither reads nor writes it and scores every office after a load.
CREATE TABLE "offices_to_score" (
	"office_id" uuid PRIMARY KEY,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
