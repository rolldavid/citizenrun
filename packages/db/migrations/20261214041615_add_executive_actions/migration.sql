-- T-executive_actions (MIG-DL17-01)
CREATE TABLE "executive_actions" (
	"id" uuid PRIMARY KEY,
	"source_key" text NOT NULL CONSTRAINT "executive_actions_source_key_key" UNIQUE,
	"kind" text NOT NULL,
	"scope" text NOT NULL,
	"office_id" uuid NOT NULL,
	"person_id" uuid,
	"holder_basis" text,
	"holder_conflict" boolean NOT NULL,
	"measure_key" text,
	"measure_id" uuid,
	"identifier" text,
	"title" text NOT NULL,
	"action_date" date NOT NULL,
	"action_text" text NOT NULL,
	"number" text,
	"agreement_model" text,
	"source_url" text NOT NULL,
	"document_url" text,
	"checked_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "executive_actions_source_key_check" CHECK (source_key ~ '^exec:(US|[A-Z]{2}):[a-z_0-9]+:.+$' and char_length(source_key) <= 300),
	CONSTRAINT "executive_actions_kind_check" CHECK (kind in (
    'bill_signed', 'bill_vetoed', 'bill_line_item_veto', 'bill_pocket_veto', 'bill_became_law_unsigned',
    'veto_overridden', 'executive_order', 'tie_breaking_vote', 'agreement_287g', 'matter_vetoed')),
	CONSTRAINT "executive_actions_scope_check" CHECK (scope ~ '^(US|[A-Z]{2})$'),
	CONSTRAINT "executive_actions_holder_check" CHECK ((person_id is null) = (holder_basis is null)
    and holder_basis in ('term_dates', 'term_dates_and_source')),
	CONSTRAINT "executive_actions_measure_check" CHECK ((kind in ('bill_signed', 'bill_vetoed', 'bill_line_item_veto', 'bill_pocket_veto', 'bill_became_law_unsigned',
              'veto_overridden', 'matter_vetoed')) = (measure_key is not null)
    and (measure_id is null or measure_key is not null)),
	CONSTRAINT "executive_actions_model_check" CHECK ((kind = 'agreement_287g') = (agreement_model is not null)
    and (agreement_model is null or agreement_model in ('jail_enforcement', 'task_force', 'warrant_service_officer'))),
	CONSTRAINT "executive_actions_source_url_check" CHECK (source_url like 'https://%'),
	CONSTRAINT "executive_actions_document_url_check" CHECK (document_url like 'https://%')
);
--> statement-breakpoint
CREATE INDEX "executive_actions_person" ON "executive_actions" ("person_id","action_date" DESC) WHERE person_id is not null;--> statement-breakpoint
CREATE INDEX "executive_actions_office" ON "executive_actions" ("office_id","action_date" DESC);--> statement-breakpoint
CREATE INDEX "executive_actions_measure" ON "executive_actions" ("measure_id") WHERE measure_id is not null;--> statement-breakpoint
ALTER TABLE "executive_actions" ADD CONSTRAINT "executive_actions_office_id_fkey" FOREIGN KEY ("office_id") REFERENCES "offices"("id");--> statement-breakpoint
ALTER TABLE "executive_actions" ADD CONSTRAINT "executive_actions_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "people"("id");--> statement-breakpoint
ALTER TABLE "executive_actions" ADD CONSTRAINT "executive_actions_measure_id_fkey" FOREIGN KEY ("measure_id") REFERENCES "measures"("id");