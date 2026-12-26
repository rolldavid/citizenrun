-- T-jurisdictions: the .gov name registered to the county a unit lies in, a site that proves an official
-- contact beside the unit's own (D-1140). The column is nullable with no default, so the table is not
-- rewritten and the previous code keeps writing its rows. The check holds for every row written from now
-- on; the rows already there have no value, so they are not validated under the lock of this migration.
ALTER TABLE "jurisdictions" ADD COLUMN "county_gov_site" text;--> statement-breakpoint
ALTER TABLE "jurisdictions" ADD CONSTRAINT "jurisdictions_county_gov_site_check" CHECK ("county_gov_site" ~ '^https://[a-z0-9-]+[.]gov/$') NOT VALID;
