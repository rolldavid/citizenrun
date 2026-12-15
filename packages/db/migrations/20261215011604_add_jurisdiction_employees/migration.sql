-- T-jurisdictions: the full-time equivalent employment of the government (Census ASPEP) and its year
ALTER TABLE "jurisdictions" ADD COLUMN "government_employees_fte" integer;--> statement-breakpoint
ALTER TABLE "jurisdictions" ADD COLUMN "government_employees_year" integer;
