CREATE TABLE "record_reports" (
	"id" uuid PRIMARY KEY,
	"reporter_id" uuid,
	"channel" text NOT NULL,
	"removal_request_id" uuid,
	"target_type" text NOT NULL,
	"target_id" uuid,
	"person_id" uuid,
	"issue_id" text,
	"measure_id" uuid,
	"target_key" text NOT NULL,
	"source_url" text NOT NULL,
	"source_host" text NOT NULL,
	"reason" text NOT NULL,
	"note" text,
	"status" text DEFAULT 'open' NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"election_window" boolean NOT NULL,
	"exported_at" timestamp with time zone,
	"source_check" text,
	"source_official_value" jsonb,
	"source_checked_at" timestamp with time zone,
	"resolution" text,
	"decided_at" timestamp with time zone,
	"decided_by" uuid,
	"decision_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "record_reports_channel_check" CHECK (channel in ('app', 'support_form')),
	CONSTRAINT "record_reports_target_type_check" CHECK (target_type in (
    'member_vote', 'measure_label', 'claim', 'person_quote', 'money_row', 'topic_line', 'funding_none',
    'entity_topic_link', 'entity_link', 'entity_platform', 'finance_link')),
	CONSTRAINT "record_reports_target_check" CHECK ((target_type = 'topic_line' and target_id is null and person_id is not null and issue_id is not null)
    or (target_type = 'funding_none' and target_id is null and person_id is not null)
    or (target_type not in ('topic_line', 'funding_none') and target_id is not null)),
	CONSTRAINT "record_reports_target_parts_check" CHECK ((target_type not in ('member_vote', 'claim', 'person_quote', 'finance_link') or person_id is not null)
    and (target_type not in ('member_vote', 'measure_label') or measure_id is not null)
    and (target_type <> 'entity_topic_link' or issue_id is not null)),
	CONSTRAINT "record_reports_reason_check" CHECK (reason in (
    'wrong_value', 'wrong_person', 'wrong_placement', 'not_netted', 'not_theirs', 'newer_statement', 'missing')),
	CONSTRAINT "record_reports_status_check" CHECK (status in ('open', 'upheld', 'rejected')),
	CONSTRAINT "record_reports_decided_check" CHECK ((status = 'open') = (decided_at is null)),
	CONSTRAINT "record_reports_resolution_check" CHECK (resolution in ('fixed', 'not_supported')),
	CONSTRAINT "record_reports_source_check_check" CHECK (source_check in (
    'supported', 'source_differs', 'not_supported', 'host_not_allowed', 'unreachable')),
	CONSTRAINT "record_reports_check_shape_check" CHECK ((source_check is null) = (source_checked_at is null)
    and (source_check is null) = (resolution is null)
    and (source_official_value is null or source_check is not null)
    and (resolution is distinct from 'fixed'
         or (target_type in ('member_vote', 'money_row') and source_check is not distinct from 'source_differs'))),
	CONSTRAINT "record_reports_source_url_check" CHECK (source_url like 'https://%'),
	CONSTRAINT "record_reports_source_host_check" CHECK (source_host ~ '^[a-z0-9.-]+$')
);
--> statement-breakpoint
CREATE TABLE "record_holds" (
	"id" uuid PRIMARY KEY,
	"report_id" uuid,
	"target_type" text NOT NULL,
	"target_id" uuid,
	"person_id" uuid,
	"issue_id" text,
	"measure_id" uuid,
	"target_key" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"placed_by" text NOT NULL,
	"placed_by_user" uuid,
	"released_at" timestamp with time zone,
	"released_by" uuid,
	"release_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "record_holds_target_type_check" CHECK (target_type in (
    'member_vote', 'measure_label', 'claim', 'person_quote', 'money_row', 'topic_line', 'funding_none',
    'entity_topic_link', 'entity_link', 'entity_platform', 'finance_link')),
	CONSTRAINT "record_holds_target_check" CHECK ((target_type = 'topic_line' and target_id is null and person_id is not null and issue_id is not null)
    or (target_type = 'funding_none' and target_id is null and person_id is not null)
    or (target_type = 'claim' and target_id is null and person_id is not null and target_key like '%|*')
    or (target_type not in ('topic_line', 'funding_none') and target_id is not null)),
	CONSTRAINT "record_holds_target_parts_check" CHECK ((target_type not in ('member_vote', 'claim', 'person_quote', 'finance_link') or person_id is not null)
    and (target_type not in ('member_vote', 'measure_label') or measure_id is not null)
    and (target_type <> 'entity_topic_link' or issue_id is not null)),
	CONSTRAINT "record_holds_placed_by_check" CHECK (placed_by in ('report', 'admin', 'split')),
	CONSTRAINT "record_holds_status_check" CHECK (status in ('active', 'released')),
	CONSTRAINT "record_holds_released_check" CHECK ((status = 'active' and released_at is null and release_reason is null)
    or (status = 'released' and released_at is not null and release_reason is not null)),
	CONSTRAINT "record_holds_release_reason_check" CHECK (release_reason in (
    'upheld', 'rejected', 'fixed', 'admin', 'recomputed', 'target_gone'))
);
--> statement-breakpoint
CREATE TABLE "record_overrides" (
	"id" uuid PRIMARY KEY,
	"report_id" uuid,
	"target_type" text NOT NULL,
	"target_id" uuid,
	"person_id" uuid,
	"issue_id" text,
	"measure_id" uuid,
	"target_key" text NOT NULL,
	"action" text NOT NULL,
	"value" jsonb NOT NULL,
	"source_url" text,
	"status" text DEFAULT 'active' NOT NULL,
	"created_by" uuid,
	"exported_at" timestamp with time zone,
	"retired_at" timestamp with time zone,
	"retire_reason" text,
	"retired_by_bundle_id" uuid,
	"withdrawn_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "record_overrides_target_type_check" CHECK (target_type in (
    'member_vote', 'measure_label', 'claim', 'person_quote', 'money_row', 'topic_line', 'funding_none',
    'entity_topic_link', 'entity_link', 'entity_platform', 'finance_link')),
	CONSTRAINT "record_overrides_target_check" CHECK ((target_type = 'topic_line' and target_id is null and person_id is not null and issue_id is not null)
    or (target_type = 'funding_none' and target_id is null and person_id is not null)
    or (target_type not in ('topic_line', 'funding_none') and target_id is not null)),
	CONSTRAINT "record_overrides_action_check" CHECK (action in ('withdraw', 'set', 'set_platform', 'under_review')),
	CONSTRAINT "record_overrides_source_url_check" CHECK (source_url like 'https://%'),
	CONSTRAINT "record_overrides_status_check" CHECK (status in ('active', 'retired')),
	CONSTRAINT "record_overrides_retired_check" CHECK ((status = 'active' and retired_at is null and retire_reason is null)
    or (status = 'retired' and retired_at is not null and retire_reason is not null
        and retire_reason in ('carried_by_bundle', 'withdrawn'))),
	CONSTRAINT "record_overrides_bundle_check" CHECK ((retire_reason is not distinct from 'carried_by_bundle') = (retired_by_bundle_id is not null))
);
--> statement-breakpoint
CREATE TABLE "label_changes" (
	"id" uuid PRIMARY KEY,
	"source_key" text NOT NULL CONSTRAINT "label_changes_source_key_key" UNIQUE,
	"bundle_kind" text NOT NULL,
	"subject_type" text NOT NULL,
	"subject_key" text NOT NULL,
	"measure_id" uuid,
	"entity_id" uuid,
	"issue_id" text,
	"old_value" jsonb,
	"new_value" jsonb,
	"reason" text NOT NULL,
	"report_id" uuid,
	"changed_on" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "label_changes_bundle_kind_check" CHECK (bundle_kind in ('money', 'records')),
	CONSTRAINT "label_changes_subject_type_check" CHECK (subject_type in (
    'measure_label', 'entity_topic_link', 'entity_link', 'entity_platform', 'entity_display_name')),
	CONSTRAINT "label_changes_kind_subject_check" CHECK ((bundle_kind = 'records' and subject_type = 'measure_label' and measure_id is not null)
    or (bundle_kind = 'money' and subject_type <> 'measure_label' and entity_id is not null)),
	CONSTRAINT "label_changes_values_check" CHECK (old_value is not null or new_value is not null),
	CONSTRAINT "label_changes_reason_check" CHECK (reason in (
    'rubric_edit', 'new_text_version', 'audit_correction', 'dispute_upheld', 'source_correction', 'owner_review'))
);
--> statement-breakpoint
CREATE TABLE "record_notices" (
	"id" uuid PRIMARY KEY,
	"run_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"body_id" uuid,
	"entity_id" uuid,
	"issue_id" text,
	"person_id" uuid,
	"addressee" text NOT NULL,
	"delivery" text NOT NULL,
	"contact_ref" text,
	"sent_at" timestamp with time zone,
	"failure" text,
	"sent_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "record_notices_one_key" UNIQUE NULLS NOT DISTINCT("run_id","kind","body_id","person_id","entity_id","issue_id","addressee"),
	CONSTRAINT "record_notices_kind_check" CHECK (kind in ('body_go_live', 'committee_listed')),
	CONSTRAINT "record_notices_addressee_check" CHECK (addressee in ('member', 'clerk', 'committee')),
	CONSTRAINT "record_notices_shape_check" CHECK ((kind = 'body_go_live' and body_id is not null and entity_id is null and issue_id is null
      and ((addressee = 'member' and person_id is not null) or (addressee = 'clerk' and person_id is null)))
    or (kind = 'committee_listed' and addressee = 'committee' and entity_id is not null and issue_id is not null
      and body_id is null and person_id is null)),
	CONSTRAINT "record_notices_delivery_check" CHECK (delivery in ('email', 'web_form', 'post', 'no_address')),
	CONSTRAINT "record_notices_sent_check" CHECK ((delivery = 'no_address' and sent_at is null and contact_ref is null and failure is null and sent_by is null)
    or (delivery <> 'no_address' and contact_ref is not null and (sent_at is null or failure is null)
        and (failure is null or delivery = 'email') and (sent_by is null or sent_at is not null))),
	CONSTRAINT "record_notices_failure_check" CHECK (failure in ('send_failed', 'bounced')),
	CONSTRAINT "record_notices_contact_ref_check" CHECK (contact_ref ~ '^[0-9]{8}T[0-9]{6}Z/[0-9]{1,7}$')
);
--> statement-breakpoint
CREATE INDEX "record_reports_queue" ON "record_reports" ("due_at") WHERE status = 'open';--> statement-breakpoint
CREATE INDEX "record_reports_target" ON "record_reports" ("target_type","target_key","status");--> statement-breakpoint
CREATE INDEX "record_reports_measure" ON "record_reports" ("measure_id","created_at") WHERE measure_id is not null;--> statement-breakpoint
CREATE INDEX "record_reports_reporter" ON "record_reports" ("reporter_id","id") WHERE reporter_id is not null;--> statement-breakpoint
CREATE INDEX "record_reports_decided" ON "record_reports" ("decided_at") WHERE decided_at is not null;--> statement-breakpoint
CREATE INDEX "record_reports_unexported" ON "record_reports" ("id") WHERE status = 'open' and exported_at is null;--> statement-breakpoint
CREATE UNIQUE INDEX "record_holds_one_target" ON "record_holds" ("target_type","target_key") WHERE status = 'active';--> statement-breakpoint
CREATE UNIQUE INDEX "record_holds_one_measure" ON "record_holds" ("measure_id") WHERE status = 'active' and target_type = 'measure_label';--> statement-breakpoint
CREATE INDEX "record_holds_active_person" ON "record_holds" ("person_id") WHERE status = 'active' and person_id is not null;--> statement-breakpoint
CREATE INDEX "record_holds_active_measure" ON "record_holds" ("measure_id") WHERE status = 'active' and measure_id is not null;--> statement-breakpoint
CREATE INDEX "record_holds_active_entity" ON "record_holds" ("target_id") WHERE status = 'active' and target_type in ('entity_topic_link', 'entity_link', 'entity_platform', 'money_row');--> statement-breakpoint
CREATE INDEX "record_holds_guard" ON "record_holds" ("measure_id","released_at") WHERE release_reason = 'rejected';--> statement-breakpoint
CREATE INDEX "record_holds_released" ON "record_holds" ("released_at") WHERE released_at is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "record_overrides_one_target" ON "record_overrides" ("target_type","target_key") WHERE status = 'active';--> statement-breakpoint
CREATE INDEX "record_overrides_active_person" ON "record_overrides" ("person_id") WHERE status = 'active' and person_id is not null;--> statement-breakpoint
CREATE INDEX "record_overrides_active_measure" ON "record_overrides" ("measure_id") WHERE status = 'active' and measure_id is not null;--> statement-breakpoint
CREATE INDEX "record_overrides_retired" ON "record_overrides" ("retired_at") WHERE retired_at is not null;--> statement-breakpoint
CREATE INDEX "label_changes_recent" ON "label_changes" ("changed_on" DESC,"id" DESC);--> statement-breakpoint
CREATE INDEX "label_changes_measure" ON "label_changes" ("measure_id","changed_on" DESC) WHERE measure_id is not null;--> statement-breakpoint
CREATE INDEX "label_changes_entity" ON "label_changes" ("entity_id","changed_on" DESC) WHERE entity_id is not null;--> statement-breakpoint
CREATE INDEX "record_notices_run" ON "record_notices" ("run_id");--> statement-breakpoint
CREATE INDEX "record_notices_recent" ON "record_notices" ("created_at" DESC,"id" DESC);--> statement-breakpoint
ALTER TABLE "record_reports" ADD CONSTRAINT "record_reports_reporter_id_fkey" FOREIGN KEY ("reporter_id") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "record_reports" ADD CONSTRAINT "record_reports_removal_request_id_fkey" FOREIGN KEY ("removal_request_id") REFERENCES "removal_requests"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "record_reports" ADD CONSTRAINT "record_reports_decided_by_fkey" FOREIGN KEY ("decided_by") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "record_holds" ADD CONSTRAINT "record_holds_report_id_fkey" FOREIGN KEY ("report_id") REFERENCES "record_reports"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "record_holds" ADD CONSTRAINT "record_holds_placed_by_user_fkey" FOREIGN KEY ("placed_by_user") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "record_holds" ADD CONSTRAINT "record_holds_released_by_fkey" FOREIGN KEY ("released_by") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "record_overrides" ADD CONSTRAINT "record_overrides_report_id_fkey" FOREIGN KEY ("report_id") REFERENCES "record_reports"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "record_overrides" ADD CONSTRAINT "record_overrides_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "record_overrides" ADD CONSTRAINT "record_overrides_retired_by_bundle_id_fkey" FOREIGN KEY ("retired_by_bundle_id") REFERENCES "data_bundles"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "record_overrides" ADD CONSTRAINT "record_overrides_withdrawn_by_fkey" FOREIGN KEY ("withdrawn_by") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "label_changes" ADD CONSTRAINT "label_changes_entity_id_fkey" FOREIGN KEY ("entity_id") REFERENCES "donor_entities"("id");--> statement-breakpoint
ALTER TABLE "label_changes" ADD CONSTRAINT "label_changes_issue_id_fkey" FOREIGN KEY ("issue_id") REFERENCES "issues"("id");--> statement-breakpoint
ALTER TABLE "label_changes" ADD CONSTRAINT "label_changes_report_id_fkey" FOREIGN KEY ("report_id") REFERENCES "record_reports"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "record_notices" ADD CONSTRAINT "record_notices_entity_id_fkey" FOREIGN KEY ("entity_id") REFERENCES "donor_entities"("id");--> statement-breakpoint
ALTER TABLE "record_notices" ADD CONSTRAINT "record_notices_issue_id_fkey" FOREIGN KEY ("issue_id") REFERENCES "issues"("id");--> statement-breakpoint
ALTER TABLE "record_notices" ADD CONSTRAINT "record_notices_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "people"("id");--> statement-breakpoint
ALTER TABLE "record_notices" ADD CONSTRAINT "record_notices_sent_by_fkey" FOREIGN KEY ("sent_by") REFERENCES "users"("id") ON DELETE SET NULL;