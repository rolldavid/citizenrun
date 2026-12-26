-- T-offices, T-officeholders: the few rows that can open a seat, for the filter and the map of open seats.
-- No code needs either index, so the previous version runs on unchanged. Each build blocks writes to its
-- table and never a read, for about as long as one read of the table: only jobs write to the two tables,
-- and they wait. A build that blocks nothing (CONCURRENTLY) cannot run in the runner's transaction. offices
-- comes first, in the order in which the loader writes the two tables.
CREATE INDEX "offices_vacant" ON "offices" ("id") WHERE "vacant_seats_up_next" >= 1;--> statement-breakpoint
CREATE INDEX "officeholders_leaving" ON "officeholders" ("office_id") WHERE "until" is null and ("term_limited" or "not_running");