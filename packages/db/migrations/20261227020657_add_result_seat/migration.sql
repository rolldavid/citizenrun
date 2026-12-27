-- T-results: a board can fill two seats on one day in two contests, so the seat joins the key of a
-- contest. Every row on file has none and stays as unique as it was; the previous code names neither the
-- column nor the constraint in a write, so it runs on unchanged. The column needs no rewrite. The table is
-- locked from here to the commit, for about as long as one index build over it: the column is in the index,
-- so the build cannot come before the lock.
ALTER TABLE "results" ADD COLUMN "seat" text;--> statement-breakpoint
CREATE UNIQUE INDEX "results_contest_seat" ON "results" ("office_id","election_date","kind","party","seat") NULLS NOT DISTINCT;--> statement-breakpoint
ALTER TABLE "results" DROP CONSTRAINT "results_contest_key", ADD CONSTRAINT "results_contest_key" UNIQUE USING INDEX "results_contest_seat";
