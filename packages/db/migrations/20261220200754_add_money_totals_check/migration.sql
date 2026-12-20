-- T-money_person_cycles: the totals check of a state person cycle (D-944). Three nullable columns,
-- then a check every existing row passes with all three null. Each branch tests for null before it
-- compares, so no null can make the check pass.
ALTER TABLE "money_person_cycles" ADD COLUMN "second_source_cents" bigint;--> statement-breakpoint
ALTER TABLE "money_person_cycles" ADD COLUMN "second_source_url" text;--> statement-breakpoint
ALTER TABLE "money_person_cycles" ADD COLUMN "totals_agreement" text;--> statement-breakpoint
ALTER TABLE "money_person_cycles" ADD CONSTRAINT "money_person_cycles_agreement_check" CHECK ((totals_agreement is null and second_source_cents is null and second_source_url is null)
    or (scope <> 'federal' and totals_agreement = 'no_second_source'
        and second_source_cents is null and second_source_url is null)
    or (scope <> 'federal' and totals_agreement is not null and totals_agreement in ('agrees', 'conflict')
        and second_source_cents is not null and second_source_url is not null
        and second_source_url like 'https://%'));