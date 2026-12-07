CREATE TABLE "position_claim_evidence" (
	"claim_id" uuid,
	"ordinal" integer,
	"type" text NOT NULL,
	"roll_call_id" uuid,
	"person_id" uuid,
	"measure_id" uuid,
	"measure_label_id" uuid,
	"money_receipt_id" uuid,
	"person_quote_id" uuid,
	"vote" text,
	"yes_means" text,
	"counted" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "position_claim_evidence_pkey" PRIMARY KEY("claim_id","ordinal"),
	CONSTRAINT "position_claim_evidence_type_check" CHECK (type in ('roll_call', 'measure', 'money', 'quote')),
	CONSTRAINT "position_claim_evidence_shape_check" CHECK ((type = 'roll_call' and roll_call_id is not null and person_id is not null and measure_label_id is not null
      and vote is not null and measure_id is null and money_receipt_id is null and person_quote_id is null)
    or (type = 'measure' and measure_id is not null and measure_label_id is not null and roll_call_id is null
      and person_id is null and vote is null and money_receipt_id is null and person_quote_id is null)
    or (type = 'money' and money_receipt_id is not null and roll_call_id is null and person_id is null
      and measure_id is null and measure_label_id is null and person_quote_id is null and vote is null
      and yes_means is null and not counted)
    or (type = 'quote' and person_quote_id is not null and roll_call_id is null and person_id is null
      and measure_id is null and measure_label_id is null and money_receipt_id is null and vote is null
      and yes_means is null and not counted)),
	CONSTRAINT "position_claim_evidence_vote_check" CHECK (vote in (
    'yes', 'no', 'present', 'abstain', 'absent', 'excused', 'not_voting')),
	CONSTRAINT "position_claim_evidence_yes_means_check" CHECK (yes_means in ('advances', 'reverses')),
	CONSTRAINT "position_claim_evidence_counted_check" CHECK (not counted
    or (yes_means is not null and (type = 'measure' or vote in ('yes', 'no')))),
	CONSTRAINT "position_claim_evidence_absence_check" CHECK (counted or type <> 'roll_call' or vote in ('present', 'abstain', 'absent', 'excused', 'not_voting'))
);
--> statement-breakpoint
CREATE TABLE "record_body_members" (
	"id" uuid PRIMARY KEY,
	"source_key" text NOT NULL CONSTRAINT "record_body_members_source_key_key" UNIQUE,
	"body_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"office_id" uuid,
	"first_day" date NOT NULL,
	"last_day" date,
	"is_current" boolean NOT NULL,
	"roll_calls_in_service" integer NOT NULL,
	"roll_calls_linked" integer NOT NULL,
	"complete" boolean NOT NULL,
	"votes_cast" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "record_body_members_body_person_key" UNIQUE("body_id","person_id"),
	CONSTRAINT "record_body_members_days_check" CHECK (last_day is null or first_day <= last_day),
	CONSTRAINT "record_body_members_current_check" CHECK (is_current = (last_day is null)),
	CONSTRAINT "record_body_members_counts_check" CHECK (roll_calls_linked between 0 and roll_calls_in_service and votes_cast between 0 and roll_calls_linked),
	CONSTRAINT "record_body_members_complete_check" CHECK (complete = (roll_calls_linked * 20 >= roll_calls_in_service * 19))
);
--> statement-breakpoint
CREATE INDEX "position_claim_evidence_roll_call" ON "position_claim_evidence" ("roll_call_id") WHERE roll_call_id is not null;--> statement-breakpoint
CREATE INDEX "position_claim_evidence_label" ON "position_claim_evidence" ("measure_label_id") WHERE measure_label_id is not null;--> statement-breakpoint
CREATE INDEX "position_claim_evidence_money" ON "position_claim_evidence" ("money_receipt_id") WHERE money_receipt_id is not null;--> statement-breakpoint
CREATE INDEX "position_claim_evidence_quote" ON "position_claim_evidence" ("person_quote_id") WHERE person_quote_id is not null;--> statement-breakpoint
CREATE INDEX "record_body_members_person" ON "record_body_members" ("person_id");--> statement-breakpoint
ALTER TABLE "position_claim_evidence" ADD CONSTRAINT "position_claim_evidence_claim_id_fkey" FOREIGN KEY ("claim_id") REFERENCES "position_claims"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "position_claim_evidence" ADD CONSTRAINT "position_claim_evidence_roll_call_id_fkey" FOREIGN KEY ("roll_call_id") REFERENCES "roll_calls"("id");--> statement-breakpoint
ALTER TABLE "position_claim_evidence" ADD CONSTRAINT "position_claim_evidence_measure_id_fkey" FOREIGN KEY ("measure_id") REFERENCES "measures"("id");--> statement-breakpoint
ALTER TABLE "position_claim_evidence" ADD CONSTRAINT "position_claim_evidence_measure_label_id_fkey" FOREIGN KEY ("measure_label_id") REFERENCES "measure_labels"("id");--> statement-breakpoint
ALTER TABLE "position_claim_evidence" ADD CONSTRAINT "position_claim_evidence_money_receipt_id_fkey" FOREIGN KEY ("money_receipt_id") REFERENCES "money_receipts"("id");--> statement-breakpoint
ALTER TABLE "position_claim_evidence" ADD CONSTRAINT "position_claim_evidence_person_quote_id_fkey" FOREIGN KEY ("person_quote_id") REFERENCES "person_quotes"("id");--> statement-breakpoint
ALTER TABLE "position_claim_evidence" ADD CONSTRAINT "position_claim_evidence_member_vote_fkey" FOREIGN KEY ("roll_call_id","person_id") REFERENCES "member_votes"("roll_call_id","person_id");--> statement-breakpoint
ALTER TABLE "record_body_members" ADD CONSTRAINT "record_body_members_body_id_fkey" FOREIGN KEY ("body_id") REFERENCES "record_bodies"("id");--> statement-breakpoint
ALTER TABLE "record_body_members" ADD CONSTRAINT "record_body_members_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "people"("id");--> statement-breakpoint
ALTER TABLE "record_body_members" ADD CONSTRAINT "record_body_members_office_id_fkey" FOREIGN KEY ("office_id") REFERENCES "offices"("id");