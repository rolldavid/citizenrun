-- T-candidacy_filings: the read of the source that first lacked a filing (D-1140). The column is nullable
-- with no default, so the table is not rewritten and the previous code keeps writing its rows. That code
-- does not clear it when a filing is seen again, so a value before last_seen_at counts as none.
ALTER TABLE "candidacy_filings" ADD COLUMN "missed_at" timestamp with time zone;
