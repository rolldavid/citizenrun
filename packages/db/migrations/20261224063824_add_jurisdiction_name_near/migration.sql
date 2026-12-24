-- The places whose name is near a typed word are ranked from this index alone. The other trigram index
-- names thousands of places that are not near, and each cost a read of a wide jurisdictions row. The
-- build blocks only writes to jurisdictions; the previous code runs with or without this index.
set lock_timeout = '5s';--> statement-breakpoint
CREATE INDEX "jurisdictions_name_near" ON "jurisdictions" USING gist ("name" gist_trgm_ops(siglen=64)) INCLUDE ("name","id","retired_at");
