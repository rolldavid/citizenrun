CREATE TABLE "committee_seats" (
	"committee_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"role" text NOT NULL,
	"role_as_written" text,
	"side" text,
	"rank" smallint,
	"sources" text[] NOT NULL,
	"conflict" boolean NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "committee_seats_pkey" PRIMARY KEY("committee_id","person_id"),
	CONSTRAINT "committee_seats_role_check" CHECK (role in ('chair', 'vice_chair', 'ranking_member', 'member', 'ex_officio', 'other')),
	CONSTRAINT "committee_seats_side_check" CHECK (side in ('majority', 'minority')),
	CONSTRAINT "committee_seats_rank_check" CHECK (rank >= 1),
	CONSTRAINT "committee_seats_sources_check" CHECK (cardinality(sources) >= 1)
);
--> statement-breakpoint
CREATE TABLE "member_attendance" (
	"body_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"period_key" text NOT NULL,
	"period_kind" text NOT NULL,
	"period_from" date NOT NULL,
	"period_to" date NOT NULL,
	"roll_calls_held" integer NOT NULL,
	"recorded" integer NOT NULL,
	"present" integer NOT NULL,
	"missed" integer NOT NULL,
	"excused" integer,
	"complete" boolean NOT NULL,
	"source_url" text NOT NULL,
	"as_of" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "member_attendance_pkey" PRIMARY KEY("body_id","person_id","period_key"),
	CONSTRAINT "member_attendance_kind_check" CHECK (period_kind in ('congress', 'session', 'term')),
	CONSTRAINT "member_attendance_key_check" CHECK (period_key ~ '^(c[0-9]{1,3}|s[A-Za-z0-9._-]{1,60}|term)$'
    and ((period_kind = 'congress') = (period_key like 'c%'))
    and ((period_kind = 'term') = (period_key = 'term'))),
	CONSTRAINT "member_attendance_dates_check" CHECK (period_from <= period_to),
	CONSTRAINT "member_attendance_counts_check" CHECK (roll_calls_held >= 1 and recorded between 0 and roll_calls_held
    and present >= 0 and missed >= 0 and coalesce(excused, 0) >= 0
    and present + missed + coalesce(excused, 0) = recorded),
	CONSTRAINT "member_attendance_complete_check" CHECK (complete = (recorded * 20 >= roll_calls_held * 19)),
	CONSTRAINT "member_attendance_source_url_check" CHECK (source_url like 'https://%')
);
--> statement-breakpoint
CREATE TABLE "record_committees" (
	"id" uuid PRIMARY KEY,
	"source_key" text NOT NULL CONSTRAINT "record_committees_source_key_key" UNIQUE,
	"scope" text NOT NULL,
	"chamber" text NOT NULL,
	"parent_id" uuid,
	"classification" text NOT NULL,
	"name" text NOT NULL,
	"url" text,
	"source_url" text NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	"retired_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "record_committees_source_key_check" CHECK (source_key ~ '^(congress-committee:[A-Z]{4}([0-9]{2})?|openstates:ocd-organization/[0-9a-f-]{36})$'),
	CONSTRAINT "record_committees_scope_check" CHECK (scope ~ '^(US|[A-Z]{2})$'),
	CONSTRAINT "record_committees_chamber_check" CHECK (chamber in ('house', 'senate', 'joint', 'lower', 'upper', 'legislature')),
	CONSTRAINT "record_committees_classification_check" CHECK (classification in ('committee', 'subcommittee')),
	CONSTRAINT "record_committees_parent_check" CHECK ((classification = 'subcommittee') = (parent_id is not null)),
	CONSTRAINT "record_committees_url_check" CHECK (url like 'https://%'),
	CONSTRAINT "record_committees_source_url_check" CHECK (source_url like 'https://%')
);
--> statement-breakpoint
CREATE INDEX "committee_seats_person" ON "committee_seats" ("person_id");--> statement-breakpoint
CREATE INDEX "member_attendance_person" ON "member_attendance" ("person_id");--> statement-breakpoint
CREATE INDEX "record_committees_scope" ON "record_committees" ("scope","chamber") WHERE retired_at is null;--> statement-breakpoint
ALTER TABLE "committee_seats" ADD CONSTRAINT "committee_seats_committee_id_fkey" FOREIGN KEY ("committee_id") REFERENCES "record_committees"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "committee_seats" ADD CONSTRAINT "committee_seats_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "people"("id");--> statement-breakpoint
ALTER TABLE "member_attendance" ADD CONSTRAINT "member_attendance_body_id_fkey" FOREIGN KEY ("body_id") REFERENCES "record_bodies"("id");--> statement-breakpoint
ALTER TABLE "member_attendance" ADD CONSTRAINT "member_attendance_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "people"("id");--> statement-breakpoint
ALTER TABLE "record_committees" ADD CONSTRAINT "record_committees_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "record_committees"("id");