// The record types the raw-filing reader reads and the fields it keeps of each, by the names
// fecfile's mapping gives them (PIPE-fec-reader rules 3 and 4).

export type FecLineType = 'F3X' | 'SB23' | 'SA11AI' | 'SA16' | 'SE' | 'SA3L' | 'F1';

/** The record types of each line type, upper case. */
export const RECORD_TYPES: Readonly<Record<FecLineType, readonly string[]>> = {
  F3X: ['F3XN', 'F3XA', 'F3XT'],
  SB23: ['SB23'],
  SA11AI: ['SA11AI'],
  SA16: ['SA16'],
  SE: ['SE'],
  SA3L: ['SA3L'],
  F1: ['F1N', 'F1A'],
};

/** The F3X summary page's column A fields the self-test and the header read. */
export const SUMMARY_FIELDS: Readonly<
  Record<
    'line23' | 'line24' | 'line11ai' | 'line16' | 'reportType' | 'coverageFrom' | 'coverageThrough',
    string
  >
> = {
  line23: 'col_a_contributions_to_candidates', // PIPE-fec-reader
  line24: 'col_a_independent_expenditures', // PIPE-fec-reader
  line11ai: 'col_a_individuals_itemized', // PIPE-fec-reader
  line16: 'col_a_federal_refunds', // PIPE-fec-reader
  reportType: 'report_code', // PIPE-fec-reader
  coverageFrom: 'coverage_from_date', // PIPE-fec-reader
  coverageThrough: 'coverage_through_date', // PIPE-fec-reader
};

/**
 * Kept field → the mapping's field name. Memo and purpose texts are read only to call
 * `isEarmarkText` (and, on SA11AI, the recipient-name test) and are never returned.
 */
export const KEPT_FIELDS: { readonly [T in FecLineType]: Readonly<Record<string, string>> } = {
  F3X: SUMMARY_FIELDS,
  SB23: {
    memoCode: 'memo_code', // PIPE-fec-reader
    amount: 'expenditure_amount', // PIPE-fec-reader
    date: 'expenditure_date', // PIPE-fec-reader
    recipientCommitteeId: 'beneficiary_committee_fec_id', // PIPE-fec-reader
    recipientCandidateId: 'beneficiary_candidate_fec_id', // PIPE-fec-reader
    electionCode: 'election_code', // PIPE-fec-reader
    memoText: 'memo_text_description', // PIPE-fec-reader
    purposeText: 'expenditure_purpose_descrip', // PIPE-fec-reader
    transactionId: 'transaction_id_number', // PIPE-fec-reader
    backReferenceId: 'back_reference_tran_id_number', // PIPE-fec-reader
  },
  SA11AI: {
    memoCode: 'memo_code', // PIPE-fec-reader
    amount: 'contribution_amount', // PIPE-fec-reader
    date: 'contribution_date', // PIPE-fec-reader
    memoText: 'memo_text_description', // PIPE-fec-reader
    purposeText: 'contribution_purpose_descrip', // PIPE-fec-reader
  },
  SA16: {
    memoCode: 'memo_code', // PIPE-fec-reader
    amount: 'contribution_amount', // PIPE-fec-reader
    date: 'contribution_date', // PIPE-fec-reader
    refundingCommitteeId: 'donor_committee_fec_id', // PIPE-fec-reader
  },
  SE: {
    memoCode: 'memo_code', // PIPE-fec-reader
    amount: 'expenditure_amount', // PIPE-fec-reader
    date: 'disbursement_date', // PIPE-fec-reader
    disseminationDate: 'dissemination_date', // PIPE-fec-reader
    candidateId: 'candidate_id_number', // PIPE-fec-reader
    supportOppose: 'support_oppose_code', // PIPE-fec-reader
    electionCode: 'election_code', // PIPE-fec-reader
    transactionId: 'transaction_id_number', // PIPE-fec-reader
  },
  // The Form 3L cover (F3LN, F3LA in 8.1 to 8.5) is read only for `report_code`,
  // `coverage_from_date` and `coverage_through_date` (SUMMARY_FIELDS) and the HDR line's
  // `report_id` (`FEC-<n>` names the file amended); its amounts and treasurer fields are not read.
  SA3L: {
    // SA3L rows of 8.1 to 8.5 by the mapping's names: `entity_type`, `donor_committee_fec_id`
    // (field 26), `bundled_amount_period` and `associated_text_record`. The mapping names position
    // 43, the memo code of every Schedule A row, so on SA3L.
    memoCode: 'associated_text_record', // PIPE-fec-reader
    bundlerEntityType: 'entity_type', // PIPE-fec-reader
    bundlerCommitteeId: 'donor_committee_fec_id', // PIPE-fec-reader (field 26)
    amount: 'bundled_amount_period', // PIPE-fec-reader
  },
  F1: {
    committeeId: 'filer_committee_id_number', // PIPE-fec-reader
    committeeType: 'committee_type', // PIPE-fec-reader
    connectedOrgName: 'affiliated_committee_name', // PIPE-fec-reader
    connectedOrgRelationship: 'affiliated_relationship_code', // PIPE-fec-reader
    leadershipPac: 'leadership_pac', // PIPE-fec-reader
    sponsorCandidateId: 'affiliated_candidate_id_number', // PIPE-fec-reader
  },
};

/**
 * Fields that name or locate a person, or hold free text: an individual's names, street, city,
 * address state, ZIP, employer, occupation, telephone and email, a treasurer's and a custodian's
 * names, memo and purpose texts. The reader never returns one; the redactor replaces each.
 */
export const DROPPED_FIELD_PATTERNS: readonly RegExp[] = [
  /(^|_)last_name$/,
  /(^|_)first_name$/,
  /(^|_)middle_name$/,
  /(^|_)prefix$/,
  /(^|_)suffix$/,
  /(^|_)street_?[12]$/,
  /(^|_)city$/,
  /^(state|(contributor|payee|conduit|creditor|treasurer|custodian|agent|bank2?|affiliated|lobbyist_registrant)_state)$/,
  /(^|_)zip_code$/,
  /(^|_)employer$/,
  /(^|_)occupation$/,
  /(^|_)telephone$/,
  /^committee_email$/,
  /^memo_text(_description)?$/,
  /purpose/,
  /^text$/,
];

/** True when the mapping field `name` is one the reader drops. */
export function isDroppedField(name: string): boolean {
  return DROPPED_FIELD_PATTERNS.some((pattern) => pattern.test(name));
}

/**
 * The Schedule A record types the contributor classifier reads (PIPE-money-categories): itemised
 * receipts from individuals (Forms 3 and 3X line 11(a)(i), Form 3P line 17(a)) and from political
 * committees (lines 11(b) and 11(c); 17(b) and 17(c)). Upper case.
 */
export const CLASSIFIER_RECORD_TYPES: {
  readonly individual: readonly string[];
  readonly organisation: readonly string[];
} = {
  individual: ['SA11AI', 'SA17A'],
  organisation: ['SA11B', 'SA11C', 'SA17B', 'SA17C'],
};

/**
 * The mapping's names of the fields the classifier callback receives. The texts among them are
 * read inside the line function, handed to the callback and never kept (12b invariant 6); an
 * organisation's row gives the giving committee's FEC id only. None of them is a kept field.
 */
export const CLASSIFIER_FIELDS = {
  entityType: 'entity_type', // PIPE-money-categories
  organisationName: 'contributor_organization_name', // PIPE-money-categories
  lastName: 'contributor_last_name', // PIPE-money-categories
  firstName: 'contributor_first_name', // PIPE-money-categories
  middleName: 'contributor_middle_name', // PIPE-money-categories
  zip: 'contributor_zip_code', // PIPE-money-categories
  employer: 'contributor_employer', // PIPE-money-categories
  occupation: 'contributor_occupation', // PIPE-money-categories
  donorCommitteeId: 'donor_committee_fec_id', // PIPE-money-categories
  memoCode: 'memo_code', // PIPE-money-categories
  amount: 'contribution_amount', // PIPE-money-categories
  date: 'contribution_date', // PIPE-money-categories
} as const;
