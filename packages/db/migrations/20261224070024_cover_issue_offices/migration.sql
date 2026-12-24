-- The offices of an issue are read with its relevance from one part of this index, not with one page of
-- office_issues or of its primary key for each office. The builds block only writes to office_issues;
-- the name and the key columns stay, so the previous code uses the index as before.
set lock_timeout = '5s';--> statement-breakpoint
CREATE INDEX "office_issues_issue_cover" ON "office_issues" ("issue_id","relevance" DESC) INCLUDE ("office_id");--> statement-breakpoint
DROP INDEX "office_issues_issue";--> statement-breakpoint
ALTER INDEX "office_issues_issue_cover" RENAME TO "office_issues_issue";
