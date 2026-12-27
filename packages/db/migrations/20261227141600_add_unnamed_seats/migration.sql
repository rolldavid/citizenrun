-- T-offices: why seats of an office have no name, each answer with its proof. Null is no answer. The column
-- has no default, so no row is rewritten and the previous code runs on unchanged.
ALTER TABLE "offices" ADD COLUMN "unnamed_seats" jsonb;
