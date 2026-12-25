-- T-people: when a bundle revert retired the person. A filing that names them again brings them back only
-- while it equals retired_at. Nullable with no default, so the table is not rewritten and the previous
-- code, which names no such column, still writes the row; the people it retires carry no mark and stay out.
ALTER TABLE "people" ADD COLUMN "reverted_at" timestamp with time zone;
