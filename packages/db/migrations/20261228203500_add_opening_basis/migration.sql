-- T-filing_tracks: how the first day to file is known. 'not_set_by_law' says that the law names none; null
-- says nothing. The column has no default, so no row is rewritten and the previous code runs on unchanged.
-- The next load of a state fills it.
ALTER TABLE "filing_tracks" ADD COLUMN "opening_basis" text;--> statement-breakpoint
ALTER TABLE "filing_tracks" ADD CONSTRAINT "filing_tracks_opening_basis_check" CHECK ("opening_basis" in ('date', 'not_set_by_law'));
