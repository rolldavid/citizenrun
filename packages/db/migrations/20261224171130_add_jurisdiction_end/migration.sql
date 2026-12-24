-- T-jurisdictions: a government's last day and the one that took its place (D-1111)
ALTER TABLE "jurisdictions" ADD COLUMN "ended_on" date;--> statement-breakpoint
ALTER TABLE "jurisdictions" ADD COLUMN "successor_id" uuid;--> statement-breakpoint
ALTER TABLE "jurisdictions" ADD CONSTRAINT "jurisdictions_successor_id_fkey" FOREIGN KEY ("successor_id") REFERENCES "jurisdictions"("id") NOT VALID;--> statement-breakpoint
ALTER TABLE "jurisdictions" VALIDATE CONSTRAINT "jurisdictions_successor_id_fkey";
