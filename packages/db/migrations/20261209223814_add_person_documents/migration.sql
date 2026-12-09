-- T-person_documents; the disclosures_on switch; the person_document target type
CREATE TABLE "person_documents" (
	"id" uuid PRIMARY KEY,
	"source_key" text NOT NULL CONSTRAINT "person_documents_source_key_key" UNIQUE,
	"person_id" uuid NOT NULL,
	"scope" text NOT NULL,
	"family" text NOT NULL,
	"kind" text NOT NULL,
	"publisher" text NOT NULL,
	"title" text NOT NULL,
	"quote" text,
	"report_year" integer,
	"filed_on" date,
	"published_on" date,
	"disposition" text,
	"filing_type_code" text,
	"document_url" text NOT NULL,
	"source_url" text NOT NULL,
	"match_basis" text NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "person_documents_source_key_check" CHECK (source_key ~ '^doc:[a-z0-9-]+:[A-Za-z0-9._-]{1,120}$'),
	CONSTRAINT "person_documents_family_check" CHECK (family in ('financial_disclosure', 'ethics')),
	CONSTRAINT "person_documents_kind_check" CHECK ((family = 'financial_disclosure' and kind in ('annual_report', 'periodic_transaction_report', 'candidate_report',
        'new_member_report', 'termination_report', 'amendment', 'extension', 'statement_of_economic_interest'))
      or (family = 'ethics' and kind in ('committee_report', 'committee_statement', 'conduct_referral', 'public_letter',
        'state_final_order'))),
	CONSTRAINT "person_documents_quote_check" CHECK ((family = 'ethics' and quote is not null and char_length(quote) between 20 and 600)
      or (family = 'financial_disclosure' and quote is null)),
	CONSTRAINT "person_documents_disposition_check" CHECK (disposition is null or kind = 'state_final_order'),
	CONSTRAINT "person_documents_urls_check" CHECK (document_url ~ '^https://' and source_url ~ '^https://'),
	CONSTRAINT "person_documents_scope_check" CHECK (scope = 'US' or scope ~ '^[A-Z]{2}$'),
	CONSTRAINT "person_documents_basis_check" CHECK (match_basis in ('state_district_name', 'filing_name', 'title_name', 'reviewed_alias'))
);
--> statement-breakpoint
CREATE INDEX "person_documents_person" ON "person_documents" ("person_id","family",coalesce(published_on, filed_on) desc);--> statement-breakpoint
ALTER TABLE "person_documents" ADD CONSTRAINT "person_documents_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "people"("id");--> statement-breakpoint
ALTER TABLE "app_flags" DROP CONSTRAINT "app_flags_key_check", ADD CONSTRAINT "app_flags_key_check" CHECK ("key" in (
    'signups_open', 'posting_open', 'uploads_open', 'web_video_open', 'dms_open', 'ai_screening_on',
    'feed_events_on', 'feed_features_on', 'safety_registrations_done', 'outside_media_seen',
    'funding_on', 'records_on', 'topic_lines_on', 'disclosures_on'));--> statement-breakpoint
ALTER TABLE "record_holds" DROP CONSTRAINT "record_holds_target_type_check", ADD CONSTRAINT "record_holds_target_type_check" CHECK (target_type in (
    'member_vote', 'measure_label', 'claim', 'person_quote', 'money_row', 'topic_line', 'funding_none',
    'entity_topic_link', 'entity_link', 'entity_platform', 'finance_link', 'person_document'));--> statement-breakpoint
ALTER TABLE "record_holds" DROP CONSTRAINT "record_holds_target_parts_check", ADD CONSTRAINT "record_holds_target_parts_check" CHECK ((target_type not in ('member_vote', 'claim', 'person_quote', 'finance_link', 'person_document') or person_id is not null)
    and (target_type not in ('member_vote', 'measure_label') or measure_id is not null)
    and (target_type <> 'entity_topic_link' or issue_id is not null));--> statement-breakpoint
ALTER TABLE "record_overrides" DROP CONSTRAINT "record_overrides_target_type_check", ADD CONSTRAINT "record_overrides_target_type_check" CHECK (target_type in (
    'member_vote', 'measure_label', 'claim', 'person_quote', 'money_row', 'topic_line', 'funding_none',
    'entity_topic_link', 'entity_link', 'entity_platform', 'finance_link', 'person_document'));--> statement-breakpoint
ALTER TABLE "record_reports" DROP CONSTRAINT "record_reports_target_type_check", ADD CONSTRAINT "record_reports_target_type_check" CHECK (target_type in (
    'member_vote', 'measure_label', 'claim', 'person_quote', 'money_row', 'topic_line', 'funding_none',
    'entity_topic_link', 'entity_link', 'entity_platform', 'finance_link', 'person_document'));--> statement-breakpoint
ALTER TABLE "record_reports" DROP CONSTRAINT "record_reports_target_parts_check", ADD CONSTRAINT "record_reports_target_parts_check" CHECK ((target_type not in ('member_vote', 'claim', 'person_quote', 'finance_link', 'person_document') or person_id is not null)
    and (target_type not in ('member_vote', 'measure_label') or measure_id is not null)
    and (target_type <> 'entity_topic_link' or issue_id is not null));--> statement-breakpoint
insert into app_flags (key, enabled) values ('disclosures_on', false)
  on conflict (key) do nothing;
