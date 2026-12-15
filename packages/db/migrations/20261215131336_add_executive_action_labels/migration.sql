-- T-executive_action_labels (MIG-DL18-01)
CREATE TABLE "executive_action_labels" (
	"id" uuid PRIMARY KEY,
	"source_key" text NOT NULL CONSTRAINT "executive_action_labels_source_key_key" UNIQUE,
	"executive_action_id" uuid NOT NULL,
	"issue_id" text NOT NULL,
	"family_id" uuid,
	"quote" text,
	"quote_source" text,
	"method" text NOT NULL,
	"rule_basis" text,
	"rubric_version" text,
	"model" text,
	"checked_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "executive_action_labels_method_check" CHECK (method in ('two_pass', 'tag_only', 'rule')),
	CONSTRAINT "executive_action_labels_quote_source_check" CHECK (quote_source in ('text', 'title')),
	CONSTRAINT "executive_action_labels_shape_check" CHECK ((method = 'two_pass' and family_id is not null and quote is not null and quote_source = 'text'
      and rubric_version is not null and model is not null and rule_basis is null)
    or (method = 'tag_only' and family_id is null and quote is not null and quote_source = 'text'
      and model is not null and rule_basis is null)
    or (method = 'rule' and family_id is null and quote is null and quote_source is null
      and model is null and rule_basis is not null)),
	CONSTRAINT "executive_action_labels_rubric_version_check" CHECK (rubric_version ~ '^[0-9]{4}\.[0-9]+$')
);
--> statement-breakpoint
CREATE INDEX "executive_action_labels_action" ON "executive_action_labels" ("executive_action_id");--> statement-breakpoint
CREATE INDEX "executive_action_labels_issue" ON "executive_action_labels" ("issue_id","executive_action_id");--> statement-breakpoint
ALTER TABLE "executive_action_labels" ADD CONSTRAINT "executive_action_labels_executive_action_id_fkey" FOREIGN KEY ("executive_action_id") REFERENCES "executive_actions"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "executive_action_labels" ADD CONSTRAINT "executive_action_labels_issue_id_fkey" FOREIGN KEY ("issue_id") REFERENCES "issues"("id");--> statement-breakpoint
ALTER TABLE "executive_action_labels" ADD CONSTRAINT "executive_action_labels_family_id_fkey" FOREIGN KEY ("family_id") REFERENCES "issue_families"("id");