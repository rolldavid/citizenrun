-- T-offices: the governing body's page and contact page (D-1017)
ALTER TABLE "offices" ADD COLUMN "body_page_url" text;--> statement-breakpoint
ALTER TABLE "offices" ADD COLUMN "contact_url" text;--> statement-breakpoint
ALTER TABLE "offices" ADD CONSTRAINT "offices_body_page_url_check" CHECK ("body_page_url" like 'https://%') NOT VALID;--> statement-breakpoint
ALTER TABLE "offices" ADD CONSTRAINT "offices_contact_url_check" CHECK ("contact_url" like 'https://%') NOT VALID;--> statement-breakpoint
ALTER TABLE "offices" VALIDATE CONSTRAINT "offices_body_page_url_check";--> statement-breakpoint
ALTER TABLE "offices" VALIDATE CONSTRAINT "offices_contact_url_check";
