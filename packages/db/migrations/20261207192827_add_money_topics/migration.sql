CREATE TABLE "entity_topic_links" (
	"id" uuid PRIMARY KEY,
	"source_key" text NOT NULL CONSTRAINT "entity_topic_links_source_key_key" UNIQUE,
	"entity_id" uuid NOT NULL,
	"issue_id" text NOT NULL,
	"basis" text,
	"term" text,
	"quote" text,
	"quote_url" text,
	"quote_read_on" date,
	"saved_copy_sha256" text,
	"connected_org_name" text,
	"connected_org_source" text,
	"status" text NOT NULL,
	"method" text NOT NULL,
	"reviewed_on" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "entity_topic_links_entity_issue_key" UNIQUE("entity_id","issue_id"),
	CONSTRAINT "entity_topic_links_basis_check" CHECK (basis in ('name', 'own_statement', 'connected_org_statement')),
	CONSTRAINT "entity_topic_links_status_check" CHECK (status in ('queued', 'listed', 'rejected', 'withdrawn')),
	CONSTRAINT "entity_topic_links_method_check" CHECK (method in ('term_scan', 'registration_queue', 'owner')),
	CONSTRAINT "entity_topic_links_listed_check" CHECK (status <> 'listed' or (basis is not null and reviewed_on is not null)),
	CONSTRAINT "entity_topic_links_basis_shape_check" CHECK (basis is null
    or (basis = 'name' and term is not null and quote is null and quote_url is null and quote_read_on is null
        and saved_copy_sha256 is null and connected_org_name is null and connected_org_source is null)
    or (basis = 'own_statement' and term is null and quote is not null and quote_url is not null
        and quote_read_on is not null and saved_copy_sha256 is not null
        and connected_org_name is null and connected_org_source is null)
    or (basis = 'connected_org_statement' and term is null and quote is not null and quote_url is not null
        and quote_read_on is not null and saved_copy_sha256 is not null
        and connected_org_name is not null and connected_org_source is not null)),
	CONSTRAINT "entity_topic_links_connected_org_source_check" CHECK (connected_org_source in ('bulk_cm', 'form1', 'api')),
	CONSTRAINT "entity_topic_links_quote_url_check" CHECK (quote_url like 'https://%'),
	CONSTRAINT "entity_topic_links_saved_copy_sha256_check" CHECK (saved_copy_sha256 ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "issue_money_lists" (
	"id" uuid PRIMARY KEY,
	"source_key" text NOT NULL CONSTRAINT "issue_money_lists_source_key_key" UNIQUE,
	"issue_id" text NOT NULL CONSTRAINT "issue_money_lists_issue_key" UNIQUE,
	"subject" text NOT NULL,
	"scan_terms" text[] NOT NULL,
	"exclusions" text[] NOT NULL,
	"queued_count" integer NOT NULL,
	"listed_count" integer NOT NULL,
	"rejected_count" integer NOT NULL,
	"equal_treatment" jsonb,
	"approved_on" date,
	"rubric_version" text NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "issue_money_lists_key_check" CHECK (source_key = issue_id),
	CONSTRAINT "issue_money_lists_counts_check" CHECK (queued_count >= 0 and listed_count >= 0 and rejected_count >= 0),
	CONSTRAINT "issue_money_lists_scan_terms_check" CHECK (cardinality(scan_terms) > 0),
	CONSTRAINT "issue_money_lists_rubric_version_check" CHECK (rubric_version ~ '^[0-9]{4}\.[0-9]+$')
);
--> statement-breakpoint
CREATE INDEX "entity_topic_links_issue" ON "entity_topic_links" ("issue_id","status","entity_id");--> statement-breakpoint
ALTER TABLE "entity_topic_links" ADD CONSTRAINT "entity_topic_links_entity_id_fkey" FOREIGN KEY ("entity_id") REFERENCES "donor_entities"("id");--> statement-breakpoint
ALTER TABLE "entity_topic_links" ADD CONSTRAINT "entity_topic_links_issue_id_fkey" FOREIGN KEY ("issue_id") REFERENCES "issues"("id");--> statement-breakpoint
ALTER TABLE "issue_money_lists" ADD CONSTRAINT "issue_money_lists_issue_id_fkey" FOREIGN KEY ("issue_id") REFERENCES "issues"("id");