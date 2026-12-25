import { v5 } from 'uuid';

export const CIVIC_ID_NAMESPACE = '6f1c2a54-8f0b-4d6e-9b7a-2c5e8d3f1a90';

export type CivicTable =
  | 'jurisdictions'
  | 'districts'
  | 'district_registrations'
  | 'offices'
  | 'elections'
  | 'filing_tracks'
  | 'results'
  | 'people'
  | 'officeholders'
  | 'candidacies'
  | 'unmatched_filings'
  | 'forms'
  | 'elector_contests'
  | 'finance_report_deadlines'
  | 'campaign_links'
  | 'legislative_committees'
  | 'contact_points'
  | 'donor_entities'
  | 'entity_groups'
  | 'entity_links'
  | 'money_scopes'
  | 'money_filers'
  | 'finance_filer_links'
  | 'money_receipts'
  | 'money_person_cycles'
  | 'money_comparisons'
  | 'label_changes'
  | 'entity_topic_links'
  | 'issue_money_lists'
  | 'state_lobbying_rows'
  | 'money_category_breakdowns'
  | 'money_win_benchmarks'
  | 'money_spending_lines'
  | 'money_spending_payees'
  | 'record_bodies'
  | 'issue_families'
  | 'measures'
  | 'measure_versions'
  | 'measure_labels'
  | 'roll_calls'
  | 'position_claims'
  | 'person_quotes'
  | 'person_documents'
  | 'position_summaries'
  | 'executive_actions'
  | 'executive_action_labels'
  | 'record_body_members'
  | 'record_committees';

/** The id of a civic row (L-civic-id). Same inputs, same id, in every environment; the key is used exactly as given. */
export function civicId(table: CivicTable, key: string): string {
  return v5(`${table}:${key}`, CIVIC_ID_NAMESPACE);
}
