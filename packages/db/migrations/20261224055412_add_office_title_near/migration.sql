-- The offices whose title is near a typed word are ranked from this index alone. The one it replaces
-- names thousands of titles that are not near, and each cost a read of a wide offices row. The build
-- blocks only writes to offices; the previous code uses the new index as it used the old one.
set lock_timeout = '5s';--> statement-breakpoint
CREATE INDEX "offices_title_near" ON "offices" USING gist ("title" gist_trgm_ops(siglen=64)) INCLUDE ("title","id") WHERE "retired_at" is null;--> statement-breakpoint
DROP INDEX "offices_title_trgm";
