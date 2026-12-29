// Lists and limits that a page reads without checking an answer: the schemas build on them. They stand
// apart from the schemas so that reading one does not bring the checker with it.

/** The longest description a page's head carries (L-public-page-meta). */
export const PAGE_DESCRIPTION_MAX = 200;

/** The reasons a report gives, in the order the report sheet lists them (D-352, D-404). */
export const REPORT_REASONS = [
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
] as const;

/**
 * What a field report may name (L-field-report-fields): two things that can be wrong about who holds
 * the office, then the office and election columns.
 */
export const FIELD_REPORT_FIELDS = [
  'wrong_person',
  'no_longer_in_office',
  'title',
  'seats',
  'body_size',
  'seats_up_next',
  'term_years',
  'term_limit_terms',
  'partisan',
  'pay_annual_cents',
  'pay_kind',
  'pay_amount_cents',
  'pay_period',
  'pay_change_note',
  'benefits',
  'hours_per_week',
  'full_time',
  'meeting_times',
  'filing_fee_cents',
  'signatures_required',
  'where_to_file',
  'eligibility',
  'election_date',
  'filing_opens',
  'filing_deadline',
  'petition_due',
] as const;

/** The ids of the nudges; the list is closed (L-app-events, D-470, D-530). */
export const NUDGE_IDS = [
  'after_run',
  'after_follow_office',
  'messages_inbox',
  'after_post',
  'activity_empty',
  'public_page',
  'right_rail',
] as const;
