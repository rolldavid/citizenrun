-- Whether the account was found to be under 13. Every existing row and every insert of the previous
-- code, which does not name the column, reads false.
ALTER TABLE "users" ADD COLUMN "under_13" boolean DEFAULT false NOT NULL;