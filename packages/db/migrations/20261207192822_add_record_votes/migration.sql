CREATE TABLE "member_votes" (
	"roll_call_id" uuid,
	"person_id" uuid,
	"option" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "member_votes_pkey" PRIMARY KEY("roll_call_id","person_id"),
	CONSTRAINT "member_votes_option_check" CHECK (option in (
    'yes', 'no', 'present', 'abstain', 'absent', 'excused', 'not_voting'))
);
--> statement-breakpoint
CREATE TABLE "position_claims" (
	"id" uuid PRIMARY KEY,
	"source_key" text NOT NULL CONSTRAINT "position_claims_source_key_key" UNIQUE,
	"person_id" uuid NOT NULL,
	"body_id" uuid NOT NULL,
	"office_id" uuid,
	"issue_id" text NOT NULL,
	"family_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"advances_for" integer NOT NULL,
	"advances_of" integer NOT NULL,
	"reverses_for" integer NOT NULL,
	"reverses_of" integer NOT NULL,
	"advances_passed" integer NOT NULL,
	"reverses_passed" integer NOT NULL,
	"k_side" integer NOT NULL,
	"m_counted" integer NOT NULL,
	"not_voting" integer NOT NULL,
	"fast_track" integer NOT NULL,
	"category" text,
	"window_from" date NOT NULL,
	"window_to" date NOT NULL,
	"rule_version" text NOT NULL,
	"rubric_version" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "position_claims_person_body_family_kind_key" UNIQUE("person_id","body_id","family_id","kind"),
	CONSTRAINT "position_claims_kind_check" CHECK (kind in ('votes', 'prior_office_votes', 'sponsorship')),
	CONSTRAINT "position_claims_counts_check" CHECK (advances_for between 0 and advances_of and reverses_for between 0 and reverses_of
    and advances_passed between 0 and advances_of and reverses_passed between 0 and reverses_of
    and not_voting >= 0 and fast_track between 0 and m_counted),
	CONSTRAINT "position_claims_m_check" CHECK (m_counted = advances_of + reverses_of),
	CONSTRAINT "position_claims_k_check" CHECK (k_side = advances_for + (reverses_of - reverses_for)),
	CONSTRAINT "position_claims_evidence_floor_check" CHECK (m_counted + not_voting > 0),
	CONSTRAINT "position_claims_category_check" CHECK (category in ('mostly_for', 'mostly_against')),
	CONSTRAINT "position_claims_category_rule_check" CHECK (category is null
    or (m_counted >= 5 and kind in ('votes', 'prior_office_votes')
        and ((category = 'mostly_for' and k_side * 2 > m_counted)
          or (category = 'mostly_against' and k_side * 2 < m_counted)))),
	CONSTRAINT "position_claims_sponsorship_check" CHECK (kind <> 'sponsorship'
    or (category is null and not_voting = 0 and fast_track = 0
        and advances_for = advances_of and reverses_for = reverses_of)),
	CONSTRAINT "position_claims_window_check" CHECK (window_from <= window_to),
	CONSTRAINT "position_claims_rule_version_check" CHECK (rule_version ~ '^r[0-9]+$'),
	CONSTRAINT "position_claims_rubric_version_check" CHECK (rubric_version ~ '^[0-9]{4}\.[0-9]+$')
);
--> statement-breakpoint
CREATE TABLE "roll_calls" (
	"id" uuid PRIMARY KEY,
	"source_key" text NOT NULL CONSTRAINT "roll_calls_source_key_key" UNIQUE,
	"body_id" uuid NOT NULL,
	"measure_id" uuid NOT NULL,
	"measure_version_id" uuid,
	"vote_date" date NOT NULL,
	"session" text NOT NULL,
	"roll_number" text NOT NULL,
	"motion_text" text NOT NULL,
	"kind" text NOT NULL,
	"yes_relation" text NOT NULL,
	"fast_track_statute" text,
	"contest" text NOT NULL,
	"yes_count" integer NOT NULL,
	"no_count" integer NOT NULL,
	"present_count" integer,
	"not_voting_count" integer,
	"party_tallies" jsonb,
	"result" text NOT NULL,
	"passed" boolean,
	"not_counted_reason" text,
	"source_url" text NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "roll_calls_source_key_check" CHECK (source_key ~ '^((house|senate):[0-9]{1,3}:[0-9]:[0-9]+|openstates:ocd-vote/[0-9a-f-]{36}|legistar:[a-z0-9]+(-[a-z0-9]+)*:[0-9]+)$'),
	CONSTRAINT "roll_calls_kind_check" CHECK (kind in (
    'passage', 'fast_track', 'killing', 'special_rule', 'procedure', 'amendment', 'nomination', 'committee', 'unknown')),
	CONSTRAINT "roll_calls_yes_relation_check" CHECK (yes_relation in ('for_measure', 'stopped_measure', 'none')),
	CONSTRAINT "roll_calls_kind_relation_check" CHECK ((kind in ('passage', 'fast_track') and yes_relation = 'for_measure')
    or (kind = 'killing' and yes_relation = 'stopped_measure')
    or (kind not in ('passage', 'fast_track', 'killing') and yes_relation = 'none')),
	CONSTRAINT "roll_calls_fast_track_check" CHECK ((kind = 'fast_track') = (fast_track_statute is not null)
    and (fast_track_statute is null or fast_track_statute in ('aeca_36b', 'war_powers', 'nea', 'cra'))),
	CONSTRAINT "roll_calls_contest_check" CHECK (contest in ('contested', 'lopsided', 'unanimous')),
	CONSTRAINT "roll_calls_counts_check" CHECK (yes_count >= 0 and no_count >= 0 and coalesce(present_count, 0) >= 0 and coalesce(not_voting_count, 0) >= 0),
	CONSTRAINT "roll_calls_contest_rule_check" CHECK ((contest = 'unanimous') = (least(yes_count, no_count) = 0)
    and (contest <> 'contested' or least(yes_count, no_count) * 10 >= yes_count + no_count)
    and (contest <> 'lopsided' or least(yes_count, no_count) * 10 < yes_count + no_count)),
	CONSTRAINT "roll_calls_not_counted_reason_check" CHECK (not_counted_reason in (
    'motion_kind', 'not_deciding', 'two_deciding_kinds', 'not_contested', 'text_changed', 'no_version')),
	CONSTRAINT "roll_calls_reason_rule_check" CHECK ((kind in ('passage', 'fast_track') or not_counted_reason is not distinct from 'motion_kind')
    and (kind not in ('passage', 'fast_track') or contest = 'contested'
         or (not_counted_reason is not null
             and not_counted_reason in ('not_deciding', 'two_deciding_kinds', 'not_contested', 'text_changed',
                                        'no_version')))
    and (kind not in ('passage', 'fast_track') or measure_version_id is not null or not_counted_reason is not null)
    and (not_counted_reason is distinct from 'no_version' or measure_version_id is null)),
	CONSTRAINT "roll_calls_source_url_check" CHECK (source_url like 'https://%')
);
--> statement-breakpoint
CREATE INDEX "member_votes_person" ON "member_votes" ("person_id","roll_call_id");--> statement-breakpoint
CREATE INDEX "position_claims_person" ON "position_claims" ("person_id","body_id","issue_id");--> statement-breakpoint
CREATE INDEX "roll_calls_measure" ON "roll_calls" ("measure_id","vote_date");--> statement-breakpoint
CREATE INDEX "roll_calls_body" ON "roll_calls" ("body_id","vote_date" DESC,"id" DESC);--> statement-breakpoint
ALTER TABLE "member_votes" ADD CONSTRAINT "member_votes_roll_call_id_fkey" FOREIGN KEY ("roll_call_id") REFERENCES "roll_calls"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "member_votes" ADD CONSTRAINT "member_votes_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "people"("id");--> statement-breakpoint
ALTER TABLE "position_claims" ADD CONSTRAINT "position_claims_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "people"("id");--> statement-breakpoint
ALTER TABLE "position_claims" ADD CONSTRAINT "position_claims_body_id_fkey" FOREIGN KEY ("body_id") REFERENCES "record_bodies"("id");--> statement-breakpoint
ALTER TABLE "position_claims" ADD CONSTRAINT "position_claims_office_id_fkey" FOREIGN KEY ("office_id") REFERENCES "offices"("id");--> statement-breakpoint
ALTER TABLE "position_claims" ADD CONSTRAINT "position_claims_issue_id_fkey" FOREIGN KEY ("issue_id") REFERENCES "issues"("id");--> statement-breakpoint
ALTER TABLE "position_claims" ADD CONSTRAINT "position_claims_family_id_fkey" FOREIGN KEY ("family_id") REFERENCES "issue_families"("id");--> statement-breakpoint
ALTER TABLE "roll_calls" ADD CONSTRAINT "roll_calls_body_id_fkey" FOREIGN KEY ("body_id") REFERENCES "record_bodies"("id");--> statement-breakpoint
ALTER TABLE "roll_calls" ADD CONSTRAINT "roll_calls_measure_id_fkey" FOREIGN KEY ("measure_id") REFERENCES "measures"("id");--> statement-breakpoint
ALTER TABLE "roll_calls" ADD CONSTRAINT "roll_calls_measure_version_id_fkey" FOREIGN KEY ("measure_version_id") REFERENCES "measure_versions"("id");