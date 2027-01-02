import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { eq, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { ISSUE_IDS, STATE_CODES, newId } from '@citizenrun/shared';
import { afterAll, describe, expect, inject, it } from 'vitest';
import {
  APP_FLAG_KEYS,
  CLIENT_ERRORS_RETENTION_DAYS,
  contactPoints,
  feedEvents,
  mediaHashBlocklist,
  postMedia,
} from './index.ts';
import type { NewContactPointRow } from './index.ts';
import { revertBundle } from './bundle/load.ts';
import { clearStaging } from './bundle/stage.ts';
import { runMigrations } from './migrator.ts';
import {
  fixtureVersion,
  getTestDb,
  insertClientError,
  insertDataBundle,
  insertDeclaration,
  insertElection,
  insertFeedEvent,
  insertFeedFeature,
  insertFeedHide,
  insertFeedSeen,
  insertFeedSnapshot,
  insertFieldReport,
  insertFilingTrack,
  insertForm,
  insertIssueFamily,
  insertJurisdiction,
  insertMemberVote,
  insertMoneyPersonCycle,
  insertMoneyWinBenchmark,
  insertNotification,
  insertOffice,
  insertOfficePower,
  insertOfficeScoreSnapshot,
  insertOfficeholder,
  insertPerson,
  insertPositionSummary,
  insertPushTicket,
  insertPushToken,
  insertRecordBody,
  insertRestoreCredential,
  insertResult,
  insertRollCall,
  insertModelVersion,
  insertSuggestion,
  insertTileVersion,
  insertUser,
  insertUserAffinity,
  loadFixture,
  makeFeedEvent,
  monthPartitionName,
  resetDb,
  resetStorage,
  zzBundle,
  zzGeometry,
} from './testing/index.ts';
import { parseStamp } from './testing/names.ts';
import {
  connectHarnessClient,
  databaseUrlFor,
  dropDatabase,
  harnessSettings,
} from './testing/settings.ts';

// The funding and dispute tables, and every index and constraint name their DDL writes after
// `create [unique] index` or `constraint` (checks and unique keys), the staging table's included,
// counted so a missed name fails.
const FEATURE_TABLES: readonly string[] = [
  'entity_groups',
  'donor_entities',
  'donor_entity_names',
  'entity_links',
  'money_scopes',
  'money_filers',
  'money_filings',
  'finance_filer_links',
  'money_receipts',
  'money_person_cycles',
  'money_comparisons',
  'record_reports',
  'record_holds',
  'record_overrides',
  'label_changes',
  'record_notices',
];
const FEATURE_CONSTRAINTS: readonly string[] = [
  'entity_groups_source_key_key',
  'entity_groups_source_key_check',
  'donor_entities_source_key_key',
  'donor_entities_fec_committee_id_key',
  'donor_entities_entity_type_check',
  'donor_entities_scope_check',
  'donor_entities_key_form_check',
  'donor_entities_fec_committee_id_check',
  'donor_entities_fec_fields_check',
  'donor_entities_fec_committee_type_check',
  'donor_entities_fec_designation_check',
  'donor_entities_fec_org_type_check',
  'donor_entities_connected_org_check',
  'donor_entities_connected_org_source_check',
  'donor_entities_connected_org_relationship_check',
  'donor_entities_conduit_check',
  'donor_entities_platform_check',
  'donor_entities_platform_not_conduit_lobby_check',
  'donor_entities_major_check',
  'donor_entities_major_kind_check',
  'donor_entities_major_cycle_check',
  'donor_entities_display_name_check',
  'donor_entities_lda_check',
  'donor_entity_names_source_check',
  'entity_links_source_key_key',
  'entity_links_link_type_check',
  'entity_links_to_check',
  'entity_links_not_self_check',
  'entity_links_to_committee_id_check',
  'entity_links_cycle_check',
  'entity_links_share_bp_check',
  'entity_links_amount_cents_check',
  'entity_links_shape_check',
  'entity_links_saved_copy_sha256_check',
  'entity_links_quote_url_check',
  'entity_links_source_url_check',
  'money_scopes_source_key_key',
  'money_scopes_scope_key',
  'money_scopes_scope_check',
  'money_scopes_key_check',
  'money_scopes_window_rule_check',
  'money_scopes_federal_check',
  'money_scopes_state_fields_check',
  'money_scopes_state_site_url_check',
  'money_scopes_state_topics_check',
  'money_scopes_cycles_check',
  'money_filers_source_key_key',
  'money_filers_entity_cycle_key',
  'money_filers_cycle_check',
  'money_filers_line23_status_check',
  'money_filers_spend_status_check',
  'money_filers_itemised_from_check',
  'money_filers_status_source_check',
  'money_filers_receipts_mix_check',
  'money_filers_tolerance_bp_check',
  'money_filers_notice_check',
  'money_filers_amounts_check',
  'money_filings_file_number_check',
  'money_filings_filer_committee_id_check',
  'money_filings_form_check',
  'money_filings_report_code_check',
  'money_filings_report_name_check',
  'money_filings_coverage_check',
  'money_filings_amends_check',
  'finance_filer_links_source_key_key',
  'finance_filer_links_scope_check',
  'finance_filer_links_cycle_check',
  'finance_filer_links_filer_kind_check',
  'finance_filer_links_shape_check',
  'finance_filer_links_fec_candidate_id_check',
  'finance_filer_links_fec_committee_id_check',
  'finance_filer_links_state_filer_id_check',
  'finance_filer_links_designation_check',
  'finance_filer_links_no_party_check',
  'finance_filer_links_link_kind_check',
  'finance_filer_links_campaign_group_check',
  'finance_filer_links_method_check',
  'finance_filer_links_name_match_check',
  'finance_filer_links_reviewed_check',
  'money_receipts_source_key_key',
  'money_receipts_row_key',
  'money_receipts_scope_check',
  'money_receipts_cycle_check',
  'money_receipts_channel_check',
  'money_receipts_election_check',
  'money_receipts_position_check',
  'money_receipts_channel_shape_check',
  'money_receipts_committee_id_check',
  'money_receipts_recipient_committee_id_check',
  'money_receipts_candidate_id_check',
  'money_receipts_recipient_kind_check',
  'money_receipts_jfc_transfer_check',
  'money_receipts_via_check',
  'money_receipts_count_kind_check',
  'money_receipts_count_check',
  'money_receipts_small_group_check',
  'money_receipts_individuals_count_check',
  'money_receipts_net_check',
  'money_receipts_parts_check',
  'money_receipts_refund_source_check',
  'money_receipts_built_from_check',
  'money_receipts_source_rules_check',
  'money_receipts_notice_check',
  'money_receipts_max_single_check',
  'money_receipts_election_year_check',
  'money_receipts_matched_by_name_check',
  'money_receipts_filer_status_check',
  'money_receipts_source_url_check',
  'money_person_cycles_source_key_key',
  'money_person_cycles_person_key',
  'money_person_cycles_scope_check',
  'money_person_cycles_cycle_check',
  'money_person_cycles_role_check',
  'money_person_cycles_seat_check',
  'money_person_cycles_window_check',
  'money_person_cycles_coverage_check',
  'money_person_cycles_form3l_check',
  'money_person_cycles_elections_check',
  'money_person_cycles_candidate_ids_check',
  'money_comparisons_source_key_key',
  'money_comparisons_row_key',
  'money_comparisons_cycle_check',
  'money_comparisons_channel_check',
  'money_comparisons_campaign_group_check',
  'money_comparisons_shape_check',
  'money_comparisons_median_check',
  'money_comparisons_spender_check',
  'record_reports_channel_check',
  'record_reports_target_type_check',
  'record_reports_target_check',
  'record_reports_target_parts_check',
  'record_reports_reason_check',
  'record_reports_status_check',
  'record_reports_decided_check',
  'record_reports_resolution_check',
  'record_reports_source_check_check',
  'record_reports_check_shape_check',
  'record_reports_source_url_check',
  'record_reports_source_host_check',
  'record_holds_target_type_check',
  'record_holds_target_check',
  'record_holds_target_parts_check',
  'record_holds_placed_by_check',
  'record_holds_status_check',
  'record_holds_released_check',
  'record_holds_release_reason_check',
  'record_overrides_target_type_check',
  'record_overrides_target_check',
  'record_overrides_action_check',
  'record_overrides_source_url_check',
  'record_overrides_status_check',
  'record_overrides_retired_check',
  'record_overrides_bundle_check',
  'label_changes_source_key_key',
  'label_changes_bundle_kind_check',
  'label_changes_subject_type_check',
  'label_changes_kind_subject_check',
  'label_changes_values_check',
  'label_changes_reason_check',
  'record_notices_kind_check',
  'record_notices_addressee_check',
  'record_notices_shape_check',
  'record_notices_delivery_check',
  'record_notices_sent_check',
  'record_notices_failure_check',
  'record_notices_contact_ref_check',
  'record_notices_one_key',
  'money_records_rows_kind_check',
];
const FEATURE_INDEXES: readonly string[] = [
  'donor_entities_group',
  'donor_entities_major',
  'donor_entities_platform',
  'donor_entities_scope',
  'donor_entity_names_spelling',
  'entity_links_from',
  'entity_links_to',
  'money_filers_status',
  'money_filers_spend_status',
  'money_filings_filer',
  'finance_filer_links_person',
  'finance_filer_links_committee',
  'finance_filer_links_candidate',
  'finance_filer_links_state_filer',
  'money_receipts_recipient',
  'money_receipts_candidate',
  'money_receipts_state_filer',
  'money_receipts_entity',
  'money_person_cycles_election',
  'record_reports_queue',
  'record_reports_target',
  'record_reports_measure',
  'record_reports_reporter',
  'record_reports_decided',
  'record_reports_unexported',
  'record_holds_one_target',
  'record_holds_one_measure',
  'record_holds_active_person',
  'record_holds_active_measure',
  'record_holds_active_entity',
  'record_holds_guard',
  'record_holds_released',
  'record_overrides_one_target',
  'record_overrides_active_person',
  'record_overrides_active_measure',
  'record_overrides_retired',
  'label_changes_recent',
  'label_changes_measure',
  'label_changes_entity',
  'record_notices_run',
  'record_notices_recent',
  'money_records_rows_key',
];
const FEATURE_CONSTRAINT_COUNT = 168;
const FEATURE_INDEX_COUNT = 42;

// The record and topic tables, and every index and constraint name their DDL writes after
// `create [unique] index` or `constraint`, counted so a missed name fails. The deferrable
// foreign key `person_quotes_replaced_by_fkey` is checked on its own.
const RECORD_TABLES: readonly string[] = [
  'record_bodies',
  'issue_families',
  'measures',
  'measure_versions',
  'measure_labels',
  'measure_sponsors',
  'roll_calls',
  'member_votes',
  'position_claims',
  'entity_topic_links',
  'issue_money_lists',
  'person_quotes',
  'person_replies',
  'record_scope_rules',
  'record_body_members',
  'position_claim_evidence',
];
const RECORD_INDEXES: readonly string[] = [
  'record_bodies_scope',
  'measures_body',
  'measure_labels_measure',
  'measure_labels_version',
  'measure_labels_family',
  'measure_sponsors_person',
  'roll_calls_measure',
  'roll_calls_body',
  'member_votes_person',
  'position_claims_person',
  'entity_topic_links_issue',
  'person_quotes_one_current',
  'person_quotes_person',
  'person_quotes_roll_call',
  'person_replies_author',
  'record_body_members_person',
  'position_claim_evidence_roll_call',
  'position_claim_evidence_label',
  'position_claim_evidence_money',
  'position_claim_evidence_quote',
];
const RECORD_CONSTRAINTS: readonly string[] = [
  'record_bodies_source_key_key',
  'record_bodies_official_hosts_check',
  'record_bodies_source_key_check',
  'record_bodies_tier_check',
  'record_bodies_scope_check',
  'record_bodies_state_check',
  'record_bodies_office_type_ids_check',
  'record_bodies_coverage_check',
  'record_bodies_stage_check',
  'record_bodies_audit_status_check',
  'record_bodies_stage_coverage_check',
  'record_bodies_directed_check',
  'record_bodies_local_check',
  'record_bodies_dates_check',
  'record_bodies_minutes_url_check',
  'record_bodies_source_url_check',
  'record_bodies_legistar_client_check',
  'issue_families_source_key_key',
  'issue_families_source_key_check',
  'issue_families_country_check',
  'issue_families_version_check',
  'issue_families_sort_key',
  'measures_source_key_key',
  'measures_slug_key',
  'measures_source_key_check',
  'measures_slug_check',
  'measures_scope_check',
  'measures_measure_type_check',
  'measures_source_url_check',
  'measure_versions_source_key_key',
  'measure_versions_measure_code_key',
  'measure_versions_version_code_check',
  'measure_versions_text_basis_check',
  'measure_versions_text_check',
  'measure_versions_text_sha256_check',
  'measure_versions_source_url_check',
  'measure_labels_source_key_key',
  'measure_labels_version_issue_family_key',
  'measure_labels_country_check',
  'measure_labels_yes_means_check',
  'measure_labels_clean_check',
  'measure_labels_quote_source_check',
  'measure_labels_method_check',
  'measure_labels_status_check',
  'measure_labels_method_shape_check',
  'measure_labels_mixed_check',
  'measure_labels_audited_check',
  'measure_labels_rubric_version_check',
  'measure_sponsors_role_check',
  'roll_calls_source_key_key',
  'roll_calls_source_key_check',
  'roll_calls_kind_check',
  'roll_calls_yes_relation_check',
  'roll_calls_kind_relation_check',
  'roll_calls_fast_track_check',
  'roll_calls_contest_check',
  'roll_calls_counts_check',
  'roll_calls_contest_rule_check',
  'roll_calls_not_counted_reason_check',
  'roll_calls_reason_rule_check',
  'roll_calls_source_url_check',
  'member_votes_option_check',
  'position_claims_source_key_key',
  'position_claims_person_body_family_kind_key',
  'position_claims_kind_check',
  'position_claims_counts_check',
  'position_claims_m_check',
  'position_claims_k_check',
  'position_claims_evidence_floor_check',
  'position_claims_category_check',
  'position_claims_category_rule_check',
  'position_claims_sponsorship_check',
  'position_claims_window_check',
  'position_claims_rule_version_check',
  'position_claims_rubric_version_check',
  'entity_topic_links_source_key_key',
  'entity_topic_links_entity_issue_key',
  'entity_topic_links_basis_check',
  'entity_topic_links_status_check',
  'entity_topic_links_method_check',
  'entity_topic_links_listed_check',
  'entity_topic_links_basis_shape_check',
  'entity_topic_links_connected_org_source_check',
  'entity_topic_links_quote_url_check',
  'entity_topic_links_saved_copy_sha256_check',
  'issue_money_lists_source_key_key',
  'issue_money_lists_issue_key',
  'issue_money_lists_key_check',
  'issue_money_lists_counts_check',
  'issue_money_lists_scan_terms_check',
  'issue_money_lists_rubric_version_check',
  'person_quotes_source_key_key',
  'person_quotes_source_kind_check',
  'person_quotes_replaced_check',
  'person_quotes_source_url_check',
  'person_replies_person_issue_key',
  'record_scope_rules_scope_check',
  'record_scope_rules_lists_check',
  'record_scope_rules_directions_check',
  'record_scope_rules_order_check',
  'record_body_members_source_key_key',
  'record_body_members_body_person_key',
  'record_body_members_days_check',
  'record_body_members_current_check',
  'record_body_members_counts_check',
  'record_body_members_complete_check',
  'position_claim_evidence_member_vote_fkey',
  'position_claim_evidence_type_check',
  'position_claim_evidence_shape_check',
  'position_claim_evidence_vote_check',
  'position_claim_evidence_yes_means_check',
  'position_claim_evidence_counted_check',
  'position_claim_evidence_absence_check',
];
const RECORD_CONSTRAINT_COUNT = 113;
const RECORD_INDEX_COUNT = 20;

// The 57 scopes of the record scope rules: Congress and the 56 state-level codes.
const RECORD_SCOPES: readonly string[] = [
  'US',
  ...['AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'FL', 'GA', 'HI', 'ID', 'IL', 'IN', 'IA'],
  ...['KS', 'KY', 'LA', 'ME', 'MD', 'MA', 'MI', 'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH', 'NJ'],
  ...['NM', 'NY', 'NC', 'ND', 'OH', 'OK', 'OR', 'PA', 'RI', 'SC', 'SD', 'TN', 'TX', 'UT', 'VT'],
  ...['VA', 'WA', 'WV', 'WI', 'WY', 'DC', 'PR', 'GU', 'VI', 'AS', 'MP'],
];

// TEST-migrations: every named object the migrations build. A migration that adds a table adds
// its objects here.
const EXPECTED_OBJECTS = {
  extensions: ['citext', 'pg_trgm', 'postgis', 'unaccent'],
  tables: [
    'client_errors',
    'worker_heartbeats',
    'restore_mark',
    'issues',
    'users',
    'auth_identities',
    'email_codes',
    'sessions',
    'closed_sessions',
    'restore_credentials',
    'passkeys',
    'waiting_ways_in',
    'auth_challenges',
    'user_consents',
    'reserved_handles',
    'user_issues',
    'uploads',
    'early_media',
    'rate_limits',
    'usage_counters',
    'state_rules',
    'app_flags',
    'removal_requests',
    'suppressions',
    'app_events',
    'data_exports',
    'data_export_attempts',
    'powers',
    'issue_powers',
    'office_types',
    'jurisdictions',
    'districts',
    'district_parts',
    'district_fallbacks',
    'district_display',
    'zip_centroids',
    'zip_districts',
    'offices',
    'office_powers',
    'office_power_tops',
    'office_opening_order',
    'offices_to_score',
    'office_level_order',
    'office_bucket_order',
    'office_next_votes',
    'search_words',
    'office_issues',
    'elections',
    'filing_tracks',
    'results',
    'people',
    'person_aliases',
    'given_name_aliases',
    'officeholders',
    'candidacies',
    'candidacy_filings',
    'unmatched_filings',
    'data_bundles',
    'bundle_changes',
    'user_districts',
    'follows',
    'bookmarks',
    'field_reports',
    'admin_actions',
    'search_synonyms',
    'search_log',
    'office_score_snapshots',
    'tile_versions',
    'tile_mask_unions',
    'declarations',
    'forms',
    'notifications',
    'push_tokens',
    'push_tickets',
    'posts',
    'post_media',
    'post_tags',
    'likes',
    'comments',
    'blocks',
    'reports',
    'moderation_flags',
    'legal_holds',
    'media_hash_blocklist',
    'copyright_strikes',
    'banned_identities',
    'ai_spend',
    'feed_snapshots',
    'feed_events',
    'feed_features',
    'feed_hides',
    'feed_seen',
    'user_affinities',
    'suggestions',
    'model_versions',
    'claims',
    'help_offers',
    'person_merges',
    'survey_counts',
    'conversations',
    'conversation_members',
    'messages',
    'room_invitations',
    'room_join_intents',
    'room_members',
    'room_sanctions',
    'room_seats',
    'rooms',
    'chat_attachments',
    'room_messages',
    'room_backfills',
    'chat_cursors',
    'chat_device_lists',
    'chat_device_proofs',
    'chat_devices',
    'chat_envelopes',
    'chat_identities',
    'chat_invitations',
    'chat_key_claims',
    'chat_key_packages',
    'chat_log_names',
    'chat_log_seen',
    'chat_pairings',
    'chat_people',
    'chat_queues',
    'chat_sealed_files',
    'chat_tree_pieces',
    'chat_welcomes',
    'activity_reads',
    ...FEATURE_TABLES,
  ],
  indexes: [
    'client_errors_created',
    'client_errors_pkey',
    'worker_heartbeats_pkey',
    'restore_mark_pkey',
    'issues_pkey',
    'issues_sort_key',
    'users_pkey',
    'users_handle_key',
    'users_email_key',
    'users_calendar_token_hash_key',
    'users_handle_trgm',
    'users_name_trgm',
    'users_not_active',
    'users_bio_held',
    'users_age_unset',
    'auth_identities_pkey',
    'auth_identities_user',
    'auth_identities_untold',
    'email_codes_pkey',
    'email_codes_pending_token_hash_key',
    'email_codes_email',
    'sessions_pkey',
    'sessions_token_hash_key',
    'sessions_user',
    'sessions_expires',
    'sessions_passkey',
    'passkeys_pkey',
    'passkeys_user',
    'passkeys_removed',
    'passkeys_untold',
    'waiting_ways_in_pkey',
    'waiting_ways_in_credential_id_key',
    'waiting_ways_in_session',
    'waiting_ways_in_email',
    'waiting_ways_in_starts',
    'closed_sessions_pkey',
    'closed_sessions_expires',
    'restore_credentials_pkey',
    'restore_credentials_session_id_key',
    'auth_challenges_pkey',
    'auth_challenges_secret_hash_key',
    'auth_challenges_expires',
    'auth_challenges_session',
    'user_consents_pkey',
    'user_consents_user',
    'reserved_handles_pkey',
    'reserved_handles_until',
    'user_issues_pkey',
    'uploads_pkey',
    'uploads_key_key',
    'uploads_user',
    'uploads_unconsumed',
    'early_media_pkey',
    'early_media_media_id_key',
    'rate_limits_pkey',
    'rate_limits_window',
    'usage_counters_pkey',
    'state_rules_pkey',
    'app_events_pkey',
    'app_events_user',
    'app_events_name',
    'data_exports_pkey',
    'data_exports_user',
    'data_exports_ready',
    'data_export_attempts_pkey',
    'powers_pkey',
    'powers_search',
    'issue_powers_pkey',
    'issue_powers_power',
    'office_types_pkey',
    'jurisdictions_pkey',
    'districts_pkey',
    'district_parts_pkey',
    'district_fallbacks_pkey',
    'district_display_pkey',
    'zip_centroids_pkey',
    'zip_districts_pkey',
    'zip_districts_district',
    'offices_pkey',
    'office_powers_pkey',
    'office_power_tops_pkey',
    'office_opening_order_pkey',
    'offices_to_score_pkey',
    'office_level_order_pkey',
    'office_bucket_order_pkey',
    'office_next_votes_pkey',
    'search_words_pkey',
    'office_issues_pkey',
    'elections_pkey',
    'filing_tracks_pkey',
    'results_pkey',
    'people_pkey',
    'person_aliases_pkey',
    'given_name_aliases_pkey',
    'officeholders_pkey',
    'candidacies_pkey',
    'candidacy_filings_pkey',
    'unmatched_filings_pkey',
    'data_bundles_pkey',
    'bundle_changes_pkey',
    'jurisdictions_source_key_key',
    'jurisdictions_census_id_key',
    'districts_source_key_key',
    'districts_tile_id_key',
    'offices_source_key_key',
    'offices_slug_key',
    'offices_tile_id_key',
    'elections_source_key_key',
    'elections_contest_key',
    'filing_tracks_source_key_key',
    'filing_tracks_track_key',
    'results_source_key_key',
    'results_contest_key',
    'people_source_key_key',
    'people_slug_key',
    'officeholders_source_key_key',
    'candidacies_filing_key_key',
    'candidacies_person_election_key',
    'unmatched_filings_filing_key_key',
    'data_bundles_version_key',
    'jurisdictions_state',
    'jurisdictions_parent',
    'jurisdictions_name_trgm',
    'jurisdictions_name_near',
    'jurisdictions_name_by_id',
    'jurisdictions_lower_name',
    'districts_geom',
    'districts_label_point',
    'districts_jurisdiction',
    'districts_level',
    'district_parts_geom',
    'district_parts_district',
    'district_fallbacks_via',
    'district_display_band0',
    'district_display_band1',
    'district_display_band2',
    'district_display_band3',
    'offices_search',
    'offices_title_near',
    'offices_district',
    'offices_jurisdiction',
    'offices_office_type',
    'offices_state_rank',
    'offices_state_spt',
    'offices_state_ease',
    'offices_state_pay',
    'offices_state_deadline',
    'office_powers_power',
    'office_power_tops_office',
    'office_opening_order_office',
    'office_level_order_office',
    'office_bucket_order_office',
    'office_next_votes_day',
    'search_words_near',
    'office_issues_issue',
    'office_issues_list',
    'elections_deadline',
    'elections_date',
    'elections_opens',
    'elections_votes',
    'filing_tracks_closes',
    'results_date',
    'results_election',
    'people_name_trgm',
    'people_name_key_trgm',
    'people_last_name',
    'people_one_owner',
    'people_photo_key',
    'people_pending_links',
    'person_aliases_trgm',
    'given_name_aliases_alias',
    'officeholders_office',
    'officeholders_person',
    'candidacies_election',
    'candidacies_created',
    'candidacy_filings_candidacy',
    'candidacy_filings_source',
    'unmatched_filings_open',
    'data_bundles_loaded',
    'bundle_changes_bundle',
    'user_districts_pkey',
    'user_districts_district',
    'follows_pkey',
    'follows_target',
    'follows_follower',
    'bookmarks_pkey',
    'bookmarks_user',
    'bookmarks_office',
    'field_reports_pkey',
    'field_reports_queue',
    'field_reports_office',
    'field_reports_user',
    'field_reports_decided',
    'admin_actions_pkey',
    'admin_actions_admin',
    'admin_actions_target',
    'search_synonyms_pkey',
    'search_log_pkey',
    'search_log_created',
    'office_score_snapshots_pkey',
    'tile_versions_pkey',
    'tile_versions_version_key',
    'tile_versions_one_current',
    'tile_mask_unions_pkey',
    'declarations_pkey',
    'declarations_one_open',
    'declarations_user',
    'declarations_office_public',
    'declarations_office',
    'declarations_election',
    'declarations_candidacy',
    'forms_pkey',
    'forms_source_key_key',
    'forms_lookup',
    'forms_jurisdiction',
    'forms_object_key',
    'push_tokens_pkey',
    'push_tokens_user',
    'push_tokens_session',
    'push_tokens_last_seen',
    'notifications_pkey',
    'notifications_user',
    'notifications_unread',
    'notifications_one_dedupe',
    'notifications_actor',
    'push_tickets_pkey',
    'push_tickets_ticket_id_key',
    'push_tickets_token',
    'push_tickets_notification',
    'removal_requests_queue',
    'posts_one_repost',
    'posts_one_share',
    'posts_one_shared_thing',
    'posts_author',
    'posts_repost_of',
    'posts_shared_office',
    'posts_processing',
    'posts_removed',
    'post_media_upload',
    'post_tags_target',
    'likes_post',
    'likes_user',
    'comments_post',
    'comments_parent',
    'comments_author',
    'comments_pending',
    'blocks_blocked',
    'reports_target',
    'reports_queue',
    'reports_decided',
    'moderation_flags_target',
    'moderation_flags_open',
    'moderation_flags_resolved',
    'legal_holds_user',
    'legal_holds_target',
    'legal_holds_expires',
    'media_hash_blocklist_one_sha256',
    'media_hash_blocklist_dhash',
    'copyright_strikes_user',
    'ai_spend_month',
    'feed_snapshots_pkey',
    'feed_snapshots_user',
    'feed_events_pkey',
    'feed_events_user',
    'feed_features_pkey',
    'feed_features_user',
    'feed_hides_pkey',
    'feed_seen_pkey',
    'feed_seen_shown',
    'user_affinities_pkey',
    'suggestions_pkey',
    'suggestions_user_score',
    'suggestions_target',
    'model_versions_pkey',
    'model_versions_name_version_key',
    'model_versions_one_active',
    'claims_one_pending',
    'claims_one_approved_user',
    'claims_one_approved_person',
    'claims_queue',
    'claims_person',
    'claims_user',
    'help_offers_candidate',
    'help_offers_user',
    'person_merges_from',
    'person_merges_to',
    'conversations_user_a',
    'conversations_user_b',
    'conversations_requested_by',
    'conversation_members_user',
    'messages_thread',
    'messages_purge',
    'messages_sender',
    'messages_upload',
    'messages_media_unsettled',
    'messages_shared_user',
    'room_invitations_pending',
    'room_invitations_invitee',
    'room_invitations_invitee_all',
    'room_invitations_inviter',
    'room_invitations_room',
    'room_invitations_expires',
    'room_join_intents_next',
    'room_members_user',
    'room_members_room',
    'room_members_ended',
    'room_members_owner',
    'room_sanctions_one',
    'room_sanctions_user',
    'room_sanctions_lifted',
    'rooms_subject',
    'chat_attachments_unsettled',
    'room_messages_send',
    'room_messages_position',
    'room_messages_revision',
    'room_messages_sender',
    'room_messages_held',
    'room_messages_purge',
    'room_messages_reply',
    'room_backfills_one',
    'chat_cursors_device',
    'chat_cursors_out',
    'chat_cursors_rejoin',
    'chat_people_account',
    'chat_device_proofs_account',
    'chat_device_proofs_expires',
    'chat_devices_account',
    'chat_devices_account_all',
    'chat_devices_session',
    'chat_envelopes_message',
    'chat_identities_current',
    'chat_invitations_tree',
    'chat_invitations_age',
    'chat_key_claims_age',
    'chat_key_packages_next',
    'chat_key_packages_last',
    'chat_key_packages_expires',
    'chat_log_names_wanted',
    'chat_log_names_refused',
    'chat_pairings_account',
    'chat_pairings_session',
    'chat_pairings_expires',
    'chat_queues_conversation',
    'chat_queues_room',
    'chat_queues_account',
    'chat_queues_unswept',
    'chat_queues_age',
    'chat_sealed_files_message',
    'chat_sealed_files_queue',
    'chat_sealed_files_account',
    'chat_sealed_files_age',
    'chat_sealed_files_gone',
    'chat_tree_pieces_age',
    'chat_welcomes_device',
  ],
  constraints: [
    'client_errors_platform_check',
    'issues_id_check',
    'users_handle_check',
    'users_link_check',
    'users_bio_ai_screen_status_check',
    'users_email_status_check',
    'users_role_check',
    'users_status_check',
    'users_suspended_reason_check',
    'users_suspended_at_check',
    'users_age_method_check',
    'users_age_result_check',
    'users_age_source_tier_check',
    'users_age_record_check',
    'users_onboarding_step_check',
    'users_dm_policy_check',
    'users_tag_policy_check',
    'users_locale_check',
    'users_location_precision_check',
    'auth_identities_provider_check',
    'sessions_platform_check',
    'sessions_confirms_check',
    'waiting_ways_in_kind_check',
    'closed_sessions_reason_check',
    'auth_challenges_kind_check',
    'auth_challenges_platform_check',
    'auth_challenges_session_id_check',
    'user_consents_kind_check',
    'user_consents_platform_check',
    'user_districts_share_rank_check',
    'user_districts_certain_outline_check',
    'reserved_handles_reason_check',
    'uploads_kind_check',
    'uploads_purpose_check',
    'uploads_platform_check',
    'uploads_content_type_check',
    'uploads_sha256_check',
    'early_media_status_check',
    'early_media_clean_check',
    'state_rules_state_check',
    'state_rules_signup_check',
    'state_rules_age_method_check',
    'app_flags_key_check',
    'removal_requests_kind_check',
    'removal_requests_status_check',
    'removal_requests_requester_check',
    'removal_requests_target_type_check',
    'suppressions_target_table_check',
    'suppressions_reason_check',
    'app_events_platform_check',
    'data_exports_status_check',
    'powers_id_check',
    'office_types_id_check',
    'office_types_level_check',
    'office_types_electorate_check',
    'jurisdictions_kind_check',
    'jurisdictions_state_check',
    'jurisdictions_website_check',
    'jurisdictions_budget_basis_check',
    'jurisdictions_county_gov_site_check',
    'districts_level_check',
    'districts_geometry_quality_check',
    'districts_lean_check',
    'districts_lean_basis_check',
    'districts_outline_svg_check',
    'districts_outline_bbox_check',
    'district_parts_level_check',
    'district_fallbacks_distinct_check',
    'district_display_zoom_band_check',
    'district_display_level_check',
    'zip_centroids_zip_check',
    'zip_centroids_state_check',
    'zip_districts_zip_check',
    'zip_districts_share_check',
    'zip_districts_outline_check',
    'offices_slug_check',
    'offices_state_check',
    'offices_seats_check',
    'offices_seats_up_next_check',
    'offices_vacant_seats_up_next_check',
    'offices_party_selection_check',
    'offices_pay_kind_check',
    'offices_pay_period_check',
    'offices_benefits_check',
    'offices_meeting_times_check',
    'offices_fits_day_job_check',
    'offices_ease_check',
    'offices_ease_confidence_check',
    'offices_decided_in_check',
    'offices_completeness_check',
    'office_powers_relevance_check',
    'office_powers_confidence_check',
    'office_powers_source_url_check',
    'office_power_tops_scope_check',
    'office_opening_order_place_check',
    'office_level_order_place_check',
    'office_level_order_level_check',
    'office_bucket_order_place_check',
    'office_bucket_order_bucket_check',
    'office_issues_relevance_check',
    'elections_kind_check',
    'elections_party_check',
    'elections_deadline_basis_check',
    'elections_turnout_class_check',
    'elections_filing_window_check',
    'elections_filing_deadline_check',
    'filing_tracks_track_check',
    'filing_tracks_basis_check',
    'filing_tracks_confidence_check',
    'filing_tracks_window_check',
    'filing_tracks_source_url_check',
    'results_kind_check',
    'results_turnout_class_check',
    'results_party_check',
    'results_source_url_check',
    'people_slug_check',
    'people_party_check',
    'people_website_check',
    'people_donate_url_check',
    'people_volunteer_url_check',
    'people_photo_source_url_check',
    'given_name_aliases_source_check',
    'officeholders_cash_source_url_check',
    'candidacies_status_check',
    'candidacies_party_check',
    'candidacies_match_confidence_check',
    'candidacies_source_url_check',
    'candidacy_filings_status_check',
    'candidacy_filings_source_url_check',
    'unmatched_filings_kind_check',
    'unmatched_filings_resolution_check',
    'data_bundles_kind_check',
    'data_bundles_status_check',
    'bundle_changes_op_check',
    'follows_target_type_check',
    'follows_not_self_check',
    'field_reports_status_check',
    'field_reports_source_url_check',
    'tile_versions_version_check',
    'tile_versions_status_check',
    'tile_mask_unions_band_check',
    'declarations_ballot_line_check',
    'forms_state_check',
    'forms_kind_check',
    'forms_status_check',
    'forms_ballot_line_check',
    'forms_source_url_check',
    'forms_sha256_check',
    'forms_field_map_check',
    'push_tokens_platform_check',
    'notifications_type_check',
    'posts_kind_check',
    'posts_status_check',
    'posts_ai_screen_status_check',
    'posts_repost_target_check',
    'posts_share_type_check',
    'posts_share_key_check',
    'posts_share_digest_check',
    'posts_share_target_check',
    'posts_counts_check',
    'posts_ranked_counts_check',
    'post_media_kind_check',
    'post_media_position_check',
    'post_media_slide_check',
    'post_tags_target_type_check',
    'comments_status_check',
    'comments_ai_screen_status_check',
    'blocks_not_self_check',
    'reports_target_type_check',
    'reports_reason_check',
    'reports_status_check',
    'moderation_flags_target_type_check',
    'moderation_flags_field_check',
    'moderation_flags_source_check',
    'moderation_flags_verdict_check',
    'moderation_flags_resolution_check',
    'legal_holds_reason_check',
    'legal_holds_status_check',
    'legal_holds_target_type_check',
    'media_hash_blocklist_hash_check',
    'media_hash_blocklist_sha256_check',
    'media_hash_blocklist_reason_check',
    'banned_identities_kind_check',
    'banned_identities_reason_check',
    'ai_spend_kind_check',
    'ai_spend_target_type_check',
    'ai_spend_no_user_id_check',
    'feed_snapshots_arm_check',
    'feed_events_event_check',
    'feed_events_arm_check',
    'feed_events_platform_check',
    'feed_features_arm_check',
    'user_affinities_kind_check',
    'user_affinities_weight_check',
    'suggestions_target_type_check',
    'suggestions_reason_check',
    'model_versions_status_check',
    'claims_status_check',
    'help_offers_not_self_check',
    'person_merges_kind_check',
    'person_merges_distinct_check',
    'survey_counts_question_check',
    'survey_counts_answer_check',
    'conversations_pair_order_check',
    'conversations_status_check',
    'conversations_requested_by_check',
    'messages_shared_type_check',
    'messages_shared_pair_check',
    'messages_status_check',
    'room_invitations_pair_check',
    'room_invitations_status_check',
    'room_invitations_name_check',
    'room_join_intents_kind_check',
    'room_join_intents_source_check',
    'room_members_role_check',
    'room_members_status_check',
    'room_members_entry_check',
    'room_members_epoch_check',
    'room_members_ended_check',
    'room_sanctions_kind_check',
    'room_sanctions_reason_check',
    'room_seats_count_check',
    'rooms_kind_check',
    'rooms_subject_kind_check',
    'rooms_shape_check',
    'rooms_name_check',
    'rooms_reset_check',
    'rooms_state_check',
    'rooms_slow_check',
    'rooms_numbers_check',
    'chat_attachments_target_check',
    'chat_attachments_kind_check',
    'chat_attachments_state_check',
    'chat_attachments_name_check',
    'chat_attachments_size_check',
    'chat_attachments_sha256_check',
    'room_messages_body_check',
    'room_messages_shared_type_check',
    'room_messages_shared_pair_check',
    'room_messages_status_check',
    'room_messages_position_check',
    'room_messages_removed_check',
    'room_messages_sent_check',
    'room_backfills_mode_check',
    'room_backfills_status_check',
    'chat_cursors_status_check',
    'chat_people_cleared_check',
    'chat_device_lists_number_check',
    'chat_device_proofs_size_check',
    'chat_devices_class_check',
    'chat_devices_status_check',
    'chat_devices_removed_check',
    'chat_devices_session_check',
    'chat_envelopes_epoch_check',
    'chat_envelopes_kind_check',
    'chat_envelopes_text_check',
    'chat_envelopes_bytes_check',
    'chat_identities_state_check',
    'chat_identities_number_check',
    'chat_invitations_tree_check',
    'chat_log_names_kind_check',
    'chat_log_names_wanted_check',
    'chat_log_names_refused_check',
    'chat_log_seen_id_check',
    'chat_log_seen_root_check',
    'chat_key_packages_claimed_check',
    'chat_pairings_used_check',
    'chat_queues_kind_check',
    'chat_queues_due_check',
    'chat_queues_of_check',
    'chat_queues_epoch_check',
    'chat_queues_places_check',
    'chat_sealed_files_state_check',
    'chat_sealed_files_used_check',
    'chat_sealed_files_size_check',
    'chat_tree_pieces_where_check',
    'activity_reads_cursor_check',
  ],
  // Primary keys and unique constraints, under PostgreSQL's names.
  keys: [
    'client_errors_pkey',
    'worker_heartbeats_pkey',
    'restore_mark_pkey',
    'issues_pkey',
    'issues_sort_key',
    'users_pkey',
    'users_handle_key',
    'users_email_key',
    'users_calendar_token_hash_key',
    'auth_identities_pkey',
    'email_codes_pkey',
    'email_codes_pending_token_hash_key',
    'sessions_pkey',
    'sessions_token_hash_key',
    'closed_sessions_pkey',
    'restore_credentials_pkey',
    'restore_credentials_session_id_key',
    'passkeys_pkey',
    'waiting_ways_in_pkey',
    'waiting_ways_in_credential_id_key',
    'auth_challenges_pkey',
    'auth_challenges_secret_hash_key',
    'user_consents_pkey',
    'reserved_handles_pkey',
    'user_issues_pkey',
    'uploads_pkey',
    'uploads_key_key',
    'early_media_pkey',
    'early_media_media_id_key',
    'rate_limits_pkey',
    'usage_counters_pkey',
    'state_rules_pkey',
    'app_events_pkey',
    'data_exports_pkey',
    'data_export_attempts_pkey',
    'powers_pkey',
    'issue_powers_pkey',
    'office_types_pkey',
    'jurisdictions_pkey',
    'districts_pkey',
    'district_parts_pkey',
    'district_fallbacks_pkey',
    'district_display_pkey',
    'zip_centroids_pkey',
    'zip_districts_pkey',
    'offices_pkey',
    'office_powers_pkey',
    'office_power_tops_pkey',
    'office_opening_order_pkey',
    'offices_to_score_pkey',
    'office_level_order_pkey',
    'office_bucket_order_pkey',
    'office_next_votes_pkey',
    'search_words_pkey',
    'office_issues_pkey',
    'elections_pkey',
    'filing_tracks_pkey',
    'results_pkey',
    'people_pkey',
    'person_aliases_pkey',
    'given_name_aliases_pkey',
    'officeholders_pkey',
    'candidacies_pkey',
    'candidacy_filings_pkey',
    'unmatched_filings_pkey',
    'data_bundles_pkey',
    'bundle_changes_pkey',
    'jurisdictions_source_key_key',
    'jurisdictions_census_id_key',
    'districts_source_key_key',
    'districts_tile_id_key',
    'offices_source_key_key',
    'offices_slug_key',
    'offices_tile_id_key',
    'elections_source_key_key',
    'elections_contest_key',
    'filing_tracks_source_key_key',
    'filing_tracks_track_key',
    'results_source_key_key',
    'results_contest_key',
    'people_source_key_key',
    'people_slug_key',
    'officeholders_source_key_key',
    'candidacies_filing_key_key',
    'candidacies_person_election_key',
    'unmatched_filings_filing_key_key',
    'data_bundles_version_key',
    'user_districts_pkey',
    'follows_pkey',
    'bookmarks_pkey',
    'field_reports_pkey',
    'admin_actions_pkey',
    'search_synonyms_pkey',
    'search_log_pkey',
    'office_score_snapshots_pkey',
    'tile_versions_pkey',
    'tile_versions_version_key',
    'tile_mask_unions_pkey',
    'declarations_pkey',
    'forms_pkey',
    'forms_source_key_key',
    'push_tokens_pkey',
    'notifications_pkey',
    'push_tickets_pkey',
    'push_tickets_ticket_id_key',
    'entity_groups_pkey',
    'donor_entities_pkey',
    'donor_entity_names_pkey',
    'entity_links_pkey',
    'money_scopes_pkey',
    'money_filers_pkey',
    'money_filings_pkey',
    'finance_filer_links_pkey',
    'money_receipts_pkey',
    'money_person_cycles_pkey',
    'money_comparisons_pkey',
    'app_flags_pkey',
    'removal_requests_pkey',
    'removal_requests_number_key',
    'suppressions_pkey',
    'suppressions_target_key',
    'record_reports_pkey',
    'record_holds_pkey',
    'record_overrides_pkey',
    'label_changes_pkey',
    'record_notices_pkey',
    'money_records_rows_pkey',
    'posts_pkey',
    'post_media_pkey',
    'post_media_position_key',
    'post_tags_pkey',
    'likes_pkey',
    'comments_pkey',
    'blocks_pkey',
    'reports_pkey',
    'reports_reporter_target_key',
    'moderation_flags_pkey',
    'legal_holds_pkey',
    'media_hash_blocklist_pkey',
    'copyright_strikes_pkey',
    'banned_identities_pkey',
    'ai_spend_pkey',
    'feed_snapshots_pkey',
    'feed_events_pkey',
    'feed_features_pkey',
    'feed_hides_pkey',
    'feed_seen_pkey',
    'user_affinities_pkey',
    'suggestions_pkey',
    'model_versions_pkey',
    'model_versions_name_version_key',
    'claims_pkey',
    'help_offers_pkey',
    'person_merges_pkey',
    'survey_counts_pkey',
    'conversations_pkey',
    'conversations_pair_key',
    'conversation_members_pkey',
    'messages_pkey',
    'room_join_intents_pkey',
    'room_members_ref_key',
    'room_members_pkey',
    'chat_attachments_room_message_id_key',
    'chat_attachments_message_id_key',
    'chat_attachments_upload_id_key',
    'room_invitations_pkey',
    'room_sanctions_pkey',
    'room_seats_pkey',
    'rooms_pkey',
    'chat_attachments_pkey',
    'room_messages_pkey',
    'room_backfills_pkey',
    'chat_cursors_pkey',
    'chat_people_pkey',
    'chat_device_lists_pkey',
    'chat_envelopes_pkey',
    'chat_identities_pkey',
    'chat_invitations_pkey',
    'chat_sealed_files_object_key_key',
    'chat_tree_pieces_object_key_key',
    'chat_welcomes_pkey',
    'chat_device_proofs_pkey',
    'chat_devices_pkey',
    'chat_key_claims_pkey',
    'chat_key_packages_pkey',
    'chat_log_names_pkey',
    'chat_log_seen_pkey',
    'chat_pairings_pkey',
    'chat_queues_pkey',
    'chat_sealed_files_pkey',
    'chat_tree_pieces_pkey',
    'activity_reads_pkey',
  ],
  functions: [
    'os_drop_month_partitions',
    'os_ensure_month_partitions',
    'os_unaccent',
    'os_name_key',
    'refuse_readable_message',
    'chat_log_is_there',
    'chat_log_want',
    'chat_log_identity',
    'chat_log_handle',
  ],
} as const;

// Each foreign key with its delete rule: `c` cascade, `n` set null, `a` no action.
const EXPECTED_FOREIGN_KEYS: Readonly<Record<string, 'a' | 'c' | 'n'>> = {
  auth_identities_user_id_fkey: 'c',
  sessions_user_id_fkey: 'c',
  sessions_passkey_credential_id_fkey: 'n',
  passkeys_user_id_fkey: 'c',
  waiting_ways_in_user_id_fkey: 'c',
  waiting_ways_in_session_id_fkey: 'n',
  restore_credentials_session_id_fkey: 'c',
  auth_challenges_user_id_fkey: 'c',
  auth_challenges_session_id_fkey: 'c',
  user_consents_user_id_fkey: 'c',
  user_issues_user_id_fkey: 'c',
  user_issues_issue_id_fkey: 'a',
  uploads_user_id_fkey: 'c',
  early_media_upload_id_fkey: 'c',
  data_exports_user_id_fkey: 'c',
  state_rules_updated_by_fkey: 'n',
  app_flags_updated_by_fkey: 'n',
  removal_requests_decided_by_fkey: 'n',
  suppressions_request_id_fkey: 'n',
  suppressions_created_by_fkey: 'n',
  issue_powers_issue_id_fkey: 'a',
  issue_powers_power_id_fkey: 'a',
  jurisdictions_parent_id_fkey: 'a',
  districts_jurisdiction_id_fkey: 'a',
  district_parts_district_id_fkey: 'c',
  district_fallbacks_district_id_fkey: 'c',
  district_fallbacks_via_district_id_fkey: 'c',
  district_display_district_id_fkey: 'c',
  offices_jurisdiction_id_fkey: 'a',
  offices_district_id_fkey: 'a',
  offices_office_type_id_fkey: 'a',
  offices_next_election_id_fkey: 'n',
  office_powers_office_id_fkey: 'c',
  office_powers_power_id_fkey: 'a',
  office_power_tops_office_id_fkey: 'c',
  office_power_tops_power_id_fkey: 'a',
  office_opening_order_office_id_fkey: 'c',
  office_level_order_office_id_fkey: 'c',
  office_bucket_order_office_id_fkey: 'c',
  office_next_votes_office_id_fkey: 'c',
  office_issues_office_id_fkey: 'c',
  office_issues_issue_id_fkey: 'a',
  elections_office_id_fkey: 'c',
  filing_tracks_election_id_fkey: 'c',
  results_office_id_fkey: 'c',
  results_election_id_fkey: 'n',
  people_claimed_by_fkey: 'n',
  people_merged_into_fkey: 'a',
  person_aliases_person_id_fkey: 'c',
  officeholders_office_id_fkey: 'c',
  officeholders_person_id_fkey: 'a',
  candidacies_person_id_fkey: 'a',
  candidacies_election_id_fkey: 'c',
  candidacy_filings_candidacy_id_fkey: 'c',
  unmatched_filings_office_id_fkey: 'a',
  unmatched_filings_person_id_fkey: 'a',
  unmatched_filings_decided_by_fkey: 'n',
  bundle_changes_bundle_id_fkey: 'c',
  user_districts_user_id_fkey: 'c',
  user_districts_district_id_fkey: 'c',
  zip_districts_district_id_fkey: 'c',
  follows_follower_id_fkey: 'c',
  bookmarks_user_id_fkey: 'c',
  bookmarks_office_id_fkey: 'c',
  field_reports_user_id_fkey: 'n',
  field_reports_office_id_fkey: 'c',
  field_reports_decided_by_fkey: 'n',
  office_score_snapshots_office_id_fkey: 'c',
  office_score_snapshots_election_id_fkey: 'c',
  tile_versions_bundle_id_fkey: 'n',
  tile_mask_unions_version_fkey: 'c',
  declarations_user_id_fkey: 'c',
  declarations_office_id_fkey: 'a',
  declarations_election_id_fkey: 'a',
  declarations_candidacy_id_fkey: 'a',
  forms_office_type_id_fkey: 'a',
  forms_jurisdiction_id_fkey: 'a',
  push_tokens_user_id_fkey: 'c',
  push_tokens_session_id_fkey: 'c',
  notifications_user_id_fkey: 'c',
  notifications_actor_id_fkey: 'c',
  push_tickets_token_fkey: 'c',
  push_tickets_notification_id_fkey: 'n',
  donor_entities_group_id_fkey: 'a',
  donor_entity_names_entity_id_fkey: 'c',
  entity_links_from_entity_id_fkey: 'a',
  entity_links_to_entity_id_fkey: 'a',
  money_filers_entity_id_fkey: 'a',
  finance_filer_links_person_id_fkey: 'a',
  money_receipts_entity_id_fkey: 'a',
  money_person_cycles_person_id_fkey: 'a',
  money_person_cycles_office_id_fkey: 'a',
  money_person_cycles_election_id_fkey: 'a',
  money_comparisons_entity_id_fkey: 'a',
  record_reports_reporter_id_fkey: 'n',
  record_reports_removal_request_id_fkey: 'n',
  record_reports_decided_by_fkey: 'n',
  record_holds_report_id_fkey: 'n',
  record_holds_placed_by_user_fkey: 'n',
  record_holds_released_by_fkey: 'n',
  record_overrides_report_id_fkey: 'n',
  record_overrides_created_by_fkey: 'n',
  record_overrides_retired_by_bundle_id_fkey: 'n',
  record_overrides_withdrawn_by_fkey: 'n',
  label_changes_entity_id_fkey: 'a',
  label_changes_issue_id_fkey: 'a',
  label_changes_report_id_fkey: 'n',
  record_notices_entity_id_fkey: 'a',
  record_notices_issue_id_fkey: 'a',
  record_notices_person_id_fkey: 'a',
  record_notices_sent_by_fkey: 'n',
  posts_author_id_fkey: 'c',
  posts_repost_of_fkey: 'c',
  posts_shared_office_id_fkey: 'a',
  posts_share_person_id_fkey: 'a',
  posts_share_office_id_fkey: 'a',
  post_media_post_id_fkey: 'c',
  post_media_upload_id_fkey: 'n',
  post_tags_post_id_fkey: 'c',
  likes_user_id_fkey: 'c',
  likes_post_id_fkey: 'c',
  comments_post_id_fkey: 'c',
  comments_author_id_fkey: 'c',
  comments_parent_id_fkey: 'c',
  blocks_blocker_id_fkey: 'c',
  blocks_blocked_id_fkey: 'c',
  reports_reporter_id_fkey: 'n',
  reports_decided_by_fkey: 'n',
  moderation_flags_resolved_by_fkey: 'n',
  media_hash_blocklist_request_id_fkey: 'n',
  media_hash_blocklist_added_by_fkey: 'n',
  copyright_strikes_user_id_fkey: 'c',
  copyright_strikes_decided_by_fkey: 'n',
  feed_snapshots_user_id_fkey: 'c',
  feed_hides_user_id_fkey: 'c',
  feed_seen_user_id_fkey: 'c',
  user_affinities_user_id_fkey: 'c',
  suggestions_user_id_fkey: 'c',
  model_versions_activated_by_fkey: 'n',
  claims_user_id_fkey: 'c',
  claims_person_id_fkey: 'a',
  claims_decided_by_fkey: 'n',
  help_offers_user_id_fkey: 'c',
  help_offers_candidate_user_id_fkey: 'c',
  person_merges_from_person_id_fkey: 'a',
  person_merges_to_person_id_fkey: 'a',
  person_merges_admin_id_fkey: 'n',
  conversations_user_a_fkey: 'c',
  conversations_user_b_fkey: 'c',
  conversations_requested_by_fkey: 'c',
  conversation_members_conversation_id_fkey: 'c',
  conversation_members_user_id_fkey: 'c',
  messages_conversation_id_fkey: 'c',
  messages_sender_id_fkey: 'c',
  messages_upload_id_fkey: 'n',
  room_invitations_room_id_fkey: 'c',
  room_invitations_inviter_id_fkey: 'c',
  room_invitations_invitee_id_fkey: 'c',
  room_join_intents_user_id_fkey: 'c',
  room_members_room_id_fkey: 'c',
  room_members_user_id_fkey: 'c',
  room_sanctions_room_id_fkey: 'c',
  room_sanctions_user_id_fkey: 'c',
  room_sanctions_created_by_fkey: 'n',
  room_sanctions_lifted_by_fkey: 'n',
  room_seats_room_id_fkey: 'c',
  chat_attachments_room_message_id_fkey: 'c',
  chat_attachments_message_id_fkey: 'c',
  chat_attachments_upload_id_fkey: 'n',
  room_messages_room_id_fkey: 'c',
  room_messages_sender_id_fkey: 'n',
  room_messages_reply_to_id_fkey: 'n',
  room_backfills_started_by_fkey: 'n',
  chat_cursors_queue_id_fkey: 'c',
  chat_people_queue_id_fkey: 'c',
  chat_people_account_id_fkey: 'c',
  chat_device_lists_identity_fkey: 'c',
  chat_device_proofs_account_id_fkey: 'c',
  chat_devices_account_id_fkey: 'c',
  chat_envelopes_queue_id_fkey: 'c',
  chat_identities_account_id_fkey: 'c',
  chat_invitations_queue_id_fkey: 'c',
  chat_key_packages_device_id_fkey: 'c',
  chat_pairings_account_id_fkey: 'c',
  chat_queues_account_id_fkey: 'c',
  chat_queues_room_id_fkey: 'c',
  chat_queues_conversation_id_fkey: 'c',
  chat_sealed_files_account_id_fkey: 'n',
  chat_sealed_files_queue_id_fkey: 'n',
  chat_welcomes_invitation_fkey: 'c',
  chat_welcomes_device_id_fkey: 'c',
  activity_reads_bundle_id_fkey: 'c',
};

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const CHECK_VIOLATION = '23514';
const UNIQUE_VIOLATION = '23505';
// A write to a generated column.
const GENERATED_ALWAYS = '428C9';

const scratchDatabases: string[] = [];
const scratchFolders: string[] = [];

// An empty database of this file's own on the harness server, made from template0, never the clone.
async function createScratchDatabase(): Promise<string> {
  const name = `os_t_mig_${randomBytes(3).toString('hex')}`;
  const { databaseUrl } = harnessSettings();
  const admin = await connectHarnessClient(databaseUrl, 'os-test-migrations');
  try {
    await admin.query(`create database ${admin.escapeIdentifier(name)} template template0`);
  } finally {
    await admin.end();
  }
  scratchDatabases.push(name);
  return databaseUrlFor(databaseUrl, name);
}

// `app_events_YYYYMM` for a month counted from January of `year` (a month past 11 rolls over).
function monthPartition(year: number, month: number): string {
  const at = new Date(Date.UTC(year, month, 1));
  return `app_events_${String(at.getUTCFullYear())}${String(at.getUTCMonth() + 1).padStart(2, '0')}`;
}

async function rows<T extends Record<string, unknown>>(query: SQL): Promise<T[]> {
  return getTestDb().execute<T>(query, 'objects');
}

async function namesOf(query: SQL): Promise<string[]> {
  return (await rows<{ name: string }>(query)).map((row) => row.name).sort();
}

// The Postgres error under a Drizzle query error: the first error in the cause chain with a code.
function databaseError(error: unknown): { code?: unknown; constraint?: unknown } | null {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && typeof current === 'object' && current !== null; depth += 1) {
    if ('code' in current && typeof current.code === 'string') {
      return current;
    }
    current = 'cause' in current ? current.cause : null;
  }
  return null;
}

function runCheck(): Promise<number> {
  return new Promise((resolve) => {
    execFile(
      'pnpm',
      ['--filter', '@citizenrun/db', 'run', 'check'],
      { cwd: REPO_ROOT, timeout: 110_000 },
      (error) => {
        resolve(error === null ? 0 : typeof error.code === 'number' ? error.code : 1);
      },
    );
  });
}

// Every drop waits for the disk: a dozen of them outlast the suite's hook limit on a busy machine.
const DROP_TIMEOUT_MS = 300_000;

afterAll(async () => {
  const { databaseUrl } = harnessSettings();
  const admin = await connectHarnessClient(databaseUrl, 'os-test-migrations');
  try {
    for (const name of scratchDatabases) {
      await dropDatabase(admin, name);
    }
  } finally {
    await admin.end();
  }
  for (const folder of scratchFolders) {
    rmSync(folder, { recursive: true, force: true });
  }
}, DROP_TIMEOUT_MS);

describe('the migrations', () => {
  it('applies from empty', async () => {
    const url = await createScratchDatabase();
    await expect(
      runMigrations(url, { migrationsFolder: harnessSettings().migrationsDir }),
    ).resolves.toMatchObject({ applied: expect.any(Number) as number });
    const client = await connectHarnessClient(url, 'os-test-migrations');
    try {
      const found = await client.query<{ name: string }>(
        `select table_name as name from information_schema.tables
         where table_schema = 'public' and table_name in ('client_errors', 'worker_heartbeats')
         order by table_name`,
      );
      expect(found.rows.map((row) => row.name)).toEqual(['client_errors', 'worker_heartbeats']);
    } finally {
      await client.end();
    }
  });

  it('schema and migrations agree', { timeout: 120_000 }, async () => {
    expect(await runCheck()).toBe(0);
  });

  it('every named object exists', async () => {
    expect(
      await namesOf(sql`select extname as name from pg_extension
        where extname in ${EXPECTED_OBJECTS.extensions}`),
    ).toEqual([...EXPECTED_OBJECTS.extensions].sort());
    expect(
      await namesOf(sql`select c.relname as name from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relispartition
          and c.relname in ${EXPECTED_OBJECTS.tables}`),
    ).toEqual([...EXPECTED_OBJECTS.tables].sort());
    expect(
      await namesOf(sql`select c.relname as name from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind in ('i', 'I')
          and c.relname in ${EXPECTED_OBJECTS.indexes}`),
    ).toEqual([...EXPECTED_OBJECTS.indexes].sort());
    expect(
      await namesOf(sql`select distinct conname as name from pg_constraint
        where contype = 'c' and conname in ${EXPECTED_OBJECTS.constraints}`),
    ).toEqual([...EXPECTED_OBJECTS.constraints].sort());
    expect(
      await namesOf(sql`select distinct conname as name from pg_constraint
        where contype in ('p', 'u') and conname in ${EXPECTED_OBJECTS.keys}`),
    ).toEqual([...EXPECTED_OBJECTS.keys].sort());
    expect(FEATURE_TABLES).toHaveLength(16);
    expect(FEATURE_INDEXES).toHaveLength(FEATURE_INDEX_COUNT);
    expect(FEATURE_CONSTRAINTS).toHaveLength(FEATURE_CONSTRAINT_COUNT);
    expect(new Set(FEATURE_INDEXES).size).toBe(FEATURE_INDEX_COUNT);
    expect(new Set(FEATURE_CONSTRAINTS).size).toBe(FEATURE_CONSTRAINT_COUNT);
    expect(
      await namesOf(sql`select c.relname as name from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname in ('public', 'staging') and c.relkind in ('i', 'I')
          and c.relname in ${FEATURE_INDEXES}`),
    ).toEqual([...FEATURE_INDEXES].sort());
    expect(
      await namesOf(sql`select distinct conname as name from pg_constraint
        where contype in ('c', 'u') and conname in ${FEATURE_CONSTRAINTS}`),
    ).toEqual([...FEATURE_CONSTRAINTS].sort());
    expect(RECORD_TABLES).toHaveLength(16);
    expect(RECORD_INDEXES).toHaveLength(RECORD_INDEX_COUNT);
    expect(RECORD_CONSTRAINTS).toHaveLength(RECORD_CONSTRAINT_COUNT);
    expect(new Set(RECORD_INDEXES).size).toBe(RECORD_INDEX_COUNT);
    expect(new Set(RECORD_CONSTRAINTS).size).toBe(RECORD_CONSTRAINT_COUNT);
    expect(
      await namesOf(sql`select c.relname as name from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind = 'r' and c.relname in ${RECORD_TABLES}`),
    ).toEqual([...RECORD_TABLES].sort());
    expect(
      await namesOf(sql`select c.relname as name from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind in ('i', 'I')
          and c.relname in ${RECORD_INDEXES}`),
    ).toEqual([...RECORD_INDEXES].sort());
    expect(
      await namesOf(sql`select distinct conname as name from pg_constraint
        where contype in ('c', 'u', 'f') and conname in ${RECORD_CONSTRAINTS}`),
    ).toEqual([...RECORD_CONSTRAINTS].sort());
    const recordUniques = await rows<{ name: string; indexdef: string }>(
      sql`select indexname as name, indexdef from pg_indexes
          where schemaname = 'public'
            and indexname in ('measure_labels_version_issue_family_key', 'person_quotes_one_current')
          order by indexname`,
    );
    expect(recordUniques.map((index) => [index.name, index.indexdef])).toEqual([
      [
        'measure_labels_version_issue_family_key',
        'CREATE UNIQUE INDEX measure_labels_version_issue_family_key ON public.measure_labels USING btree (measure_version_id, issue_id, family_id) NULLS NOT DISTINCT',
      ],
      [
        'person_quotes_one_current',
        'CREATE UNIQUE INDEX person_quotes_one_current ON public.person_quotes USING btree (person_id, issue_id) WHERE ((replaced_by IS NULL) AND (roll_call_id IS NULL))',
      ],
    ]);
    const recordKeys = await rows<{ name: string; rule: string }>(
      sql`select conname as name, confdeltype::text as rule from pg_constraint
          where contype = 'f' and conname in (
            'measure_sponsors_measure_id_fkey', 'member_votes_roll_call_id_fkey',
            'position_claim_evidence_claim_id_fkey', 'person_replies_author_id_fkey',
            'record_scope_rules_updated_by_fkey', 'position_claim_evidence_member_vote_fkey')`,
    );
    expect(Object.fromEntries(recordKeys.map((key) => [key.name, key.rule]))).toEqual({
      measure_sponsors_measure_id_fkey: 'c',
      member_votes_roll_call_id_fkey: 'c',
      position_claim_evidence_claim_id_fkey: 'c',
      person_replies_author_id_fkey: 'c',
      record_scope_rules_updated_by_fkey: 'n',
      position_claim_evidence_member_vote_fkey: 'a',
    });
    // The two columns that keep no foreign key, because their tables came later.
    const [unlinkedRecord] = await rows<{ n: number }>(
      sql`select count(*)::int as n from pg_constraint c
          join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
          where c.contype = 'f'
            and ((c.conrelid = 'public.label_changes'::regclass and a.attname = 'measure_id')
              or (c.conrelid = 'public.record_notices'::regclass and a.attname = 'body_id'))`,
    );
    expect(unlinkedRecord?.n).toBe(0);
    // The partial unique indexes and the one key whose nulls are not distinct.
    const disputeUniques = await rows<{ name: string; indexdef: string }>(
      sql`select indexname as name, indexdef from pg_indexes
          where schemaname = 'public'
            and indexname in ('record_holds_one_measure', 'record_notices_one_key')
          order by indexname`,
    );
    expect(disputeUniques.map((index) => [index.name, index.indexdef])).toEqual([
      [
        'record_holds_one_measure',
        "CREATE UNIQUE INDEX record_holds_one_measure ON public.record_holds USING btree (measure_id) WHERE ((status = 'active'::text) AND (target_type = 'measure_label'::text))",
      ],
      [
        'record_notices_one_key',
        'CREATE UNIQUE INDEX record_notices_one_key ON public.record_notices USING btree (run_id, kind, body_id, person_id, entity_id, issue_id, addressee) NULLS NOT DISTINCT',
      ],
    ]);
    const foreignKeys = await rows<{ name: string; rule: string }>(
      sql`select conname as name, confdeltype::text as rule from pg_constraint
          where contype = 'f' and conname in ${Object.keys(EXPECTED_FOREIGN_KEYS)}`,
    );
    expect(Object.fromEntries(foreignKeys.map((key) => [key.name, key.rule]))).toEqual(
      EXPECTED_FOREIGN_KEYS,
    );
    // The audit log keeps no foreign key, so deleting an admin's account never erases it; a
    // follow's target has none either, since its target may be a civic row or a user.
    const [unlinked] = await rows<{ n: number }>(
      sql`select count(*)::int as n from pg_constraint
          where contype = 'f' and conrelid in ('public.admin_actions'::regclass)`,
    );
    expect(unlinked?.n).toBe(0);
    // Legal holds survive their user and the admin who made them; banned identities and the AI
    // ledger hold no user id at all.
    const [unlinkedCompliance] = await rows<{ n: number }>(
      sql`select count(*)::int as n from pg_constraint
          where contype = 'f' and conrelid in (
            'public.legal_holds'::regclass, 'public.banned_identities'::regclass,
            'public.ai_spend'::regclass)`,
    );
    expect(unlinkedCompliance?.n).toBe(0);
    const [postTagKeys] = await rows<{ n: number }>(
      sql`select count(*)::int as n from pg_constraint c
          join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
          where c.contype = 'f' and c.conrelid = 'public.post_tags'::regclass
            and a.attname = 'target_id'`,
    );
    expect(postTagKeys?.n).toBe(0);
    const [followKeys] = await rows<{ n: number }>(
      sql`select count(*)::int as n from pg_constraint c
          join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
          where c.contype = 'f' and c.conrelid = 'public.follows'::regclass
            and a.attname = 'target_id'`,
    );
    expect(followKeys?.n).toBe(0);
    const [targetIndex] = await rows<{ indexdef: string }>(
      sql`select indexdef from pg_indexes
          where schemaname = 'public' and indexname = 'admin_actions_target'`,
    );
    expect(targetIndex?.indexdef).toContain(
      "((target ->> 'type'::text)), ((target ->> 'id'::text))",
    );
    const partialUniques = await rows<{ name: string; indexdef: string }>(
      sql`select indexname as name, indexdef from pg_indexes
          where schemaname = 'public'
            and indexname in ('declarations_one_open', 'notifications_one_dedupe')
          order by indexname`,
    );
    expect(partialUniques.map((index) => [index.name, index.indexdef])).toEqual([
      [
        'declarations_one_open',
        'CREATE UNIQUE INDEX declarations_one_open ON public.declarations USING btree (user_id, office_id) WHERE (ended_at IS NULL)',
      ],
      [
        'notifications_one_dedupe',
        'CREATE UNIQUE INDEX notifications_one_dedupe ON public.notifications USING btree (user_id, dedupe_key) WHERE (dedupe_key IS NOT NULL)',
      ],
    ]);
    expect(
      await namesOf(sql`select proname as name from pg_proc p
        join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and proname in ${EXPECTED_OBJECTS.functions}`),
    ).toEqual([...EXPECTED_OBJECTS.functions].sort());
    const [rateLimits] = await rows<{ persistence: string; options: string[] | null }>(
      sql`select relpersistence::text as persistence, reloptions as options from pg_class
          where oid = 'public.rate_limits'::regclass`,
    );
    expect(rateLimits?.persistence).toBe('u');
    expect(rateLimits?.options).toContain('fillfactor=70');
    const [keyColumn] = await rows<{ collation: string | null }>(
      sql`select collation_name as collation from information_schema.columns
          where table_schema = 'public' and table_name = 'rate_limits' and column_name = 'key'`,
    );
    expect(keyColumn?.collation).toBe('C');
    // Schema `staging` holds the two load tables, both unlogged, outside the Drizzle schema.
    const staging = await rows<{ name: string; kind: string; persistence: string }>(
      sql`select c.relname as name, c.relkind::text as kind, c.relpersistence::text as persistence
          from pg_class c join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'staging' and c.relkind in ('r', 'i')
          order by c.relname`,
    );
    expect(staging).toEqual([
      { name: 'bundle_rows', kind: 'r', persistence: 'u' },
      { name: 'bundle_rows_key', kind: 'i', persistence: 'u' },
      { name: 'bundle_rows_office', kind: 'i', persistence: 'u' },
      { name: 'bundle_rows_pkey', kind: 'i', persistence: 'u' },
      { name: 'district_geometry', kind: 'r', persistence: 'u' },
      { name: 'district_geometry_pkey', kind: 'i', persistence: 'u' },
      { name: 'money_records_rows', kind: 'r', persistence: 'u' },
      { name: 'money_records_rows_key', kind: 'i', persistence: 'u' },
      { name: 'money_records_rows_pkey', kind: 'i', persistence: 'u' },
    ]);
    const [unloggedElsewhere] = await rows<{ n: number }>(
      sql`select count(*)::int as n from pg_class c join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'public' and c.relkind = 'r' and c.relpersistence = 'u'
            and c.relname <> 'rate_limits'`,
    );
    expect(unloggedElsewhere?.n).toBe(0);
  });

  it('the one current tile version is unique', async () => {
    const db = getTestDb();
    const insert = (version: string, status: string): Promise<unknown> =>
      db.execute(
        sql`insert into tile_versions (id, version, status)
            values (gen_random_uuid(), ${version}, ${status})`,
      );
    await insert('fixture001', 'current');
    const error = await insert('fixture002', 'current').then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(databaseError(error)).toMatchObject({
      code: UNIQUE_VIOLATION,
      constraint: 'tile_versions_one_current',
    });
    await insert('fixture003', 'retired');
    await insert('fixture004', 'retired');
    const [counts] = await rows<{ current: number; retired: number }>(
      sql`select count(*) filter (where status = 'current')::int as current,
                 count(*) filter (where status = 'retired')::int as retired
          from tile_versions`,
    );
    expect(counts).toEqual({ current: 1, retired: 2 });
  });

  it('tile versions refuse a bad version or status', async () => {
    const db = getTestDb();
    const cases: readonly [string, string, string][] = [
      ['ABC', 'warming', 'tile_versions_version_check'],
      ['fixture005', 'live', 'tile_versions_status_check'],
    ];
    for (const [version, status, constraint] of cases) {
      const error = await db
        .execute(
          sql`insert into tile_versions (id, version, status)
              values (gen_random_uuid(), ${version}, ${status})`,
        )
        .then(
          () => null,
          (caught: unknown) => caught,
        );
      expect(databaseError(error)).toMatchObject({ code: CHECK_VIOLATION, constraint });
    }
  });

  it('snapshots follow their office', async () => {
    const db = getTestDb();
    const snapshot = await insertOfficeScoreSnapshot(db);
    await db.execute(sql`delete from offices where id = ${snapshot.officeId}`);
    const [left] = await rows<{ n: number }>(
      sql`select count(*)::int as n from office_score_snapshots
          where office_id = ${snapshot.officeId}`,
    );
    expect(left?.n).toBe(0);

    const bundle = await insertDataBundle(db);
    const tileVersion = await insertTileVersion(db, { bundleId: bundle.id });
    await db.execute(sql`delete from data_bundles where id = ${bundle.id}`);
    const [kept] = await rows<{ bundle_id: string | null }>(
      sql`select bundle_id::text as bundle_id from tile_versions where id = ${tileVersion.id}`,
    );
    expect(kept).toEqual({ bundle_id: null });
  });

  it('identity ids stay under two to the fifty-third', async () => {
    const found = await rows<{ name: string; max: string }>(
      sql`select c.relname as name, s.seqmax::text as max from pg_sequence s
          join pg_class c on c.oid = s.seqrelid
          where c.oid in (pg_get_serial_sequence('districts', 'tile_id')::regclass,
                          pg_get_serial_sequence('offices', 'tile_id')::regclass)
          order by c.relname`,
    );
    expect(found).toEqual([
      { name: 'districts_tile_id_seq', max: '9007199254740991' },
      { name: 'offices_tile_id_seq', max: '9007199254740991' },
    ]);
  });

  it('a deadline after the election is refused', async () => {
    const election = await insertElection(getTestDb(), { electionDate: '2027-06-01' });
    const error = await insertFilingTrack(getTestDb(), {
      electionId: election.id,
      opensOn: '2027-05-01',
      closesOn: '2027-06-02',
    }).then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(databaseError(error)).toMatchObject({
      code: CHECK_VIOLATION,
      constraint: 'elections_filing_deadline_check',
    });
    const [tracks] = await rows<{ n: number }>(
      sql`select count(*)::int as n from filing_tracks where election_id = ${election.id}`,
    );
    expect(tracks?.n).toBe(0);
    const [headline] = await rows<{ deadline: string | null }>(
      sql`select filing_deadline::text as deadline from elections where id = ${election.id}`,
    );
    expect(headline?.deadline).toBeNull();
  });

  it('links are https only', async () => {
    const db = getTestDb();
    const cases: readonly [() => Promise<unknown>, string][] = [
      [
        () => insertJurisdiction(db, { website: 'http://example.test' }),
        'jurisdictions_website_check',
      ],
      [
        () => insertOfficePower(db, { sourceUrl: 'http://example.test' }),
        'office_powers_source_url_check',
      ],
      [
        () => insertFilingTrack(db, { sourceUrl: 'http://example.test' }),
        'filing_tracks_source_url_check',
      ],
      [() => insertPerson(db, { website: 'http://example.test' }), 'people_website_check'],
      [() => insertResult(db, { sourceUrl: 'http://example.test' }), 'results_source_url_check'],
      [
        () => insertOfficeholder(db, { cashSourceUrl: 'http://example.test' }),
        'officeholders_cash_source_url_check',
      ],
      [
        () => insertFieldReport(db, { sourceUrl: 'http://example.test' }),
        'field_reports_source_url_check',
      ],
    ];
    for (const [attempt, constraint] of cases) {
      const error = await attempt().then(
        () => null,
        (caught: unknown) => caught,
      );
      expect(databaseError(error)).toMatchObject({ code: CHECK_VIOLATION, constraint });
    }
  });

  it('name keys are generated', async () => {
    const person = await insertPerson(getTestDb(), {
      firstName: 'José',
      lastName: "O'Brien-García",
    });
    expect(person.nameKey).toBe('jose obrien garcia');
    const error = await getTestDb()
      .execute(sql`update people set name_key = 'fixture' where id = ${person.id}`)
      .then(
        () => null,
        (caught: unknown) => caught,
      );
    expect(databaseError(error)).toMatchObject({ code: GENERATED_ALWAYS });
    const [stored] = await rows<{ key: string | null }>(
      sql`select name_key as key from people where id = ${person.id}`,
    );
    expect(stored?.key).toBe('jose obrien garcia');
  });

  it('app events are partitioned by month', async () => {
    const [parent] = await rows<{ kind: string }>(
      sql`select relkind::text as kind from pg_class where oid = 'public.app_events'::regclass`,
    );
    expect(parent?.kind).toBe('p');
    const built = parseStamp(inject('harness').templateName);
    if (built === null) {
      throw new Error('The template name carries no stamp.');
    }
    const expected = Array.from({ length: 25 }, (_, offset) =>
      monthPartition(built.getUTCFullYear(), built.getUTCMonth() + offset),
    );
    const partitions = await namesOf(sql`select c.relname as name from pg_inherits i
      join pg_class c on c.oid = i.inhrelid
      where i.inhparent = 'public.app_events'::regclass`);
    expect(partitions).toEqual(expected);
    // Months that have begun since the template was built get their partition now; none else.
    const now = new Date();
    const monthsSince =
      (now.getUTCFullYear() - built.getUTCFullYear()) * 12 +
      (now.getUTCMonth() - built.getUTCMonth());
    const [made] = await rows<{ made: number }>(
      sql`select os_ensure_month_partitions('app_events', 24) as made`,
    );
    expect(made?.made).toBe(monthsSince);
  });

  it('old partitions are dropped', async () => {
    const db = getTestDb();
    await db.execute(
      sql`create table app_events_200001 partition of app_events
          for values from ('2000-01-01 00:00:00+00') to ('2000-02-01 00:00:00+00')`,
    );
    const [first] = await rows<{ dropped: number }>(
      sql`select os_drop_month_partitions('app_events', 180) as dropped`,
    );
    expect(first?.dropped).toBe(1);
    const [gone] = await rows<{ present: boolean }>(
      sql`select to_regclass('public.app_events_200001') is not null as present`,
    );
    expect(gone?.present).toBe(false);
    const [second] = await rows<{ dropped: number }>(
      sql`select os_drop_month_partitions('app_events', 180) as dropped`,
    );
    expect(second?.dropped).toBe(0);
  });

  it('state rules hold the 56 codes', async () => {
    const found = await rows<{
      state: string;
      signup: string;
      age_method: string;
      candidate_tools: boolean;
      updated_by: string | null;
    }>(
      sql`select state, signup, age_method, candidate_tools, updated_by from state_rules order by state`,
    );
    expect(found).toHaveLength(57);
    expect(
      found
        .map((row) => row.state)
        .filter((state) => state !== 'ZZ')
        .sort(),
    ).toEqual([...STATE_CODES].sort());
    expect(found.filter((row) => row.state === 'ZZ')).toHaveLength(1);
    for (const row of found) {
      expect(row).toMatchObject({
        signup: 'allow',
        age_method: 'store_signal_or_dob',
        candidate_tools: true,
        updated_by: null,
      });
    }
  });

  it('a rule is stored under the name the previous code version reads', async () => {
    // That version compares every rule with `store_signal_or_dob`: no row and no default moves off it.
    const [column] = await rows<{ column_default: string | null }>(
      sql`select column_default from information_schema.columns
          where table_schema = 'public' and table_name = 'state_rules' and column_name = 'age_method'`,
    );
    expect(column?.column_default).toBe("'store_signal_or_dob'::text");
    expect(
      await rows(sql`select state from state_rules where age_method <> 'store_signal_or_dob'`),
    ).toEqual([]);
  });

  it('a state rule takes the two age methods and the earlier name of the default', async () => {
    const db = getTestDb();
    for (const method of ['store_signal_required', 'store_signal_or_none', 'store_signal_or_dob']) {
      await db.execute(sql`update state_rules set age_method = ${method} where state = 'ZZ'`);
    }
    const error = await db
      .execute(sql`update state_rules set age_method = 'date_of_birth' where state = 'ZZ'`)
      .then(
        () => null,
        (caught: unknown) => caught,
      );
    expect(databaseError(error)).toMatchObject({
      code: CHECK_VIOLATION,
      constraint: 'state_rules_age_method_check',
    });
  });

  it('an age record is a store signal with its result, no check with no result, or absent', async () => {
    const db = getTestDb();
    const user = await insertUser(db);
    const checkedAt = '2027-01-15T10:00:00.000Z';
    type AgeColumns = readonly [string | null, string | null, string | null, string | null];
    const write = (age: AgeColumns): Promise<unknown> =>
      db.execute(
        sql`update users set age_method = ${age[0]}, age_result = ${age[1]}, age_source_tier = ${age[2]},
              age_checked_at = ${age[3]}::timestamptz
            where id = ${user.id}`,
      );
    const kept: readonly AgeColumns[] = [
      ['none', null, null, checkedAt],
      ['store_signal', 'adult', 'confirmed', checkedAt],
      ['store_signal', 'adult', 'declared', checkedAt],
      ['self_declared', 'adult', 'self', checkedAt],
      [null, null, null, null],
    ];
    for (const age of kept) {
      await write(age);
    }
    const refused: readonly [AgeColumns, string][] = [
      [['none', 'adult', null, checkedAt], 'users_age_record_check'],
      [['none', null, 'self', checkedAt], 'users_age_record_check'],
      [['none', null, null, null], 'users_age_record_check'],
      [['store_signal', null, 'confirmed', checkedAt], 'users_age_record_check'],
      [['store_signal', 'adult', null, checkedAt], 'users_age_record_check'],
      [['store_signal', 'adult', 'confirmed', null], 'users_age_record_check'],
      [[null, null, null, checkedAt], 'users_age_record_check'],
      [['date_of_birth', 'adult', 'self', checkedAt], 'users_age_method_check'],
    ];
    for (const [age, constraint] of refused) {
      const error = await write(age).then(
        () => null,
        (caught: unknown) => caught,
      );
      expect(databaseError(error), JSON.stringify(age)).toMatchObject({
        code: CHECK_VIOLATION,
        constraint,
      });
    }
  });

  it('issues hold 19 rows', async () => {
    const found = await rows<{ id: string; icon: string }>(
      sql`select id, icon from issues order by sort`,
    );
    expect(found.map((row) => row.id)).toEqual([...ISSUE_IDS]);
    expect(found.every((row) => row.icon === row.id)).toBe(true);
  });

  it('name keys are immutable functions', async () => {
    const found = await rows<{ name: string; volatility: string; strict: boolean }>(
      sql`select proname as name, provolatile::text as volatility, proisstrict as strict
          from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and proname in ('os_unaccent', 'os_name_key')
          order by proname`,
    );
    expect(found).toEqual([
      { name: 'os_name_key', volatility: 'i', strict: false },
      { name: 'os_unaccent', volatility: 'i', strict: true },
    ]);
  });

  it('the name key follows its definition', async () => {
    const [found] = await rows<{
      accented: string | null;
      lastOnly: string | null;
      spaced: string | null;
      nulls: string | null;
      empty: string | null;
    }>(
      sql`select os_name_key('José', 'O''Brien-García') as accented,
                 os_name_key(null, 'Cher') as "lastOnly",
                 os_name_key('  Mary-Kate ', ' Olsen  ') as spaced,
                 os_name_key(null, null) as nulls,
                 os_name_key('', '') as empty`,
    );
    expect(found).toEqual({
      accented: 'jose obrien garcia',
      lastOnly: 'cher',
      spaced: 'mary kate olsen',
      nulls: null,
      empty: null,
    });
  });

  it('reference tables hold their rows', async () => {
    await resetDb();
    const [counts] = await rows<{
      powers: number;
      blank: number;
      links: number;
      types: number;
    }>(
      sql`select (select count(*)::int from powers) as powers,
                 (select count(*)::int from powers
                   where phrases = '{}'::text[] and search is null) as blank,
                 (select count(*)::int from issue_powers) as links,
                 (select count(*)::int from office_types) as types`,
    );
    expect(counts).toEqual({ powers: 41, blank: 41, links: 78, types: 48 });
  });

  it('client_errors refuses an unknown platform', async () => {
    const failure: unknown = await insertClientError(getTestDb(), { platform: 'desktop' }).then(
      () => null,
      (error: unknown) => error,
    );
    expect(databaseError(failure)).toMatchObject({
      code: CHECK_VIOLATION,
      constraint: 'client_errors_platform_check',
    });
  });

  it('client_errors holds no user column', async () => {
    const columns = await namesOf(sql`select column_name as name from information_schema.columns
      where table_schema = 'public' and table_name = 'client_errors'`);
    expect(columns).toEqual(
      [
        'id',
        'name',
        'code',
        'route',
        'component',
        'app_version',
        'platform',
        'frames',
        'request_id',
        'created_at',
      ].sort(),
    );
  });

  it('client_errors has its retention period and the index the cleanup reads', async () => {
    expect(CLIENT_ERRORS_RETENTION_DAYS).toBe(14);
    const found = await rows<{ indexdef: string }>(
      sql`select indexdef from pg_indexes
          where schemaname = 'public' and indexname = 'client_errors_created'`,
    );
    expect(found).toHaveLength(1);
    expect(found[0]?.indexdef.endsWith('USING btree (created_at)')).toBe(true);
  });

  it("the feature's switches start off", async () => {
    const flags = await rows<{ key: string; enabled: boolean }>(
      sql`select key, enabled from app_flags order by key`,
    );
    expect(flags).toHaveLength(27);
    expect(Object.fromEntries(flags.map((flag) => [flag.key, flag.enabled]))).toEqual({
      signups_open: true,
      room_joins_open: false,
      room_sends_open: false,
      room_files_open: false,
      activity_reader_on: false,
      posting_open: true,
      uploads_open: true,
      web_video_open: true,
      dms_open: true,
      ai_screening_on: true,
      feed_events_on: true,
      feed_features_on: true,
      safety_registrations_done: false,
      outside_media_seen: false,
      funding_on: true,
      protected_chats: false,
      protected_files: false,
      protected_groups: false,
      protected_linking: false,
      protected_recovery: false,
      protected_key_log: false,
      records_on: true,
      topic_lines_on: false,
      disclosures_on: false,
      lobbying_on: false,
      shares_open: false,
      data_engine_on: true,
    });
  });

  it('record scope rules hold 57 scopes', async () => {
    const found = await rows<{
      scope: string;
      lists: string;
      directions: string;
      updated_by: string | null;
    }>(sql`select scope, lists, directions, updated_by from record_scope_rules order by scope`);
    expect(found).toHaveLength(57);
    expect(RECORD_SCOPES).toHaveLength(57);
    expect(found.map((row) => row.scope)).toEqual([...RECORD_SCOPES].sort());
    for (const row of found) {
      expect(row).toMatchObject({ lists: 'on', directions: 'off', updated_by: null });
    }
    expect(found.find((row) => row.scope === 'LA')?.lists).toBe('on');
  });

  it('quotes replace in one transaction', async () => {
    const [constraint] = await rows<{ deferrable: boolean; deferred: boolean; target: string }>(
      sql`select condeferrable as deferrable, condeferred as deferred, confrelid::regclass::text as target
          from pg_constraint
          where conname = 'person_quotes_replaced_by_fkey' and contype = 'f'`,
    );
    expect(constraint).toEqual({ deferrable: true, deferred: true, target: 'person_quotes' });
  });

  it('widened checks accept the new kinds', async () => {
    const db = getTestDb();
    const money = await insertDataBundle(db, { kind: 'money' });
    expect(money.kind).toBe('money');
    const unknownKind = await insertDataBundle(db, { kind: 'money_x' }).then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(databaseError(unknownKind)).toMatchObject({
      code: CHECK_VIOLATION,
      constraint: 'data_bundles_kind_check',
    });
    await db.execute(
      sql`insert into removal_requests
            (id, kind, requester_name, requester_contact, target_type, target_id, due_at)
          values (${newId()}, 'money', 'Fixture Requester', 'fixture@example.test',
                  'record_report', ${newId()}, now() + interval '5 days')`,
    );
    const [requests] = await rows<{ n: number }>(
      sql`select count(*)::int as n from removal_requests
          where kind = 'money' and target_type = 'record_report'`,
    );
    expect(requests?.n).toBe(1);
    const unknownFlag = await db
      .execute(sql`insert into app_flags (key, enabled) values ('money_on', false)`)
      .then(
        () => null,
        (caught: unknown) => caught,
      );
    expect(databaseError(unknownFlag)).toMatchObject({
      code: CHECK_VIOLATION,
      constraint: 'app_flags_key_check',
    });
  });

  it('suppressions are not widened', async () => {
    const error = await getTestDb()
      .execute(
        sql`insert into suppressions (id, target_table, target_key, reason)
            values (${newId()}, 'money_receipts', 'fec:2026:C99999801:C99999901:direct', 'other')`,
      )
      .then(
        () => null,
        (caught: unknown) => caught,
      );
    expect(databaseError(error)).toMatchObject({
      code: CHECK_VIOLATION,
      constraint: 'suppressions_target_table_check',
    });
    const [constraint] = await rows<{ definition: string }>(
      sql`select pg_get_constraintdef(oid) as definition from pg_constraint
          where conname = 'suppressions_target_table_check'`,
    );
    expect(constraint?.definition).toBe(
      "CHECK ((target_table = ANY (ARRAY['people'::text, 'offices'::text, 'candidacies'::text, 'officeholders'::text, 'contact_points'::text, 'office_past_terms'::text])))",
    );
  });

  it('lock timeout is set', async () => {
    const source = harnessSettings().migrationsDir;
    const folder = mkdtempSync(join(tmpdir(), 'os-mig-'));
    scratchFolders.push(folder);
    cpSync(source, folder, { recursive: true });
    // A valid prefix later than any real migration's, so the probe runs last.
    const probe = join(folder, '29991231235959_lock_probe');
    expect(readdirSync(folder).every((name) => name < '29991231235959')).toBe(true);
    mkdirSync(probe);
    writeFileSync(
      join(probe, 'migration.sql'),
      "create table lock_probe as select current_setting('lock_timeout') as v;",
    );
    const url = await createScratchDatabase();
    await runMigrations(url, { migrationsFolder: folder });
    const client = await connectHarnessClient(url, 'os-test-migrations');
    try {
      const result = await client.query<{ v: string }>('select v from lock_probe');
      expect(result.rows.map((row) => row.v)).toEqual(['5s']);
    } finally {
      await client.end();
    }
  });
});

// The run and notification tables: the behaviour their constraints and indexes promise.
describe('the run and notification tables', () => {
  async function failureOf(attempt: Promise<unknown>): Promise<unknown> {
    return attempt.then(
      () => null,
      (caught: unknown) => caught,
    );
  }

  it('one open declaration per user and office', async () => {
    const db = getTestDb();
    const user = await insertUser(db);
    const office = await insertOffice(db);
    // The statement E-RUN-01 runs.
    const run = (id: string): Promise<{ id: string }[]> =>
      rows<{ id: string }>(
        sql`insert into declarations (id, user_id, office_id, election_id, ballot_line)
            values (${id}::uuid, ${user.id}::uuid, ${office.id}::uuid, null, null)
            on conflict (user_id, office_id) where ended_at is null do nothing
            returning id::text as id`,
      );
    const first = newId();
    expect(await run(first)).toEqual([{ id: first }]);
    expect(await run(newId())).toEqual([]);
    await db.execute(sql`update declarations set ended_at = now() where id = ${first}::uuid`);
    const third = newId();
    expect(await run(third)).toEqual([{ id: third }]);

    const another = await insertOffice(db);
    const plain = (): Promise<unknown> =>
      db.execute(
        sql`insert into declarations (id, user_id, office_id)
            values (${newId()}::uuid, ${user.id}::uuid, ${another.id}::uuid)`,
      );
    await plain();
    expect(databaseError(await failureOf(plain()))).toMatchObject({
      code: UNIQUE_VIOLATION,
      constraint: 'declarations_one_open',
    });
  });

  it('ballot lines are checked on both tables', async () => {
    const db = getTestDb();
    const user = await insertUser(db);
    const office = await insertOffice(db);
    const endedAt = new Date();
    const accepted = ['party:democratic', 'party:a', 'independent', 'write_in', null];
    for (const ballotLine of accepted) {
      // Each row is ended, so one office takes them all.
      const declaration = await insertDeclaration(db, {
        userId: user.id,
        officeId: office.id,
        ballotLine,
        endedAt,
      });
      expect(declaration.ballotLine).toBe(ballotLine);
      expect((await insertForm(db, { ballotLine })).ballotLine).toBe(ballotLine);
    }
    const refused = [
      'party:',
      'party:Democratic',
      'party:1abc',
      'party:democratic party',
      'independant',
      'Independent',
      `party:${'a'.repeat(41)}`,
    ];
    for (const ballotLine of refused) {
      expect(
        databaseError(
          await failureOf(
            insertDeclaration(db, { userId: user.id, officeId: office.id, ballotLine }),
          ),
        ),
        ballotLine,
      ).toMatchObject({ code: CHECK_VIOLATION, constraint: 'declarations_ballot_line_check' });
      expect(
        databaseError(await failureOf(insertForm(db, { ballotLine }))),
        ballotLine,
      ).toMatchObject({ code: CHECK_VIOLATION, constraint: 'forms_ballot_line_check' });
    }
  });

  it('a fillable form needs a field map', async () => {
    const db = getTestDb();
    expect(
      databaseError(await failureOf(insertForm(db, { status: 'fillable', fieldMap: null }))),
    ).toMatchObject({ code: CHECK_VIOLATION, constraint: 'forms_field_map_check' });
    const linkOnly = await insertForm(db, { status: 'link_only', fieldMap: null });
    expect(linkOnly.fieldMap).toBeNull();
    expect(
      databaseError(
        await failureOf(insertForm(db, { sourceUrl: 'http://example.test/fixture-form.pdf' })),
      ),
    ).toMatchObject({ code: CHECK_VIOLATION, constraint: 'forms_source_url_check' });
    expect(
      databaseError(await failureOf(insertForm(db, { sha256: 'a'.repeat(63) }))),
    ).toMatchObject({ code: CHECK_VIOLATION, constraint: 'forms_sha256_check' });
  });

  it('notification types are closed', async () => {
    const db = getTestDb();
    const user = await insertUser(db);
    const types = [
      'like',
      'comment',
      'reply',
      'repost',
      'follow',
      'tag',
      'help_offer',
      'new_filing',
      'public_declaration',
      'claim_prompt',
      'deadline_reminder',
      'deadline_changed',
      'claim_decision',
      'report_outcome',
      'account_notice',
      'admin_alert',
      'new_registration',
      'new_vote',
      'new_money',
      'government_ends',
      'result_certified',
      'holder_changed',
      'candidacy_changed',
      'new_chat',
      'group_invited',
      'discussion_added',
      'room_reply',
    ];
    for (const type of types) {
      const row = await insertNotification(db, {
        userId: user.id,
        type,
        target: { type: 'office', id: newId() },
      });
      expect(row.type).toBe(type);
    }
    for (const type of ['message', 'Like']) {
      expect(
        databaseError(
          await failureOf(
            insertNotification(db, {
              userId: user.id,
              type,
              target: { type: 'office', id: newId() },
            }),
          ),
        ),
        type,
      ).toMatchObject({ code: CHECK_VIOLATION, constraint: 'notifications_type_check' });
    }
  });

  it('dedupe keys are unique per user', async () => {
    const db = getTestDb();
    const user = await insertUser(db);
    const second = await insertUser(db);
    const election = await insertElection(db);
    const dedupeKey = `deadline:${election.id}:filing:2027-03-18:14`;
    const remind = (userId: string): Promise<unknown> =>
      db.execute(
        sql`insert into notifications (id, user_id, type, target, dedupe_key)
            values (${newId()}::uuid, ${userId}::uuid, 'deadline_reminder',
                    ${JSON.stringify({ type: 'election', id: election.id })}::jsonb, ${dedupeKey})
            on conflict (user_id, dedupe_key) where dedupe_key is not null do nothing`,
      );
    await remind(user.id);
    await remind(user.id);
    await remind(second.id);
    const keyed = await rows<{ user_id: string; n: number }>(
      sql`select user_id::text as user_id, count(*)::int as n from notifications
          where dedupe_key = ${dedupeKey} group by user_id`,
    );
    expect(Object.fromEntries(keyed.map((row) => [row.user_id, row.n]))).toEqual({
      [user.id]: 1,
      [second.id]: 1,
    });
    for (let index = 0; index < 2; index += 1) {
      await insertNotification(db, {
        userId: user.id,
        type: 'follow',
        target: { type: 'user', id: second.id },
        actorId: second.id,
      });
    }
    const [unkeyed] = await rows<{ n: number }>(
      sql`select count(*)::int as n from notifications
          where user_id = ${user.id}::uuid and dedupe_key is null`,
    );
    expect(unkeyed?.n).toBe(2);
  });

  it('a restore key ends with its session, which holds one at most', async () => {
    const db = getTestDb();
    const key = await insertRestoreCredential(db);
    const other = await insertRestoreCredential(db);
    expect(
      databaseError(await failureOf(insertRestoreCredential(db, { sessionId: key.sessionId }))),
    ).toMatchObject({ constraint: 'restore_credentials_session_id_key' });
    await db.execute(sql`delete from sessions where id = ${key.sessionId}::uuid`);
    const left = await rows<{ credential_id: string }>(
      sql`select credential_id from restore_credentials`,
    );
    expect(left).toEqual([{ credential_id: other.credentialId }]);
  });

  it('push tokens end with their session and take their tickets', async () => {
    const db = getTestDb();
    const token = await insertPushToken(db);
    const ticket = await insertPushTicket(db, { token: token.token });
    await db.execute(sql`delete from sessions where id = ${token.sessionId}::uuid`);
    const [left] = await rows<{ tokens: number; tickets: number }>(
      sql`select (select count(*)::int from push_tokens where token = ${token.token}) as tokens,
                 (select count(*)::int from push_tickets where id = ${ticket.id}::uuid) as tickets`,
    );
    expect(left).toEqual({ tokens: 0, tickets: 0 });

    const kept = await insertPushToken(db);
    const notification = await insertNotification(db, {
      userId: kept.userId,
      type: 'deadline_reminder',
      target: { type: 'election', id: newId() },
    });
    const named = await insertPushTicket(db, {
      token: kept.token,
      notificationId: notification.id,
    });
    await db.execute(sql`delete from notifications where id = ${notification.id}::uuid`);
    const [after] = await rows<{ notification_id: string | null }>(
      sql`select notification_id::text as notification_id from push_tickets
          where id = ${named.id}::uuid`,
    );
    expect(after).toEqual({ notification_id: null });

    expect(databaseError(await failureOf(insertPushToken(db, { platform: 'web' })))).toMatchObject({
      code: CHECK_VIOLATION,
      constraint: 'push_tokens_platform_check',
    });
  });

  it('plan state defaults to an empty object', async () => {
    const db = getTestDb();
    const user = await insertUser(db);
    const office = await insertOffice(db);
    const id = newId();
    await db.execute(
      sql`insert into declarations (id, user_id, office_id)
          values (${id}::uuid, ${user.id}::uuid, ${office.id}::uuid)`,
    );
    const [row] = await rows<{
      plan_state: unknown;
      is_public: boolean;
      name_in_alerts: boolean;
    }>(sql`select plan_state, is_public, name_in_alerts from declarations where id = ${id}::uuid`);
    expect(row).toEqual({ plan_state: {}, is_public: false, name_in_alerts: false });
  });
});

// The social, moderation and compliance tables: the behaviour their constraints and indexes promise.
describe('the social and moderation tables', () => {
  const LAUNCH_FLAGS: Readonly<Record<string, boolean>> = {
    signups_open: true,
    posting_open: true,
    uploads_open: true,
    web_video_open: true,
    dms_open: true,
    ai_screening_on: true,
    feed_events_on: true,
    feed_features_on: true,
    safety_registrations_done: false,
    outside_media_seen: false,
  };

  async function failureOf(attempt: Promise<unknown>): Promise<unknown> {
    return attempt.then(
      () => null,
      (caught: unknown) => caught,
    );
  }

  async function expectViolation(
    attempt: Promise<unknown>,
    code: string,
    constraint: string,
  ): Promise<void> {
    expect(databaseError(await failureOf(attempt))).toMatchObject({ code, constraint });
  }

  function insertPost(
    authorId: string,
    values: { id?: string; kind?: string; repostOf?: string | null; officeId?: string | null } = {},
  ): Promise<unknown> {
    return getTestDb().execute(
      sql`insert into posts (id, author_id, kind, repost_of, shared_office_id, status)
          values (${values.id ?? newId()}::uuid, ${authorId}::uuid, ${values.kind ?? 'post'},
                  ${values.repostOf ?? null}::uuid, ${values.officeId ?? null}::uuid, 'live')`,
    );
  }

  async function newPost(authorId: string): Promise<string> {
    const id = newId();
    await insertPost(authorId, { id });
    return id;
  }

  function insertComment(
    postId: string,
    authorId: string,
    values: { id?: string; parentId?: string | null; status?: string } = {},
  ): Promise<unknown> {
    return getTestDb().execute(
      sql`insert into comments (id, post_id, author_id, parent_id, body, status)
          values (${values.id ?? newId()}::uuid, ${postId}::uuid, ${authorId}::uuid,
                  ${values.parentId ?? null}::uuid, 'Fixture comment', ${values.status ?? 'live'})`,
    );
  }

  function insertReport(
    reporterId: string | null,
    values: { targetType?: string; targetId?: string; reason?: string } = {},
  ): Promise<unknown> {
    return getTestDb().execute(
      sql`insert into reports (id, reporter_id, target_type, target_id, reason)
          values (${newId()}::uuid, ${reporterId}::uuid, ${values.targetType ?? 'post'},
                  ${values.targetId ?? newId()}::uuid, ${values.reason ?? 'spam'})`,
    );
  }

  it('app flags hold their launch values', async () => {
    const flags = await rows<{
      key: string;
      enabled: boolean;
      message: string | null;
      updated_by: string | null;
    }>(sql`select key, enabled, message, updated_by::text from app_flags order by key`);
    const launch = flags.filter((flag) => flag.key in LAUNCH_FLAGS);
    expect(Object.fromEntries(launch.map((flag) => [flag.key, flag.enabled]))).toEqual(
      LAUNCH_FLAGS,
    );
    // The other rows are switches that came later, each with the value its own migration gives it.
    expect(flags.filter((flag) => !(flag.key in LAUNCH_FLAGS))).toEqual([
      { key: 'activity_reader_on', enabled: false, message: null, updated_by: null },
      { key: 'data_engine_on', enabled: true, message: null, updated_by: null },
      { key: 'disclosures_on', enabled: false, message: null, updated_by: null },
      { key: 'funding_on', enabled: true, message: null, updated_by: null },
      { key: 'lobbying_on', enabled: false, message: null, updated_by: null },
      { key: 'protected_chats', enabled: false, message: null, updated_by: null },
      { key: 'protected_files', enabled: false, message: null, updated_by: null },
      { key: 'protected_groups', enabled: false, message: null, updated_by: null },
      { key: 'protected_key_log', enabled: false, message: null, updated_by: null },
      { key: 'protected_linking', enabled: false, message: null, updated_by: null },
      { key: 'protected_recovery', enabled: false, message: null, updated_by: null },
      { key: 'records_on', enabled: true, message: null, updated_by: null },
      { key: 'room_files_open', enabled: false, message: null, updated_by: null },
      { key: 'room_joins_open', enabled: false, message: null, updated_by: null },
      { key: 'room_sends_open', enabled: false, message: null, updated_by: null },
      { key: 'shares_open', enabled: false, message: null, updated_by: null },
      { key: 'topic_lines_on', enabled: false, message: null, updated_by: null },
    ]);
    expect(flags.every((flag) => flag.message === null && flag.updated_by === null)).toBe(true);
  });

  it('app flags refuse other keys', async () => {
    for (const key of ['not_a_flag', 'Posting_open']) {
      await expectViolation(
        getTestDb().execute(sql`insert into app_flags (key) values (${key})`),
        CHECK_VIOLATION,
        'app_flags_key_check',
      );
    }
  });

  it('the first outside upload is recorded once', async () => {
    const before = await rows<{ enabled: boolean; updated_at: Date }>(
      sql`select enabled, updated_at from app_flags where key = 'safety_registrations_done'`,
    );
    // The statement J-media.process runs (D-556).
    const record = (): Promise<{ key: string }[]> =>
      rows<{ key: string }>(
        sql`update app_flags set enabled = true, updated_by = null, updated_at = now()
            where key = 'outside_media_seen' and not enabled
            returning key`,
      );
    expect(await record()).toEqual([{ key: 'outside_media_seen' }]);
    expect(await record()).toEqual([]);
    const [seen] = await rows<{ enabled: boolean; updated_by: string | null }>(
      sql`select enabled, updated_by::text from app_flags where key = 'outside_media_seen'`,
    );
    expect(seen).toEqual({ enabled: true, updated_by: null });
    expect(
      await rows(
        sql`select enabled, updated_at from app_flags where key = 'safety_registrations_done'`,
      ),
    ).toEqual(before);
  });

  it('one repost and one share per author', async () => {
    const db = getTestDb();
    const author = await insertUser(db);
    const other = await insertUser(db);
    const original = await newPost(author.id);
    const office = await insertOffice(db);
    await insertPost(author.id, { kind: 'repost', repostOf: original });
    await expectViolation(
      insertPost(author.id, { kind: 'repost', repostOf: original }),
      UNIQUE_VIOLATION,
      'posts_one_repost',
    );
    await insertPost(other.id, { kind: 'repost', repostOf: original });
    await insertPost(author.id, { kind: 'repost', officeId: office.id });
    await expectViolation(
      insertPost(author.id, { kind: 'repost', officeId: office.id }),
      UNIQUE_VIOLATION,
      'posts_one_share',
    );
    const [reposts] = await rows<{ n: number }>(
      sql`select count(*)::int as n from posts where repost_of = ${original}::uuid`,
    );
    expect(reposts?.n).toBe(2);
  });

  it('a repost needs its target', async () => {
    const author = await insertUser(getTestDb());
    await expectViolation(
      insertPost(author.id, { kind: 'repost' }),
      CHECK_VIOLATION,
      'posts_repost_target_check',
    );
  });

  it('a share names a thing, its digest and whom or what it is about, once per author', async () => {
    const db = getTestDb();
    const author = await insertUser(db);
    const office = await insertOffice(db);
    const person = await insertPerson(db);
    type Share = {
      kind?: string;
      type?: string | null;
      key?: string | null;
      digest?: string | null;
      personId?: string | null;
      officeId?: string | null;
      authorId?: string;
    };
    const insertShare = (share: Share = {}): Promise<unknown> => {
      const row = {
        kind: 'share',
        type: 'vote',
        key: 'fixture:roll|fixture:person',
        digest: 'a'.repeat(64),
        personId: person.id,
        officeId: null,
        authorId: author.id,
        ...share,
      };
      return db.execute(
        sql`insert into posts (id, author_id, kind, status, share_type, share_key, share_digest,
              share_person_id, share_office_id)
            values (${newId()}::uuid, ${row.authorId}::uuid, ${row.kind}, 'live', ${row.type},
                    ${row.key}, ${row.digest}, ${row.personId}::uuid, ${row.officeId}::uuid)`,
      );
    };
    await insertShare();
    await expectViolation(insertShare(), UNIQUE_VIOLATION, 'posts_one_shared_thing');
    await insertShare({ authorId: (await insertUser(db)).id });
    await insertShare({ type: 'result', key: newId(), personId: null, officeId: office.id });
    for (const [share, constraint] of [
      [{ type: 'office' }, 'posts_share_type_check'],
      [{ key: '' }, 'posts_share_key_check'],
      [{ key: 'k'.repeat(301) }, 'posts_share_key_check'],
      [{ digest: 'not a digest' }, 'posts_share_digest_check'],
      [{ type: null }, 'posts_share_target_check'],
      [{ key: null }, 'posts_share_target_check'],
      [{ digest: null }, 'posts_share_target_check'],
      [{ personId: null }, 'posts_share_target_check'],
      [{ type: 'result' }, 'posts_share_target_check'],
      [{ kind: 'something' }, 'posts_kind_check'],
    ] as const) {
      await expectViolation(insertShare(share), CHECK_VIOLATION, constraint);
    }
  });

  it('ranked counts never exceed the plain counts', async () => {
    const db = getTestDb();
    const author = await insertUser(db);
    const id = await newPost(author.id);
    await expectViolation(
      db.execute(sql`update posts set ranked_like_count = like_count + 1 where id = ${id}::uuid`),
      CHECK_VIOLATION,
      'posts_ranked_counts_check',
    );
    await expectViolation(
      db.execute(sql`update posts set like_count = -1 where id = ${id}::uuid`),
      CHECK_VIOLATION,
      'posts_counts_check',
    );
  });

  it('post statuses are the five', async () => {
    const db = getTestDb();
    const author = await insertUser(db);
    const insert = (status: string, screen: string | null): Promise<unknown> =>
      db.execute(
        sql`insert into posts (id, author_id, status, ai_screen_status)
            values (${newId()}::uuid, ${author.id}::uuid, ${status}, ${screen})`,
      );
    for (const status of ['processing', 'held', 'live', 'removed', 'failed']) {
      await insert(status, null);
    }
    await expectViolation(insert('deleted', null), CHECK_VIOLATION, 'posts_status_check');
    await insert('live', 'budget');
    await expectViolation(
      insert('live', 'pending'),
      CHECK_VIOLATION,
      'posts_ai_screen_status_check',
    );
  });

  it('a post holds at most ten media items at distinct positions', async () => {
    const db = getTestDb();
    const author = await insertUser(db);
    const postId = await newPost(author.id);
    const insert = (position: number, kind = 'image'): Promise<unknown> =>
      db.execute(
        sql`insert into post_media (id, post_id, position, kind, object_key)
            values (${newId()}::uuid, ${postId}::uuid, ${position}, ${kind},
                    ${`posts/${postId}/fixture-${String(position)}/1080.jpg`})`,
      );
    await insert(0);
    await insert(9);
    await expectViolation(insert(10), CHECK_VIOLATION, 'post_media_position_check');
    await expectViolation(insert(0), UNIQUE_VIOLATION, 'post_media_position_key');
    await expectViolation(insert(1, 'gif'), CHECK_VIOLATION, 'post_media_kind_check');
  });

  it('only an image carries a slide, and a slide is an object', async () => {
    const db = getTestDb();
    const author = await insertUser(db);
    const postId = await newPost(author.id);
    const insert = (position: number, kind: string, slide: string | null): Promise<unknown> =>
      db.execute(
        sql`insert into post_media (id, post_id, position, kind, object_key, slide)
            values (${newId()}::uuid, ${postId}::uuid, ${position}, ${kind},
                    ${`posts/${postId}/fixture-${String(position)}/1080.jpg`}, ${slide}::jsonb)`,
      );
    await insert(0, 'image', '{"v":1,"boxes":[]}');
    await insert(1, 'video', null);
    await expectViolation(insert(2, 'video', '{"v":1}'), CHECK_VIOLATION, 'post_media_slide_check');
    await expectViolation(insert(3, 'image', '[]'), CHECK_VIOLATION, 'post_media_slide_check');
  });

  it('a 64-bit difference hash round-trips', async () => {
    const db = getTestDb();
    const author = await insertUser(db);
    const postId = await newPost(author.id);
    const hashes = [-9223372036854775808n, 9223372036854775807n];
    for (const [position, dhash] of hashes.entries()) {
      const id = newId();
      await db.insert(postMedia).values({
        id,
        postId,
        position,
        kind: 'image',
        objectKey: `posts/${postId}/${id}/1080.jpg`,
        dhash,
      });
      const [row] = await db
        .select({ dhash: postMedia.dhash })
        .from(postMedia)
        .where(eq(postMedia.id, id));
      expect(row?.dhash).toBe(dhash);
    }
  });

  it('comments take the pending status', async () => {
    const db = getTestDb();
    const author = await insertUser(db);
    const postId = await newPost(author.id);
    await insertComment(postId, author.id, { status: 'pending' });
    await expectViolation(
      insertComment(postId, author.id, { status: 'deleted' }),
      CHECK_VIOLATION,
      'comments_status_check',
    );
    const parent = newId();
    await insertComment(postId, author.id, { id: parent });
    await insertComment(postId, author.id, { parentId: parent });
    await insertComment(postId, author.id, { parentId: parent });
    await db.execute(sql`delete from comments where id = ${parent}::uuid`);
    const [replies] = await rows<{ n: number }>(
      sql`select count(*)::int as n from comments where parent_id = ${parent}::uuid`,
    );
    expect(replies?.n).toBe(0);
    const [left] = await rows<{ n: number }>(
      sql`select count(*)::int as n from comments where post_id = ${postId}::uuid`,
    );
    expect(left?.n).toBe(1);
  });

  it('nobody blocks themselves', async () => {
    const db = getTestDb();
    const user = await insertUser(db);
    await expectViolation(
      db.execute(
        sql`insert into blocks (blocker_id, blocked_id) values (${user.id}::uuid, ${user.id}::uuid)`,
      ),
      CHECK_VIOLATION,
      'blocks_not_self_check',
    );
  });

  it('one report per reporter and target, and deleted reporters never collide', async () => {
    const db = getTestDb();
    const first = await insertUser(db);
    const second = await insertUser(db);
    const target = newId();
    await insertReport(first.id, { targetId: target });
    await expectViolation(
      insertReport(first.id, { targetId: target }),
      UNIQUE_VIOLATION,
      'reports_reporter_target_key',
    );
    await insertReport(second.id, { targetId: target });
    await db.execute(sql`update reports set reporter_id = null where target_id = ${target}::uuid`);
    const [left] = await rows<{ n: number }>(
      sql`select count(*)::int as n from reports
          where target_id = ${target}::uuid and reporter_id is null`,
    );
    expect(left?.n).toBe(2);
    const [defaults] = await rows<{ status: string; counts_toward_hide: boolean }>(
      sql`select status, counts_toward_hide from reports where target_id = ${target}::uuid limit 1`,
    );
    expect(defaults).toEqual({ status: 'open', counts_toward_hide: false });
  });

  it('report reasons are the fourteen', async () => {
    const reasons = [
      'harassment',
      'threat',
      'doxxing',
      'impersonation',
      'sexual',
      'violence',
      'voting_misinfo',
      'spam',
      'copyright',
      'intimate_image',
      'under_18',
      'child_safety',
      'manipulated_media',
      'other',
    ];
    for (const reason of reasons) {
      await insertReport(null, { reason });
    }
    for (const reason of ['misinformation', 'votingMisinfo']) {
      await expectViolation(
        insertReport(null, { reason }),
        CHECK_VIOLATION,
        'reports_reason_check',
      );
    }
    const targetTypes = [
      'post',
      'comment',
      'user',
      'message',
      'person',
      'conversation',
      'declaration',
      'candidacy',
    ];
    for (const targetType of targetTypes) {
      await insertReport(null, { targetType });
    }
    await expectViolation(
      insertReport(null, { targetType: 'office' }),
      CHECK_VIOLATION,
      'reports_target_type_check',
    );
  });

  it('moderation flag vocabularies', async () => {
    const db = getTestDb();
    const insert = (values: {
      field?: string | null;
      source?: string;
      verdict?: string;
      resolution?: string | null;
    }): Promise<unknown> =>
      db.execute(
        sql`insert into moderation_flags (id, target_type, target_id, field, source, verdict, resolution)
            values (${newId()}::uuid, 'person', ${newId()}::uuid, ${values.field ?? null},
                    ${values.source ?? 'image'}, ${values.verdict ?? 'hold'},
                    ${values.resolution ?? null})`,
      );
    await insert({ field: 'photo', source: 'hash' });
    await expectViolation(
      insert({ resolution: 'kept' }),
      CHECK_VIOLATION,
      'moderation_flags_resolution_check',
    );
    await expectViolation(
      insert({ verdict: 'review' }),
      CHECK_VIOLATION,
      'moderation_flags_verdict_check',
    );
    const [blurred] = await rows<{ blurred: boolean }>(
      sql`select blurred from moderation_flags limit 1`,
    );
    expect(blurred?.blurred).toBe(false);
  });

  it('the hash block-list needs a hash', async () => {
    const db = getTestDb();
    const insert = (sha256: string | null, dhash: string | null): Promise<unknown> =>
      db.execute(
        sql`insert into media_hash_blocklist (id, sha256, dhash)
            values (${newId()}::uuid, ${sha256}, ${dhash}::bigint)`,
      );
    await expectViolation(insert(null, null), CHECK_VIOLATION, 'media_hash_blocklist_hash_check');
    await expectViolation(
      insert('A'.repeat(64), null),
      CHECK_VIOLATION,
      'media_hash_blocklist_sha256_check',
    );
    await expectViolation(
      insert('a'.repeat(63), null),
      CHECK_VIOLATION,
      'media_hash_blocklist_sha256_check',
    );
    await insert('a'.repeat(64), null);
    await expectViolation(
      insert('a'.repeat(64), null),
      UNIQUE_VIOLATION,
      'media_hash_blocklist_one_sha256',
    );
    const zero = newId();
    await db.insert(mediaHashBlocklist).values({ id: zero, dhash: 0n });
    const [row] = await rows<{ reason: string }>(
      sql`select reason from media_hash_blocklist where id = ${zero}::uuid`,
    );
    expect(row?.reason).toBe('intimate_image');
    // The Hamming-distance test of J-media.process: 15 differs from 0 in four bits, 31 in five.
    const near = (upload: bigint): Promise<{ id: string }[]> =>
      rows<{ id: string }>(
        sql`select id::text as id from media_hash_blocklist
            where dhash is not null
              and bit_count((dhash # ${upload.toString()}::bigint)::bit(64)) <= 4`,
      );
    expect(await near(15n)).toEqual([{ id: zero }]);
    expect(await near(31n)).toEqual([]);
  });

  it('AI spend never names a user', async () => {
    const db = getTestDb();
    const insert = (
      kind: string,
      targetType: string | null,
      targetId: string | null,
    ): Promise<unknown> =>
      db.execute(
        sql`insert into ai_spend (id, month, kind, target_type, target_id, model, reserved_micro_usd)
            values (${newId()}::uuid, '2026-12-01', ${kind}, ${targetType}, ${targetId}::uuid,
                    'fixture-model', 1200)`,
      );
    await expectViolation(
      insert('text_screen', 'user', newId()),
      CHECK_VIOLATION,
      'ai_spend_no_user_id_check',
    );
    await insert('text_screen', 'user', null);
    await insert('photo_screen', 'post_media', newId());
    await expectViolation(insert('label', 'post', newId()), CHECK_VIOLATION, 'ai_spend_kind_check');
  });

  it('legal holds survive their user', async () => {
    const db = getTestDb();
    const user = await insertUser(db);
    const id = newId();
    await db.execute(
      sql`insert into legal_holds (id, reason, target_type, target_id, user_id, expires_at)
          values (${id}::uuid, 'preservation_request', 'user', ${user.id}::uuid, ${user.id}::uuid,
                  now() + interval '365 days')`,
    );
    await db.execute(sql`delete from users where id = ${user.id}::uuid`);
    const [hold] = await rows<{ user_id: string; object_keys: string[]; status: string }>(
      sql`select user_id::text, object_keys, status from legal_holds where id = ${id}::uuid`,
    );
    expect(hold).toEqual({ user_id: user.id, object_keys: [], status: 'active' });
  });

  it('removal requests keep the requester until decided', async () => {
    const insert = (
      kind: string,
      requesterName: string | null,
      decidedAt: Date | null,
    ): Promise<{ number: string }[]> =>
      rows<{ number: string }>(
        sql`insert into removal_requests (id, kind, requester_name, requester_contact, due_at, decided_at)
            values (${newId()}::uuid, ${kind}, ${requesterName}, 'fixture@example.test',
                    now() + interval '48 hours', ${decidedAt?.toISOString() ?? null}::timestamptz)
            returning number::text as number`,
      );
    await expectViolation(
      insert('photo', null, null),
      CHECK_VIOLATION,
      'removal_requests_requester_check',
    );
    await insert('photo', null, new Date());
    const [first] = await insert('intimate_image', 'Fixture Requester', null);
    const [second] = await insert('address', 'Fixture Requester', null);
    expect(BigInt(second?.number ?? '0')).toBeGreaterThan(BigInt(first?.number ?? '0'));
    await expectViolation(
      insert('not_a_kind', 'Fixture Requester', null),
      CHECK_VIOLATION,
      'removal_requests_kind_check',
    );
  });

  it('suppressions are unique per field', async () => {
    const db = getTestDb();
    const insert = (table: string, field: string): Promise<unknown> =>
      db.execute(
        sql`insert into suppressions (id, target_table, target_key, field, reason)
            values (${newId()}::uuid, ${table}, 'k', ${field}, 'photo_removal')`,
      );
    await insert('people', 'photo_key');
    await expectViolation(
      insert('people', 'photo_key'),
      UNIQUE_VIOLATION,
      'suppressions_target_key',
    );
    await insert('people', '*');
    await expectViolation(insert('users', '*'), CHECK_VIOLATION, 'suppressions_target_table_check');
  });

  it('deleting a user cascades and unlinks', async () => {
    const db = getTestDb();
    const user = await insertUser(db);
    const other = await insertUser(db);
    const own = await newPost(user.id);
    await db.execute(
      sql`insert into post_media (id, post_id, position, kind, object_key)
          values (${newId()}::uuid, ${own}::uuid, 0, 'image', ${`posts/${own}/fixture/1080.jpg`})`,
    );
    await db.execute(
      sql`insert into post_tags (post_id, target_type, target_id)
          values (${own}::uuid, 'user', ${other.id}::uuid)`,
    );
    await db.execute(
      sql`insert into likes (user_id, post_id) values (${other.id}::uuid, ${own}::uuid)`,
    );
    await insertComment(own, other.id);
    const theirs = await newPost(other.id);
    await db.execute(
      sql`insert into likes (user_id, post_id) values (${user.id}::uuid, ${theirs}::uuid)`,
    );
    await insertComment(theirs, user.id);
    await db.execute(
      sql`insert into blocks (blocker_id, blocked_id)
          values (${user.id}::uuid, ${other.id}::uuid), (${other.id}::uuid, ${user.id}::uuid)`,
    );
    await db.execute(
      sql`insert into copyright_strikes (id, user_id, notice_ref)
          values (${newId()}::uuid, ${user.id}::uuid, 'fixture-notice')`,
    );
    await insertReport(user.id, { targetId: theirs });
    const flag = newId();
    await db.execute(
      sql`insert into moderation_flags
            (id, target_type, target_id, source, verdict, resolved_at, resolved_by, resolution)
          values (${flag}::uuid, 'post', ${theirs}::uuid, 'keyword', 'hold', now(),
                  ${user.id}::uuid, 'released')`,
    );
    await db.execute(
      sql`update app_flags set updated_by = ${user.id}::uuid where key = 'posting_open'`,
    );

    await db.execute(sql`delete from users where id = ${user.id}::uuid`);

    const [counts] = await rows<Record<string, number>>(
      sql`select
            (select count(*)::int from posts where id = ${own}::uuid) as own_post,
            (select count(*)::int from post_media where post_id = ${own}::uuid) as media,
            (select count(*)::int from post_tags where post_id = ${own}::uuid) as tags,
            (select count(*)::int from likes) as likes,
            (select count(*)::int from comments) as comments,
            (select count(*)::int from blocks) as blocks,
            (select count(*)::int from copyright_strikes) as strikes,
            (select count(*)::int from posts where id = ${theirs}::uuid) as their_post`,
    );
    expect(counts).toEqual({
      own_post: 0,
      media: 0,
      tags: 0,
      likes: 0,
      comments: 0,
      blocks: 0,
      strikes: 0,
      their_post: 1,
    });
    const reports = await rows<{ reporter_id: string | null }>(
      sql`select reporter_id::text from reports where target_id = ${theirs}::uuid`,
    );
    expect(reports).toEqual([{ reporter_id: null }]);
    const flags = await rows<{ resolved_by: string | null }>(
      sql`select resolved_by::text from moderation_flags where id = ${flag}::uuid`,
    );
    expect(flags).toEqual([{ resolved_by: null }]);
    const switches = await rows<{ updated_by: string | null }>(
      sql`select updated_by::text from app_flags where key = 'posting_open'`,
    );
    expect(switches).toEqual([{ updated_by: null }]);
  });
});

describe('the feed and learning tables', () => {
  const PARENTS = ['feed_events', 'feed_features'] as const;

  async function failureOf(attempt: Promise<unknown>): Promise<unknown> {
    return attempt.then(
      () => null,
      (caught: unknown) => caught,
    );
  }

  async function expectViolation(
    attempt: Promise<unknown>,
    code: string,
    constraint: string,
  ): Promise<void> {
    expect(databaseError(await failureOf(attempt))).toMatchObject({ code, constraint });
  }

  // The first instant of the UTC month `offset` months from the month of `at`.
  function monthFrom(at: Date, offset: number): Date {
    return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + offset, 1));
  }

  async function partitionsOf(parent: string): Promise<string[]> {
    return namesOf(sql`select c.relname as name from pg_inherits i
      join pg_class c on c.oid = i.inhrelid
      where i.inhparent = ${`public.${parent}`}::regclass`);
  }

  it('feed partitions exist for this month and the next', async () => {
    const now = new Date();
    for (const parent of PARENTS) {
      const partitions = await partitionsOf(parent);
      expect(partitions).toContain(monthPartitionName(parent, now));
      expect(partitions).toContain(monthPartitionName(parent, monthFrom(now, 1)));
    }
  });

  it('the ensure function adds what is missing', async () => {
    const now = new Date();
    await rows(sql`select os_ensure_month_partitions('feed_events', 2) as made`);
    const partitions = await partitionsOf('feed_events');
    for (const offset of [0, 1, 2]) {
      expect(partitions).toContain(monthPartitionName('feed_events', monthFrom(now, offset)));
    }
    const [again] = await rows<{ made: number }>(
      sql`select os_ensure_month_partitions('feed_events', 2) as made`,
    );
    expect(again?.made).toBe(0);
  });

  it('no default partition', async () => {
    const defaults = await rows<{ name: string }>(
      sql`select c.relname as name from pg_inherits i
          join pg_class c on c.oid = i.inhrelid
          where i.inhparent in ('public.feed_events'::regclass, 'public.feed_features'::regclass)
            and pg_get_expr(c.relpartbound, c.oid) = 'DEFAULT'`,
    );
    expect(defaults).toEqual([]);
    const db = getTestDb();
    const ahead = monthFrom(new Date(), 14);
    // "no partition of relation ... found for row" is raised with the check-violation class.
    expect(
      databaseError(
        await failureOf(db.insert(feedEvents).values(makeFeedEvent({ createdAt: ahead }))),
      ),
    ).toMatchObject({ code: CHECK_VIOLATION });
    const [count] = await rows<{ n: number }>(sql`select count(*)::int as n from feed_events`);
    expect(count?.n).toBe(0);
  });

  it('rows land in their month', async () => {
    const db = getTestDb();
    const now = new Date();
    const event = await insertFeedEvent(db, { createdAt: now });
    const [stored] = await rows<{ part: string }>(
      sql`select tableoid::regclass::text as part from feed_events
          where id = ${event.id} and created_at = ${now.toISOString()}::timestamptz`,
    );
    expect(stored?.part).toBe(monthPartitionName('feed_events', now));
  });

  it('the partitioned parents are by range on created_at', async () => {
    const found = await rows<{ name: string; strategy: string; key: string }>(
      sql`select c.relname as name, p.partstrat::text as strategy,
                 pg_get_partkeydef(c.oid) as key
          from pg_partitioned_table p
          join pg_class c on c.oid = p.partrelid
          where c.relname in ('feed_events', 'feed_features')
          order by c.relname`,
    );
    expect(found).toEqual([
      { name: 'feed_events', strategy: 'r', key: 'RANGE (created_at)' },
      { name: 'feed_features', strategy: 'r', key: 'RANGE (created_at)' },
    ]);
  });

  it('cascades and set null', async () => {
    const db = getTestDb();
    const user = await insertUser(db, { role: 'admin' });
    await insertFeedSnapshot(db, { userId: user.id });
    await insertFeedHide(db, { userId: user.id });
    await insertFeedSeen(db, { userId: user.id });
    await insertUserAffinity(db, { userId: user.id });
    await insertSuggestion(db, { userId: user.id });
    const version = await insertModelVersion(db, {
      status: 'active',
      activatedAt: new Date(),
      activatedBy: user.id,
    });
    await db.execute(sql`delete from users where id = ${user.id}::uuid`);
    for (const table of [
      'feed_snapshots',
      'feed_hides',
      'feed_seen',
      'user_affinities',
      'suggestions',
    ]) {
      const [count] = await rows<{ n: number }>(
        sql`select count(*)::int as n from ${sql.identifier(table)} where user_id = ${user.id}::uuid`,
      );
      expect({ table, n: count?.n }).toEqual({ table, n: 0 });
    }
    const [kept] = await rows<{ by: string | null }>(
      sql`select activated_by as by from model_versions where id = ${version.id}::uuid`,
    );
    expect(kept).toEqual({ by: null });
  });

  it('weights stay within half', async () => {
    const db = getTestDb();
    const user = await insertUser(db);
    await expectViolation(
      insertUserAffinity(db, { userId: user.id, weight: 0.51 }),
      CHECK_VIOLATION,
      'user_affinities_weight_check',
    );
    await expectViolation(
      insertUserAffinity(db, { userId: user.id, weight: -0.51 }),
      CHECK_VIOLATION,
      'user_affinities_weight_check',
    );
    const edge = await insertUserAffinity(db, { userId: user.id, weight: 0.5 });
    expect(edge.weight).toBe(0.5);
  });

  it('one active version per name', async () => {
    const db = getTestDb();
    await insertModelVersion(db, { name: 'feed_engage', status: 'active' });
    await expectViolation(
      insertModelVersion(db, { name: 'feed_engage', status: 'active' }),
      UNIQUE_VIOLATION,
      'model_versions_one_active',
    );
    const other = await insertModelVersion(db, { name: 'feed_deep', status: 'active' });
    expect(other.status).toBe('active');
    const retired = await insertModelVersion(db, { name: 'feed_engage', status: 'retired' });
    expect(retired.status).toBe('retired');
  });

  it('arm and platform are checked', async () => {
    const db = getTestDb();
    const user = await insertUser(db);
    await expectViolation(
      insertFeedSnapshot(db, { userId: user.id, arm: 'bandit' }),
      CHECK_VIOLATION,
      'feed_snapshots_arm_check',
    );
    await expectViolation(
      insertFeedEvent(db, { userId: user.id, arm: 'bandit' }),
      CHECK_VIOLATION,
      'feed_events_arm_check',
    );
    await expectViolation(
      insertFeedEvent(db, { userId: user.id, platform: 'tv' }),
      CHECK_VIOLATION,
      'feed_events_platform_check',
    );
    await expectViolation(
      insertFeedEvent(db, { userId: user.id, event: 'save' }),
      CHECK_VIOLATION,
      'feed_events_event_check',
    );
    await expectViolation(
      insertFeedFeature(db, { userId: user.id, arm: 'bandit' }),
      CHECK_VIOLATION,
      'feed_features_arm_check',
    );
  });
});

describe('the person documents migration', () => {
  async function violation(attempt: Promise<unknown>): Promise<unknown> {
    const caught = await attempt.then(
      () => null,
      (error: unknown) => error,
    );
    const found = databaseError(caught);
    return found === null ? null : { code: found.code, constraint: found.constraint };
  }

  it('disclosures_on exists and is off; an unknown flag key is still refused; a person_document report with a target id and a person id is stored', async () => {
    const db = getTestDb();
    expect(
      await rows<{ enabled: boolean; message: string | null }>(
        sql`select enabled, message from app_flags where key = 'disclosures_on'`,
      ),
    ).toEqual([{ enabled: false, message: null }]);
    for (const key of ['disclosures', 'Disclosures_on', 'not_a_flag']) {
      expect(await violation(db.execute(sql`insert into app_flags (key) values (${key})`))).toEqual(
        {
          code: CHECK_VIOLATION,
          constraint: 'app_flags_key_check',
        },
      );
    }

    const person = await insertPerson(db);
    const targetId = newId();
    const report = (id: string, personId: string | null): Promise<unknown> =>
      db.execute(
        sql`insert into record_reports (id, channel, target_type, target_id, person_id, target_key,
                                        source_url, source_host, reason, due_at, election_window)
            values (${id}::uuid, 'app', 'person_document', ${targetId}::uuid, ${personId}::uuid,
                    'doc:fixture-ethics:statement-1', 'https://fixture.example.test/documents/1',
                    'fixture.example.test', 'wrong_person', '2026-06-08T00:00:00Z', false)`,
      );
    const reportId = newId();
    await report(reportId, person.id);
    expect(
      await rows<{ target_type: string; person_id: string }>(
        sql`select target_type, person_id::text from record_reports where id = ${reportId}::uuid`,
      ),
    ).toEqual([{ target_type: 'person_document', person_id: person.id }]);
    expect(await violation(report(newId(), null))).toEqual({
      code: CHECK_VIOLATION,
      constraint: 'record_reports_target_parts_check',
    });

    const holdId = newId();
    await db.execute(
      sql`insert into record_holds (id, report_id, target_type, target_id, person_id, target_key, placed_by)
          values (${holdId}::uuid, ${reportId}::uuid, 'person_document', ${targetId}::uuid,
                  ${person.id}::uuid, 'doc:fixture-ethics:statement-1', 'report')`,
    );
    expect(
      await violation(
        db.execute(
          sql`insert into record_holds (id, target_type, target_id, target_key, placed_by)
              values (${newId()}::uuid, 'person_document', ${newId()}::uuid, 'doc:fixture-ethics:other', 'admin')`,
        ),
      ),
    ).toEqual({ code: CHECK_VIOLATION, constraint: 'record_holds_target_parts_check' });
    await db.execute(
      sql`insert into record_overrides (id, report_id, target_type, target_id, person_id, target_key, action, value)
          values (${newId()}::uuid, ${reportId}::uuid, 'person_document', ${targetId}::uuid,
                  ${person.id}::uuid, 'doc:fixture-ethics:statement-1', 'withdraw',
                  '{"target_type":"person_document","action":"withdraw"}'::jsonb)`,
    );
    expect(
      await violation(
        db.execute(
          sql`insert into record_overrides (id, target_type, target_key, action, value)
              values (${newId()}::uuid, 'person_document', 'doc:fixture-ethics:other', 'withdraw', '{}'::jsonb)`,
        ),
      ),
    ).toEqual({ code: CHECK_VIOLATION, constraint: 'record_overrides_target_check' });
  });

  it('person_documents refuses a quote on a disclosure, an http link and an unknown kind', async () => {
    const db = getTestDb();
    const person = await insertPerson(db);
    type DocumentValues = {
      source_key: string;
      family: string;
      kind: string;
      quote: string | null;
      document_url: string;
    };
    const insert = (values: Partial<DocumentValues>): Promise<unknown> => {
      const row: DocumentValues = {
        source_key: 'doc:fixture-ethics:statement-1',
        family: 'ethics',
        kind: 'committee_statement',
        quote: 'The committee closed its fixture review with no further action.',
        document_url: 'https://fixture.example.test/documents/1.pdf',
        ...values,
      };
      return db.execute(
        sql`insert into person_documents (id, source_key, person_id, scope, family, kind, publisher, title,
                                          quote, document_url, source_url, match_basis, checked_at)
            values (${newId()}::uuid, ${row.source_key}, ${person.id}::uuid, 'US', ${row.family},
                    ${row.kind}, 'fixture-ethics', 'Fixture statement', ${row.quote}, ${row.document_url},
                    'https://fixture.example.test/documents/', 'title_name', now())`,
      );
    };
    await insert({});
    expect(await rows<{ n: number }>(sql`select count(*)::int as n from person_documents`)).toEqual(
      [{ n: 1 }],
    );
    const cases: [Partial<DocumentValues>, string][] = [
      [{ source_key: 'doc:fixture-ethics:statement-1' }, 'person_documents_source_key_key'],
      [{ source_key: 'doc:fixture-ethics:a/b' }, 'person_documents_source_key_check'],
      [
        {
          source_key: 'doc:fixture-ethics:2',
          family: 'financial_disclosure',
          kind: 'annual_report',
        },
        'person_documents_quote_check',
      ],
      [{ source_key: 'doc:fixture-ethics:3', quote: null }, 'person_documents_quote_check'],
      [
        { source_key: 'doc:fixture-ethics:4', document_url: 'http://fixture.example.test/4.pdf' },
        'person_documents_urls_check',
      ],
      [{ source_key: 'doc:fixture-ethics:5', kind: 'score' }, 'person_documents_kind_check'],
    ];
    for (const [values, constraint] of cases) {
      const found = await violation(insert(values));
      expect(found, constraint).toEqual({
        code: constraint.endsWith('_key') ? UNIQUE_VIOLATION : CHECK_VIOLATION,
        constraint,
      });
    }
  });
});

describe('the executive actions migration', () => {
  async function violation(attempt: Promise<unknown>): Promise<unknown> {
    const caught = await attempt.then(
      () => null,
      (error: unknown) => error,
    );
    const found = databaseError(caught);
    return found === null ? null : { code: found.code, constraint: found.constraint };
  }

  it('creates the table with its indexes, keys and checks', async () => {
    expect(
      await namesOf(sql`select indexname as name from pg_indexes
        where schemaname = 'public' and tablename = 'executive_actions'`),
    ).toEqual([
      'executive_actions_measure',
      'executive_actions_office',
      'executive_actions_person',
      'executive_actions_pkey',
      'executive_actions_source_key_key',
    ]);
    expect(
      await namesOf(sql`select conname as name from pg_constraint
        where conrelid = 'public.executive_actions'::regclass and contype in ('c', 'f')`),
    ).toEqual([
      'executive_actions_document_url_check',
      'executive_actions_holder_check',
      'executive_actions_kind_check',
      'executive_actions_measure_check',
      'executive_actions_measure_id_fkey',
      'executive_actions_model_check',
      'executive_actions_office_id_fkey',
      'executive_actions_person_id_fkey',
      'executive_actions_scope_check',
      'executive_actions_source_key_check',
      'executive_actions_source_url_check',
    ]);
  });

  it('each check rejects a bad row', async () => {
    const db = getTestDb();
    const office = await insertOffice(db);
    const person = await insertPerson(db);
    const measureId = newId();
    await db.execute(
      sql`insert into measures (id, source_key, slug, scope, session, identifier, measure_type, title, source_url)
          values (${measureId}::uuid, 'congress:119:hr:9001', 'us-119-h-r-9001-fixture', 'US', '119',
                  'H.R. 9001', 'bill', 'Fixture bill', 'https://fixture.example.test/hr9001')`,
    );
    type ActionValues = {
      source_key: string;
      kind: string;
      scope: string;
      person_id: string | null;
      holder_basis: string | null;
      measure_key: string | null;
      measure_id: string | null;
      agreement_model: string | null;
      source_url: string;
      document_url: string | null;
    };
    let n = 0;
    const insert = (values: Partial<ActionValues>): Promise<unknown> => {
      n += 1;
      const row: ActionValues = {
        source_key: `exec:US:executive_order:${String(n)}`,
        kind: 'executive_order',
        scope: 'US',
        person_id: person.id,
        holder_basis: 'term_dates',
        measure_key: null,
        measure_id: null,
        agreement_model: null,
        source_url: 'https://fixture.example.test/orders/',
        document_url: null,
        ...values,
      };
      return db.execute(
        sql`insert into executive_actions (id, source_key, kind, scope, office_id, person_id, holder_basis,
                                           holder_conflict, measure_key, measure_id, title, action_date,
                                           action_text, agreement_model, source_url, document_url, checked_at)
            values (${newId()}::uuid, ${row.source_key}, ${row.kind}, ${row.scope}, ${office.id}::uuid,
                    ${row.person_id}::uuid, ${row.holder_basis}, false, ${row.measure_key},
                    ${row.measure_id}::uuid, 'Fixture act', '2025-03-14', 'Fixture words',
                    ${row.agreement_model}, ${row.source_url}, ${row.document_url}, now())`,
      );
    };
    await insert({ source_key: 'exec:US:executive_order:9000' });
    await insert({
      source_key: 'exec:US:bill_signed:congress:119:hr:9001',
      kind: 'bill_signed',
      measure_key: 'congress:119:hr:9001',
      measure_id: measureId,
    });
    await insert({
      source_key: 'exec:ZZ:agreement_287g:fixture-office@2025-03-14',
      kind: 'agreement_287g',
      scope: 'ZZ',
      person_id: null,
      holder_basis: null,
      agreement_model: 'task_force',
      document_url: 'https://fixture.example.test/agreements/1.pdf',
    });
    expect(
      await rows<{ n: number }>(sql`select count(*)::int as n from executive_actions`),
    ).toEqual([{ n: 3 }]);
    const cases: [Partial<ActionValues>, string][] = [
      [{ source_key: 'exec:US:executive_order:9000' }, 'executive_actions_source_key_key'],
      [{ source_key: 'exec:us:executive_order:1' }, 'executive_actions_source_key_check'],
      [
        { source_key: `exec:US:executive_order:${'9'.repeat(280)}` },
        'executive_actions_source_key_check',
      ],
      [
        { source_key: 'exec:US:proclamation:1', kind: 'proclamation' },
        'executive_actions_kind_check',
      ],
      [{ scope: 'USA' }, 'executive_actions_scope_check'],
      [{ holder_basis: null }, 'executive_actions_holder_check'],
      [{ person_id: null }, 'executive_actions_holder_check'],
      [{ holder_basis: 'name' }, 'executive_actions_holder_check'],
      [{ kind: 'bill_signed' }, 'executive_actions_measure_check'],
      [{ measure_key: 'congress:119:hr:9001' }, 'executive_actions_measure_check'],
      [{ measure_id: measureId }, 'executive_actions_measure_check'],
      [{ kind: 'agreement_287g' }, 'executive_actions_model_check'],
      [{ agreement_model: 'task_force' }, 'executive_actions_model_check'],
      [{ kind: 'agreement_287g', agreement_model: 'patrol' }, 'executive_actions_model_check'],
      [{ source_url: 'http://fixture.example.test/orders/' }, 'executive_actions_source_url_check'],
      [
        { document_url: 'http://fixture.example.test/1.txt' },
        'executive_actions_document_url_check',
      ],
    ];
    for (const [values, constraint] of cases) {
      const found = await violation(insert(values));
      expect(found, constraint).toEqual({
        code: constraint.endsWith('_key') ? UNIQUE_VIOLATION : CHECK_VIOLATION,
        constraint,
      });
    }
    expect(await violation(insert({ person_id: newId() }))).toEqual({
      code: '23503',
      constraint: 'executive_actions_person_id_fkey',
    });
  });
});

// T-executive_action_labels: the table the executive action labels migration adds, its names,
// its checks and the cascade from its action.
describe('the executive action labels migration', () => {
  async function violation(attempt: Promise<unknown>): Promise<unknown> {
    const caught = await attempt.then(
      () => null,
      (error: unknown) => error,
    );
    const found = databaseError(caught);
    return found === null ? null : { code: found.code, constraint: found.constraint };
  }

  it('creates the table with its indexes, keys and checks', async () => {
    expect(
      await namesOf(sql`select indexname as name from pg_indexes
        where schemaname = 'public' and tablename = 'executive_action_labels'`),
    ).toEqual([
      'executive_action_labels_action',
      'executive_action_labels_issue',
      'executive_action_labels_pkey',
      'executive_action_labels_source_key_key',
    ]);
    expect(
      await namesOf(sql`select conname as name from pg_constraint
        where conrelid = 'public.executive_action_labels'::regclass and contype in ('c', 'f')`),
    ).toEqual([
      'executive_action_labels_executive_action_id_fkey',
      'executive_action_labels_family_id_fkey',
      'executive_action_labels_issue_id_fkey',
      'executive_action_labels_method_check',
      'executive_action_labels_quote_source_check',
      'executive_action_labels_rubric_version_check',
      'executive_action_labels_shape_check',
    ]);
    expect(
      await namesOf(sql`select column_name as name from information_schema.columns
        where table_schema = 'public' and table_name = 'executive_action_labels'
          and column_name in ('yes_means', 'direction')`),
    ).toEqual([]);
  });

  it('each check rejects a bad row, and deleting the action deletes its labels', async () => {
    const db = getTestDb();
    const office = await insertOffice(db);
    const family = await insertIssueFamily(db);
    const actionId = newId();
    await db.execute(
      sql`insert into executive_actions (id, source_key, kind, scope, office_id, holder_conflict, title,
                                         action_date, action_text, source_url, checked_at)
          values (${actionId}::uuid, 'exec:US:executive_order:9100', 'executive_order', 'US',
                  ${office.id}::uuid, false, 'Fixture order', '2025-03-14', 'Fixture words',
                  'https://fixture.example.test/orders/', now())`,
    );
    type LabelValues = {
      source_key: string;
      executive_action_id: string;
      issue_id: string;
      family_id: string | null;
      quote: string | null;
      quote_source: string | null;
      method: string;
      rule_basis: string | null;
      rubric_version: string | null;
      model: string | null;
    };
    let n = 0;
    const insert = (values: Partial<LabelValues>): Promise<unknown> => {
      n += 1;
      const row: LabelValues = {
        source_key: `exec:US:executive_order:9100|${family.issueId}|${String(n)}`,
        executive_action_id: actionId,
        issue_id: family.issueId,
        family_id: family.id,
        quote: 'Fixture quote.',
        quote_source: 'text',
        method: 'two_pass',
        rule_basis: null,
        rubric_version: '2026.1',
        model: 'fixture-model',
        ...values,
      };
      return db.execute(
        sql`insert into executive_action_labels (id, source_key, executive_action_id, issue_id, family_id,
                                                 quote, quote_source, method, rule_basis, rubric_version,
                                                 model, checked_at)
            values (${newId()}::uuid, ${row.source_key}, ${row.executive_action_id}::uuid, ${row.issue_id},
                    ${row.family_id}::uuid, ${row.quote}, ${row.quote_source}, ${row.method},
                    ${row.rule_basis}, ${row.rubric_version}, ${row.model}, now())`,
      );
    };
    const TAG_ONLY: Partial<LabelValues> = {
      method: 'tag_only',
      family_id: null,
      rubric_version: null,
    };
    const RULE: Partial<LabelValues> = {
      method: 'rule',
      family_id: null,
      quote: null,
      quote_source: null,
      model: null,
      rubric_version: null,
      rule_basis: 'fixture-rule',
    };
    await insert({ source_key: 'fixture-label-1' });
    await insert(TAG_ONLY);
    await insert(RULE);
    expect(
      await rows<{ n: number }>(sql`select count(*)::int as n from executive_action_labels`),
    ).toEqual([{ n: 3 }]);
    const cases: [Partial<LabelValues>, string][] = [
      [{ source_key: 'fixture-label-1' }, 'executive_action_labels_source_key_key'],
      [{ method: 'title_only' }, 'executive_action_labels_method_check'],
      [{ quote_source: 'summary' }, 'executive_action_labels_quote_source_check'],
      [{ family_id: null }, 'executive_action_labels_shape_check'],
      [{ quote: null }, 'executive_action_labels_shape_check'],
      [{ quote_source: 'title' }, 'executive_action_labels_shape_check'],
      [{ rubric_version: null }, 'executive_action_labels_shape_check'],
      [{ model: null }, 'executive_action_labels_shape_check'],
      [{ rule_basis: 'fixture-rule' }, 'executive_action_labels_shape_check'],
      [{ ...TAG_ONLY, family_id: family.id }, 'executive_action_labels_shape_check'],
      [{ ...TAG_ONLY, model: null }, 'executive_action_labels_shape_check'],
      [{ ...RULE, quote: 'Fixture quote.' }, 'executive_action_labels_shape_check'],
      [{ ...RULE, model: 'fixture-model' }, 'executive_action_labels_shape_check'],
      [{ ...RULE, rule_basis: null }, 'executive_action_labels_shape_check'],
      [{ rubric_version: '2026' }, 'executive_action_labels_rubric_version_check'],
    ];
    for (const [values, constraint] of cases) {
      const found = await violation(insert(values));
      expect(found, constraint).toEqual({
        code: constraint.endsWith('_key') ? UNIQUE_VIOLATION : CHECK_VIOLATION,
        constraint,
      });
    }
    expect(await violation(insert({ executive_action_id: newId() }))).toEqual({
      code: '23503',
      constraint: 'executive_action_labels_executive_action_id_fkey',
    });
    expect(await violation(insert({ issue_id: 'not-an-issue' }))).toEqual({
      code: '23503',
      constraint: 'executive_action_labels_issue_id_fkey',
    });
    expect(await violation(insert({ family_id: newId() }))).toEqual({
      code: '23503',
      constraint: 'executive_action_labels_family_id_fkey',
    });
    await db.execute(sql`delete from executive_actions where id = ${actionId}::uuid`);
    expect(
      await rows<{ n: number }>(sql`select count(*)::int as n from executive_action_labels`),
    ).toEqual([{ n: 0 }]);
  });
});

// T-record_committees, T-committee_seats, T-member_attendance: the tables the committees and
// attendance migration adds, their names and their checks.
describe('the committees and attendance migration', () => {
  const MIGRATION = '_add_committees_attendance';
  const COMMITTEE_CONSTRAINTS = [
    'record_committees_pkey',
    'record_committees_source_key_key',
    'record_committees_source_key_check',
    'record_committees_scope_check',
    'record_committees_chamber_check',
    'record_committees_classification_check',
    'record_committees_parent_check',
    'record_committees_url_check',
    'record_committees_source_url_check',
    'record_committees_parent_id_fkey',
  ];
  const SEAT_CONSTRAINTS = [
    'committee_seats_pkey',
    'committee_seats_committee_id_fkey',
    'committee_seats_person_id_fkey',
    'committee_seats_role_check',
    'committee_seats_side_check',
    'committee_seats_rank_check',
    'committee_seats_sources_check',
  ];
  const CONSTRAINTS = [
    'member_attendance_kind_check',
    'member_attendance_key_check',
    'member_attendance_dates_check',
    'member_attendance_counts_check',
    'member_attendance_complete_check',
    'member_attendance_source_url_check',
  ];

  async function violation(attempt: Promise<unknown>): Promise<unknown> {
    const caught = await attempt.then(
      () => null,
      (error: unknown) => error,
    );
    const found = databaseError(caught);
    return found === null ? null : { code: found.code, constraint: found.constraint };
  }

  it('applies on a database at the previous head', { timeout: 60_000 }, async () => {
    const source = harnessSettings().migrationsDir;
    const names = readdirSync(source).filter((name) => /^[0-9]{14}_/.test(name));
    const ours = names.filter((name) => name.endsWith(MIGRATION));
    expect(ours).toHaveLength(1);
    const folder = mkdtempSync(join(tmpdir(), 'os-mig-'));
    scratchFolders.push(folder);
    cpSync(source, folder, { recursive: true });
    const own = join(folder, ours[0] ?? '');
    const held = mkdtempSync(join(tmpdir(), 'os-mig-held-'));
    scratchFolders.push(held);
    cpSync(own, held, { recursive: true });
    rmSync(own, { recursive: true, force: true });
    const url = await createScratchDatabase();
    await runMigrations(url, { migrationsFolder: folder });
    const client = await connectHarnessClient(url, 'os-test-migrations');
    try {
      const tables = `select table_name from information_schema.tables
                      where table_name in ('record_committees', 'committee_seats', 'member_attendance')
                      order by 1`;
      const before = await client.query(tables);
      expect(before.rowCount).toBe(0);
      cpSync(held, own, { recursive: true });
      await expect(runMigrations(url, { migrationsFolder: folder })).resolves.toMatchObject({
        applied: 1,
      });
      const after = await client.query<{ name: string }>(
        `select conname as name from pg_constraint
         where conrelid = 'member_attendance'::regclass order by conname`,
      );
      expect(after.rows.map((row) => row.name)).toEqual(
        [
          ...CONSTRAINTS,
          'member_attendance_pkey',
          'member_attendance_body_id_fkey',
          'member_attendance_person_id_fkey',
        ].sort(),
      );
      const created = await client.query<{ table_name: string }>(tables);
      expect(created.rows.map((row) => row.table_name)).toEqual([
        'committee_seats',
        'member_attendance',
        'record_committees',
      ]);
      for (const [table, names] of [
        ['record_committees', COMMITTEE_CONSTRAINTS],
        ['committee_seats', SEAT_CONSTRAINTS],
      ] as const) {
        const found = await client.query<{ name: string }>(
          `select conname as name from pg_constraint where conrelid = $1::regclass order by conname`,
          [table],
        );
        expect(found.rows.map((row) => row.name)).toEqual([...names].sort());
      }
      const indexes = await client.query<{ indexname: string; indexdef: string }>(
        `select indexname, indexdef from pg_indexes
         where indexname in ('member_attendance_person', 'committee_seats_person',
                             'record_committees_scope')
         order by indexname`,
      );
      expect(indexes.rows.map((row) => row.indexname)).toEqual([
        'committee_seats_person',
        'member_attendance_person',
        'record_committees_scope',
      ]);
      expect(indexes.rows[2]?.indexdef).toContain('WHERE (retired_at IS NULL)');
      const cascade = await client.query<{ confdeltype: string }>(
        `select confdeltype from pg_constraint where conname = 'committee_seats_committee_id_fkey'`,
      );
      expect(cascade.rows[0]?.confdeltype).toBe('c');
    } finally {
      await client.end();
    }
  });

  it('record_committees stores a committee and a subcommittee and every check rejects a bad one', async () => {
    const db = getTestDb();
    type CommitteeValues = {
      id: string;
      source_key: string;
      scope: string;
      chamber: string;
      parent_id: string | null;
      classification: string;
      url: string | null;
      source_url: string;
    };
    const insert = (values: Partial<CommitteeValues>): Promise<unknown> => {
      const row: CommitteeValues = {
        id: newId(),
        source_key: 'congress-committee:HSZZ',
        scope: 'US',
        chamber: 'house',
        parent_id: null,
        classification: 'committee',
        url: 'https://fixture.example.test/committee',
        source_url: 'https://fixture.example.test/committees.yaml',
        ...values,
      };
      return db.execute(
        sql`insert into record_committees (id, source_key, scope, chamber, parent_id,
                                           classification, name, url, source_url, checked_at)
            values (${row.id}::uuid, ${row.source_key}, ${row.scope}, ${row.chamber},
                    ${row.parent_id}::uuid, ${row.classification}, 'Fixture Committee', ${row.url},
                    ${row.source_url}, '2026-12-13T06:43:00Z'::timestamptz)`,
      );
    };
    const parent = newId();
    await insert({ id: parent });
    await insert({
      source_key: 'congress-committee:HSZZ01',
      parent_id: parent,
      classification: 'subcommittee',
      url: null,
    });
    await insert({
      source_key: 'openstates:ocd-organization/00000000-0000-4000-8000-200000000001',
      scope: 'ZZ',
      chamber: 'lower',
    });
    const cases: [Partial<CommitteeValues>, string][] = [
      [{}, 'record_committees_source_key_key'],
      [{ source_key: 'congress-committee:HSZZZ' }, 'record_committees_source_key_check'],
      [
        { source_key: 'openstates:ocd-person/00000000-0000-4000-8000-200000000001' },
        'record_committees_source_key_check',
      ],
      [{ source_key: 'congress-committee:SSZZ', scope: 'us' }, 'record_committees_scope_check'],
      [
        { source_key: 'congress-committee:SSZZ', chamber: 'assembly' },
        'record_committees_chamber_check',
      ],
      [
        { source_key: 'congress-committee:SSZZ', classification: 'caucus' },
        'record_committees_classification_check',
      ],
      [
        { source_key: 'congress-committee:SSZZ', classification: 'subcommittee' },
        'record_committees_parent_check',
      ],
      [
        { source_key: 'congress-committee:SSZZ01', parent_id: parent },
        'record_committees_parent_check',
      ],
      [
        { source_key: 'congress-committee:SSZZ', url: 'http://fixture.example.test/c' },
        'record_committees_url_check',
      ],
      [
        { source_key: 'congress-committee:SSZZ', source_url: 'http://fixture.example.test/c' },
        'record_committees_source_url_check',
      ],
    ];
    for (const [values, constraint] of cases) {
      const found = await violation(insert(values));
      expect(found, constraint).toEqual({
        code: constraint.endsWith('_key') ? UNIQUE_VIOLATION : CHECK_VIOLATION,
        constraint,
      });
    }
    const orphan = await violation(
      insert({
        source_key: 'congress-committee:SSZZ02',
        parent_id: newId(),
        classification: 'subcommittee',
      }),
    );
    expect(orphan).toEqual({ code: '23503', constraint: 'record_committees_parent_id_fkey' });
  });

  it('committee_seats stores a seat, every check rejects a bad one, and a deleted committee takes its seats', async () => {
    const db = getTestDb();
    const person = await insertPerson(db);
    const other = await insertPerson(db);
    const committee = newId();
    await db.execute(
      sql`insert into record_committees (id, source_key, scope, chamber, classification, name,
                                         url, source_url, checked_at)
          values (${committee}::uuid, 'congress-committee:JSZZ', 'US', 'joint', 'committee',
                  'Fixture Joint Committee', null, 'https://fixture.example.test/committees.yaml',
                  '2026-12-13T06:43:00Z'::timestamptz)`,
    );
    type SeatValues = {
      person_id: string;
      role: string;
      side: string | null;
      rank: number | null;
      sources: string[];
    };
    const insert = (values: Partial<SeatValues>): Promise<unknown> => {
      const row: SeatValues = {
        person_id: person.id,
        role: 'ranking_member',
        side: 'minority',
        rank: 1,
        sources: ['congress-committee-membership', 'house-clerk-members'],
        ...values,
      };
      return db.execute(
        sql`insert into committee_seats (committee_id, person_id, role, role_as_written, side,
                                         rank, sources, conflict, checked_at)
            values (${committee}::uuid, ${row.person_id}::uuid, ${row.role}, 'Ranking Member',
                    ${row.side}, ${row.rank}, ${sql.param(row.sources)}::text[], false,
                    '2026-12-13T06:43:00Z'::timestamptz)`,
      );
    };
    await insert({});
    const cases: [Partial<SeatValues>, string][] = [
      [{}, 'committee_seats_pkey'],
      [{ person_id: other.id, role: 'speaker' }, 'committee_seats_role_check'],
      [{ person_id: other.id, side: 'neither' }, 'committee_seats_side_check'],
      [{ person_id: other.id, rank: 0 }, 'committee_seats_rank_check'],
      [{ person_id: other.id, sources: [] }, 'committee_seats_sources_check'],
    ];
    for (const [values, constraint] of cases) {
      const found = await violation(insert(values));
      expect(found, constraint).toEqual({
        code: constraint.endsWith('_pkey') ? UNIQUE_VIOLATION : CHECK_VIOLATION,
        constraint,
      });
    }
    const missingPerson = await violation(insert({ person_id: newId() }));
    expect(missingPerson).toEqual({ code: '23503', constraint: 'committee_seats_person_id_fkey' });
    await insert({ person_id: other.id, role: 'member', side: null, rank: null });
    await db.execute(sql`delete from record_committees where id = ${committee}::uuid`);
    expect(
      await rows<{ n: number }>(
        sql`select count(*)::int as n from committee_seats where committee_id = ${committee}::uuid`,
      ),
    ).toEqual([{ n: 0 }]);
  });

  it('member_attendance stores a row and every check rejects a bad one', async () => {
    const db = getTestDb();
    const body = await insertRecordBody(db);
    const person = await insertPerson(db);
    type AttendanceValues = {
      period_key: string;
      period_kind: string;
      period_from: string;
      period_to: string;
      roll_calls_held: number;
      recorded: number;
      present: number;
      missed: number;
      excused: number | null;
      complete: boolean;
      source_url: string;
    };
    const insert = (values: Partial<AttendanceValues>): Promise<unknown> => {
      const row: AttendanceValues = {
        period_key: 'c119',
        period_kind: 'congress',
        period_from: '2025-01-03',
        period_to: '2026-12-12',
        roll_calls_held: 20,
        recorded: 19,
        present: 17,
        missed: 1,
        excused: 1,
        complete: true,
        source_url: 'https://fixture.example.test/votes',
        ...values,
      };
      return db.execute(
        sql`insert into member_attendance (body_id, person_id, period_key, period_kind, period_from,
                                           period_to, roll_calls_held, recorded, present, missed,
                                           excused, complete, source_url, as_of)
            values (${body.id}::uuid, ${person.id}::uuid, ${row.period_key}, ${row.period_kind},
                    ${row.period_from}::date, ${row.period_to}::date, ${row.roll_calls_held},
                    ${row.recorded}, ${row.present}, ${row.missed}, ${row.excused}, ${row.complete},
                    ${row.source_url}, '2026-12-12'::date)`,
      );
    };
    await insert({});
    await insert({ period_key: 'term', period_kind: 'term', excused: null, present: 18 });
    await insert({
      period_key: 's2025-R',
      period_kind: 'session',
      recorded: 18,
      present: 16,
      complete: false,
    });
    expect(
      await rows<{ n: number }>(sql`select count(*)::int as n from member_attendance`),
    ).toEqual([{ n: 3 }]);
    const cases: [Partial<AttendanceValues>, string][] = [
      [{}, 'member_attendance_pkey'],
      [{ period_key: 's1', period_kind: 'unknown' }, 'member_attendance_kind_check'],
      [{ period_key: 'c1191' }, 'member_attendance_key_check'],
      [{ period_key: 's a', period_kind: 'session' }, 'member_attendance_key_check'],
      [{ period_key: 's2026', period_kind: 'congress' }, 'member_attendance_key_check'],
      [{ period_key: 'c118', period_kind: 'session' }, 'member_attendance_key_check'],
      [{ period_key: 'sterm', period_kind: 'term' }, 'member_attendance_key_check'],
      [{ period_key: 'c117', period_to: '2025-01-02' }, 'member_attendance_dates_check'],
      [
        {
          period_key: 'c116',
          roll_calls_held: 0,
          recorded: 0,
          present: 0,
          missed: 0,
          excused: null,
        },
        'member_attendance_counts_check',
      ],
      [{ period_key: 'c115', recorded: 21, present: 19 }, 'member_attendance_counts_check'],
      [{ period_key: 'c114', present: 18 }, 'member_attendance_counts_check'],
      [{ period_key: 'c113', excused: -1, present: 19 }, 'member_attendance_counts_check'],
      [{ period_key: 'c112', complete: false }, 'member_attendance_complete_check'],
      [
        { period_key: 'c111', recorded: 18, present: 16, complete: true },
        'member_attendance_complete_check',
      ],
      [
        { period_key: 'c110', source_url: 'http://fixture.example.test/votes' },
        'member_attendance_source_url_check',
      ],
    ];
    for (const [values, constraint] of cases) {
      const found = await violation(insert(values));
      expect(found, constraint).toEqual({
        code: constraint.endsWith('_pkey') ? UNIQUE_VIOLATION : CHECK_VIOLATION,
        constraint,
      });
    }
    const missingBody = await violation(
      db.execute(
        sql`insert into member_attendance (body_id, person_id, period_key, period_kind, period_from,
                                           period_to, roll_calls_held, recorded, present, missed,
                                           excused, complete, source_url, as_of)
            values (${newId()}::uuid, ${person.id}::uuid, 'term', 'term', '2025-01-03', '2025-01-04',
                    1, 1, 1, 0, null, true, 'https://fixture.example.test/votes', '2025-01-04')`,
      ),
    );
    expect(missingBody).toEqual({ code: '23503', constraint: 'member_attendance_body_id_fkey' });
  });
});

describe('the office body pages migration', () => {
  async function violation(attempt: Promise<unknown>): Promise<unknown> {
    const caught = await attempt.then(
      () => null,
      (error: unknown) => error,
    );
    const found = databaseError(caught);
    return found === null ? null : { code: found.code, constraint: found.constraint };
  }

  type Links = { page: string | null; contact: string | null };

  it('adds the two nullable text columns and their validated https checks', async () => {
    expect(
      await rows<{ name: string; type: string; nullable: string }>(
        sql`select column_name as name, data_type as type, is_nullable as nullable
            from information_schema.columns
            where table_schema = 'public' and table_name = 'offices'
              and column_name in ('body_page_url', 'contact_url')
            order by column_name`,
      ),
    ).toEqual([
      { name: 'body_page_url', type: 'text', nullable: 'YES' },
      { name: 'contact_url', type: 'text', nullable: 'YES' },
    ]);
    expect(
      await namesOf(sql`select conname as name from pg_constraint
        where conrelid = 'public.offices'::regclass and contype = 'c' and convalidated
          and conname in ('offices_body_page_url_check', 'offices_contact_url_check')`),
    ).toEqual(['offices_body_page_url_check', 'offices_contact_url_check']);
  });

  it('an office keeps https links and null, and refuses any other scheme', async () => {
    const db = getTestDb();
    const office = await insertOffice(db);
    const linksOf = (): Promise<Links[]> =>
      rows<Links>(
        sql`select body_page_url as page, contact_url as contact from offices where id = ${office.id}::uuid`,
      );
    expect(await linksOf()).toEqual([{ page: null, contact: null }]);
    await db.execute(
      sql`update offices set body_page_url = 'https://fixture-county.example.test/board',
                             contact_url = 'https://fixture-county.example.test/board/contact'
          where id = ${office.id}::uuid`,
    );
    expect(await linksOf()).toEqual([
      {
        page: 'https://fixture-county.example.test/board',
        contact: 'https://fixture-county.example.test/board/contact',
      },
    ]);
    const cases: [string, string][] = [
      ['body_page_url', 'http://fixture-county.example.test/board'],
      ['body_page_url', 'fixture-county.example.test/board'],
      ['contact_url', 'mailto:clerk@fixture-county.example.test'],
      ['contact_url', 'tel:+15555550100'],
    ];
    for (const [column, value] of cases) {
      expect(
        await violation(
          db.execute(
            sql`update offices set ${sql.identifier(column)} = ${value} where id = ${office.id}::uuid`,
          ),
        ),
        `${column} ${value}`,
      ).toEqual({ code: CHECK_VIOLATION, constraint: `offices_${column}_check` });
    }
  });
});

describe('the elections elects_outright migration', () => {
  it('adds a nullable boolean the loader writes from a bundle row and leaves null for a row without it', async () => {
    const db = getTestDb();
    expect(
      await rows(sql`select data_type, is_nullable, column_default from information_schema.columns
        where table_schema = 'public' and table_name = 'elections' and column_name = 'elects_outright'`),
    ).toEqual([{ data_type: 'boolean', is_nullable: 'YES', column_default: null }]);

    await resetStorage();
    await clearStaging(db);
    const files = zzBundle({ today: '2027-01-15' });
    const elections = files.elections ?? [];
    const firstOffice = elections[0]?.office_key;
    expect(firstOffice).toBeDefined();
    // The first office's primary elects outright and its general does not; every other row is
    // written as a bundle of an earlier revision writes it, with no elects_outright.
    for (const election of elections) {
      if (election.office_key === firstOffice) {
        election.elects_outright = election.kind === 'primary';
      }
    }
    const { result } = await loadFixture(
      db,
      {
        version: fixtureVersion('2027-01-15T06:00:00Z', 'full'),
        files,
        geometry: zzGeometry(),
      },
      { now: new Date('2027-01-15T06:00:00Z') },
    );
    expect(result.status).toBe('loaded');
    expect(
      await rows<{ first: boolean; kind: string; elects_outright: boolean | null; n: number }>(
        sql`select o.slug = ${String(firstOffice)} as first, e.kind, e.elects_outright, count(*)::int as n
            from elections e join offices o on o.id = e.office_id
            group by 1, 2, 3 order by 1 desc, 2, 3`,
      ),
    ).toEqual([
      { first: true, kind: 'general', elects_outright: false, n: 1 },
      { first: true, kind: 'primary', elects_outright: true, n: 1 },
      { first: false, kind: 'general', elects_outright: null, n: elections.length / 2 - 1 },
      { first: false, kind: 'primary', elects_outright: null, n: elections.length / 2 - 1 },
    ]);
  });
});

describe('the jurisdiction employment migration', () => {
  it('adds the two nullable integer columns, null on an existing row', async () => {
    expect(
      await rows<{ name: string; type: string; nullable: string }>(
        sql`select column_name as name, data_type as type, is_nullable as nullable
            from information_schema.columns
            where table_schema = 'public' and table_name = 'jurisdictions'
              and column_name in ('government_employees_fte', 'government_employees_year')
            order by column_name`,
      ),
    ).toEqual([
      { name: 'government_employees_fte', type: 'integer', nullable: 'YES' },
      { name: 'government_employees_year', type: 'integer', nullable: 'YES' },
    ]);
    const db = getTestDb();
    const jurisdiction = await insertJurisdiction(db);
    expect(
      await rows<{ fte: number | null; year: number | null }>(
        sql`select government_employees_fte as fte, government_employees_year as year
            from jurisdictions where id = ${jurisdiction.id}::uuid`,
      ),
    ).toEqual([{ fte: null, year: null }]);
  });
});

// The columns of the approved facts (D-1111): a row the previous code writes names none of them.
describe('the approved facts migrations', () => {
  async function columnsOf(table: string, names: readonly string[]): Promise<unknown[]> {
    return rows(
      sql`select column_name as name, data_type as type, is_nullable as nullable,
                 column_default as "default"
          from information_schema.columns
          where table_schema = 'public' and table_name = ${table}
            and column_name = any(${sql.param([...names])}::text[])
          order by column_name`,
    );
  }

  it('an officeholder has a nullable day its term ended', async () => {
    expect(await columnsOf('officeholders', ['term_ended_on'])).toEqual([
      { name: 'term_ended_on', type: 'date', nullable: 'YES', default: null },
    ]);
  });

  it('an office has a nullable pay minimum with its validated checks', async () => {
    expect(
      await columnsOf('offices', ['pay_min_cents', 'pay_min_period', 'pay_min_annual_cents']),
    ).toEqual([
      { name: 'pay_min_annual_cents', type: 'bigint', nullable: 'YES', default: null },
      { name: 'pay_min_cents', type: 'bigint', nullable: 'YES', default: null },
      { name: 'pay_min_period', type: 'text', nullable: 'YES', default: null },
    ]);
    expect(
      await namesOf(sql`select conname as name from pg_constraint
        where conrelid = 'public.offices'::regclass and contype = 'c' and convalidated
          and conname in ('offices_pay_min_cents_check', 'offices_pay_min_period_check')`),
    ).toEqual(['offices_pay_min_cents_check', 'offices_pay_min_period_check']);
  });

  it('a result has a nullable first day and its basis, checked on every row written from then on', async () => {
    expect(await columnsOf('results', ['takes_office_on', 'takes_office_basis'])).toEqual([
      { name: 'takes_office_basis', type: 'text', nullable: 'YES', default: null },
      { name: 'takes_office_on', type: 'date', nullable: 'YES', default: null },
    ]);
    expect(
      await namesOf(sql`select conname as name from pg_constraint
        where conrelid = 'public.results'::regclass and contype = 'c' and not convalidated
          and conname in ('results_takes_office_on_check', 'results_takes_office_basis_check')`),
    ).toEqual(['results_takes_office_basis_check', 'results_takes_office_on_check']);
    const db = getTestDb();
    const { id } = await insertResult(db);
    const refused = async (values: SQL, constraint: string): Promise<void> => {
      const caught = await db
        .execute(sql`update results set ${values} where id = ${id}::uuid`)
        .then(
          () => null,
          (error: unknown) => error,
        );
      expect(databaseError(caught)).toMatchObject({ code: '23514', constraint });
    };
    await refused(sql`takes_office_basis = 'guessed'`, 'results_takes_office_basis_check');
    await refused(sql`takes_office_on = '2027-01-05'`, 'results_takes_office_on_check');
  });

  it('a roll call and a member vote have a nullable basis, checked on every row written from then on', async () => {
    const db = getTestDb();
    const { id } = await insertRollCall(db);
    await insertMemberVote(db, { rollCall: { id, measureVersionId: null } });
    for (const [table, key] of [
      ['roll_calls', 'id'],
      ['member_votes', 'roll_call_id'],
    ] as const) {
      expect(await columnsOf(table, ['vote_basis'])).toEqual([
        { name: 'vote_basis', type: 'text', nullable: 'YES', default: null },
      ]);
      const constraint = `${table}_vote_basis_check`;
      expect(
        await namesOf(sql`select conname as name from pg_constraint
          where conrelid = ${`public.${table}`}::regclass and conname = ${constraint}
            and contype = 'c' and not convalidated`),
      ).toEqual([constraint]);
      const set = (value: string): Promise<unknown> =>
        db
          .execute(
            sql`update ${sql.identifier(table)} set vote_basis = ${value}
                where ${sql.identifier(key)} = ${id}::uuid`,
          )
          .then(
            () => null,
            (error: unknown) => error,
          );
      expect(databaseError(await set('guessed'))).toMatchObject({ code: '23514', constraint });
      expect(await set('tally_derived')).toBeNull();
    }
  });

  it('the seats of an office are known unless a row says otherwise', async () => {
    expect(await columnsOf('offices', ['seats_known'])).toEqual([
      { name: 'seats_known', type: 'boolean', nullable: 'NO', default: 'true' },
    ]);
  });

  it('a jurisdiction has a nullable county_gov_site that is a bare .gov address', async () => {
    const db = getTestDb();
    expect(await columnsOf('jurisdictions', ['county_gov_site'])).toEqual([
      { name: 'county_gov_site', type: 'text', nullable: 'YES', default: null },
    ]);
    const { id } = await insertJurisdiction(db);
    const set = (site: string | null) =>
      db.execute(sql`update jurisdictions set county_gov_site = ${site} where id = ${id}::uuid`);
    await set('https://fixture-county.gov/');
    await set(null);
    for (const site of ['https://fixture-county.org/', 'https://fixture-county.gov/page']) {
      const error = await set(site).then(
        () => null,
        (caught: unknown) => caught,
      );
      expect(databaseError(error), site).toMatchObject({
        code: '23514',
        constraint: 'jurisdictions_county_gov_site_check',
      });
    }
  });

  it('a jurisdiction has a nullable last day and a successor that is a jurisdiction', async () => {
    expect(await columnsOf('jurisdictions', ['ended_on', 'successor_id'])).toEqual([
      { name: 'ended_on', type: 'date', nullable: 'YES', default: null },
      { name: 'successor_id', type: 'uuid', nullable: 'YES', default: null },
    ]);
    const validated = await rows<{ validated: boolean }>(
      sql`select convalidated as validated from pg_constraint
          where conrelid = 'public.jurisdictions'::regclass
            and conname = 'jurisdictions_successor_id_fkey'`,
    );
    expect(validated).toEqual([{ validated: true }]);
  });
});

// T-contact_points (D-1125): the table, its named indexes and checks, and the wider suppressions list.
describe('the contact points migration', () => {
  const MIGRATION = '_add_contact_points';

  async function expectViolation(
    attempt: Promise<unknown>,
    code: string,
    constraint: string,
  ): Promise<void> {
    const error = await attempt.then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(databaseError(error)).toMatchObject({ code, constraint });
  }

  it(
    'applies on a database at the previous head and keeps the suppressions on file',
    { timeout: 60_000 },
    async () => {
      const source = harnessSettings().migrationsDir;
      const ours = readdirSync(source).filter((name) => name.endsWith(MIGRATION));
      expect(ours).toHaveLength(1);
      const folder = mkdtempSync(join(tmpdir(), 'os-mig-'));
      scratchFolders.push(folder);
      cpSync(source, folder, { recursive: true });
      const held = mkdtempSync(join(tmpdir(), 'os-mig-held-'));
      scratchFolders.push(held);
      const own = join(folder, ours[0] ?? '');
      cpSync(own, held, { recursive: true });
      rmSync(own, { recursive: true, force: true });
      // A later migration widens the same check once more.
      const later = readdirSync(source).filter((name) => name.endsWith('_add_people_over_time'));
      expect(later).toHaveLength(1);
      rmSync(join(folder, later[0] ?? ''), { recursive: true, force: true });
      const url = await createScratchDatabase();
      await runMigrations(url, { migrationsFolder: folder });
      const client = await connectHarnessClient(url, 'os-test-migrations');
      try {
        const suppress = (table: string): Promise<unknown> =>
          client.query(
            `insert into suppressions (id, target_table, target_key, reason)
           values (gen_random_uuid(), $1, 'fixture-key', 'other')`,
            [table],
          );
        await suppress('people');
        await expect(suppress('contact_points')).rejects.toThrow('suppressions_target_table_check');
        cpSync(held, own, { recursive: true });
        await expect(runMigrations(url, { migrationsFolder: folder })).resolves.toMatchObject({
          applied: 1,
        });
        await suppress('contact_points');
        const kept = await client.query(`select 1 from suppressions where target_table = 'people'`);
        expect(kept.rowCount).toBe(1);
        const validated = await client.query<{ convalidated: boolean }>(
          `select convalidated from pg_constraint where conname = 'suppressions_target_table_check'`,
        );
        expect(validated.rows).toEqual([{ convalidated: true }]);
        const constraints = await client.query<{ name: string }>(
          `select conname as name from pg_constraint
         where conrelid = 'contact_points'::regclass and contype <> 'n' order by conname`,
        );
        expect(constraints.rows.map((row) => row.name)).toEqual([
          'contact_points_confirmation_check',
          'contact_points_desk_check',
          'contact_points_jurisdiction_id_fkey',
          'contact_points_kind_check',
          'contact_points_office_id_fkey',
          'contact_points_office_type_id_fkey',
          'contact_points_owner_check',
          'contact_points_pkey',
          'contact_points_source_key_key',
          'contact_points_source_page_check',
          'contact_points_source_url_check',
        ]);
        const indexes = await client.query<{ name: string }>(
          `select indexname as name from pg_indexes where tablename = 'contact_points' order by 1`,
        );
        expect(indexes.rows.map((row) => row.name)).toEqual([
          'contact_points_jurisdiction',
          'contact_points_office',
          'contact_points_pkey',
          'contact_points_source_key_key',
        ]);
      } finally {
        await client.end();
      }
    },
  );

  it('takes exactly the owner its kind names, and refuses any other value', async () => {
    const db = getTestDb();
    const office = await insertOffice(db);
    let count = 0;
    const insert = (values: Partial<NewContactPointRow>): Promise<unknown> => {
      count += 1;
      return db.insert(contactPoints).values({
        id: newId(),
        sourceKey: `fixture-contact-${String(count)}`,
        ownerKind: 'unit',
        jurisdictionId: office.jurisdictionId,
        kind: 'phone',
        value: '(336) 555-2368',
        valueKeys: ['0123456789abcdef0123456789abcdef'],
        desk: 'main_office',
        sourceUrl: 'https://unit.example.test/',
        sourcePage: 'https://unit.example.test/',
        checkedAt: '2026-12-20',
        confirmation: 'confirmed',
        ...values,
      });
    };
    const body = { ownerKind: 'body', officeTypeId: office.officeTypeId };
    const own = { ownerKind: 'office', jurisdictionId: null, officeId: office.id };
    await insert({});
    await insert(body);
    await insert(own);
    const wrong: Partial<NewContactPointRow>[] = [
      { jurisdictionId: null },
      { officeId: office.id },
      { officeTypeId: office.officeTypeId },
      { ownerKind: 'body' },
      { ...body, officeId: office.id },
      { ...own, officeId: null },
      { ...own, jurisdictionId: office.jurisdictionId },
      { ownerKind: 'person' },
    ];
    for (const values of wrong) {
      await expectViolation(insert(values), CHECK_VIOLATION, 'contact_points_owner_check');
    }
    await expectViolation(insert({ kind: 'fax' }), CHECK_VIOLATION, 'contact_points_kind_check');
    await expectViolation(
      insert({ desk: 'Office of Jane Roe' }),
      CHECK_VIOLATION,
      'contact_points_desk_check',
    );
    await expectViolation(
      insert({ confirmation: 'held' }),
      CHECK_VIOLATION,
      'contact_points_confirmation_check',
    );
    await expectViolation(
      insert({ sourceUrl: 'http://unit.example.test/' }),
      CHECK_VIOLATION,
      'contact_points_source_url_check',
    );
    await expectViolation(
      insert({ sourcePage: 'http://unit.example.test/' }),
      CHECK_VIOLATION,
      'contact_points_source_page_check',
    );
    await expectViolation(
      insert({ sourceKey: 'fixture-contact-1' }),
      UNIQUE_VIOLATION,
      'contact_points_source_key_key',
    );
  });
});

// T-office_pay_years and B-office_pay_years (D-1024): the table the pay years migration adds, its
// checks, and the loader's upsert and delete of the rows a full bundle carries.
describe('the office pay years migration', () => {
  const MIGRATION = '_add_office_pay_years';
  const CONSTRAINTS = [
    'office_pay_years_pkey',
    'office_pay_years_office_id_fkey',
    'office_pay_years_year_check',
    'office_pay_years_period_check',
    'office_pay_years_amount_check',
    'office_pay_years_basis_check',
    'office_pay_years_source_url_check',
  ];

  it('applies on a database at the previous head', { timeout: 60_000 }, async () => {
    const source = harnessSettings().migrationsDir;
    const names = readdirSync(source).filter((name) => /^[0-9]{14}_/.test(name));
    const ours = names.filter((name) => name.endsWith(MIGRATION));
    expect(ours).toHaveLength(1);
    const folder = mkdtempSync(join(tmpdir(), 'os-mig-'));
    scratchFolders.push(folder);
    cpSync(source, folder, { recursive: true });
    const own = join(folder, ours[0] ?? '');
    const held = mkdtempSync(join(tmpdir(), 'os-mig-held-'));
    scratchFolders.push(held);
    cpSync(own, held, { recursive: true });
    rmSync(own, { recursive: true, force: true });
    const url = await createScratchDatabase();
    await runMigrations(url, { migrationsFolder: folder });
    const client = await connectHarnessClient(url, 'os-test-migrations');
    try {
      const table = `select table_name from information_schema.tables
                     where table_schema = 'public' and table_name = 'office_pay_years'`;
      expect((await client.query(table)).rowCount).toBe(0);
      // The previous code's office pay columns are there and stay as they are.
      const payColumns = `select column_name from information_schema.columns
                          where table_schema = 'public' and table_name = 'offices'
                            and column_name like 'pay%' order by 1`;
      const before = (await client.query<{ column_name: string }>(payColumns)).rows;
      expect(before.length).toBeGreaterThan(0);
      cpSync(held, own, { recursive: true });
      await expect(runMigrations(url, { migrationsFolder: folder })).resolves.toMatchObject({
        applied: 1,
      });
      expect((await client.query(table)).rowCount).toBe(1);
      expect((await client.query<{ column_name: string }>(payColumns)).rows).toEqual(before);
      const found = await client.query<{ name: string }>(
        `select conname as name from pg_constraint
         where conrelid = 'office_pay_years'::regclass order by conname`,
      );
      expect(found.rows.map((row) => row.name)).toEqual([...CONSTRAINTS].sort());
      const key = await client.query<{ column_name: string }>(
        `select a.attname as column_name
         from pg_constraint c
         cross join lateral unnest(c.conkey) with ordinality as k(attnum, n)
         join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum
         where c.conname = 'office_pay_years_pkey' order by k.n`,
      );
      expect(key.rows.map((row) => row.column_name)).toEqual(['office_id', 'year', 'period']);
      const cascade = await client.query<{ confdeltype: string }>(
        `select confdeltype from pg_constraint where conname = 'office_pay_years_office_id_fkey'`,
      );
      expect(cascade.rows[0]?.confdeltype).toBe('c');
    } finally {
      await client.end();
    }
  });

  it('every check refuses a bad row', async () => {
    const db = getTestDb();
    const office = await insertOffice(db);
    type PayYearValues = {
      year: number;
      period: string;
      amount_cents: number;
      basis: string;
      source_url: string;
    };
    const insert = (values: Partial<PayYearValues>): Promise<unknown> => {
      const row: PayYearValues = {
        year: 2018,
        period: 'year',
        amount_cents: 1_250_000,
        basis: 'register',
        source_url: 'https://example.test/fixture-pay-register',
        ...values,
      };
      return db.execute(
        sql`insert into office_pay_years
              (office_id, year, period, amount_cents, basis, source_url, quote, checked_at)
            values (${office.id}::uuid, ${row.year}, ${row.period}, ${row.amount_cents},
                    ${row.basis}, ${row.source_url}, 'Fixture Office 12,500.00', now())`,
      );
    };
    const violation = async (attempt: Promise<unknown>): Promise<unknown> => {
      const caught = await attempt.then(
        () => null,
        (error: unknown) => error,
      );
      const found = databaseError(caught);
      return found === null ? null : { code: found.code, constraint: found.constraint };
    };
    await insert({});
    await insert({ year: 2019, amount_cents: 0, basis: 'statute' });
    await insert({ year: 2019, period: 'meeting', amount_cents: 10_000 });
    const refused: readonly [Partial<PayYearValues>, string][] = [
      [{ year: 2020, amount_cents: -1 }, 'office_pay_years_amount_check'],
      [{ year: 1999 }, 'office_pay_years_year_check'],
      [{ year: 2101 }, 'office_pay_years_year_check'],
      [{ year: 2020, period: 'week' }, 'office_pay_years_period_check'],
      [{ year: 2020, basis: 'estimate' }, 'office_pay_years_basis_check'],
      [
        { year: 2020, source_url: 'http://example.test/fixture-pay-register' },
        'office_pay_years_source_url_check',
      ],
    ];
    for (const [values, constraint] of refused) {
      expect(await violation(insert(values)), constraint).toEqual({
        code: CHECK_VIOLATION,
        constraint,
      });
    }
    expect(await violation(insert({}))).toEqual({
      code: UNIQUE_VIOLATION,
      constraint: 'office_pay_years_pkey',
    });
    expect(
      await rows<{ year: number; period: string; amount_cents: number }>(
        sql`select year, period, amount_cents::int as amount_cents from office_pay_years
            where office_id = ${office.id}::uuid order by year, period`,
      ),
    ).toEqual([
      { year: 2018, period: 'year', amount_cents: 1_250_000 },
      { year: 2019, period: 'meeting', amount_cents: 10_000 },
      { year: 2019, period: 'year', amount_cents: 0 },
    ]);
  });

  it('a bundle with 2018 and 2019 loads both, and the next bundle without 2018 deletes it', async () => {
    const db = getTestDb();
    await resetDb();
    await resetStorage();
    await clearStaging(db);
    const files = zzBundle({ today: '2027-02-01' });
    const officeKey = String(files.offices?.[0]?.source_key);
    const otherKey = String(files.offices?.[1]?.source_key);
    const payYear = (key: string, year: number, amount: number): Record<string, unknown> => ({
      source_key: `${key}|${String(year)}|year`,
      office_key: key,
      year,
      period: 'year',
      amount_cents: amount,
      basis: 'register',
      source_url: 'https://example.test/fixture-pay-register',
      quote: `Fixture Office ${String(year)} ${String(amount / 100)}`,
      checked_at: '2027-02-01T05:00:00.000Z',
    });
    type Stored = { key: string; year: number; amount_cents: number; quote: string };
    const stored = (): Promise<Stored[]> =>
      rows<Stored>(
        sql`select o.source_key as key, p.year, p.amount_cents::int as amount_cents, p.quote
            from office_pay_years p join offices o on o.id = p.office_id
            order by o.source_key, p.year`,
      );
    type Change = { op: string; year: string | null; before: number | null };
    const changes = (bundleId: string): Promise<Change[]> =>
      rows<Change>(
        sql`select op, row_key ->> 'year' as year, (before ->> 'amount_cents')::int as before
            from bundle_changes
            where bundle_id = ${bundleId}::uuid and table_name = 'office_pay_years'
            order by row_key ->> 'year', op`,
      );
    const payColumns = (): Promise<Record<string, unknown>[]> =>
      rows(
        sql`select pay_annual_cents, pay_amount_cents, pay_period from offices
            where source_key = ${officeKey}`,
      );

    files.office_pay_years = [
      payYear(officeKey, 2018, 1_200_000),
      payYear(officeKey, 2019, 1_250_000),
      payYear(otherKey, 2018, 900_000),
    ];
    const first = await loadFixture(db, {
      version: fixtureVersion('2027-02-01T06:00:00Z', 'full'),
      files,
      geometry: zzGeometry(),
    });
    expect(first.result.status).toBe('loaded');
    const loaded = [
      { key: officeKey, year: 2018, amount_cents: 1_200_000, quote: 'Fixture Office 2018 12000' },
      { key: officeKey, year: 2019, amount_cents: 1_250_000, quote: 'Fixture Office 2019 12500' },
      { key: otherKey, year: 2018, amount_cents: 900_000, quote: 'Fixture Office 2018 9000' },
    ];
    expect(await stored()).toEqual(loaded);
    expect(await changes(first.bundleId)).toEqual([
      { op: 'insert', year: '2018', before: null },
      { op: 'insert', year: '2018', before: null },
      { op: 'insert', year: '2019', before: null },
    ]);
    const currentPay = await payColumns();

    // The next bundle drops the first office's 2018 and corrects its 2019; the other office keeps its year.
    files.office_pay_years = [
      payYear(officeKey, 2019, 1_300_000),
      payYear(otherKey, 2018, 900_000),
    ];
    const second = await loadFixture(db, {
      version: fixtureVersion('2027-02-02T06:00:00Z', 'full'),
      files,
      geometry: zzGeometry(),
    });
    expect(second.result.status).toBe('loaded');
    expect(await stored()).toEqual([
      { key: officeKey, year: 2019, amount_cents: 1_300_000, quote: 'Fixture Office 2019 13000' },
      { key: otherKey, year: 2018, amount_cents: 900_000, quote: 'Fixture Office 2018 9000' },
    ]);
    expect(await changes(second.bundleId)).toEqual([
      { op: 'delete', year: '2018', before: 1_200_000 },
      { op: 'update', year: '2019', before: 1_250_000 },
    ]);
    // The office's current pay columns are the offices file's alone.
    expect(await payColumns()).toEqual(currentPay);

    // A bundle without the file leaves the years as they are.
    delete files.office_pay_years;
    const third = await loadFixture(db, {
      version: fixtureVersion('2027-02-03T06:00:00Z', 'full'),
      files,
      geometry: zzGeometry(),
    });
    expect(third.result.status).toBe('loaded');
    expect(await changes(third.bundleId)).toEqual([]);
    expect((await stored()).map((row) => [row.key, row.year])).toEqual([
      [officeKey, 2019],
      [otherKey, 2018],
    ]);

    // A revert of the third, then the second load puts the deleted year and the earlier amount back.
    await revertBundle(db, third.bundleId, new Date('2027-02-04T06:00:00Z'));
    await revertBundle(db, second.bundleId, new Date('2027-02-04T07:00:00Z'));
    expect(await stored()).toEqual(loaded);
  });

  it('a pay year whose office the bundle lacks is refused by the references gate', async () => {
    const db = getTestDb();
    await resetDb();
    await resetStorage();
    await clearStaging(db);
    const files = zzBundle({ today: '2027-02-01' });
    files.office_pay_years = [
      {
        source_key: 'zz-fixture-no-such-office|2018|year',
        office_key: 'zz-fixture-no-such-office',
        year: 2018,
        period: 'year',
        amount_cents: 1_200_000,
        basis: 'statute',
        source_url: 'https://example.test/fixture-pay-statute',
        quote: 'Fixture salary 12,000',
        checked_at: '2027-02-01T05:00:00.000Z',
      },
    ];
    const { result } = await loadFixture(db, {
      version: fixtureVersion('2027-02-05T06:00:00Z', 'full'),
      files,
      geometry: zzGeometry(),
    });
    expect(result.status).toBe('rejected');
    expect(await rows(sql`select 1 from office_pay_years`)).toEqual([]);
  });
});

describe('the candidate tables', () => {
  async function failureOf(attempt: Promise<unknown>): Promise<unknown> {
    return attempt.then(
      () => null,
      (caught: unknown) => caught,
    );
  }

  async function expectViolation(
    attempt: Promise<unknown>,
    code: string,
    constraint: string,
  ): Promise<void> {
    expect(databaseError(await failureOf(attempt))).toMatchObject({ code, constraint });
  }

  function insertClaimRow(
    userId: string,
    personId: string,
    status = 'pending',
    id: string = newId(),
  ): Promise<unknown> {
    return getTestDb().execute(
      sql`insert into claims (id, user_id, person_id, website, sender_email, code, status)
          values (${id}::uuid, ${userId}::uuid, ${personId}::uuid,
                  'https://campaign.example.test', 'press@campaign.example.test', 'FIXT-2345',
                  ${status})`,
    );
  }

  function insertMerge(
    fromPersonId: string,
    toPersonId: string,
    values: { id?: string; kind?: string; adminId?: string | null } = {},
  ): Promise<unknown> {
    return getTestDb().execute(
      sql`insert into person_merges (id, kind, from_person_id, to_person_id, admin_id)
          values (${values.id ?? newId()}::uuid, ${values.kind ?? 'merge'}, ${fromPersonId}::uuid,
                  ${toPersonId}::uuid, ${values.adminId ?? null}::uuid)`,
    );
  }

  it('the partial indexes keep their conditions and the merge row defaults its moved list', async () => {
    const partial = await rows<{ name: string; indexdef: string }>(
      sql`select indexname as name, indexdef from pg_indexes
          where schemaname = 'public'
            and indexname in ('claims_one_pending', 'claims_one_approved_user',
                              'claims_one_approved_person', 'claims_queue', 'claims_user',
                              'help_offers_candidate')
          order by indexname`,
    );
    expect(partial.map((index) => [index.name, index.indexdef])).toEqual([
      [
        'claims_one_approved_person',
        "CREATE UNIQUE INDEX claims_one_approved_person ON public.claims USING btree (person_id) WHERE (status = 'approved'::text)",
      ],
      [
        'claims_one_approved_user',
        "CREATE UNIQUE INDEX claims_one_approved_user ON public.claims USING btree (user_id) WHERE (status = 'approved'::text)",
      ],
      [
        'claims_one_pending',
        "CREATE UNIQUE INDEX claims_one_pending ON public.claims USING btree (user_id) WHERE (status = 'pending'::text)",
      ],
      [
        'claims_queue',
        "CREATE INDEX claims_queue ON public.claims USING btree (id) WHERE (status = 'pending'::text)",
      ],
      ['claims_user', 'CREATE INDEX claims_user ON public.claims USING btree (user_id, id DESC)'],
      [
        'help_offers_candidate',
        'CREATE INDEX help_offers_candidate ON public.help_offers USING btree (candidate_user_id, created_at DESC)',
      ],
    ]);
    const db = getTestDb();
    const from = await insertPerson(db);
    const to = await insertPerson(db);
    const id = newId();
    await insertMerge(from.id, to.id, { id });
    const [merge] = await rows<{ moved: string }>(
      sql`select moved::text as moved from person_merges where id = ${id}::uuid`,
    );
    expect(merge?.moved).toBe('{}');
  });

  it('claims enforce one pending claim per user', async () => {
    const db = getTestDb();
    const user = await insertUser(db);
    const first = await insertPerson(db);
    const second = await insertPerson(db);
    await insertClaimRow(user.id, first.id);
    await expectViolation(insertClaimRow(user.id, second.id), '23505', 'claims_one_pending');
    // A decided claim does not hold the slot.
    await insertClaimRow(user.id, second.id, 'rejected');
  });

  it('one approved claim per person', async () => {
    const db = getTestDb();
    const person = await insertPerson(db);
    const first = await insertUser(db);
    const second = await insertUser(db);
    await insertClaimRow(first.id, person.id, 'approved');
    await expectViolation(
      insertClaimRow(second.id, person.id, 'approved'),
      '23505',
      'claims_one_approved_person',
    );
    const other = await insertPerson(db);
    await expectViolation(
      insertClaimRow(first.id, other.id, 'approved'),
      '23505',
      'claims_one_approved_user',
    );
  });

  it('claim status is checked', async () => {
    const db = getTestDb();
    const user = await insertUser(db);
    const person = await insertPerson(db);
    await expectViolation(
      insertClaimRow(user.id, person.id, 'unknown'),
      '23514',
      'claims_status_check',
    );
    await insertClaimRow(user.id, person.id, 'revoked');
  });

  it('a claim needs its website, sender address and code', async () => {
    const db = getTestDb();
    const user = await insertUser(db);
    const person = await insertPerson(db);
    const withoutCode = failureOf(
      db.execute(
        sql`insert into claims (id, user_id, person_id, website, sender_email)
            values (${newId()}::uuid, ${user.id}::uuid, ${person.id}::uuid,
                    'https://campaign.example.test', 'press@campaign.example.test')`,
      ),
    );
    expect(databaseError(await withoutCode)).toMatchObject({ code: '23502', column: 'code' });
    const withoutWebsite = failureOf(
      db.execute(
        sql`insert into claims (id, user_id, person_id, sender_email, code)
            values (${newId()}::uuid, ${user.id}::uuid, ${person.id}::uuid,
                    'press@campaign.example.test', 'FIXT-2345')`,
      ),
    );
    expect(databaseError(await withoutWebsite)).toMatchObject({ code: '23502', column: 'website' });
    const withoutSender = failureOf(
      db.execute(
        sql`insert into claims (id, user_id, person_id, website, code)
            values (${newId()}::uuid, ${user.id}::uuid, ${person.id}::uuid,
                    'https://campaign.example.test', 'FIXT-2345')`,
      ),
    );
    expect(databaseError(await withoutSender)).toMatchObject({
      code: '23502',
      column: 'sender_email',
    });
  });

  it('a help offer to oneself fails', async () => {
    const db = getTestDb();
    const user = await insertUser(db);
    await expectViolation(
      db.execute(
        sql`insert into help_offers (user_id, candidate_user_id)
            values (${user.id}::uuid, ${user.id}::uuid)`,
      ),
      '23514',
      'help_offers_not_self_check',
    );
  });

  it('a merge of a person into itself fails', async () => {
    const db = getTestDb();
    const person = await insertPerson(db);
    await expectViolation(
      insertMerge(person.id, person.id),
      '23514',
      'person_merges_distinct_check',
    );
    const other = await insertPerson(db);
    await expectViolation(
      insertMerge(person.id, other.id, { kind: 'rename' }),
      '23514',
      'person_merges_kind_check',
    );
  });

  it('deleting an admin keeps the merge row', async () => {
    const db = getTestDb();
    const admin = await insertUser(db, { role: 'admin' });
    const from = await insertPerson(db);
    const to = await insertPerson(db);
    const id = newId();
    await insertMerge(from.id, to.id, { id, kind: 'split', adminId: admin.id });
    await db.execute(sql`delete from users where id = ${admin.id}::uuid`);
    const merges = await rows<{ admin_id: string | null; kind: string }>(
      sql`select admin_id::text, kind from person_merges where id = ${id}::uuid`,
    );
    expect(merges).toEqual([{ admin_id: null, kind: 'split' }]);
  });

  it('deleting a user removes their claims and help offers on both sides', async () => {
    const db = getTestDb();
    const user = await insertUser(db);
    const other = await insertUser(db);
    const third = await insertUser(db);
    const admin = await insertUser(db, { role: 'admin' });
    const person = await insertPerson(db);
    const decidedClaim = newId();
    await insertClaimRow(user.id, person.id);
    await insertClaimRow(other.id, person.id, 'rejected', decidedClaim);
    await db.execute(
      sql`update claims set decided_by = ${admin.id}::uuid, decided_at = now()
          where id = ${decidedClaim}::uuid`,
    );
    await db.execute(
      sql`insert into help_offers (user_id, candidate_user_id)
          values (${user.id}::uuid, ${other.id}::uuid), (${other.id}::uuid, ${user.id}::uuid),
                 (${other.id}::uuid, ${third.id}::uuid)`,
    );

    await db.execute(sql`delete from users where id = ${user.id}::uuid`);
    await db.execute(sql`delete from users where id = ${admin.id}::uuid`);

    const claimsLeft = await rows<{ user_id: string; decided_by: string | null }>(
      sql`select user_id::text, decided_by::text from claims`,
    );
    expect(claimsLeft).toEqual([{ user_id: other.id, decided_by: null }]);
    const offersLeft = await rows<{ user_id: string; candidate_user_id: string }>(
      sql`select user_id::text, candidate_user_id::text from help_offers`,
    );
    expect(offersLeft).toEqual([{ user_id: other.id, candidate_user_id: third.id }]);
  });

  it('survey counts accept only the one question and two answers', async () => {
    const db = getTestDb();
    await db.execute(
      sql`insert into survey_counts (month, question, answer, n)
          values ('2026-06-01', 'filed_using_app', 'yes', 1), ('2026-06-01', 'filed_using_app', 'no', 1)`,
    );
    await expectViolation(
      db.execute(
        sql`insert into survey_counts (month, question, answer, n)
            values ('2026-06-01', 'job_class', 'yes', 1)`,
      ),
      '23514',
      'survey_counts_question_check',
    );
    await expectViolation(
      db.execute(
        sql`insert into survey_counts (month, question, answer, n)
            values ('2026-06-01', 'filed_using_app', 'maybe', 1)`,
      ),
      '23514',
      'survey_counts_answer_check',
    );
    // The tally statement of T-survey_counts adds to the month's row.
    await db.execute(
      sql`insert into survey_counts (month, question, answer, n)
          values ('2026-06-01', 'filed_using_app', 'yes', 1)
          on conflict (month, question, answer) do update set n = survey_counts.n + 1`,
    );
    const counts = await rows<{ answer: string; n: number }>(
      sql`select answer, n from survey_counts order by answer`,
    );
    expect(counts).toEqual([
      { answer: 'no', n: 1 },
      { answer: 'yes', n: 2 },
    ]);
  });
});

describe('the win benchmarks migration', () => {
  const MIGRATION = '_add_money_win_benchmarks';

  async function violation(attempt: Promise<unknown>): Promise<unknown> {
    const caught = await attempt.then(
      () => null,
      (error: unknown) => error,
    );
    const found = databaseError(caught);
    return found === null ? null : { code: found.code, constraint: found.constraint };
  }

  it('applies on a database at the previous head', { timeout: 60_000 }, async () => {
    const source = harnessSettings().migrationsDir;
    const names = readdirSync(source).filter((name) => /^[0-9]{14}_/.test(name));
    const ours = names.filter((name) => name.endsWith(MIGRATION));
    expect(ours).toHaveLength(1);
    const folder = mkdtempSync(join(tmpdir(), 'os-mig-'));
    scratchFolders.push(folder);
    cpSync(source, folder, { recursive: true });
    const own = join(folder, ours[0] ?? '');
    const held = mkdtempSync(join(tmpdir(), 'os-mig-held-'));
    scratchFolders.push(held);
    cpSync(own, held, { recursive: true });
    rmSync(own, { recursive: true, force: true });
    // The previous head: every migration that sorts before this one.
    for (const name of names.filter((other) => other > (ours[0] ?? ''))) {
      rmSync(join(folder, name), { recursive: true, force: true });
    }
    const url = await createScratchDatabase();
    await runMigrations(url, { migrationsFolder: folder });
    const client = await connectHarnessClient(url, 'os-test-migrations');
    try {
      const table = `select count(*)::int as n from information_schema.tables
                     where table_name = 'money_win_benchmarks'`;
      expect((await client.query<{ n: number }>(table)).rows[0]?.n).toBe(0);
      cpSync(held, own, { recursive: true });
      await expect(runMigrations(url, { migrationsFolder: folder })).resolves.toMatchObject({
        applied: 1,
      });
      expect((await client.query<{ n: number }>(table)).rows[0]?.n).toBe(1);
      const found = await client.query<{ name: string }>(
        `select conname as name from pg_constraint
         where conrelid = 'money_win_benchmarks'::regclass order by conname`,
      );
      expect(found.rows.map((row) => row.name)).toEqual(
        [
          'money_win_benchmarks_pkey',
          'money_win_benchmarks_source_key_key',
          'money_win_benchmarks_group_key',
          'money_win_benchmarks_scope_check',
          'money_win_benchmarks_group_check',
          'money_win_benchmarks_median_check',
          'money_win_benchmarks_cycles_check',
          'money_win_benchmarks_office_type_id_fkey',
        ].sort(),
      );
      const columns = await client.query<{ name: string; nullable: string }>(
        `select column_name as name, is_nullable as nullable from information_schema.columns
         where table_name = 'money_person_cycles'
           and column_name in ('candidate_contributions_cents', 'candidate_loans_cents')
         order by column_name`,
      );
      expect(columns.rows).toEqual([
        { name: 'candidate_contributions_cents', nullable: 'YES' },
        { name: 'candidate_loans_cents', nullable: 'YES' },
      ]);
    } finally {
      await client.end();
    }
  });

  it("the previous code's person cycle insert, which names neither column, stores both as null", async () => {
    const db = getTestDb();
    const person = await insertPerson(db);
    const id = newId();
    await db.execute(
      sql`insert into money_person_cycles (id, source_key, person_id, scope, cycle, role, window_first_cycle,
                                           linked_committees, candidate_ids, candidate_ids_checked,
                                           campaign_report_filed, coverage, checked_at)
          values (${id}::uuid, ${`${person.sourceKey}|federal|2026`}, ${person.id}::uuid, 'federal', 2026,
                  'officeholder', 2026, '[]'::jsonb, '{}'::text[], false, false, 'no_committee_link', now())`,
    );
    expect(
      await rows<{ c: unknown; l: unknown }>(
        sql`select candidate_contributions_cents as c, candidate_loans_cents as l
            from money_person_cycles where id = ${id}::uuid`,
      ),
    ).toEqual([{ c: null, l: null }]);
    expect(await violation(insertMoneyPersonCycle(db, { candidateLoansCents: -1 }))).toEqual({
      code: '23514',
      constraint: 'money_person_cycles_own_check',
    });
  });

  it('money_win_benchmarks stores a state and a national row, and every check rejects a bad one', async () => {
    const db = getTestDb();
    await insertMoneyWinBenchmark(db);
    await insertMoneyWinBenchmark(db, {
      state: null,
      sample: 4,
      medianReceiptsCents: null,
      cycles: [2026],
    });
    const bad: [Parameters<typeof insertMoneyWinBenchmark>[1], string][] = [
      [{ state: 'YY', sample: 4 }, 'money_win_benchmarks_median_check'],
      [{ state: 'YY', medianReceiptsCents: null }, 'money_win_benchmarks_median_check'],
      [{ state: 'YY', medianReceiptsCents: -1 }, 'money_win_benchmarks_median_check'],
      [{ state: 'YY', groupLevel: 'national' }, 'money_win_benchmarks_group_check'],
      [{ state: 'YY', groupLevel: 'county' }, 'money_win_benchmarks_group_check'],
      [{ state: 'YY', cycles: [] }, 'money_win_benchmarks_cycles_check'],
      [{ state: 'YY', cycles: [2026, 2024, 2022] }, 'money_win_benchmarks_cycles_check'],
      [{ state: 'YY', scope: 'zz' }, 'money_win_benchmarks_scope_check'],
      [
        { state: 'ZZ', sourceKey: 'federal|us-house|ZZ|2026|again' },
        'money_win_benchmarks_group_key',
      ],
      [
        { state: 'YY', officeTypeId: 'zz-no-such-type' },
        'money_win_benchmarks_office_type_id_fkey',
      ],
    ];
    for (const [overrides, constraint] of bad) {
      const found = (await violation(insertMoneyWinBenchmark(db, overrides))) as {
        constraint?: unknown;
      } | null;
      expect(found?.constraint).toBe(constraint);
    }
  });
});

describe('the position summaries migration', () => {
  const MIGRATION = '_add_position_summaries';

  async function violation(attempt: Promise<unknown>): Promise<unknown> {
    const caught = await attempt.then(
      () => null,
      (error: unknown) => error,
    );
    const found = databaseError(caught);
    return found === null ? null : { code: found.code, constraint: found.constraint };
  }

  it('applies on a database at the previous head', { timeout: 60_000 }, async () => {
    const source = harnessSettings().migrationsDir;
    const names = readdirSync(source).filter((name) => /^[0-9]{14}_/.test(name));
    const ours = names.filter((name) => name.endsWith(MIGRATION));
    expect(ours).toHaveLength(1);
    const folder = mkdtempSync(join(tmpdir(), 'os-mig-'));
    scratchFolders.push(folder);
    cpSync(source, folder, { recursive: true });
    const own = join(folder, ours[0] ?? '');
    const held = mkdtempSync(join(tmpdir(), 'os-mig-held-'));
    scratchFolders.push(held);
    cpSync(own, held, { recursive: true });
    rmSync(own, { recursive: true, force: true });
    const url = await createScratchDatabase();
    await runMigrations(url, { migrationsFolder: folder });
    const client = await connectHarnessClient(url, 'os-test-migrations');
    try {
      const table = `select count(*)::int as n from information_schema.tables
                     where table_name = 'position_summaries'`;
      expect((await client.query<{ n: number }>(table)).rows[0]?.n).toBe(0);
      cpSync(held, own, { recursive: true });
      await expect(runMigrations(url, { migrationsFolder: folder })).resolves.toMatchObject({
        applied: 1,
      });
      expect((await client.query<{ n: number }>(table)).rows[0]?.n).toBe(1);
      const found = await client.query<{ name: string; kind: string; rule: string }>(
        `select conname as name, contype::text as kind, confdeltype::text as rule from pg_constraint
         where conrelid = 'position_summaries'::regclass order by conname`,
      );
      expect(found.rows).toEqual([
        { name: 'position_summaries_hash_check', kind: 'c', rule: ' ' },
        { name: 'position_summaries_issue_id_fkey', kind: 'f', rule: 'a' },
        { name: 'position_summaries_pair_key', kind: 'u', rule: ' ' },
        { name: 'position_summaries_person_id_fkey', kind: 'f', rule: 'c' },
        { name: 'position_summaries_pkey', kind: 'p', rule: ' ' },
        { name: 'position_summaries_sentences_check', kind: 'c', rule: ' ' },
        { name: 'position_summaries_source_key_key', kind: 'u', rule: ' ' },
        { name: 'position_summaries_tier_check', kind: 'c', rule: ' ' },
      ]);
    } finally {
      await client.end();
    }
  });

  it('position_summaries stores a summary, refuses each bad row and follows its person', async () => {
    const db = getTestDb();
    const person = await insertPerson(db);
    const ref = { id: person.id, sourceKey: person.sourceKey };
    const stored = await insertPositionSummary(db, { person: ref });
    expect(stored.tier).toBe(1);
    const other = await insertPerson(db);
    const otherRef = { id: other.id, sourceKey: other.sourceKey };
    const bad: [Parameters<typeof insertPositionSummary>[1], string][] = [
      [{ person: otherRef, tier: 5 }, 'position_summaries_tier_check'],
      [{ person: otherRef, tier: 0 }, 'position_summaries_tier_check'],
      [{ person: otherRef, inputHash: 'A'.repeat(64) }, 'position_summaries_hash_check'],
      [{ person: otherRef, inputHash: 'a'.repeat(63) }, 'position_summaries_hash_check'],
      [{ person: otherRef, sentences: [] }, 'position_summaries_sentences_check'],
      [
        { person: otherRef, sentences: Array(5).fill({ text: 'Fixture.', cites: ['k'] }) },
        'position_summaries_sentences_check',
      ],
      [{ person: ref, sourceKey: `${person.sourceKey}|again` }, 'position_summaries_pair_key'],
      [{ person: otherRef, issueId: 'zz-no-such-issue' }, 'position_summaries_issue_id_fkey'],
    ];
    for (const [overrides, constraint] of bad) {
      const found = (await violation(insertPositionSummary(db, overrides))) as {
        constraint?: unknown;
      } | null;
      expect(found?.constraint).toBe(constraint);
    }
    await db.execute(sql`delete from people where id = ${person.id}::uuid`);
    expect(await rows(sql`select 1 from position_summaries where id = ${stored.id}::uuid`)).toEqual(
      [],
    );
  });
});

describe('the office rank columns migration', () => {
  const MIGRATION = '_add_office_rank_columns';
  const COLUMNS = [
    { name: 'confidence_factor', type: 'numeric', nullable: 'YES' },
    { name: 'effective_hourly_cents', type: 'bigint', nullable: 'YES' },
    { name: 'overall_base', type: 'numeric', nullable: 'YES' },
    { name: 'pay_factor', type: 'numeric', nullable: 'YES' },
    { name: 'pay_sort_basis', type: 'text', nullable: 'YES' },
    { name: 'pay_sort_cents', type: 'bigint', nullable: 'YES' },
    { name: 'record_activity', type: 'integer', nullable: 'YES' },
    { name: 'relevance_basis', type: 'text', nullable: 'YES' },
    { name: 'retention_only', type: 'boolean', nullable: 'YES' },
    { name: 'term_pay_cents', type: 'bigint', nullable: 'YES' },
  ];
  const COLUMN_LIST = COLUMNS.map((column) => column.name).join(', ');
  const INDEXES = [
    {
      name: 'offices_state_overall',
      def: 'CREATE INDEX offices_state_overall ON public.offices USING btree (state, overall_base DESC NULLS LAST, id) WHERE ((retired_at IS NULL) AND (NOT placeholder))',
    },
    {
      name: 'offices_state_pay_hourly',
      def: 'CREATE INDEX offices_state_pay_hourly ON public.offices USING btree (state, effective_hourly_cents DESC NULLS LAST, id) WHERE (retired_at IS NULL)',
    },
    {
      name: 'offices_state_pay_sort',
      def: 'CREATE INDEX offices_state_pay_sort ON public.offices USING btree (state, pay_sort_cents DESC NULLS LAST, id) WHERE (retired_at IS NULL)',
    },
    {
      name: 'offices_state_pay_term',
      def: 'CREATE INDEX offices_state_pay_term ON public.offices USING btree (state, term_pay_cents DESC NULLS LAST, id) WHERE (retired_at IS NULL)',
    },
  ];
  const ALL_NULL = Object.fromEntries(COLUMNS.map((column) => [column.name, null]));

  async function violation(attempt: Promise<unknown>): Promise<unknown> {
    const caught = await attempt.then(
      () => null,
      (error: unknown) => error,
    );
    const found = databaseError(caught);
    return found === null ? null : { code: found.code, constraint: found.constraint };
  }

  // The previous code's office insert: it names none of the new columns.
  const PREVIOUS_INSERT = `insert into offices (id, source_key, slug, jurisdiction_id, district_id,
                                                office_type_id, state, title, placeholder)
                           values ($1::uuid, $2, $3, $4::uuid, $5::uuid,
                                   (select id from office_types order by id limit 1), 'ZZ',
                                   'Fixture Office', $6)`;

  it(
    'applies on a database at the previous head with offices in it',
    { timeout: 60_000 },
    async () => {
      const source = harnessSettings().migrationsDir;
      const names = readdirSync(source).filter((name) => /^[0-9]{14}_/.test(name));
      const ours = names.filter((name) => name.endsWith(MIGRATION));
      expect(ours).toHaveLength(1);
      const folder = mkdtempSync(join(tmpdir(), 'os-mig-'));
      scratchFolders.push(folder);
      cpSync(source, folder, { recursive: true });
      const own = join(folder, ours[0] ?? '');
      const held = mkdtempSync(join(tmpdir(), 'os-mig-held-'));
      scratchFolders.push(held);
      cpSync(own, held, { recursive: true });
      rmSync(own, { recursive: true, force: true });
      // The previous head: every migration that sorts before this one.
      for (const name of names.filter((other) => other > (ours[0] ?? ''))) {
        rmSync(join(folder, name), { recursive: true, force: true });
      }
      const url = await createScratchDatabase();
      await runMigrations(url, { migrationsFolder: folder });
      const client = await connectHarnessClient(url, 'os-test-migrations');
      try {
        const jurisdictionId = newId();
        const districtId = newId();
        await client.query(
          `insert into jurisdictions (id, source_key, kind, name, state)
         values ($1::uuid, 'fixture:jurisdictions:rank', 'county', 'Fixture County', 'ZZ')`,
          [jurisdictionId],
        );
        await client.query(
          `insert into districts (id, source_key, jurisdiction_id, name, level, geometry_quality)
         values ($1::uuid, 'fixture:districts:rank', $2::uuid, 'Fixture District', 'county',
                 'county_approx')`,
          [districtId, jurisdictionId],
        );
        const before = [newId(), newId()];
        for (const [index, id] of before.entries()) {
          await client.query(PREVIOUS_INSERT, [
            id,
            `fixture:offices:rank-${String(index)}`,
            `fixture-office-rank-${String(index)}`,
            jurisdictionId,
            districtId,
            index === 1,
          ]);
        }
        const columns = `select column_name as name, data_type as type, is_nullable as nullable
                       from information_schema.columns
                       where table_schema = 'public' and table_name = 'offices'
                         and column_name = any($1::text[])
                       order by column_name`;
        const columnNames = [COLUMNS.map((column) => column.name)];
        expect((await client.query(columns, columnNames)).rowCount).toBe(0);
        cpSync(held, own, { recursive: true });
        await expect(runMigrations(url, { migrationsFolder: folder })).resolves.toMatchObject({
          applied: 1,
        });
        expect((await client.query(columns, columnNames)).rows).toEqual(COLUMNS);
        const checks = await client.query<{ name: string; validated: boolean }>(
          `select conname as name, convalidated as validated from pg_constraint
         where conrelid = 'public.offices'::regclass
           and conname in ('offices_pay_sort_basis_check', 'offices_relevance_basis_check')
         order by conname`,
        );
        expect(checks.rows).toEqual([
          { name: 'offices_pay_sort_basis_check', validated: true },
          { name: 'offices_relevance_basis_check', validated: true },
        ]);
        const indexes = await client.query<{ name: string; def: string }>(
          `select indexname as name, indexdef as def from pg_indexes
         where schemaname = 'public' and indexname = any($1::text[]) order by indexname`,
          [INDEXES.map((index) => index.name)],
        );
        expect(indexes.rows).toEqual(INDEXES);
        // The offices already there gain the columns as null, and the previous code still writes
        // and reads offices without naming them.
        const after = newId();
        await client.query(PREVIOUS_INSERT, [
          after,
          'fixture:offices:rank-after',
          'fixture-office-rank-after',
          jurisdictionId,
          districtId,
          false,
        ]);
        const stored = await client.query(
          `select ${COLUMN_LIST} from offices where id = any($1::uuid[])`,
          [[...before, after]],
        );
        expect(stored.rows).toEqual([ALL_NULL, ALL_NULL, ALL_NULL]);
        const previousRead = await client.query<{ n: number }>(
          `select count(*)::int as n from offices
         where state = 'ZZ' and retired_at is null and rank_base is null and ease is null`,
        );
        expect(previousRead.rows[0]?.n).toBe(3);
      } finally {
        await client.end();
      }
    },
  );

  it('the factory leaves every new column null and the checks refuse an unknown basis', async () => {
    const db = getTestDb();
    const office = await insertOffice(db);
    expect(
      await rows(
        sql`select confidence_factor, effective_hourly_cents, overall_base, pay_factor,
                   pay_sort_basis, pay_sort_cents, record_activity, relevance_basis,
                   retention_only, term_pay_cents
            from offices where id = ${office.id}::uuid`,
      ),
    ).toEqual([ALL_NULL]);
    const filled = await insertOffice(db, {
      paySortCents: 5_294_100,
      paySortBasis: 'up_to',
      termPayCents: 21_176_400,
      effectiveHourlyCents: 2_545,
      payFactor: '0.9455547707284595',
      relevanceBasis: 'record_activity',
      confidenceFactor: '0.95',
      overallBase: '0.2599536904838632',
      retentionOnly: false,
      recordActivity: 7,
    });
    expect(filled).toMatchObject({
      paySortCents: 5_294_100,
      paySortBasis: 'up_to',
      payFactor: '0.9455547707284595',
      relevanceBasis: 'record_activity',
      overallBase: '0.2599536904838632',
      retentionOnly: false,
      recordActivity: 7,
    });
    for (const basis of ['annual', 'up_to']) {
      await expect(insertOffice(db, { paySortBasis: basis })).resolves.toMatchObject({
        paySortBasis: basis,
      });
    }
    for (const basis of ['quoted', 'record_activity', 'default']) {
      await expect(insertOffice(db, { relevanceBasis: basis })).resolves.toMatchObject({
        relevanceBasis: basis,
      });
    }
    expect(await violation(insertOffice(db, { paySortBasis: 'per_meeting' }))).toEqual({
      code: CHECK_VIOLATION,
      constraint: 'offices_pay_sort_basis_check',
    });
    expect(await violation(insertOffice(db, { relevanceBasis: 'guessed' }))).toEqual({
      code: CHECK_VIOLATION,
      constraint: 'offices_relevance_basis_check',
    });
  });

  it("each new sort's statement reads its index", async () => {
    const db = getTestDb();
    const jurisdiction = await insertJurisdiction(db, { state: 'ZZ' });
    for (const [index, cents] of [5_000_000, 1_800_000, 0].entries()) {
      await insertOffice(db, {
        jurisdictionId: jurisdiction.id,
        paySortCents: cents,
        paySortBasis: 'annual',
        termPayCents: cents * 4,
        effectiveHourlyCents: Math.round(cents / 2080),
        overallBase: String(0.9 - index * 0.3),
      });
    }
    await insertOffice(db, { jurisdictionId: jurisdiction.id });
    await insertOffice(db, { jurisdictionId: jurisdiction.id, placeholder: true });
    const keys: Record<string, SQL> = {
      offices_state_pay_sort: sql`o.pay_sort_cents`,
      offices_state_pay_term: sql`o.term_pay_cents`,
      offices_state_pay_hourly: sql`o.effective_hourly_cents`,
      offices_state_overall: sql`o.overall_base`,
    };
    const plans = await db.transaction(async (tx) => {
      // Only a scan that gives the rows in order is left, whatever the table's statistics are by then.
      await tx.execute(sql`set local enable_sort = off`);
      const out = new Map<string, string>();
      for (const [name, key] of Object.entries(keys)) {
        const lines = await tx.execute<Record<string, string>>(
          sql`explain select o.id from offices o
              where o.state = 'ZZ' and o.retired_at is null and not o.placeholder
              order by ${key} desc nulls last, o.id
              limit 21`,
          'objects',
        );
        out.set(name, lines.map((line) => Object.values(line).join(' ')).join('\n'));
      }
      return out;
    });
    for (const name of Object.keys(keys)) {
      expect(plans.get(name)).toMatch(new RegExp(`Index (Only )?Scan using ${name} on offices`));
    }
  });
});

describe('the record target types migration', () => {
  async function violation(attempt: Promise<unknown>): Promise<unknown> {
    const caught = await attempt.then(
      () => null,
      (error: unknown) => error,
    );
    const found = databaseError(caught);
    return found === null ? null : { code: found.code, constraint: found.constraint };
  }

  it('a committee seat dispute needs its person; an executive act dispute may have none', async () => {
    const db = getTestDb();
    const person = await insertPerson(db);
    const report = (
      targetType: string,
      targetKey: string,
      personId: string | null,
    ): Promise<unknown> =>
      db.execute(
        sql`insert into record_reports (id, channel, target_type, target_id, person_id, target_key,
                                        source_url, source_host, reason, due_at, election_window)
            values (${newId()}::uuid, 'app', ${targetType}, ${newId()}::uuid, ${personId}::uuid,
                    ${targetKey}, 'https://fixture.example.test/committees/1',
                    'fixture.example.test', 'wrong_value', '2026-06-08T00:00:00Z', false)`,
      );
    const seatKey = 'congress-committee:HSZZ|bioguide:Z000001';
    expect(await violation(report('committee_assignment', seatKey, person.id))).toBeNull();
    expect(await violation(report('committee_assignment', seatKey, null))).toEqual({
      code: CHECK_VIOLATION,
      constraint: 'record_reports_target_parts_check',
    });
    expect(await violation(report('executive_action', 'exec:ZZ:governor:1', null))).toBeNull();
    expect(await violation(report('not_a_target', 'fixture', person.id))).toEqual({
      code: CHECK_VIOLATION,
      constraint: 'record_reports_target_type_check',
    });

    const hold = (targetType: string, targetKey: string, personId: string | null) =>
      db.execute(
        sql`insert into record_holds (id, target_type, target_id, person_id, target_key, placed_by)
            values (${newId()}::uuid, ${targetType}, ${newId()}::uuid, ${personId}::uuid,
                    ${targetKey}, 'admin')`,
      );
    expect(await violation(hold('committee_assignment', seatKey, person.id))).toBeNull();
    expect(
      await violation(hold('committee_assignment', 'congress-committee:HSZZ|other', null)),
    ).toEqual({ code: CHECK_VIOLATION, constraint: 'record_holds_target_parts_check' });
    expect(await violation(hold('executive_action', 'exec:ZZ:governor:2', null))).toBeNull();

    for (const targetType of ['committee_assignment', 'executive_action']) {
      expect(
        await violation(
          db.execute(
            sql`insert into record_overrides (id, target_type, target_id, person_id, target_key, action, value)
                values (${newId()}::uuid, ${targetType}, ${newId()}::uuid, ${person.id}::uuid,
                        ${`fixture-${targetType}`}, 'withdraw',
                        ${JSON.stringify({ target_type: targetType, action: 'withdraw' })}::jsonb)`,
          ),
        ),
        targetType,
      ).toBeNull();
    }
  });
});

describe('the covering index migrations', () => {
  const INDEXES: Readonly<Record<string, string>> = {
    office_issues_issue:
      'CREATE INDEX office_issues_issue ON public.office_issues USING btree (issue_id, relevance DESC) INCLUDE (office_id)',
    office_issues_pkey:
      'CREATE UNIQUE INDEX office_issues_pkey ON public.office_issues USING btree (office_id, issue_id) INCLUDE (relevance)',
    office_powers_power:
      'CREATE INDEX office_powers_power ON public.office_powers USING btree (power_id, relevance DESC) INCLUDE (office_id)',
    offices_district:
      'CREATE INDEX offices_district ON public.offices USING btree (district_id) INCLUDE (id, retired_at, state, office_type_id, rank_base, placeholder, ease, next_filing_deadline, scale, pivot, term_factor, pay_annual_cents, pay_kind)',
    offices_state_overall:
      'CREATE INDEX offices_state_overall ON public.offices USING btree (state, overall_base DESC NULLS LAST, id) INCLUDE (ease, scale, pivot, term_factor, pay_factor, confidence_factor) WHERE ((retired_at IS NULL) AND (NOT placeholder))',
    offices_state_rank:
      'CREATE INDEX offices_state_rank ON public.offices USING btree (state, rank_base DESC NULLS LAST, id) INCLUDE (ease, scale, pivot, term_factor, placeholder, district_id, office_type_id) WHERE (retired_at IS NULL)',
    offices_state_spt:
      'CREATE INDEX offices_state_spt ON public.offices USING btree (state, (((scale * pivot) * term_factor)) DESC NULLS LAST, id) INCLUDE (scale, pivot, term_factor, placeholder) WHERE (retired_at IS NULL)',
  };

  it('keeps each index under its name with the added columns, and leaves no other behind', async () => {
    const found = await getTestDb().execute<{ name: string; def: string }>(
      sql`select indexname as name, indexdef as def from pg_indexes
          where indexname = any(${sql.param(Object.keys(INDEXES))}::text[])
             or indexname like '%\\_cover'
          order by indexname`,
      'objects',
    );
    expect(Object.fromEntries(found.map((row) => [row.name, row.def]))).toEqual(INDEXES);
  });

  it('office_issues keeps its primary key', async () => {
    const [key] = await getTestDb().execute<{ def: string }>(
      sql`select pg_get_constraintdef(oid) as def from pg_constraint
          where conrelid = 'office_issues'::regclass and contype = 'p'`,
      'objects',
    );
    expect(key?.def).toBe('PRIMARY KEY (office_id, issue_id) INCLUDE (relevance)');
  });
});

describe('the under-13 column migration', () => {
  const MIGRATION = '_add_users_under_13';

  it('applies on a database at the previous head with an account in it', async () => {
    const source = harnessSettings().migrationsDir;
    const names = readdirSync(source).filter((name) => /^[0-9]{14}_/.test(name));
    const ours = names.filter((name) => name.endsWith(MIGRATION));
    expect(ours).toHaveLength(1);
    const folder = mkdtempSync(join(tmpdir(), 'os-mig-'));
    scratchFolders.push(folder);
    // The previous head: every migration that sorts before this one.
    for (const name of names.filter((other) => other < (ours[0] ?? ''))) {
      cpSync(join(source, name), join(folder, name), { recursive: true });
    }
    const url = await createScratchDatabase();
    await runMigrations(url, { migrationsFolder: folder });
    const client = await connectHarnessClient(url, 'os-test-migrations');
    try {
      const before = newId();
      const after = newId();
      const previousInsert = `insert into users (id, status) values ($1::uuid, 'active')`;
      await client.query(previousInsert, [before]);
      cpSync(join(source, ours[0] ?? ''), join(folder, ours[0] ?? ''), { recursive: true });
      await expect(runMigrations(url, { migrationsFolder: folder })).resolves.toMatchObject({
        applied: 1,
      });
      // The previous code goes on inserting without the column.
      await client.query(previousInsert, [after]);
      const stored = await client.query<{ id: string; under_13: boolean }>(
        'select id, under_13 from users order by id',
      );
      expect(stored.rows).toEqual([before, after].sort().map((id) => ({ id, under_13: false })));
    } finally {
      await client.end();
    }
  }, 60_000);
});

describe('the restore key migration', () => {
  it(
    'applies on a database with sessions in it, which the previous code still writes',
    { timeout: 60_000 },
    async () => {
      const source = harnessSettings().migrationsDir;
      const names = readdirSync(source).filter((name) => /^[0-9]{14}_/.test(name));
      const ours = names.filter((name) => name.endsWith('_add_restore_credentials'));
      expect(ours).toHaveLength(1);
      const own = ours[0] ?? '';
      const folder = mkdtempSync(join(tmpdir(), 'os-mig-'));
      scratchFolders.push(folder);
      cpSync(source, folder, { recursive: true });
      // The previous head: every migration that sorts before this one.
      for (const name of names.filter((other) => other >= own)) {
        rmSync(join(folder, name), { recursive: true, force: true });
      }
      const url = await createScratchDatabase();
      await runMigrations(url, { migrationsFolder: folder });
      const client = await connectHarnessClient(url, 'os-test-migrations');
      // The previous code's session insert and its two deletes; none of them names a restore key.
      const insertSession = async (userId: string, tokenHash: string): Promise<string> => {
        const id = newId();
        await client.query(
          `insert into sessions (id, user_id, token_hash, platform, last_seen_at, expires_at)
           values ($1::uuid, $2::uuid, $3, 'android', now(), now() + interval '90 days')`,
          [id, userId, tokenHash],
        );
        return id;
      };
      const keyCount = async (): Promise<number | null> =>
        (await client.query('select 1 from restore_credentials')).rowCount;
      try {
        const userId = newId();
        await client.query('insert into users (id, email) values ($1::uuid, $2)', [
          userId,
          'keys@example.test',
        ]);
        const before = await insertSession(userId, 'a'.repeat(64));
        cpSync(join(source, own), join(folder, own), { recursive: true });
        await expect(runMigrations(url, { migrationsFolder: folder })).resolves.toMatchObject({
          applied: 1,
        });
        const after = await insertSession(userId, 'b'.repeat(64));
        await client.query(
          `insert into restore_credentials (credential_id, session_id, public_key)
           values ('a2V5LWE', $1::uuid, decode('01', 'hex')), ('a2V5LWI', $2::uuid, decode('02', 'hex'))`,
          [before, after],
        );
        await client.query('delete from sessions where id = $1::uuid', [before]);
        expect(await keyCount()).toBe(1);
        await client.query('delete from sessions where user_id = $1::uuid', [userId]);
        expect(await keyCount()).toBe(0);
      } finally {
        await client.end();
      }
    },
  );
});

describe('the migration of new ways in that wait', () => {
  it(
    'applies on a database with sessions in it, which the previous code still writes',
    { timeout: 60_000 },
    async () => {
      const source = harnessSettings().migrationsDir;
      const names = readdirSync(source).filter((name) => /^[0-9]{14}_/.test(name));
      const ours = names.filter((name) => name.endsWith('_add_waiting_ways_in'));
      expect(ours).toHaveLength(1);
      const own = ours[0] ?? '';
      const folder = mkdtempSync(join(tmpdir(), 'os-mig-'));
      scratchFolders.push(folder);
      cpSync(source, folder, { recursive: true });
      for (const name of names.filter((other) => other >= own)) {
        rmSync(join(folder, name), { recursive: true, force: true });
      }
      const url = await createScratchDatabase();
      await runMigrations(url, { migrationsFolder: folder });
      const client = await connectHarnessClient(url, 'os-test-migrations');
      const userId = newId();
      // The previous code's session insert; it names neither of the new columns.
      const insertSession = async (tokenHash: string): Promise<string> => {
        const id = newId();
        await client.query(
          `insert into sessions (id, user_id, token_hash, platform, last_seen_at, expires_at)
           values ($1::uuid, $2::uuid, $3, 'web', now(), now() + interval '90 days')`,
          [id, userId, tokenHash],
        );
        return id;
      };
      try {
        await client.query('insert into users (id) values ($1::uuid)', [userId]);
        await insertSession('a'.repeat(64));
        cpSync(join(source, own), join(folder, own), { recursive: true });
        await expect(runMigrations(url, { migrationsFolder: folder })).resolves.toMatchObject({
          applied: 1,
        });
        const session = await insertSession('b'.repeat(64));
        await expect(
          client.query(`update sessions set confirms = 'account' where id = $1::uuid`, [session]),
        ).rejects.toMatchObject({ constraint: 'sessions_confirms_check' });
        // Every sign-in notes the way it used, most of them for no one thing.
        await client.query('update sessions set way_since = now() where id = $1::uuid', [session]);
        // Neither an address nor a passkey, or half of one.
        await expect(
          client.query(
            `insert into waiting_ways_in (user_id, credential_id, starts_at)
             values ($1::uuid, 'a2V5LWE', now())`,
            [userId],
          ),
        ).rejects.toMatchObject({ constraint: 'waiting_ways_in_kind_check' });
        await client.query(
          `insert into waiting_ways_in (user_id, session_id, email, starts_at)
           values ($1::uuid, $2::uuid, 'waits@example.test', now())`,
          [userId, session],
        );
        // It outlives the session that asked for it, and goes with the account.
        await client.query('delete from sessions where id = $1::uuid', [session]);
        const left = await client.query('select session_id from waiting_ways_in');
        expect(left.rows).toEqual([{ session_id: null }]);
        await client.query('delete from users where id = $1::uuid', [userId]);
        expect((await client.query('select 1 from waiting_ways_in')).rowCount).toBe(0);
      } finally {
        await client.end();
      }
    },
  );
});

describe('the migration of the age of a way in', () => {
  it(
    'takes every way that is there as old as it was, and the previous code still writes',
    { timeout: 60_000 },
    async () => {
      const source = harnessSettings().migrationsDir;
      const names = readdirSync(source).filter((name) => /^[0-9]{14}_/.test(name));
      const ours = names.filter((name) => name.endsWith('_add_way_ages'));
      expect(ours).toHaveLength(1);
      const own = ours[0] ?? '';
      const folder = mkdtempSync(join(tmpdir(), 'os-mig-'));
      scratchFolders.push(folder);
      cpSync(source, folder, { recursive: true });
      for (const name of names.filter((other) => other >= own)) {
        rmSync(join(folder, name), { recursive: true, force: true });
      }
      const url = await createScratchDatabase();
      await runMigrations(url, { migrationsFolder: folder });
      const client = await connectHarnessClient(url, 'os-test-migrations');
      const userId = newId();
      // The previous code's inserts; none of them names a new column.
      const insertWays = async (subject: string, key: string, age: string): Promise<void> => {
        await client.query(
          `insert into auth_identities (user_id, provider, subject, created_at)
           values ($1::uuid, 'google', $2, now() - $3::interval)`,
          [userId, subject, age],
        );
        await client.query(
          `insert into passkeys
             (credential_id, user_id, user_handle, public_key, algorithm, transports,
              backup_eligible, backed_up, created_at)
           values ($1, $2::uuid, decode(repeat('01', 32), 'hex'), decode('01', 'hex'), -7, '{}',
                   true, true, now() - $3::interval)`,
          [key, userId, age],
        );
      };
      try {
        await client.query('insert into users (id) values ($1::uuid)', [userId]);
        await insertWays('before', 'YmVmb3Jl', '30 days');
        cpSync(join(source, own), join(folder, own), { recursive: true });
        await expect(runMigrations(url, { migrationsFolder: folder })).resolves.toMatchObject({
          applied: 1,
        });
        await insertWays('after', 'YWZ0ZXI', '0 days');
        const { rows } = await client.query(
          `select count(*)::int as ways,
                  count(*) filter (where ages_from = created_at)::int as as_old,
                  count(*) filter (where ages_from is null)::int as untold
           from (select ages_from, created_at from auth_identities
                 union all select ages_from, created_at from passkeys) ways`,
        );
        expect(rows).toEqual([{ ways: 4, as_old: 4, untold: 0 }]);
        const { rows: people } = await client.query('select links_providers from users');
        expect(people).toEqual([{ links_providers: true }]);
        await client.query(
          `insert into closed_sessions (token_hash, expires_at) values (repeat('a', 64), now())`,
        );
        await expect(
          client.query(`update closed_sessions set reason = 'other'`),
        ).rejects.toMatchObject({ constraint: 'closed_sessions_reason_check' });
      } finally {
        await client.end();
      }
    },
  );
});

describe('the ZIP districts migration', () => {
  it(
    'applies on a database with places in it, which the previous code still writes',
    { timeout: 60_000 },
    async () => {
      const source = harnessSettings().migrationsDir;
      const names = readdirSync(source).filter((name) => /^[0-9]{14}_/.test(name));
      const ours = names.filter((name) => name.endsWith('_add_zip_districts'));
      expect(ours).toHaveLength(1);
      const own = ours[0] ?? '';
      const folder = mkdtempSync(join(tmpdir(), 'os-mig-'));
      scratchFolders.push(folder);
      cpSync(source, folder, { recursive: true });
      for (const name of names.filter((other) => other >= own)) {
        rmSync(join(folder, name), { recursive: true, force: true });
      }
      const url = await createScratchDatabase();
      await runMigrations(url, { migrationsFolder: folder });
      const client = await connectHarnessClient(url, 'os-test-migrations');
      const [userId, placeId, one, two] = [newId(), newId(), newId(), newId()];
      const refused = (statement: string, constraint: string) =>
        expect(client.query(statement)).rejects.toMatchObject({ constraint });
      try {
        await client.query('insert into users (id) values ($1::uuid)', [userId]);
        await client.query(
          `insert into jurisdictions (id, source_key, kind, name, state, timezone)
           values ($1::uuid, 'test:place', 'city', 'Fixture City', 'ZZ', 'America/New_York')`,
          [placeId],
        );
        for (const id of [one, two]) {
          await client.query(
            `insert into districts (id, source_key, jurisdiction_id, level, name, geometry_quality)
             values ($1::uuid, 'test:' || $1, $2::uuid, 'local', 'Fixture District', 'county_approx')`,
            [id, placeId],
          );
        }
        const keep = (id: string) =>
          client.query(
            `insert into user_districts (user_id, district_id) values ($1::uuid, $2::uuid)`,
            [userId, id],
          );
        await keep(one);
        cpSync(join(source, own), join(folder, own), { recursive: true });
        await expect(runMigrations(url, { migrationsFolder: folder })).resolves.toMatchObject({
          applied: 1,
        });
        await keep(two);
        const { rows } = await client.query(
          'select distinct share_rank, certain_outline from user_districts',
        );
        expect(rows).toEqual([{ share_rank: null, certain_outline: null }]);
        const outline = '0'.repeat(16);
        await client.query(
          `insert into zip_districts (zip, district_id, share, outline) values ('00001', $1::uuid, 1, $2)`,
          [one, outline],
        );
        await refused('update zip_districts set share = 0', 'zip_districts_share_check');
        await refused('update zip_districts set share = 1.1', 'zip_districts_share_check');
        await refused(`update zip_districts set zip = '0000a'`, 'zip_districts_zip_check');
        await refused(`update zip_districts set outline = 'z'`, 'zip_districts_outline_check');
        await refused(
          'update user_districts set share_rank = 0',
          'user_districts_share_rank_check',
        );
        await refused(
          `update user_districts set certain_outline = '${outline}'`,
          'user_districts_certain_outline_check',
        );
        await client.query('delete from districts where id = $1::uuid', [one]);
        expect((await client.query('select 1 from zip_districts')).rowCount).toBe(0);
      } finally {
        await client.end();
      }
    },
  );
});

describe('the passkey migration', () => {
  it(
    'applies on a database with sessions and challenges in it, which the previous code still writes',
    { timeout: 60_000 },
    async () => {
      const source = harnessSettings().migrationsDir;
      const names = readdirSync(source).filter((name) => /^[0-9]{14}_/.test(name));
      const ours = names.filter((name) => name.endsWith('_add_passkeys'));
      expect(ours).toHaveLength(1);
      const own = ours[0] ?? '';
      const folder = mkdtempSync(join(tmpdir(), 'os-mig-'));
      scratchFolders.push(folder);
      cpSync(source, folder, { recursive: true });
      // The previous head: every migration that sorts before this one.
      for (const name of names.filter((other) => other >= own)) {
        rmSync(join(folder, name), { recursive: true, force: true });
      }
      const url = await createScratchDatabase();
      await runMigrations(url, { migrationsFolder: folder });
      const client = await connectHarnessClient(url, 'os-test-migrations');
      const userId = newId();
      // The previous code's writes; none of them names a passkey.
      const signIn = async (mark: string): Promise<string> => {
        const id = newId();
        await client.query(
          `insert into sessions (id, user_id, token_hash, platform, last_seen_at, expires_at)
           values ($1::uuid, $2::uuid, $3, 'web', now(), now() + interval '90 days')`,
          [id, userId, mark.repeat(64)],
        );
        await client.query(
          `insert into auth_challenges (id, kind, secret_hash, platform, expires_at)
           values ($1::uuid, 'nonce', $2, 'web', now() + interval '10 minutes')`,
          [newId(), mark.repeat(64)],
        );
        return id;
      };
      const challenge = (kind: string, sessionId: string | null) =>
        client.query(
          `insert into auth_challenges (id, kind, secret_hash, session_id, expires_at)
           values ($1::uuid, $2, $3, $4::uuid, now() + interval '5 minutes')`,
          [newId(), kind, newId(), sessionId],
        );
      try {
        await client.query('insert into users (id) values ($1::uuid)', [userId]);
        const before = await signIn('a');
        cpSync(join(source, own), join(folder, own), { recursive: true });
        await expect(runMigrations(url, { migrationsFolder: folder })).resolves.toMatchObject({
          applied: 1,
        });
        await signIn('b');
        const addKey = (id: string, algorithm: number) =>
          client.query(
            `insert into passkeys (credential_id, user_id, user_handle, public_key, algorithm, transports,
                                   backup_eligible, backed_up)
             values ($1, $2::uuid, decode('01', 'hex'), decode('02', 'hex'), $3, '{}', true, true)`,
            [id, userId, algorithm],
          );
        await addKey('a2V5LWE', -7);
        await expect(addKey('a2V5LWI', -8)).rejects.toMatchObject({
          constraint: 'passkeys_algorithm_check',
        });
        await client.query(
          `update sessions set passkey_credential_id = 'a2V5LWE', passkey_proved_at = now()
           where id = $1::uuid`,
          [before],
        );
        await challenge('passkey_sign_in', null);
        await challenge('passkey_prove', before);
        await expect(challenge('passkey_sign_in', before)).rejects.toMatchObject({
          constraint: 'auth_challenges_session_id_check',
        });
        // A session outlives the passkey it was made with.
        await client.query('delete from passkeys');
        const left = await client.query(
          'select passkey_credential_id from sessions where id = $1::uuid',
          [before],
        );
        expect(left.rows).toEqual([{ passkey_credential_id: null }]);
        await addKey('a2V5LWM', -257);
        await client.query('delete from users where id = $1::uuid', [userId]);
        expect((await client.query('select 1 from passkeys')).rowCount).toBe(0);
      } finally {
        await client.end();
      }
    },
  );
});

describe('the gift figures migration', () => {
  it(
    'applies over rows the previous code wrote, which it still writes, and rewrites no table',
    { timeout: 60_000 },
    async () => {
      const source = harnessSettings().migrationsDir;
      const names = readdirSync(source).filter((name) => /^[0-9]{14}_/.test(name));
      const ours = names.filter((name) => name.endsWith('_add_money_gift_figures'));
      expect(ours).toHaveLength(1);
      const own = ours[0] ?? '';
      const folder = mkdtempSync(join(tmpdir(), 'os-mig-'));
      scratchFolders.push(folder);
      cpSync(source, folder, { recursive: true });
      // The previous head: every migration that sorts before this one.
      for (const name of names.filter((other) => other >= own)) {
        rmSync(join(folder, name), { recursive: true, force: true });
      }
      const url = await createScratchDatabase();
      await runMigrations(url, { migrationsFolder: folder });
      const client = await connectHarnessClient(url, 'os-test-migrations');
      const tables = ['finance_filer_links', 'money_person_cycles', 'money_scopes'];
      const filesOf = async (): Promise<unknown[]> =>
        (
          await client.query(
            `select relname, relfilenode from pg_class where relname = any($1) and relkind = 'r'
             order by relname`,
            [tables],
          )
        ).rows;
      // The previous code's insert, which names none of the new columns.
      const insertCycle = (personId: string, cycle: number) =>
        client.query(
          `insert into money_person_cycles (id, source_key, person_id, scope, cycle, role,
             window_first_cycle, linked_committees, candidate_ids, candidate_ids_checked,
             campaign_report_filed, coverage, checked_at)
           values ($1::uuid, $2, $3::uuid, 'federal', $4, 'officeholder', $4, '[]'::jsonb,
                   '{}'::text[], false, false, 'covered', now())`,
          [newId(), `fixture:people:gifts|federal|${String(cycle)}`, personId, cycle],
        );
      try {
        const personId = newId();
        await client.query(
          `insert into people (id, source_key, name, slug)
           values ($1::uuid, 'fixture:people:gifts', 'Fixture Person', 'fixture-person-gifts')`,
          [personId],
        );
        await insertCycle(personId, 2024);
        const before = await filesOf();
        expect(before).toHaveLength(3);
        cpSync(join(source, own), join(folder, own), { recursive: true });
        await expect(runMigrations(url, { migrationsFolder: folder })).resolves.toMatchObject({
          applied: 1,
        });
        expect(await filesOf()).toEqual(before);
        await insertCycle(personId, 2026);
        const stored = await client.query(
          `select num_nonnulls(gift_donor_count, gift_count, gift_cents, gift_median_cents,
                               gift_through, small_donor_cents, itemisation_threshold_cents,
                               no_report_reason, no_report_threshold_cents, no_report_url)::int as n
           from money_person_cycles`,
        );
        expect(stored.rows).toEqual([{ n: 0 }, { n: 0 }]);
        const unchecked = await client.query(
          `select conname from pg_constraint
           where conrelid = any($1::regclass[]) and not convalidated`,
          [tables],
        );
        expect(unchecked.rows).toEqual([]);
      } finally {
        await client.end();
      }
    },
  );
});

describe('the bounded search migration', () => {
  it(
    'takes the words of every office, a retired one too, and the first offices of a power from the live',
    { timeout: 60_000 },
    async () => {
      const source = harnessSettings().migrationsDir;
      const names = readdirSync(source).filter((name) => /^[0-9]{14}_/.test(name));
      const ours = names.filter((name) => name.endsWith('_bound_search_reads'));
      expect(ours).toHaveLength(1);
      const folder = mkdtempSync(join(tmpdir(), 'os-mig-'));
      scratchFolders.push(folder);
      cpSync(source, folder, { recursive: true });
      for (const name of ours) {
        rmSync(join(folder, name), { recursive: true, force: true });
      }
      const url = await createScratchDatabase();
      await runMigrations(url, { migrationsFolder: folder });
      const client = await connectHarnessClient(url, 'os-test-migrations');
      try {
        const [jurisdiction, district, live, retired] = [newId(), newId(), newId(), newId()];
        await client.query(
          `insert into jurisdictions (id, source_key, kind, name, state)
           values ($1, 'fixture:quill', 'county', 'Fixture County', 'ZZ')`,
          [jurisdiction],
        );
        await client.query(
          `insert into districts (id, source_key, jurisdiction_id, name, level, geometry_quality)
           values ($1, 'fixture:quill', $2, 'Fixture County', 'county', 'exact')`,
          [district, jurisdiction],
        );
        for (const [id, title, retiredAt] of [
          [live, 'Quillfeather Warden', null],
          [retired, 'Brindle Keeper', '2026-12-01T00:00:00Z'],
        ]) {
          await client.query(
            `insert into offices (id, source_key, slug, jurisdiction_id, district_id, office_type_id,
                                  state, title, retired_at, search)
             values ($1, $2, $2, $3, $4, 'mayor', 'ZZ', $5, $6, to_tsvector('english', $5))`,
            [id, `fixture-${String(id)}`, jurisdiction, district, title, retiredAt],
          );
          await client.query(
            `insert into office_powers (office_id, power_id, relevance, confidence)
             values ($1, 'zoning-land-use', 3, 'low')`,
            [id],
          );
        }
        await runMigrations(url);
        const words = await client.query<{ word: string }>(
          `select word from search_words order by word`,
        );
        expect(words.rows.map((row) => row.word)).toEqual([
          'brindl',
          'keeper',
          'quillfeath',
          'warden',
        ]);
        const tops = await client.query<{ scope: string; office_id: string }>(
          `select scope, office_id from office_power_tops order by scope collate "C"`,
        );
        expect(tops.rows).toEqual([
          { scope: 'ZZ', office_id: live },
          { scope: 'nation', office_id: live },
        ]);
        // The searches after it are planned with the offices as they are.
        const analyzed = await client.query<{ relname: string }>(
          `select relname from pg_class where relname in ('offices', 'jurisdictions') and reltuples > 0
           order by relname`,
        );
        expect(analyzed.rows.map((row) => row.relname)).toEqual(['jurisdictions', 'offices']);
      } finally {
        await client.end();
      }
    },
  );
});

describe('the undo records migration', () => {
  it(
    'says which bundles have their rows in place, and marks those whose undo records are gone',
    { timeout: 60_000 },
    async () => {
      const source = harnessSettings().migrationsDir;
      const names = readdirSync(source).filter((name) => /^[0-9]{14}_/.test(name));
      const ours = names.filter((name) => name.endsWith('_add_bundle_changes_purged_at'));
      expect(ours).toHaveLength(1);
      const own = ours[0] ?? '';
      const folder = mkdtempSync(join(tmpdir(), 'os-mig-'));
      scratchFolders.push(folder);
      cpSync(source, folder, { recursive: true });
      for (const name of names.filter((other) => other >= own)) {
        rmSync(join(folder, name), { recursive: true, force: true });
      }
      const url = await createScratchDatabase();
      await runMigrations(url, { migrationsFolder: folder });
      const client = await connectHarnessClient(url, 'os-test-migrations');
      const day = (n: number): string => new Date(Date.UTC(2027, 0, n)).toISOString();
      // A bundle as the previous code left it: `loaded` and `changed` are days, null for none.
      const bundle = async (
        name: string,
        status: string,
        loaded: number | null,
        changed: number | null,
        kind = 'full',
        stats: Record<string, unknown> | null = null,
      ): Promise<string> => {
        const id = newId();
        await client.query(
          `insert into data_bundles (id, version, kind, status, loaded_at, stats)
           values ($1, $2, $3, $4, $5, $6)`,
          [id, name, kind, status, loaded === null ? null : day(loaded), stats],
        );
        if (changed !== null) {
          await client.query(
            `insert into bundle_changes (bundle_id, table_name, row_key, op, created_at)
             values ($1, 'offices', '{}', 'insert', $2)`,
            [id, day(changed)],
          );
        }
        return id;
      };
      const admin = newId();
      const action = (id: string, name: string, from: string, at: number) =>
        client.query(
          `insert into admin_actions (id, admin_id, action, target, created_at)
           values ($1, $2, $3, $4, $5)`,
          [newId(), admin, name, { type: 'data_bundle', id, from_status: from }, day(at)],
        );
      try {
        await client.query(`insert into users (id) values ($1)`, [admin]);
        await bundle('oldest', 'loaded', 1, null);
        // Seven newer loads; the first two were rejected after a hold and then loaded again.
        const again = await bundle('again', 'loaded', 10, 10);
        const whole = await bundle('whole', 'loaded', 11, 8);
        for (const id of [again, whole]) {
          await action(id, 'bundle.reject', 'held', 8);
          await action(id, 'bundle.reload', 'rejected', 9);
        }
        for (let n = 12; n <= 15; n += 1) {
          await bundle(`recent-${String(n)}`, 'loaded', n, n);
        }
        await bundle('identical', 'loaded', 16, null);
        await bundle('rejected-purged', 'rejected', 14, null);
        await bundle('rejected-today', 'rejected', 16, 16);
        await bundle('gate-failed', 'rejected', null, null);
        await bundle('half-loaded', 'rejected', null, 13);
        await bundle('reverted', 'reverted', 13, null);
        await bundle('money', 'rejected', 2, null, 'money');
        // Among the newest seven of their kind once later ones were reverted: what the load and the
        // match counted says whether there were records. Parties never had any.
        const counted = (table: string, updated: number) => ({
          counts: { [table]: { rows: 9, inserted: 0, updated, retired: 0 } },
        });
        const matched = (created: number) => ({
          match: { known: 4, matched: 0, created, queued: 0, gone: 0, results_closed: 0 },
        });
        await bundle('few-changed', 'loaded', 1, null, 'filings', counted('offices', 3));
        await bundle('few-matched', 'loaded', 2, null, 'filings', matched(1));
        await bundle('few-same', 'loaded', 3, null, 'filings', counted('offices', 0));
        await bundle('few-parties', 'loaded', 4, null, 'filings', counted('parties', 3));
        await bundle('few-whole', 'loaded', 5, 5, 'filings', counted('offices', 1));

        cpSync(join(source, own), join(folder, own), { recursive: true });
        await expect(runMigrations(url, { migrationsFolder: folder })).resolves.toMatchObject({
          applied: 1,
        });
        const namesWhere = async (where: string): Promise<string[]> =>
          (
            await client.query<{ version: string }>(
              `select version from data_bundles where ${where} order by version`,
            )
          ).rows.map((row) => row.version);
        expect(await namesWhere('changes_purged_at is not null')).toEqual([
          'again',
          'few-changed',
          'few-matched',
          'oldest',
          'rejected-purged',
        ]);
        expect(await namesWhere('loaded_at is null')).toEqual(['gate-failed', 'reverted']);
        // The previous code's insert, which does not name the new column.
        await bundle('after', 'loading', null, null);
        expect(await namesWhere(`version = 'after' and changes_purged_at is null`)).toHaveLength(1);
      } finally {
        await client.end();
      }
    },
  );
});

describe('the people the previous code retired in a revert (T-people reverted_at)', () => {
  it('marks those a filing made, and nobody a merge, a takedown or a load retired', async () => {
    const source = harnessSettings().migrationsDir;
    const names = readdirSync(source).filter((name) => /^[0-9]{14}_/.test(name));
    const ours = names.filter((name) => name.endsWith('_fill_people_reverted_at'));
    expect(ours).toHaveLength(1);
    const own = ours[0] ?? '';
    const folder = mkdtempSync(join(tmpdir(), 'os-mig-'));
    scratchFolders.push(folder);
    cpSync(source, folder, { recursive: true });
    for (const name of names.filter((other) => other >= own)) {
      rmSync(join(folder, name), { recursive: true, force: true });
    }
    const url = await createScratchDatabase();
    await runMigrations(url, { migrationsFolder: folder });
    const client = await connectHarnessClient(url, 'os-test-migrations');
    const retired = '2027-01-10T00:00:00.123456Z';
    const person = async (
      key: string,
      createdBy: string,
      values: { retiredAt?: string | null; revertedAt?: string; mergedInto?: string } = {},
    ): Promise<string> => {
      const id = newId();
      await client.query(
        `insert into people (id, source_key, slug, name, origin, retired_at, reverted_at, merged_into)
         values ($1, $2, $2, 'Fixture Person', $3, $4, $5, $6)`,
        [
          id,
          key,
          { created_by: createdBy, key, datasets: [] },
          values.retiredAt === undefined ? retired : values.retiredAt,
          values.revertedAt ?? null,
          values.mergedInto ?? null,
        ],
      );
      return id;
    };
    try {
      const live = await person('live', 'filing', { retiredAt: null });
      await person('reverted', 'filing');
      await person('merged', 'filing', { mergedInto: live });
      await person('taken-down', 'filing');
      await person('photo-removed', 'filing');
      await person('of-a-bundle', 'bundle');
      await person('of-an-admin', 'admin');
      await person('came-back', 'filing', { revertedAt: '2027-01-05T00:00:00Z' });
      for (const [key, field] of [
        ['taken-down', '*'],
        ['photo-removed', 'photo_key'],
      ]) {
        await client.query(
          `insert into suppressions (id, target_table, target_key, field, reason)
           values ($1, 'people', $2, $3, 'other')`,
          [newId(), key, field],
        );
      }

      await runMigrations(url, { migrationsFolder: source });

      const marked = await client.query<{ source_key: string }>(
        `select source_key from people where reverted_at = retired_at order by source_key`,
      );
      expect(marked.rows.map((row) => row.source_key)).toEqual(['photo-removed', 'reverted']);
    } finally {
      await client.end();
    }
  });
});

describe('the lobbying switch migration', () => {
  it('lobbying_on exists and is off, and a second run of its insert changes nothing', async () => {
    const db = getTestDb();
    const stored = (): Promise<{ enabled: boolean; message: string | null }[]> =>
      rows<{ enabled: boolean; message: string | null }>(
        sql`select enabled, message from app_flags where key = 'lobbying_on'`,
      );
    expect(await stored()).toEqual([{ enabled: false, message: null }]);
    await db.execute(sql`update app_flags set enabled = true where key = 'lobbying_on'`);
    await db.execute(
      sql`insert into app_flags (key, enabled) values ('lobbying_on', false)
          on conflict (key) do nothing`,
    );
    expect(await stored()).toEqual([{ enabled: true, message: null }]);
  });
});

describe('the campaign figures migration', () => {
  const NEW_COLUMNS = `num_nonnulls(total_spent_cents, candidate_loans_repaid_cents, cash_on_hand_cents,
    debts_cents, balances_as_of, covered_from, place_base_cents, home_state_cents, home_district_cents,
    district_unsure_cents, place_gift_count, place_min_donors)`;

  it(
    'applies over rows the previous code wrote, which it still writes, and rewrites no table',
    { timeout: 60_000 },
    async () => {
      const source = harnessSettings().migrationsDir;
      const names = readdirSync(source).filter((name) => /^[0-9]{14}_/.test(name));
      const ours = names.filter((name) => name.endsWith('_add_campaign_figures'));
      expect(ours).toHaveLength(1);
      const own = ours[0] ?? '';
      const folder = mkdtempSync(join(tmpdir(), 'os-mig-'));
      scratchFolders.push(folder);
      cpSync(source, folder, { recursive: true });
      // The previous head: every migration that sorts before this one.
      for (const name of names.filter((other) => other >= own)) {
        rmSync(join(folder, name), { recursive: true, force: true });
      }
      const url = await createScratchDatabase();
      await runMigrations(url, { migrationsFolder: folder });
      const client = await connectHarnessClient(url, 'os-test-migrations');
      const tables = [
        'jurisdictions',
        'money_category_breakdowns',
        'money_person_cycles',
        'money_scopes',
        'money_win_benchmarks',
      ];
      const filesOf = async (): Promise<unknown[]> =>
        (
          await client.query(
            `select relname, relfilenode from pg_class where relname = any($1) and relkind = 'r'
             order by relname`,
            [tables],
          )
        ).rows;
      // The previous code's inserts, which name none of the new columns.
      const insertAll = async (personId: string, cycle: number, state: string) => {
        await client.query(
          `insert into money_person_cycles (id, source_key, person_id, scope, cycle, role,
             window_first_cycle, linked_committees, candidate_ids, candidate_ids_checked,
             campaign_report_filed, coverage, through, checked_at)
           values ($1::uuid, $2, $3::uuid, 'federal', $4, 'officeholder', $4, '[]'::jsonb,
                   '{}'::text[], false, false, 'covered', '2026-03-31', now())`,
          [newId(), `fixture:people:campaign|federal|${String(cycle)}`, personId, cycle],
        );
        await client.query(
          `insert into money_win_benchmarks (id, source_key, scope, office_type_id, state, level,
             cycles, sample, median_receipts_cents, group_level, checked_at)
           values ($1::uuid, $2, 'federal', 'us-house', $3, 'federal', '{2026}', 5, 100, 'state', now())`,
          [newId(), `federal|us-house|${state}|2026`, state],
        );
        await client.query(
          `insert into jurisdictions (id, source_key, kind, name, state, budget_cents, budget_year)
           values ($1::uuid, $2, 'city', 'Fixture City', $3, 0, 2024)`,
          [newId(), `fixture:${state}`, state],
        );
      };
      try {
        const personId = newId();
        await client.query(
          `insert into people (id, source_key, name, slug)
           values ($1::uuid, 'fixture:people:campaign', 'Fixture Person', 'fixture-person-campaign')`,
          [personId],
        );
        await client.query(
          `insert into office_types (id, name, level, electorate, illustration)
           values ('us-house', 'Fixture House', 'federal', 'public', 'fixture') on conflict do nothing`,
        );
        await insertAll(personId, 2024, 'YY');
        const before = await filesOf();
        expect(before).toHaveLength(tables.length);
        cpSync(join(source, own), join(folder, own), { recursive: true });
        await expect(runMigrations(url, { migrationsFolder: folder })).resolves.toMatchObject({
          applied: 1,
        });
        expect(await filesOf()).toEqual(before);
        await insertAll(personId, 2026, 'ZZ');
        const stored = await client.query(
          `select ${NEW_COLUMNS}::int as n from money_person_cycles
           union all select num_nonnulls(spent_sample, median_spent_cents)::int from money_win_benchmarks
           union all select num_nonnulls(budget_basis)::int from jurisdictions
                     where source_key in ('fixture:YY', 'fixture:ZZ')`,
        );
        expect(stored.rows).toEqual(Array.from({ length: 6 }, () => ({ n: 0 })));
        const unchecked = await client.query<{ conname: string }>(
          `select conname from pg_constraint
           where conrelid = any($1::regclass[]) and not convalidated order by conname`,
          [[...tables, 'money_reports', 'money_seat_cycles']],
        );
        // Not read under the migration's lock: no row has a value in either column yet.
        expect(unchecked.rows.map((row) => row.conname)).toEqual([
          'jurisdictions_budget_basis_check',
          'jurisdictions_county_gov_site_check',
        ]);
      } finally {
        await client.end();
      }
    },
  );

  it('locks the money tables in the order of a load, and the tables every page reads after them', () => {
    const source = harnessSettings().migrationsDir;
    const own = readdirSync(source).find((name) => name.endsWith('_add_campaign_figures')) ?? '';
    const statements = readFileSync(join(source, own, 'migration.sql'), 'utf8')
      .replace(/^--(?!>).*$/gm, '')
      .split('--> statement-breakpoint')
      .map((statement) => statement.trim());
    const created = statements.flatMap((statement) =>
      [...statement.matchAll(/^CREATE TABLE "(\w+)"/g)].map((match) => match[1]),
    );
    const locked = statements.flatMap((statement) =>
      [...statement.matchAll(/^ALTER TABLE "(\w+)"| REFERENCES "(\w+)"/g)].map(
        (match) => match[1] ?? match[2],
      ),
    );
    expect([...new Set(locked)].filter((table) => !created.includes(table))).toEqual([
      'money_scopes',
      'money_person_cycles',
      'money_category_breakdowns',
      'money_win_benchmarks',
      'jurisdictions',
      'offices',
      'people',
    ]);
  });

  async function refusedBy(attempt: Promise<unknown>): Promise<unknown> {
    const caught = await attempt.then(
      () => null,
      (error: unknown) => error,
    );
    return databaseError(caught)?.constraint ?? null;
  }

  it('the checks of the new columns take a filed zero and no figure by halves', async () => {
    const db = getTestDb();
    const place = {
      placeBaseCents: 1_000,
      homeStateCents: 600,
      homeDistrictCents: 200,
      districtUnsureCents: 0,
      placeGiftCount: 100,
      placeMinDonors: 5,
    };
    await insertMoneyPersonCycle(db, {
      totalSpentCents: 0,
      cashOnHandCents: -1,
      debtsCents: 0,
      balancesAsOf: '2026-03-31',
      ...place,
    });
    await insertMoneyPersonCycle(db, {
      ...place,
      homeDistrictCents: null,
      districtUnsureCents: null,
    });
    const bad: [Parameters<typeof insertMoneyPersonCycle>[1], string][] = [
      [{ totalSpentCents: -1 }, 'money_person_cycles_campaign_check'],
      [{ candidateLoansRepaidCents: -1 }, 'money_person_cycles_campaign_check'],
      [{ cashOnHandCents: 0 }, 'money_person_cycles_balances_check'],
      [{ balancesAsOf: '2026-03-31' }, 'money_person_cycles_balances_check'],
      [{ ...place, placeMinDonors: 4 }, 'money_person_cycles_place_check'],
      [{ ...place, placeMinDonors: null }, 'money_person_cycles_place_check'],
      [{ ...place, placeGiftCount: 99 }, 'money_person_cycles_place_check'],
      [{ ...place, homeStateCents: 1_001 }, 'money_person_cycles_place_check'],
      [{ ...place, homeDistrictCents: null }, 'money_person_cycles_place_check'],
      [{ ...place, districtUnsureCents: 401 }, 'money_person_cycles_place_check'],
      [{ homeDistrictCents: 0 }, 'money_person_cycles_place_check'],
    ];
    for (const [overrides, constraint] of bad) {
      expect(
        await refusedBy(insertMoneyPersonCycle(db, overrides)),
        JSON.stringify(overrides),
      ).toBe(constraint);
    }
    await insertMoneyWinBenchmark(db, { spentSample: 5, medianSpentCents: 0, scope: 'ZZ-TOWN' });
    for (const overrides of [
      { spentSample: 4, medianSpentCents: 1 },
      { spentSample: 5, medianSpentCents: null },
      { spentSample: null, medianSpentCents: 1 },
      { spentSample: -1, medianSpentCents: null },
    ]) {
      expect(
        await refusedBy(insertMoneyWinBenchmark(db, { state: 'YY', ...overrides })),
        JSON.stringify(overrides),
      ).toBe('money_win_benchmarks_spent_check');
    }
    const { id } = await insertJurisdiction(db);
    const basis = (value: string) =>
      db.execute(sql`update jurisdictions set budget_basis = ${value} where id = ${id}::uuid`);
    await basis('adopted_budget');
    expect(await refusedBy(basis('estimate'))).toBe('jurisdictions_budget_basis_check');
  });
});

describe('the seat of a result (T-results)', () => {
  it('is added to a filled table with no change to a row, and joins the key of a contest', async () => {
    const source = harnessSettings().migrationsDir;
    const names = readdirSync(source).filter((name) => /^[0-9]{14}_/.test(name));
    const own = names.find((name) => name.endsWith('_add_result_seat')) ?? '';
    const folder = mkdtempSync(join(tmpdir(), 'os-mig-'));
    scratchFolders.push(folder);
    cpSync(source, folder, { recursive: true });
    for (const name of names.filter((other) => other >= own)) {
      rmSync(join(folder, name), { recursive: true, force: true });
    }
    const url = await createScratchDatabase();
    await runMigrations(url, { migrationsFolder: folder });
    const client = await connectHarnessClient(url, 'os-test-migrations');
    try {
      // The rows need no office of their own: the key is what is tested.
      await client.query('alter table results drop constraint results_office_id_fkey');
      const office = newId();
      const insert = (key: string, columns = '', values = ''): Promise<unknown> =>
        client.query(
          `insert into results (id, source_key, office_id, election_date, kind, turnout_class${columns})
           values ($1, $2, $3, '2026-11-03', 'general', 'midterm_general'${values})`,
          [newId(), key, office],
        );
      await insert('old');
      await client.query(
        `insert into results (id, source_key, office_id, election_date, kind, turnout_class)
         select gen_random_uuid(), 'many-' || n, gen_random_uuid(), '2024-11-05', 'general', 'midterm_general'
         from generate_series(1, 2000) n`,
      );
      await runMigrations(url, { migrationsFolder: source });
      const stored = await client.query<{ all: number; seats: number }>(
        `select count(*)::int as all, count(seat)::int as seats from results`,
      );
      expect(stored.rows).toEqual([{ all: 2001, seats: 0 }]);
      const refusal = { code: '23505', constraint: 'results_contest_key' };
      // The previous code's insert, which names no seat, is refused as it was.
      await expect(insert('again')).rejects.toMatchObject(refusal);
      await insert('ward-1', ', seat', ", 'ward-1'");
      await insert('ward-2', ', seat', ", 'ward-2'");
      await expect(insert('ward-2 again', ', seat', ", 'ward-2'")).rejects.toMatchObject(refusal);
    } finally {
      await client.end();
    }
  });
});

describe('the shares migration', () => {
  it('shares_open exists and is off, and a second run of its insert changes nothing', async () => {
    const db = getTestDb();
    const stored = (): Promise<{ enabled: boolean }[]> =>
      rows<{ enabled: boolean }>(sql`select enabled from app_flags where key = 'shares_open'`);
    expect(await stored()).toEqual([{ enabled: false }]);
    await db.execute(sql`update app_flags set enabled = true where key = 'shares_open'`);
    await db.execute(
      sql`insert into app_flags (key, enabled) values ('shares_open', false)
          on conflict (key) do nothing`,
    );
    expect(await stored()).toEqual([{ enabled: true }]);
  });

  it(
    'applies over posts the previous code wrote, which it still writes, and leaves every check validated',
    { timeout: 60_000 },
    async () => {
      const source = harnessSettings().migrationsDir;
      const names = readdirSync(source).filter((name) => /^[0-9]{14}_/.test(name));
      const ours = names.filter((name) => name.endsWith('_add_shares'));
      expect(ours).toHaveLength(1);
      const own = ours[0] ?? '';
      const folder = mkdtempSync(join(tmpdir(), 'os-mig-'));
      scratchFolders.push(folder);
      cpSync(source, folder, { recursive: true });
      for (const name of names.filter((other) => other >= own)) {
        rmSync(join(folder, name), { recursive: true, force: true });
      }
      const url = await createScratchDatabase();
      await runMigrations(url, { migrationsFolder: folder });
      const client = await connectHarnessClient(url, 'os-test-migrations');
      const fileOf = async (): Promise<unknown[]> =>
        (await client.query(`select relfilenode from pg_class where oid = 'posts'::regclass`)).rows;
      const authorId = newId();
      // The previous code's inserts: a post and a repost of it.
      const insertBoth = async (): Promise<void> => {
        const id = newId();
        await client.query(
          `insert into posts (id, author_id, kind, status) values ($1::uuid, $2::uuid, 'post', 'live')`,
          [id, authorId],
        );
        await client.query(
          `insert into posts (id, author_id, kind, repost_of, status)
           values ($1::uuid, $2::uuid, 'repost', $3::uuid, 'live')`,
          [newId(), authorId, id],
        );
      };
      try {
        await client.query(
          `insert into users (id, handle, name) values ($1::uuid, 'fixture_author', 'Fixture Author')`,
          [authorId],
        );
        await insertBoth();
        const before = await fileOf();
        cpSync(join(source, own), join(folder, own), { recursive: true });
        await expect(runMigrations(url, { migrationsFolder: folder })).resolves.toMatchObject({
          applied: 1,
        });
        expect(await fileOf()).toEqual(before);
        await insertBoth();
        const unchecked = await client.query(
          `select conname from pg_constraint where conrelid = 'posts'::regclass and not convalidated`,
        );
        expect(unchecked.rows).toEqual([]);
      } finally {
        await client.end();
      }
    },
  );
});

describe('the switches of private chats', () => {
  // Another branch may bring a switch of its own, before or after these.
  const OTHERS: Readonly<Record<string, string>> = {
    'on a new database': '',
    'on one that has the release before them': '20261230101928_add_data_engine_switch',
  };
  const PRIVATE_CHATS = '20261230062619_add_protected_chats';

  async function keysOf(url: string): Promise<{ allowed: string[]; there: string[] }> {
    const client = await connectHarnessClient(url, 'os-test-migrations');
    try {
      const check = await client.query<{ text: string }>(
        `select pg_get_constraintdef(oid) as text from pg_constraint where conname = 'app_flags_key_check'`,
      );
      const flags = await client.query<{ key: string }>('select key from app_flags');
      const allowed = [...(check.rows[0]?.text ?? '').matchAll(/'([a-z_]+)'/g)];
      return {
        allowed: allowed.map(([, key = '']) => key).sort(),
        there: flags.rows.map((row) => row.key).sort(),
      };
    } finally {
      await client.end();
    }
  }

  for (const [where, released] of Object.entries(OTHERS)) {
    it(`leave every key in the list ${where}`, { timeout: 90_000 }, async () => {
      const source = harnessSettings().migrationsDir;
      const url = await createScratchDatabase();
      if (released !== '') {
        const folder = mkdtempSync(join(tmpdir(), 'os-mig-'));
        scratchFolders.push(folder);
        for (const name of readdirSync(source)) {
          if (name < PRIVATE_CHATS || name === released) {
            cpSync(join(source, name), join(folder, name), { recursive: true });
          }
        }
        await runMigrations(url, { migrationsFolder: folder });
        expect((await keysOf(url)).there).toContain('data_engine_on');
      }
      await runMigrations(url, { migrationsFolder: source });
      const all = [...APP_FLAG_KEYS].sort();
      expect(await keysOf(url)).toEqual({ allowed: all, there: all });
    });
  }

  it('those that came later keep a key they do not know', { timeout: 90_000 }, async () => {
    const folder = mkdtempSync(join(tmpdir(), 'os-mig-'));
    scratchFolders.push(folder);
    cpSync(harnessSettings().migrationsDir, folder, { recursive: true });
    // As if another branch had come in just before it.
    const probe = join(folder, '20261230163344_add_another_switch');
    mkdirSync(probe);
    const later = [
      'protected_key_log',
      'protected_groups',
      'protected_linking',
      'protected_recovery',
    ];
    const list = [...APP_FLAG_KEYS.filter((key) => !later.includes(key)), 'another_on'];
    writeFileSync(
      join(probe, 'migration.sql'),
      `alter table app_flags drop constraint app_flags_key_check, add constraint app_flags_key_check
         check (key in (${list.map((key) => `'${key}'`).join(', ')}));--> statement-breakpoint
       insert into app_flags (key, enabled) values ('another_on', true);`,
    );
    const url = await createScratchDatabase();
    await runMigrations(url, { migrationsFolder: folder });
    const all = [...APP_FLAG_KEYS, 'another_on'].sort();
    expect(await keysOf(url)).toEqual({ allowed: all, there: all });
  });
});
