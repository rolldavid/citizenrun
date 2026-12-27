-- T-offices: why seats of an office have no name, each answer with its proof. Null is no answer. The column
-- has no default, so no row is rewritten and the previous code runs on unchanged.
ALTER TABLE "offices" ADD COLUMN "unnamed_seats" jsonb;
--> statement-breakpoint
-- T-staging.bundle_rows: the staged holders, results and elections of one office, which the loader reads
-- for the offices whose seats have such an answer.
CREATE INDEX "bundle_rows_office" ON "staging"."bundle_rows" ("bundle_id", "file", ("data" ->> 'office_key')) WHERE "file" in ('officeholders', 'results', 'elections');
