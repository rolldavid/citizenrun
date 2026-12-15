-- T-office_pay_years: an office's pay for each year and period a source states (D-1024)
CREATE TABLE "office_pay_years" (
	"office_id" uuid,
	"year" smallint,
	"period" text,
	"amount_cents" bigint NOT NULL,
	"basis" text NOT NULL,
	"source_url" text NOT NULL,
	"quote" text NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "office_pay_years_pkey" PRIMARY KEY("office_id","year","period"),
	CONSTRAINT "office_pay_years_year_check" CHECK ("year" between 2000 and 2100),
	CONSTRAINT "office_pay_years_period_check" CHECK ("period" in ('year', 'month', 'meeting', 'day')),
	CONSTRAINT "office_pay_years_amount_check" CHECK ("amount_cents" >= 0),
	CONSTRAINT "office_pay_years_basis_check" CHECK ("basis" in ('statute', 'register')),
	CONSTRAINT "office_pay_years_source_url_check" CHECK ("source_url" like 'https://%')
);
--> statement-breakpoint
ALTER TABLE "office_pay_years" ADD CONSTRAINT "office_pay_years_office_id_fkey" FOREIGN KEY ("office_id") REFERENCES "offices"("id") ON DELETE CASCADE;