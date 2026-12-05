CREATE TABLE "finance_filer_links" (
	"id" uuid PRIMARY KEY,
	"source_key" text NOT NULL CONSTRAINT "finance_filer_links_source_key_key" UNIQUE,
	"person_id" uuid NOT NULL,
	"scope" text NOT NULL,
	"cycle" integer NOT NULL,
	"filer_kind" text NOT NULL,
	"fec_candidate_id" text,
	"fec_committee_id" text,
	"state_filer_id" text,
	"committee_name" text,
	"fec_committee_type" text,
	"fec_designation" text,
	"link_kind" text,
	"campaign_group" text,
	"method" text NOT NULL,
	"reviewed_on" date,
	"checked_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "finance_filer_links_scope_check" CHECK (scope = 'federal' or scope ~ '^[A-Z]{2}$'),
	CONSTRAINT "finance_filer_links_cycle_check" CHECK (cycle between 1976 and 2100 and (scope <> 'federal' or cycle % 2 = 0)),
	CONSTRAINT "finance_filer_links_filer_kind_check" CHECK (filer_kind in ('fec_candidate', 'fec_committee', 'state_filer')),
	CONSTRAINT "finance_filer_links_shape_check" CHECK ((filer_kind = 'fec_candidate' and scope = 'federal' and fec_candidate_id is not null
      and fec_committee_id is null and state_filer_id is null and committee_name is null
      and fec_committee_type is null and fec_designation is null and link_kind is null and campaign_group is null)
    or (filer_kind = 'fec_committee' and scope = 'federal' and fec_candidate_id is not null
      and fec_committee_id is not null and state_filer_id is null and committee_name is not null
      and fec_committee_type is not null and fec_designation is not null and link_kind is not null)
    or (filer_kind = 'state_filer' and scope <> 'federal' and fec_candidate_id is null
      and fec_committee_id is null and state_filer_id is not null and committee_name is not null
      and fec_committee_type is null and fec_designation is null and link_kind is not distinct from 'campaign'
      and campaign_group is null)),
	CONSTRAINT "finance_filer_links_fec_candidate_id_check" CHECK (fec_candidate_id ~ '^[HSP][0-9][A-Z0-9]{2}[0-9]{5}$'),
	CONSTRAINT "finance_filer_links_fec_committee_id_check" CHECK (fec_committee_id ~ '^C[0-9]{8}$'),
	CONSTRAINT "finance_filer_links_state_filer_id_check" CHECK (state_filer_id ~ '^[A-Za-z0-9._:-]{1,64}$'),
	CONSTRAINT "finance_filer_links_designation_check" CHECK (fec_designation in ('P', 'A', 'D', 'J')),
	CONSTRAINT "finance_filer_links_no_party_check" CHECK (fec_committee_type not in ('X', 'Y', 'Z')),
	CONSTRAINT "finance_filer_links_link_kind_check" CHECK (link_kind is null
    or (link_kind = 'campaign' and (fec_designation in ('P', 'A') or filer_kind = 'state_filer'))
    or (link_kind = 'leadership_pac' and fec_designation = 'D')
    or (link_kind = 'jfc' and fec_designation = 'J')),
	CONSTRAINT "finance_filer_links_campaign_group_check" CHECK (campaign_group is null
    or (link_kind = 'campaign' and filer_kind = 'fec_committee'
        and campaign_group ~ '^(house|senate_[0-9]{4}|senate_later)$')),
	CONSTRAINT "finance_filer_links_method_check" CHECK (method in (
    'congress_legislators', 'candidate_master_match', 'linked_committee_match', 'state_rule', 'name_match', 'admin')),
	CONSTRAINT "finance_filer_links_name_match_check" CHECK (method <> 'name_match' or (filer_kind = 'state_filer' and scope = 'LA')),
	CONSTRAINT "finance_filer_links_reviewed_check" CHECK (method not in ('candidate_master_match', 'linked_committee_match', 'state_rule', 'admin')
    or reviewed_on is not null)
);
--> statement-breakpoint
CREATE TABLE "money_comparisons" (
	"id" uuid PRIMARY KEY,
	"source_key" text NOT NULL CONSTRAINT "money_comparisons_source_key_key" UNIQUE,
	"entity_id" uuid NOT NULL,
	"cycle" integer NOT NULL,
	"channel" text NOT NULL,
	"campaign_group" text NOT NULL,
	"campaigns_count" integer,
	"median_cents" bigint,
	"officeholders_house" integer,
	"officeholders_senate" integer,
	"spender_total_cents" bigint,
	"spender_candidate_count" integer,
	"spender_through" date,
	"checked_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "money_comparisons_row_key" UNIQUE("entity_id","cycle","channel","campaign_group"),
	CONSTRAINT "money_comparisons_cycle_check" CHECK (cycle between 1976 and 2100 and cycle % 2 = 0),
	CONSTRAINT "money_comparisons_channel_check" CHECK (channel in (
    'direct', 'earmarked_through', 'ie_support', 'ie_oppose', 'comm_cost_support', 'comm_cost_oppose', 'ec',
    'via_jfc', 'jfc_transfer', 'bundled_3l')),
	CONSTRAINT "money_comparisons_campaign_group_check" CHECK (campaign_group ~ '^(house|senate_[0-9]{4}|senate_later|all)$'),
	CONSTRAINT "money_comparisons_shape_check" CHECK ((campaign_group <> 'all' and campaigns_count is not null and campaigns_count >= 0
      and officeholders_house is null and officeholders_senate is null
      and spender_total_cents is null and spender_candidate_count is null and spender_through is null)
    or (campaign_group = 'all' and campaigns_count is null and median_cents is null
      and officeholders_house is not null and officeholders_house >= 0
      and officeholders_senate is not null and officeholders_senate >= 0)),
	CONSTRAINT "money_comparisons_median_check" CHECK (median_cents is null or campaigns_count >= 10),
	CONSTRAINT "money_comparisons_spender_check" CHECK ((spender_total_cents is null) = (spender_candidate_count is null)
    and (spender_total_cents is null or channel in ('ie_support', 'ie_oppose')))
);
--> statement-breakpoint
CREATE TABLE "money_filers" (
	"id" uuid PRIMARY KEY,
	"source_key" text NOT NULL CONSTRAINT "money_filers_source_key_key" UNIQUE,
	"entity_id" uuid NOT NULL,
	"cycle" integer NOT NULL,
	"line23_summary_cents" bigint,
	"line23_summary_through" date,
	"line23_itemised_cents" bigint,
	"itemised_from" text,
	"itemised_through" date,
	"line23_status" text NOT NULL,
	"ie_summary_cents" bigint,
	"ie_summary_through" date,
	"ie_itemised_cents" bigint,
	"ie_periodic_through" date,
	"ie_notice_cents" bigint,
	"ie_candidate_count" integer,
	"spend_status" text,
	"refunds_reported_cents" bigint,
	"receipts_cents" bigint,
	"receipts_individuals_cents" bigint,
	"receipts_orgs_cents" bigint,
	"receipts_individual_contributors" integer,
	"tolerance_bp" integer,
	"raw_filings" jsonb,
	"file_numbers" bigint[] NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "money_filers_entity_cycle_key" UNIQUE("entity_id","cycle"),
	CONSTRAINT "money_filers_cycle_check" CHECK (cycle between 1976 and 2100 and cycle % 2 = 0),
	CONSTRAINT "money_filers_line23_status_check" CHECK (line23_status in (
    'reconciled', 'complete', 'lagging', 'over_itemised', 'no_report', 'not_yet_due', 'unreconciled')),
	CONSTRAINT "money_filers_spend_status_check" CHECK (spend_status in (
    'reconciled', 'complete', 'over_itemised', 'no_report', 'not_yet_due', 'unreconciled', 'held', 'partial')),
	CONSTRAINT "money_filers_itemised_from_check" CHECK (itemised_from in ('bulk', 'raw')),
	CONSTRAINT "money_filers_status_source_check" CHECK ((line23_status in ('reconciled', 'unreconciled') and itemised_from is not distinct from 'raw'
      and raw_filings is not null)
    or (line23_status in ('complete', 'lagging', 'over_itemised') and itemised_from is not distinct from 'bulk')
    or (line23_status in ('no_report', 'not_yet_due'))),
	CONSTRAINT "money_filers_receipts_mix_check" CHECK ((receipts_individuals_cents is null or receipts_individual_contributors is not null)
    and (receipts_individual_contributors is null or receipts_individual_contributors >= 5)),
	CONSTRAINT "money_filers_tolerance_bp_check" CHECK (tolerance_bp between 1 and 1000),
	CONSTRAINT "money_filers_notice_check" CHECK ((ie_notice_cents is null) or (ie_periodic_through is not null)),
	CONSTRAINT "money_filers_amounts_check" CHECK (coalesce(line23_itemised_cents, 0) >= 0 and coalesce(ie_itemised_cents, 0) >= 0
    and coalesce(ie_notice_cents, 0) >= 0 and coalesce(receipts_cents, 0) >= 0
    and coalesce(ie_candidate_count, 0) >= 0)
);
--> statement-breakpoint
CREATE TABLE "money_filings" (
	"file_number" bigint PRIMARY KEY,
	"filer_committee_id" text NOT NULL,
	"form" text NOT NULL,
	"report_code" text,
	"report_name" text,
	"coverage_from" date,
	"coverage_through" date,
	"amends" bigint,
	"checked_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "money_filings_file_number_check" CHECK (file_number between 1 and 99999999),
	CONSTRAINT "money_filings_filer_committee_id_check" CHECK (filer_committee_id ~ '^C[0-9]{8}$'),
	CONSTRAINT "money_filings_form_check" CHECK (form ~ '^F[0-9][0-9A-Z]{0,4}$'),
	CONSTRAINT "money_filings_report_code_check" CHECK (report_code ~ '^[0-9A-Z]{1,4}$'),
	CONSTRAINT "money_filings_report_name_check" CHECK ((report_code is null) = (report_name is null)),
	CONSTRAINT "money_filings_coverage_check" CHECK (coverage_from is null or coverage_through is null or coverage_from <= coverage_through),
	CONSTRAINT "money_filings_amends_check" CHECK (amends is null or (amends > 0 and amends <> file_number))
);
--> statement-breakpoint
CREATE TABLE "money_person_cycles" (
	"id" uuid PRIMARY KEY,
	"source_key" text NOT NULL CONSTRAINT "money_person_cycles_source_key_key" UNIQUE,
	"person_id" uuid NOT NULL,
	"scope" text NOT NULL,
	"cycle" integer NOT NULL,
	"office_id" uuid,
	"election_id" uuid,
	"role" text NOT NULL,
	"seat_class" smallint,
	"seat_up_in_cycle" boolean,
	"next_election_year" integer,
	"window_first_cycle" integer NOT NULL,
	"window_from" date,
	"window_to" date,
	"linked_committees" jsonb NOT NULL,
	"candidate_ids" text[] NOT NULL,
	"candidate_ids_checked" boolean NOT NULL,
	"campaign_report_filed" boolean NOT NULL,
	"elections_in_cycle" smallint,
	"total_receipts_cents" bigint,
	"committee_money_cents" bigint,
	"type_breakdown" jsonb,
	"lobbyist_pac_cents" bigint,
	"individual_itemised_cents" bigint,
	"individual_unitemised_cents" bigint,
	"form3l_lobbyist_count" integer,
	"form3l_lobbyist_cents" bigint,
	"platform_totals" jsonb DEFAULT '[]' NOT NULL,
	"coverage" text NOT NULL,
	"through" date,
	"checked_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "money_person_cycles_person_key" UNIQUE("person_id","scope","cycle"),
	CONSTRAINT "money_person_cycles_scope_check" CHECK (scope = 'federal' or scope ~ '^[A-Z]{2}$'),
	CONSTRAINT "money_person_cycles_cycle_check" CHECK (cycle between 1976 and 2100 and (scope <> 'federal' or cycle % 2 = 0)
    and window_first_cycle <= cycle),
	CONSTRAINT "money_person_cycles_role_check" CHECK (role in ('officeholder', 'candidate', 'both')),
	CONSTRAINT "money_person_cycles_seat_check" CHECK ((seat_class is null and seat_up_in_cycle is null)
    or (seat_class is not null and seat_class between 1 and 3 and seat_up_in_cycle is not null
        and next_election_year is not null)),
	CONSTRAINT "money_person_cycles_window_check" CHECK ((scope = 'federal' and window_from is null and window_to is null)
    or (scope <> 'federal' and window_from is not null and window_to is not null and window_from <= window_to)),
	CONSTRAINT "money_person_cycles_coverage_check" CHECK (coverage in (
    'covered', 'no_committee_link', 'no_registration', 'race_pending', 'window_gap', 'not_covered', 'no_data_source')),
	CONSTRAINT "money_person_cycles_form3l_check" CHECK ((form3l_lobbyist_count is null and form3l_lobbyist_cents is null)
    or (form3l_lobbyist_count >= 5 and form3l_lobbyist_cents >= 0)),
	CONSTRAINT "money_person_cycles_elections_check" CHECK (elections_in_cycle between 1 and 4),
	CONSTRAINT "money_person_cycles_candidate_ids_check" CHECK (candidate_ids <@ array[]::text[] or scope = 'federal')
);
--> statement-breakpoint
CREATE TABLE "money_receipts" (
	"id" uuid PRIMARY KEY,
	"source_key" text NOT NULL CONSTRAINT "money_receipts_source_key_key" UNIQUE,
	"scope" text NOT NULL,
	"cycle" integer NOT NULL,
	"channel" text NOT NULL,
	"election" text,
	"election_year" smallint,
	"position" text,
	"entity_id" uuid NOT NULL,
	"committee_id" text,
	"recipient_committee_id" text,
	"candidate_id" text,
	"state_filer_id" text,
	"recipient_kind" text,
	"via_committee_id" text,
	"via_committee_name" text,
	"jfc_own_cents" bigint,
	"amount_net_cents" bigint,
	"gross_cents" bigint,
	"voids_cents" bigint,
	"refunds_cents" bigint,
	"refund_source" text,
	"voids_unloaded_cents" bigint,
	"count" integer,
	"count_kind" text NOT NULL,
	"small_group" boolean NOT NULL,
	"built_from" text NOT NULL,
	"earmark_text" boolean NOT NULL,
	"notice_cents" bigint,
	"notices_from" date,
	"max_single_cents" bigint,
	"matched_by_name" boolean DEFAULT false NOT NULL,
	"through" date NOT NULL,
	"source_files" bigint[],
	"source_url" text NOT NULL,
	"filer_status" text NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "money_receipts_row_key" UNIQUE NULLS NOT DISTINCT("scope","cycle","recipient_committee_id","candidate_id","state_filer_id","entity_id","channel","election","via_committee_id","position"),
	CONSTRAINT "money_receipts_scope_check" CHECK (scope = 'federal' or scope ~ '^[A-Z]{2}$'),
	CONSTRAINT "money_receipts_cycle_check" CHECK (cycle between 1976 and 2100 and (scope <> 'federal' or cycle % 2 = 0)),
	CONSTRAINT "money_receipts_channel_check" CHECK (channel in (
    'direct', 'earmarked_through', 'ie_support', 'ie_oppose', 'comm_cost_support', 'comm_cost_oppose', 'ec',
    'via_jfc', 'jfc_transfer', 'bundled_3l', 'state_direct', 'state_ie')),
	CONSTRAINT "money_receipts_election_check" CHECK (election in (
    'primary', 'general', 'runoff', 'special', 'convention', 'other')),
	CONSTRAINT "money_receipts_position_check" CHECK (position in ('support', 'oppose')),
	CONSTRAINT "money_receipts_channel_shape_check" CHECK ((channel in ('direct', 'earmarked_through', 'via_jfc', 'jfc_transfer', 'bundled_3l')
      and scope = 'federal' and committee_id is not null and recipient_committee_id is not null
      and recipient_kind is not null and candidate_id is null and state_filer_id is null
      and election is null and position is null)
    or (channel in ('ie_support', 'ie_oppose', 'comm_cost_support', 'comm_cost_oppose', 'ec')
      and scope = 'federal' and committee_id is not null and candidate_id is not null
      and recipient_committee_id is null and recipient_kind is null and state_filer_id is null
      and election is not null and position is null)
    or (channel = 'state_direct' and scope <> 'federal' and committee_id is null and state_filer_id is not null
      and recipient_kind is not distinct from 'campaign' and recipient_committee_id is null and candidate_id is null
      and election is null and position is null)
    or (channel = 'state_ie' and scope <> 'federal' and committee_id is null and state_filer_id is not null
      and recipient_kind is null and recipient_committee_id is null and candidate_id is null
      and position is not null)),
	CONSTRAINT "money_receipts_committee_id_check" CHECK (committee_id ~ '^C[0-9]{8}$'),
	CONSTRAINT "money_receipts_recipient_committee_id_check" CHECK (recipient_committee_id ~ '^C[0-9]{8}$'),
	CONSTRAINT "money_receipts_candidate_id_check" CHECK (candidate_id ~ '^[HSP][0-9][A-Z0-9]{2}[0-9]{5}$'),
	CONSTRAINT "money_receipts_recipient_kind_check" CHECK (recipient_kind in ('campaign', 'leadership_pac', 'jfc')),
	CONSTRAINT "money_receipts_jfc_transfer_check" CHECK (channel <> 'jfc_transfer' or recipient_kind = 'campaign'),
	CONSTRAINT "money_receipts_via_check" CHECK ((channel = 'via_jfc' and via_committee_id is not null and via_committee_id ~ '^C[0-9]{8}$'
      and via_committee_name is not null and jfc_own_cents is not null and jfc_own_cents > 0)
    or (channel <> 'via_jfc' and via_committee_id is null and via_committee_name is null and jfc_own_cents is null)),
	CONSTRAINT "money_receipts_count_kind_check" CHECK (count_kind in ('contributions', 'none')),
	CONSTRAINT "money_receipts_count_check" CHECK ((count is not null) = (count_kind = 'contributions') and count >= 0),
	CONSTRAINT "money_receipts_small_group_check" CHECK ((small_group and channel = 'earmarked_through'
      and amount_net_cents is null and gross_cents is null and voids_cents is null and refunds_cents is null
      and refund_source is null and voids_unloaded_cents is null and count is null and count_kind = 'none'
      and source_files is null)
    or (not small_group and amount_net_cents is not null and gross_cents is not null
      and voids_cents is not null and refunds_cents is not null
      and source_files is not null and cardinality(source_files) > 0)),
	CONSTRAINT "money_receipts_individuals_count_check" CHECK (channel <> 'earmarked_through' or count is null or count >= 5),
	CONSTRAINT "money_receipts_net_check" CHECK (small_group or amount_net_cents = gross_cents - voids_cents - refunds_cents),
	CONSTRAINT "money_receipts_parts_check" CHECK (coalesce(gross_cents, 0) >= 0 and coalesce(voids_cents, 0) >= 0 and coalesce(refunds_cents, 0) >= 0
    and coalesce(voids_unloaded_cents, 0) >= 0),
	CONSTRAINT "money_receipts_refund_source_check" CHECK ((refund_source is not null and refund_source in ('giver_line16', 'recipient_22z') and refunds_cents > 0)
    or (refund_source is null and coalesce(refunds_cents, 0) = 0)),
	CONSTRAINT "money_receipts_built_from_check" CHECK (built_from in (
    'raw_filing', 'bulk_pas2', 'bulk_oth', 'ie_file', 'comm_cost_file', 'ec_file', 'raw_form3l', 'state_file')),
	CONSTRAINT "money_receipts_source_rules_check" CHECK ((channel = 'earmarked_through' and built_from = 'raw_filing' and earmark_text)
    or (channel in ('direct', 'via_jfc') and built_from in ('raw_filing', 'bulk_pas2', 'bulk_oth') and not earmark_text)
    or (channel = 'jfc_transfer' and built_from = 'bulk_oth' and not earmark_text)
    or (channel in ('ie_support', 'ie_oppose') and built_from in ('bulk_pas2', 'ie_file', 'raw_filing') and not earmark_text)
    or (channel in ('comm_cost_support', 'comm_cost_oppose') and built_from in ('comm_cost_file', 'bulk_pas2')
        and not earmark_text)
    or (channel = 'ec' and built_from = 'ec_file' and not earmark_text)
    or (channel = 'bundled_3l' and built_from = 'raw_form3l' and not earmark_text)
    or (channel in ('state_direct', 'state_ie') and built_from = 'state_file' and not earmark_text)),
	CONSTRAINT "money_receipts_notice_check" CHECK (((notice_cents is null) = (notices_from is null))
    and (notice_cents is null or (channel in ('ie_support', 'ie_oppose') and notice_cents >= 0))),
	CONSTRAINT "money_receipts_max_single_check" CHECK (max_single_cents between 0 and 5000000000),
	CONSTRAINT "money_receipts_election_year_check" CHECK ((channel in ('ie_support', 'ie_oppose', 'comm_cost_support', 'comm_cost_oppose', 'ec', 'state_ie'))
      = (election_year is not null)
    and (election_year is null or election_year between 1976 and 2100)),
	CONSTRAINT "money_receipts_matched_by_name_check" CHECK (not matched_by_name or (scope = 'LA' and channel in ('state_direct', 'state_ie'))),
	CONSTRAINT "money_receipts_filer_status_check" CHECK (filer_status in (
    'reconciled', 'complete', 'lagging', 'over_itemised', 'no_report', 'not_yet_due', 'partial')),
	CONSTRAINT "money_receipts_source_url_check" CHECK (source_url like 'https://%')
);
--> statement-breakpoint
CREATE TABLE "money_scopes" (
	"id" uuid PRIMARY KEY,
	"source_key" text NOT NULL CONSTRAINT "money_scopes_source_key_key" UNIQUE,
	"scope" text NOT NULL CONSTRAINT "money_scopes_scope_key" UNIQUE,
	"topic_lines_live" boolean NOT NULL,
	"topics_matched_on" date,
	"cycles" integer[] NOT NULL,
	"current_cycle" integer NOT NULL,
	"through" date,
	"periods" jsonb NOT NULL,
	"window_rule" text NOT NULL,
	"rule_m" jsonb,
	"official_hosts" text[],
	"totals_as_filed" boolean DEFAULT false NOT NULL,
	"state_site_url" text,
	"checked_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "money_scopes_scope_check" CHECK (scope = 'federal' or scope ~ '^[A-Z]{2}$'),
	CONSTRAINT "money_scopes_key_check" CHECK (source_key = scope),
	CONSTRAINT "money_scopes_window_rule_check" CHECK (window_rule in (
    'fec_period', 'latest_campaign', 'two_year_dated', 'election_cycle_by_chamber')),
	CONSTRAINT "money_scopes_federal_check" CHECK ((scope = 'federal' and window_rule = 'fec_period' and rule_m is not null and topics_matched_on is null)
    or (scope <> 'federal' and window_rule <> 'fec_period' and rule_m is null)),
	CONSTRAINT "money_scopes_state_fields_check" CHECK ((scope = 'federal' and official_hosts is null and totals_as_filed is false and state_site_url is null)
    or (scope <> 'federal' and official_hosts is not null and cardinality(official_hosts) >= 1
        and state_site_url is not null)),
	CONSTRAINT "money_scopes_state_site_url_check" CHECK (state_site_url like 'https://%'),
	CONSTRAINT "money_scopes_state_topics_check" CHECK (scope = 'federal' or topic_lines_live is false or topics_matched_on is not null),
	CONSTRAINT "money_scopes_cycles_check" CHECK (cardinality(cycles) > 0 and current_cycle = any (cycles))
);
--> statement-breakpoint
CREATE INDEX "finance_filer_links_person" ON "finance_filer_links" ("person_id","scope","cycle");--> statement-breakpoint
CREATE INDEX "finance_filer_links_committee" ON "finance_filer_links" ("fec_committee_id","cycle") WHERE fec_committee_id is not null;--> statement-breakpoint
CREATE INDEX "finance_filer_links_candidate" ON "finance_filer_links" ("fec_candidate_id","cycle") WHERE filer_kind = 'fec_candidate';--> statement-breakpoint
CREATE INDEX "finance_filer_links_state_filer" ON "finance_filer_links" ("scope","state_filer_id","cycle") WHERE state_filer_id is not null;--> statement-breakpoint
CREATE INDEX "money_filers_status" ON "money_filers" ("cycle","line23_status");--> statement-breakpoint
CREATE INDEX "money_filers_spend_status" ON "money_filers" ("cycle","spend_status") WHERE spend_status is not null;--> statement-breakpoint
CREATE INDEX "money_filings_filer" ON "money_filings" ("filer_committee_id","coverage_through" DESC);--> statement-breakpoint
CREATE INDEX "money_person_cycles_election" ON "money_person_cycles" ("election_id","cycle") WHERE election_id is not null;--> statement-breakpoint
CREATE INDEX "money_receipts_recipient" ON "money_receipts" ("recipient_committee_id","cycle","channel","committee_id") WHERE recipient_committee_id is not null;--> statement-breakpoint
CREATE INDEX "money_receipts_candidate" ON "money_receipts" ("candidate_id","cycle","channel","committee_id") WHERE candidate_id is not null;--> statement-breakpoint
CREATE INDEX "money_receipts_state_filer" ON "money_receipts" ("scope","state_filer_id","cycle","channel") WHERE state_filer_id is not null;--> statement-breakpoint
CREATE INDEX "money_receipts_entity" ON "money_receipts" ("entity_id","cycle","channel");--> statement-breakpoint
ALTER TABLE "finance_filer_links" ADD CONSTRAINT "finance_filer_links_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "people"("id");--> statement-breakpoint
ALTER TABLE "money_comparisons" ADD CONSTRAINT "money_comparisons_entity_id_fkey" FOREIGN KEY ("entity_id") REFERENCES "donor_entities"("id");--> statement-breakpoint
ALTER TABLE "money_filers" ADD CONSTRAINT "money_filers_entity_id_fkey" FOREIGN KEY ("entity_id") REFERENCES "donor_entities"("id");--> statement-breakpoint
ALTER TABLE "money_person_cycles" ADD CONSTRAINT "money_person_cycles_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "people"("id");--> statement-breakpoint
ALTER TABLE "money_person_cycles" ADD CONSTRAINT "money_person_cycles_office_id_fkey" FOREIGN KEY ("office_id") REFERENCES "offices"("id");--> statement-breakpoint
ALTER TABLE "money_person_cycles" ADD CONSTRAINT "money_person_cycles_election_id_fkey" FOREIGN KEY ("election_id") REFERENCES "elections"("id");--> statement-breakpoint
ALTER TABLE "money_receipts" ADD CONSTRAINT "money_receipts_entity_id_fkey" FOREIGN KEY ("entity_id") REFERENCES "donor_entities"("id");