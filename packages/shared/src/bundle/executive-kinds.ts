// The names of the executive acts and the length of their keys, apart from the rows of the bundle: a
// page that reads a key needs these alone.

/** The acts an office's holder takes (T-executive_actions `kind`). */
export const EXECUTIVE_ACTION_KINDS = [
  'bill_signed',
  'bill_vetoed',
  'bill_line_item_veto',
  'bill_pocket_veto',
  'bill_became_law_unsigned',
  'veto_overridden',
  'executive_order',
  'tie_breaking_vote',
  'agreement_287g',
  'matter_vetoed',
] as const;
export type ExecutiveActionKind = (typeof EXECUTIVE_ACTION_KINDS)[number];

/** executive_actions_source_key_check, at most this many characters. */
export const EXECUTIVE_ACTION_KEY_MAX = 300;
