-- T-offices: why the next election has no date, a reason and the part of the year the law names. The
-- column has no default, so no row is rewritten and the previous code runs on unchanged.
ALTER TABLE "offices" ADD COLUMN "no_date" jsonb;