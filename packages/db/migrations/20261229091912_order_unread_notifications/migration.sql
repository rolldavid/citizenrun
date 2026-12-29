-- T-notifications: the index of a user's unread rows gains the id, so that the newest of them are read in
-- order and in steps. The name does not change and the user stays its first column, so the previous version
-- reads it as before. The old index stands until the new one is built. The build blocks writes to the table,
-- never a read, for about as long as one read of the table; the swap at the end holds its lock for the time
-- of a rename.
CREATE INDEX "notifications_unread_by_id" ON "notifications" ("user_id","id" DESC) WHERE "read_at" is null;--> statement-breakpoint
DROP INDEX "notifications_unread";--> statement-breakpoint
ALTER INDEX "notifications_unread_by_id" RENAME TO "notifications_unread";
