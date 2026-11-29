CREATE TABLE "office_score_snapshots" (
	"office_id" uuid,
	"election_id" uuid,
	"taken_on" date NOT NULL,
	"ease" numeric,
	"ease_inputs" jsonb,
	"votes_to_win" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "office_score_snapshots_pkey" PRIMARY KEY("office_id","election_id")
);
--> statement-breakpoint
ALTER TABLE "office_score_snapshots" ADD CONSTRAINT "office_score_snapshots_office_id_fkey" FOREIGN KEY ("office_id") REFERENCES "offices"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "office_score_snapshots" ADD CONSTRAINT "office_score_snapshots_election_id_fkey" FOREIGN KEY ("election_id") REFERENCES "elections"("id") ON DELETE CASCADE;