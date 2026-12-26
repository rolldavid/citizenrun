// The vocabularies of a campaign's own spending (T-money_spending_lines, D-942 O-O). Values are
// lower snake_case and identical in the bundle, the database, the API and the client.

/**
 * The purposes of a spending line: the FEC's twelve disbursement categories, in their code order,
 * then `not_categorised` for a payment no filed code or reviewed purpose-map entry places.
 */
export const SPENDING_PURPOSES = [
  'administrative',
  'travel',
  'fundraising',
  'advertising',
  'polling',
  'materials',
  'events',
  'transfers',
  'loan_repayments',
  'refunds',
  'contributions',
  'donations',
  'not_categorised',
] as const;
export type SpendingPurpose = (typeof SPENDING_PURPOSES)[number];

/** The FEC disbursement category code of each purpose: `001` to `012`; any other code is `not_categorised`. */
export const FEC_SPENDING_CATEGORIES: Readonly<
  Record<string, Exclude<SpendingPurpose, 'not_categorised'>>
> = {
  '001': 'administrative',
  '002': 'travel',
  '003': 'fundraising',
  '004': 'advertising',
  '005': 'polling',
  '006': 'materials',
  '007': 'events',
  '008': 'transfers',
  '009': 'loan_repayments',
  '010': 'refunds',
  '011': 'contributions',
  '012': 'donations',
};

/**
 * The scopes whose filed code for `transfers` is only for money moved between the same person's
 * committees: FEC category 008 and California's TSF.
 */
export const OWN_TRANSFER_SCOPES: readonly string[] = ['federal', 'CA'];

/** How a line's purpose was decided: a filed code, a reviewed purpose-map entry, or neither. */
export const SPENDING_BASES = ['filed_code', 'purpose_map', 'none'] as const;
export type SpendingBasis = (typeof SPENDING_BASES)[number];

/** Where a federal or state spending line was built from. */
export const SPENDING_BUILT_FROM = ['bulk_oppexp', 'raw_filing', 'state_file'] as const;
export type SpendingBuiltFrom = (typeof SPENDING_BUILT_FROM)[number];

/** The FEC entity codes that make a payee an organisation (the payee test, read with `looksPersonal` and `looksLikePersonName`). */
export const FEC_ORGANISATION_ENTITIES = ['ORG', 'COM', 'PAC', 'PTY', 'CCM'] as const;

/**
 * The channel of a campaign's own spending (L-29): its purposes are subtotalled within it and it is
 * never added to receipts, spending by others or another committee's channel. It is not yet a
 * value of the API's `MoneyChannel`, which lists only the channels a money row is sent in.
 */
export const SPEND_CHANNEL = 'spend';
export type SpendChannel = typeof SPEND_CHANNEL;

/** A purpose's position in SPENDING_PURPOSES. */
export function purposeIndex(purpose: SpendingPurpose): number {
  return SPENDING_PURPOSES.indexOf(purpose);
}
