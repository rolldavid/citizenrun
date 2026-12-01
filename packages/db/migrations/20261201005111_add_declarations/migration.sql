CREATE TABLE "declarations" (
	"id" uuid PRIMARY KEY,
	"user_id" uuid NOT NULL,
	"office_id" uuid NOT NULL,
	"election_id" uuid,
	"candidacy_id" uuid,
	"is_public" boolean DEFAULT false NOT NULL,
	"ballot_line" text,
	"plan_state" jsonb DEFAULT '{}' NOT NULL,
	"name_in_alerts" boolean DEFAULT false NOT NULL,
	"announced_at" timestamp with time zone,
	"hidden_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "declarations_ballot_line_check" CHECK ("ballot_line" ~ '^(party:[a-z][a-z0-9_]{0,39}|independent|write_in)$')
);
--> statement-breakpoint
CREATE UNIQUE INDEX "declarations_one_open" ON "declarations" ("user_id","office_id") WHERE "ended_at" is null;--> statement-breakpoint
CREATE INDEX "declarations_user" ON "declarations" ("user_id","id" DESC);--> statement-breakpoint
CREATE INDEX "declarations_office_public" ON "declarations" ("office_id") WHERE "is_public" and "ended_at" is null and "hidden_at" is null;--> statement-breakpoint
CREATE INDEX "declarations_office" ON "declarations" ("office_id") WHERE "ended_at" is null;--> statement-breakpoint
CREATE INDEX "declarations_election" ON "declarations" ("election_id") WHERE "ended_at" is null;--> statement-breakpoint
CREATE INDEX "declarations_candidacy" ON "declarations" ("candidacy_id") WHERE "candidacy_id" is not null;--> statement-breakpoint
ALTER TABLE "declarations" ADD CONSTRAINT "declarations_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "declarations" ADD CONSTRAINT "declarations_office_id_fkey" FOREIGN KEY ("office_id") REFERENCES "offices"("id");--> statement-breakpoint
ALTER TABLE "declarations" ADD CONSTRAINT "declarations_election_id_fkey" FOREIGN KEY ("election_id") REFERENCES "elections"("id");--> statement-breakpoint
ALTER TABLE "declarations" ADD CONSTRAINT "declarations_candidacy_id_fkey" FOREIGN KEY ("candidacy_id") REFERENCES "candidacies"("id");