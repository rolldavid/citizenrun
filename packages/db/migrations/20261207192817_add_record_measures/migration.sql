CREATE TABLE "issue_families" (
	"id" uuid PRIMARY KEY,
	"source_key" text NOT NULL CONSTRAINT "issue_families_source_key_key" UNIQUE,
	"issue_id" text NOT NULL,
	"topic_name" text NOT NULL,
	"issue_topic_name" text NOT NULL,
	"effect_phrase" text NOT NULL,
	"reverse_phrase" text NOT NULL,
	"outcome_name" text NOT NULL,
	"topic_name_es" text,
	"issue_topic_name_es" text,
	"effect_phrase_es" text,
	"reverse_phrase_es" text,
	"outcome_name_es" text,
	"exclusions" text[] NOT NULL,
	"country" char(2),
	"sort" integer NOT NULL,
	"version" text NOT NULL,
	"retired_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "issue_families_sort_key" UNIQUE("issue_id","sort"),
	CONSTRAINT "issue_families_source_key_check" CHECK (source_key ~ '^[a-z0-9]+(-[a-z0-9]+)*\.[a-z0-9]+(-[a-z0-9]+)*$' and source_key like issue_id || '.%'),
	CONSTRAINT "issue_families_country_check" CHECK (country ~ '^[A-Z]{2}$'),
	CONSTRAINT "issue_families_version_check" CHECK (version ~ '^[0-9]{4}\.[0-9]+$')
);
--> statement-breakpoint
CREATE TABLE "measure_labels" (
	"id" uuid PRIMARY KEY,
	"source_key" text NOT NULL CONSTRAINT "measure_labels_source_key_key" UNIQUE,
	"measure_version_id" uuid NOT NULL,
	"measure_id" uuid NOT NULL,
	"issue_id" text NOT NULL,
	"family_id" uuid,
	"country" char(2),
	"yes_means" text,
	"clean" text,
	"clean_quote" text,
	"binding" boolean,
	"quote" text NOT NULL,
	"quote_source" text NOT NULL,
	"method" text NOT NULL,
	"status" text NOT NULL,
	"rubric_version" text,
	"model" text,
	"audited_on" date,
	"checked_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "measure_labels_version_issue_family_key" UNIQUE NULLS NOT DISTINCT("measure_version_id","issue_id","family_id"),
	CONSTRAINT "measure_labels_country_check" CHECK (country ~ '^[A-Z]{2}$'),
	CONSTRAINT "measure_labels_yes_means_check" CHECK (yes_means in ('advances', 'reverses')),
	CONSTRAINT "measure_labels_clean_check" CHECK (clean in ('clean', 'mixed')),
	CONSTRAINT "measure_labels_quote_source_check" CHECK (quote_source in ('text', 'abstract', 'summary', 'title')),
	CONSTRAINT "measure_labels_method_check" CHECK (method in ('two_pass', 'tag_only', 'title_only')),
	CONSTRAINT "measure_labels_status_check" CHECK (status in ('tagged', 'audited', 'withdrawn')),
	CONSTRAINT "measure_labels_method_shape_check" CHECK ((method = 'two_pass' and family_id is not null and clean is not null and binding is not null
      and rubric_version is not null and model is not null and quote_source <> 'title')
    or (method = 'tag_only' and family_id is null and yes_means is null and clean is null and country is null
      and model is not null and quote_source <> 'title')
    or (method = 'title_only' and family_id is null and yes_means is null and clean is null and country is null
      and quote_source = 'title')),
	CONSTRAINT "measure_labels_mixed_check" CHECK (clean is distinct from 'mixed' or clean_quote is not null),
	CONSTRAINT "measure_labels_audited_check" CHECK ((status = 'audited' and method = 'two_pass' and audited_on is not null)
    or (status <> 'audited' and audited_on is null)),
	CONSTRAINT "measure_labels_rubric_version_check" CHECK (rubric_version ~ '^[0-9]{4}\.[0-9]+$')
);
--> statement-breakpoint
CREATE TABLE "measure_sponsors" (
	"measure_id" uuid,
	"person_id" uuid,
	"role" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "measure_sponsors_pkey" PRIMARY KEY("measure_id","person_id"),
	CONSTRAINT "measure_sponsors_role_check" CHECK (role in ('primary', 'co'))
);
--> statement-breakpoint
CREATE TABLE "measure_versions" (
	"id" uuid PRIMARY KEY,
	"source_key" text NOT NULL CONSTRAINT "measure_versions_source_key_key" UNIQUE,
	"measure_id" uuid NOT NULL,
	"version_code" text NOT NULL,
	"version_date" date,
	"text_basis" text NOT NULL,
	"text_sha256" text,
	"text_chars" integer,
	"source_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "measure_versions_measure_code_key" UNIQUE("measure_id","version_code"),
	CONSTRAINT "measure_versions_version_code_check" CHECK (version_code ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
	CONSTRAINT "measure_versions_text_basis_check" CHECK (text_basis in ('whole', 'abstract', 'capped', 'title')),
	CONSTRAINT "measure_versions_text_check" CHECK ((text_basis = 'title' and text_sha256 is null and text_chars is null)
    or (text_basis <> 'title' and text_sha256 is not null and text_chars is not null and text_chars > 0)),
	CONSTRAINT "measure_versions_text_sha256_check" CHECK (text_sha256 ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "measure_versions_source_url_check" CHECK (source_url like 'https://%')
);
--> statement-breakpoint
CREATE TABLE "measures" (
	"id" uuid PRIMARY KEY,
	"source_key" text NOT NULL CONSTRAINT "measures_source_key_key" UNIQUE,
	"slug" text NOT NULL CONSTRAINT "measures_slug_key" UNIQUE,
	"scope" text NOT NULL,
	"body_id" uuid,
	"session" text NOT NULL,
	"identifier" text NOT NULL,
	"measure_type" text NOT NULL,
	"title" text NOT NULL,
	"source_url" text NOT NULL,
	"field_meta" jsonb DEFAULT '{}' NOT NULL,
	"retired_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "measures_source_key_check" CHECK (source_key ~ '^(congress:[0-9]{1,3}:[a-z]+:[0-9]+|openstates:ocd-bill/[0-9a-f-]{36}|legistar:[a-z0-9]+(-[a-z0-9]+)*:[0-9]+)$'),
	CONSTRAINT "measures_slug_check" CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 120),
	CONSTRAINT "measures_scope_check" CHECK (scope ~ '^(US|[A-Z]{2})$'),
	CONSTRAINT "measures_measure_type_check" CHECK (measure_type in (
    'bill', 'joint_resolution', 'concurrent_resolution', 'resolution', 'local_matter', 'other')),
	CONSTRAINT "measures_source_url_check" CHECK (source_url like 'https://%')
);
--> statement-breakpoint
CREATE TABLE "record_bodies" (
	"id" uuid PRIMARY KEY,
	"source_key" text NOT NULL CONSTRAINT "record_bodies_source_key_key" UNIQUE,
	"name" text NOT NULL,
	"tier" text NOT NULL,
	"scope" text NOT NULL,
	"state" char(2),
	"office_type_ids" text[] NOT NULL,
	"jurisdiction_id" uuid,
	"legistar_client" text,
	"coverage" text NOT NULL,
	"coverage_reason" text,
	"stage" text NOT NULL,
	"audit_status" text NOT NULL,
	"audited_on" date,
	"listed_on" date,
	"directed_on" date,
	"window_from" date,
	"as_of" date,
	"composition" jsonb,
	"asymmetry" jsonb,
	"motion_rules" jsonb,
	"motion_rules_version" text,
	"minutes_url" text,
	"source_url" text,
	"official_hosts" text[] NOT NULL,
	"sort" integer NOT NULL,
	"retired_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "record_bodies_official_hosts_check" CHECK (cardinality(official_hosts) >= 1),
	CONSTRAINT "record_bodies_source_key_check" CHECK (source_key ~ '^(us-house|us-senate|[a-z]{2}-[a-z]+(-[a-z]+)*|legistar:[a-z0-9]+(-[a-z0-9]+)*)$'),
	CONSTRAINT "record_bodies_tier_check" CHECK (tier in ('congress', 'state', 'local')),
	CONSTRAINT "record_bodies_scope_check" CHECK ((tier = 'congress' and scope = 'US' and state is null and jurisdiction_id is null
      and source_key in ('us-house', 'us-senate'))
    or (tier = 'state' and state is not null and scope = state and jurisdiction_id is null
      and source_key like lower(state) || '-%')
    or (tier = 'local' and state is not null and scope = state and jurisdiction_id is not null
      and legistar_client is not null and source_key = 'legistar:' || legistar_client)),
	CONSTRAINT "record_bodies_state_check" CHECK (state ~ '^[A-Z]{2}$'),
	CONSTRAINT "record_bodies_office_type_ids_check" CHECK (cardinality(office_type_ids) > 0),
	CONSTRAINT "record_bodies_coverage_check" CHECK (coverage in (
    'votes', 'no_vote_data', 'documents_only', 'no_recorded_votes')),
	CONSTRAINT "record_bodies_stage_check" CHECK (stage in ('off', 'listed', 'directed')),
	CONSTRAINT "record_bodies_audit_status_check" CHECK (audit_status in ('none', 'in_progress', 'passed', 'failed')),
	CONSTRAINT "record_bodies_stage_coverage_check" CHECK (stage = 'off' or coverage = 'votes'),
	CONSTRAINT "record_bodies_directed_check" CHECK (stage <> 'directed' or (audit_status = 'passed' and audited_on is not null)),
	CONSTRAINT "record_bodies_local_check" CHECK (tier <> 'local' or stage <> 'directed'),
	CONSTRAINT "record_bodies_dates_check" CHECK ((stage = 'off' or listed_on is not null) and (stage <> 'directed' or directed_on is not null)),
	CONSTRAINT "record_bodies_minutes_url_check" CHECK (minutes_url like 'https://%'),
	CONSTRAINT "record_bodies_source_url_check" CHECK (source_url like 'https://%'),
	CONSTRAINT "record_bodies_legistar_client_check" CHECK (legistar_client ~ '^[a-z0-9]+(-[a-z0-9]+)*$')
);
--> statement-breakpoint
CREATE INDEX "measure_labels_measure" ON "measure_labels" ("measure_id","issue_id");--> statement-breakpoint
CREATE INDEX "measure_labels_version" ON "measure_labels" ("measure_version_id");--> statement-breakpoint
CREATE INDEX "measure_labels_family" ON "measure_labels" ("family_id","status") WHERE family_id is not null;--> statement-breakpoint
CREATE INDEX "measure_sponsors_person" ON "measure_sponsors" ("person_id");--> statement-breakpoint
CREATE INDEX "measures_body" ON "measures" ("body_id") WHERE body_id is not null;--> statement-breakpoint
CREATE INDEX "record_bodies_scope" ON "record_bodies" ("scope","sort") WHERE retired_at is null;--> statement-breakpoint
ALTER TABLE "issue_families" ADD CONSTRAINT "issue_families_issue_id_fkey" FOREIGN KEY ("issue_id") REFERENCES "issues"("id");--> statement-breakpoint
ALTER TABLE "measure_labels" ADD CONSTRAINT "measure_labels_measure_version_id_fkey" FOREIGN KEY ("measure_version_id") REFERENCES "measure_versions"("id");--> statement-breakpoint
ALTER TABLE "measure_labels" ADD CONSTRAINT "measure_labels_measure_id_fkey" FOREIGN KEY ("measure_id") REFERENCES "measures"("id");--> statement-breakpoint
ALTER TABLE "measure_labels" ADD CONSTRAINT "measure_labels_issue_id_fkey" FOREIGN KEY ("issue_id") REFERENCES "issues"("id");--> statement-breakpoint
ALTER TABLE "measure_labels" ADD CONSTRAINT "measure_labels_family_id_fkey" FOREIGN KEY ("family_id") REFERENCES "issue_families"("id");--> statement-breakpoint
ALTER TABLE "measure_sponsors" ADD CONSTRAINT "measure_sponsors_measure_id_fkey" FOREIGN KEY ("measure_id") REFERENCES "measures"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "measure_sponsors" ADD CONSTRAINT "measure_sponsors_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "people"("id");--> statement-breakpoint
ALTER TABLE "measure_versions" ADD CONSTRAINT "measure_versions_measure_id_fkey" FOREIGN KEY ("measure_id") REFERENCES "measures"("id");--> statement-breakpoint
ALTER TABLE "measures" ADD CONSTRAINT "measures_body_id_fkey" FOREIGN KEY ("body_id") REFERENCES "record_bodies"("id");--> statement-breakpoint
ALTER TABLE "record_bodies" ADD CONSTRAINT "record_bodies_jurisdiction_id_fkey" FOREIGN KEY ("jurisdiction_id") REFERENCES "jurisdictions"("id");