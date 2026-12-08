CREATE TABLE "record_scope_rules" (
	"scope" text PRIMARY KEY,
	"lists" text DEFAULT 'on' NOT NULL,
	"directions" text DEFAULT 'off' NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "record_scope_rules_scope_check" CHECK (scope ~ '^(US|[A-Z]{2})$'),
	CONSTRAINT "record_scope_rules_lists_check" CHECK (lists in ('on', 'off')),
	CONSTRAINT "record_scope_rules_directions_check" CHECK (directions in ('on', 'off')),
	CONSTRAINT "record_scope_rules_order_check" CHECK (directions = 'off' or lists = 'on')
);
--> statement-breakpoint
ALTER TABLE "record_scope_rules" ADD CONSTRAINT "record_scope_rules_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
insert into record_scope_rules (scope, lists) values
  ('US', 'on'),
  ('AL', 'on'), ('AK', 'on'), ('AZ', 'on'), ('AR', 'on'), ('CA', 'on'), ('CO', 'on'), ('CT', 'on'), ('DE', 'on'),
  ('FL', 'on'), ('GA', 'on'), ('HI', 'on'), ('ID', 'on'), ('IL', 'on'), ('IN', 'on'), ('IA', 'on'), ('KS', 'on'),
  ('KY', 'on'), ('LA', 'on'), ('ME', 'on'), ('MD', 'on'), ('MA', 'on'), ('MI', 'on'), ('MN', 'on'), ('MS', 'on'),
  ('MO', 'on'), ('MT', 'on'), ('NE', 'on'), ('NV', 'on'), ('NH', 'on'), ('NJ', 'on'), ('NM', 'on'), ('NY', 'on'),
  ('NC', 'on'), ('ND', 'on'), ('OH', 'on'), ('OK', 'on'), ('OR', 'on'), ('PA', 'on'), ('RI', 'on'), ('SC', 'on'),
  ('SD', 'on'), ('TN', 'on'), ('TX', 'on'), ('UT', 'on'), ('VT', 'on'), ('VA', 'on'), ('WA', 'on'), ('WV', 'on'),
  ('WI', 'on'), ('WY', 'on'), ('DC', 'on'), ('PR', 'on'), ('GU', 'on'), ('VI', 'on'), ('AS', 'on'), ('MP', 'on');--> statement-breakpoint
insert into app_flags (key, enabled) values ('records_on', false), ('topic_lines_on', false)
  on conflict (key) do nothing;
