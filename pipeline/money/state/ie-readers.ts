// Streaming parsers for state independent expenditure (`state_ie`) exports across top reviewed
// state scopes (WA, CA, TX, VA, NC, NY, MN, PA, MA). Each parser normalises public outside-spender
// and candidate-target fields into `StateIeRow` records without storing raw files or individual
// donor PII, and provides a clean hook to feed `StateMoneyAdapter.spending()`.
import type { Readable } from 'node:stream';
import { parse } from 'csv-parse';
import { SafeUrlSchema, looksPersonal } from '@citizenrun/shared';
import { z } from 'zod';
import { AmountFormatError, parseCents } from '../amounts.ts';
import { inStateWindow } from './rows.ts';
import type { StateSpendingRow, StateWindow } from './types.ts';

/** Supported state scopes with independent-expenditure readers. */
export const STATE_IE_SCOPES = ['WA', 'CA', 'TX', 'VA', 'NC', 'NY', 'MN', 'PA', 'MA'] as const;
export type StateIeScope = (typeof STATE_IE_SCOPES)[number];

/** Support or oppose stance of an independent expenditure toward a named candidate. */
export type StateIePosition = 'support' | 'oppose';

/** Strict schema for a normalised state independent expenditure row. */
export const StateIeRowSchema = z.strictObject({
  scope: z.enum(STATE_IE_SCOPES),
  position: z.enum(['support', 'oppose']),
  election_year: z.int().min(1976).max(2100),
  spender_name: z.string().min(1).max(300),
  spender_id: z.string().min(1).max(64).nullable(),
  candidate_name: z.string().min(1).max(200).nullable(),
  candidate_id: z.string().min(1).max(64).nullable(),
  amount_cents: z.int().min(1),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/u)
    .nullable(),
  report_id: z.string().min(1).max(128),
  source_url: SafeUrlSchema,
});

export type StateIeRow = z.infer<typeof StateIeRowSchema>;

/** Outcome of parsing one raw state independent-expenditure record. */
export type StateIeParseOutcome =
  | { readonly kind: 'row'; readonly row: StateIeRow }
  | { readonly kind: 'drop'; readonly reason: string };

/** Metadata for one state's official open-data independent-expenditure feed. */
export type StateIeReaderMeta = {
  readonly scope: StateIeScope;
  readonly agency: string;
  readonly dataset: string;
  readonly format: 'json' | 'csv' | 'tsv';
  readonly delimiter: string;
  readonly defaultSourceUrl: string;
};

/** Official open-data IE feed metadata for all nine supported states. */
export const STATE_IE_READER_META: Readonly<Record<StateIeScope, StateIeReaderMeta>> =
  Object.freeze({
    WA: {
      scope: 'WA',
      agency: 'Washington State Public Disclosure Commission',
      dataset: 'data.wa.gov independent expenditures (67cp-h962)',
      format: 'json',
      delimiter: ',',
      defaultSourceUrl:
        'https://www.pdc.wa.gov/political-disclosure-reporting-data/browse-search-data/independent-expenditures',
    },
    CA: {
      scope: 'CA',
      agency: 'California Secretary of State CAL-ACCESS',
      dataset: 'Form 496 / Form 465 / Form 461 / Schedule D independent expenditures',
      format: 'tsv',
      delimiter: '\t',
      defaultSourceUrl: 'https://powersearch.sos.ca.gov/',
    },
    TX: {
      scope: 'TX',
      agency: 'Texas Ethics Commission',
      dataset: 'Direct campaign expenditures / non-officeholder IE CSV',
      format: 'csv',
      delimiter: ',',
      defaultSourceUrl: 'https://www.ethics.texas.gov/data-reports/campaign-finance/search/',
    },
    VA: {
      scope: 'VA',
      agency: 'Virginia Department of Elections',
      dataset: 'SBE independent expenditure reports CSV',
      format: 'csv',
      delimiter: ',',
      defaultSourceUrl: 'https://cfreports.elections.virginia.gov/',
    },
    NC: {
      scope: 'NC',
      agency: 'North Carolina State Board of Elections',
      dataset: 'NC SBE independent expenditure transaction export CSV',
      format: 'csv',
      delimiter: ',',
      defaultSourceUrl: 'https://cf.ncsbe.gov/CFTxnLkup/AdvancedSearch',
    },
    NY: {
      scope: 'NY',
      agency: 'New York State Board of Elections',
      dataset: 'NY BOE independent expenditure disclosure filings',
      format: 'csv',
      delimiter: ',',
      defaultSourceUrl:
        'https://publicreporting.elections.ny.gov/CandidateCommitteeDisclosure/CandidateCommitteeDisclosure',
    },
    MN: {
      scope: 'MN',
      agency: 'Minnesota Campaign Finance and Public Disclosure Board',
      dataset: 'Itemized independent expenditures over $200 CSV',
      format: 'csv',
      delimiter: ',',
      defaultSourceUrl: 'https://cfb.mn.gov/reports-and-data/viewers/campaign-finance/candidates/',
    },
    PA: {
      scope: 'PA',
      agency: 'Pennsylvania Department of State',
      dataset: 'PA DOS independent expenditure reports CSV',
      format: 'csv',
      delimiter: ',',
      defaultSourceUrl:
        'https://www.pa.gov/agencies/dos/programs/voting-and-elections/campaign-finance',
    },
    MA: {
      scope: 'MA',
      agency: 'Massachusetts Office of Campaign and Political Finance',
      dataset: 'MA OCPF independent expenditure report items',
      format: 'tsv',
      delimiter: '\t',
      defaultSourceUrl: 'https://www.ocpf.us/Reports/SearchItems',
    },
  });

// ---------------------------------------------------------------------------------------------
// Shared pure parsing helpers

const ISO_DATE_PREFIX = /^(\d{4})-(\d{2})-(\d{2})(?:$|T|\s)/u;
const US_SLASH_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:$|\s)/u;
const COMPACT_DATE = /^(\d{4})(\d{2})(\d{2})$/u;
const YEAR_RE = /\b(19[89]\d|20\d{2})\b/u;
const NUMERIC_ID = /^[0-9]{1,12}$/u;
const CONTROL_CHARS = /\p{Cc}/gu;

function cleanText(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  if (typeof value !== 'string') {
    return null;
  }
  const collapsed = value.replace(CONTROL_CHARS, ' ').replace(/\s+/gu, ' ').trim();
  return collapsed === '' ? null : collapsed;
}

function pick(raw: Readonly<Record<string, unknown>>, keys: readonly string[]): string | null {
  for (const key of keys) {
    if (Object.hasOwn(raw, key)) {
      const value = cleanText(raw[key]);
      if (value !== null) {
        return value;
      }
    }
  }
  return null;
}

function parseIsoDate(value: string | null): string | null {
  if (value === null) return null;
  const iso = ISO_DATE_PREFIX.exec(value);
  if (iso !== null) {
    const [, y, m, d] = iso;
    if (y !== undefined && m !== undefined && d !== undefined) {
      return isCalendarDate(Number(y), Number(m), Number(d)) ? `${y}-${m}-${d}` : null;
    }
  }
  const slash = US_SLASH_DATE.exec(value);
  if (slash !== null) {
    const [, m, d, y] = slash;
    if (y !== undefined && m !== undefined && d !== undefined) {
      const mm = m.padStart(2, '0');
      const dd = d.padStart(2, '0');
      return isCalendarDate(Number(y), Number(m), Number(d)) ? `${y}-${mm}-${dd}` : null;
    }
  }
  const compact = COMPACT_DATE.exec(value);
  if (compact !== null) {
    const [, y, m, d] = compact;
    if (y !== undefined && m !== undefined && d !== undefined) {
      return isCalendarDate(Number(y), Number(m), Number(d)) ? `${y}-${m}-${d}` : null;
    }
  }
  return null;
}

function isCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 1976 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

function parseElectionYear(explicit: string | null, date: string | null): number | null {
  if (explicit !== null) {
    const match = YEAR_RE.exec(explicit);
    if (match?.[1] !== undefined) {
      return Number(match[1]);
    }
  }
  if (date !== null) {
    const year = Number(date.slice(0, 4));
    if (year >= 1976 && year <= 2100) {
      return year;
    }
  }
  return null;
}

function parsePositiveCents(value: string | null): number | null {
  if (value === null) return null;
  const cleaned = value.replace(/[$,]/gu, '').trim();
  if (cleaned === '') return null;
  try {
    const cents = parseCents(cleaned);
    return cents > 0 ? cents : null;
  } catch (error) {
    if (error instanceof AmountFormatError) {
      return null;
    }
    throw error;
  }
}

const SUPPORT_VALUES: ReadonlySet<string> = new Set([
  'S',
  'SUP',
  'SUPPORT',
  'SUPPORTING',
  'FOR',
  'PRO',
  'YES',
  'Y',
  'TRUE',
  '1',
]);

const OPPOSE_VALUES: ReadonlySet<string> = new Set([
  'O',
  'OPP',
  'OPPOSE',
  'OPPOSING',
  'AGAINST',
  'CON',
  'NO',
  'N',
  'FALSE',
  '0',
]);

function parsePosition(value: string | null): StateIePosition | null {
  if (value === null) return null;
  const key = value.trim().toUpperCase();
  if (SUPPORT_VALUES.has(key)) return 'support';
  if (OPPOSE_VALUES.has(key)) return 'oppose';
  return null;
}

function safeSpenderName(name: string | null): string | null {
  if (name === null) return null;
  if (looksPersonal(name)) return null;
  return name.slice(0, 300);
}

function joinCandidateName(
  full: string | null,
  first: string | null,
  last: string | null,
  suffix: string | null = null,
): string | null {
  if (full !== null) {
    return full.slice(0, 200);
  }
  const parts = [first, last, suffix].filter((part): part is string => part !== null);
  return parts.length === 0 ? null : parts.join(' ').slice(0, 200);
}

function safeHttpsUrl(candidate: string | null, fallback: string): string {
  if (candidate !== null && SafeUrlSchema.safeParse(candidate).success) {
    return candidate;
  }
  return fallback;
}

function drop(reason: string): StateIeParseOutcome {
  return { kind: 'drop', reason };
}

function buildOutcome(input: {
  scope: StateIeScope;
  position: StateIePosition | null;
  electionYear: number | null;
  spenderName: string | null;
  spenderId: string | null;
  candidateName: string | null;
  candidateId: string | null;
  amountCents: number | null;
  date: string | null;
  reportId: string | null;
  sourceUrl: string;
}): StateIeParseOutcome {
  const spender = safeSpenderName(input.spenderName);
  if (spender === null) return drop('spender_missing_or_personal');
  if (input.position === null) return drop('position_unknown');
  if (input.amountCents === null || input.amountCents <= 0) return drop('amount_invalid');
  if (input.electionYear === null) return drop('election_year_missing');
  if (input.candidateName === null && input.candidateId === null) {
    return drop('candidate_missing');
  }
  const reportId = input.reportId ?? `${input.scope}-${String(input.electionYear)}`;
  const parsed = StateIeRowSchema.safeParse({
    scope: input.scope,
    position: input.position,
    election_year: input.electionYear,
    spender_name: spender,
    spender_id: input.spenderId?.slice(0, 64) ?? null,
    candidate_name: input.candidateName,
    candidate_id: input.candidateId?.slice(0, 64) ?? null,
    amount_cents: input.amountCents,
    date: input.date,
    report_id: reportId.slice(0, 128),
    source_url: input.sourceUrl,
  });
  if (!parsed.success) {
    return drop('row_invalid');
  }
  return { kind: 'row', row: parsed.data };
}

// ---------------------------------------------------------------------------------------------
// Per-state IE parsers

const WA_IE_REPORT_TYPES: ReadonlySet<string> = new Set([
  'Independent Expenditure',
  'Independent Expenditure Ad',
  'Electioneering Communication',
]);

/** Parses one Washington PDC Socrata independent expenditure row (`data.wa.gov` `67cp-h962`). */
export function parseWaIeRow(raw: Readonly<Record<string, unknown>>): StateIeParseOutcome {
  const reportType = pick(raw, ['report_type']);
  if (reportType !== null && !WA_IE_REPORT_TYPES.has(reportType)) {
    return drop('ie_type_other');
  }
  const date = parseIsoDate(pick(raw, ['report_date', 'date_filed', 'expenditure_date']));
  const electionYear = parseElectionYear(pick(raw, ['election_year']), date);
  const reportNum = pick(raw, ['report_number', 'id']);
  const explicitUrl = pick(raw, ['url']);
  const derivedUrl =
    reportNum !== null && NUMERIC_ID.test(reportNum)
      ? `https://apollo.pdc.wa.gov/public/registrations/campaign-finance-report/${reportNum}`
      : STATE_IE_READER_META.WA.defaultSourceUrl;
  return buildOutcome({
    scope: 'WA',
    position: parsePosition(pick(raw, ['for_or_against'])),
    electionYear,
    spenderName: pick(raw, ['sponsor_name']),
    spenderId: pick(raw, ['sponsor_id', 'filer_id']),
    candidateName: joinCandidateName(
      pick(raw, ['candidate_name']),
      pick(raw, ['candidate_first_name']),
      pick(raw, ['candidate_last_name']),
    ),
    candidateId: pick(raw, ['candidate_committee_id', 'candidate_filer_id']),
    amountCents: parsePositiveCents(pick(raw, ['portion_of_amount', 'total_amount', 'amount'])),
    date,
    reportId: reportNum === null ? null : `C6-${reportNum}`,
    sourceUrl: safeHttpsUrl(explicitUrl, derivedUrl),
  });
}

const CA_IE_FORM_TYPES: ReadonlySet<string> = new Set([
  'F496',
  'S496',
  'D',
  'F465',
  'F465P3',
  'F461P5',
]);

/** Parses one California CAL-ACCESS IE row (Form 496, Form 465, Form 461 Part 5, or Schedule D). */
export function parseCaIeRow(raw: Readonly<Record<string, unknown>>): StateIeParseOutcome {
  const memo = pick(raw, ['MEMO_CODE', 'memo_code']);
  if (memo !== null && memo.toUpperCase() === 'X') {
    return drop('memo_entry');
  }
  const formType = pick(raw, ['FORM_TYPE', 'form_type']);
  if (formType !== null && !CA_IE_FORM_TYPES.has(formType.toUpperCase())) {
    return drop('ie_form_other');
  }
  const date = parseIsoDate(pick(raw, ['EXP_DATE', 'EXPN_DATE', 'exp_date', 'expn_date']));
  const electDate = parseIsoDate(pick(raw, ['ELECT_DATE', 'elect_date']));
  const electionYear = parseElectionYear(
    pick(raw, ['ELECTION_YEAR', 'election_year']) ?? electDate,
    date,
  );
  const filingId = pick(raw, ['FILING_ID', 'filing_id']);
  const amendId = pick(raw, ['AMEND_ID', 'amend_id']);
  const reportId =
    filingId === null ? null : amendId === null ? filingId : `${filingId}-${amendId}`;
  return buildOutcome({
    scope: 'CA',
    position: parsePosition(pick(raw, ['SUP_OPP_CD', 'sup_opp_cd', 'POSITION', 'position'])),
    electionYear,
    spenderName: pick(raw, ['FILER_NAML', 'SPENDER_NAME', 'filer_naml', 'committee_name']),
    spenderId: pick(raw, ['FILER_ID', 'filer_id']),
    candidateName: joinCandidateName(
      pick(raw, ['CAND_NAME', 'cand_name']),
      pick(raw, ['CAND_NAMF', 'cand_namf']),
      pick(raw, ['CAND_NAML', 'cand_naml']),
      pick(raw, ['CAND_NAMS', 'cand_nams']),
    ),
    candidateId: pick(raw, ['CAND_ID', 'TARGET_FILER_ID', 'cand_id']),
    amountCents: parsePositiveCents(pick(raw, ['AMOUNT', 'amount'])),
    date,
    reportId,
    sourceUrl: safeHttpsUrl(pick(raw, ['source_url']), STATE_IE_READER_META.CA.defaultSourceUrl),
  });
}

const NY_IE_SCHEDULES: ReadonlySet<string> = new Set(['F', 'Q', 'IE']);

/** Parses one New York State Board of Elections independent expenditure filing row. */
export function parseNyIeRow(raw: Readonly<Record<string, unknown>>): StateIeParseOutcome {
  const sched = pick(raw, ['filing_sched_abbrev', 'FILING_SCHED_ABBREV', 'schedule']);
  if (sched !== null && !NY_IE_SCHEDULES.has(sched.toUpperCase())) {
    return drop('ie_schedule_other');
  }
  const superseded = pick(raw, ['r_amend', 'R_AMEND']);
  if (superseded !== null && superseded.toUpperCase() === 'S') {
    return drop('superseded_original');
  }
  const date = parseIsoDate(pick(raw, ['sched_date', 'SCHED_DATE', 'date']));
  const electionYear = parseElectionYear(pick(raw, ['e_year', 'E_YEAR', 'election_year']), date);
  return buildOutcome({
    scope: 'NY',
    position: parsePosition(
      pick(raw, ['support_oppose', 'sup_opp_ind', 'SUPPORT_OPPOSE', 'position']),
    ),
    electionYear,
    spenderName: pick(raw, ['filer_name', 'FILER_NAME', 'spender_name']),
    spenderId: pick(raw, ['filer_id', 'FILER_ID']),
    candidateName: joinCandidateName(
      pick(raw, ['cand_name', 'CAND_NAME', 'opp_or_sup_name', 'candidate_name']),
      pick(raw, ['cand_first_name']),
      pick(raw, ['cand_last_name']),
    ),
    candidateId: pick(raw, ['cand_id', 'CAND_ID', 'candidate_filer_id']),
    amountCents: parsePositiveCents(pick(raw, ['org_amt', 'ORG_AMT', 'amount'])),
    date,
    reportId: pick(raw, ['trans_number', 'filing_id', 'TRANS_NUMBER', 'report_id']),
    sourceUrl: safeHttpsUrl(pick(raw, ['source_url']), STATE_IE_READER_META.NY.defaultSourceUrl),
  });
}

/** Parses one Virginia Department of Elections (SBE) independent expenditure CSV row. */
export function parseVaIeRow(raw: Readonly<Record<string, unknown>>): StateIeParseOutcome {
  const date = parseIsoDate(
    pick(raw, ['ExpenditureDate', 'TransactionDate', 'expenditure_date', 'date']),
  );
  const electionYear = parseElectionYear(
    pick(raw, ['ElectionYear', 'ElectionCycle', 'election_year']),
    date,
  );
  const reportId = pick(raw, ['ReportId', 'report_id']);
  const derivedUrl =
    reportId !== null && NUMERIC_ID.test(reportId)
      ? `https://cfreports.elections.virginia.gov/Report/Index/${reportId}`
      : STATE_IE_READER_META.VA.defaultSourceUrl;
  return buildOutcome({
    scope: 'VA',
    position: parsePosition(pick(raw, ['SupportOrOppose', 'IsSupport', 'Position', 'position'])),
    electionYear,
    spenderName: pick(raw, ['CommitteeName', 'FilerName', 'SpenderName', 'spender_name']),
    spenderId: pick(raw, ['CommitteeCode', 'FilerId', 'spender_id']),
    candidateName: joinCandidateName(
      pick(raw, ['CandidateName', 'candidate_name']),
      pick(raw, ['CandidateFirstName']),
      pick(raw, ['CandidateLastName']),
    ),
    candidateId: pick(raw, ['CandidateCommitteeCode', 'CandidateId', 'candidate_id']),
    amountCents: parsePositiveCents(pick(raw, ['Amount', 'amount'])),
    date,
    reportId,
    sourceUrl: safeHttpsUrl(pick(raw, ['source_url']), derivedUrl),
  });
}

/** Parses one North Carolina State Board of Elections independent expenditure CSV row. */
export function parseNcIeRow(raw: Readonly<Record<string, unknown>>): StateIeParseOutcome {
  const txType = pick(raw, ['Transction Type', 'Transaction Type', 'transaction_type']);
  if (
    txType !== null &&
    !txType.toUpperCase().includes('INDEPENDENT') &&
    !txType.toUpperCase().includes('ELECTIONEERING')
  ) {
    return drop('ie_type_other');
  }
  const date = parseIsoDate(pick(raw, ['Date Occured', 'Date Occurred', 'date']));
  const reportName = pick(raw, ['Report Name', 'report_id']);
  const electionYear = parseElectionYear(
    pick(raw, ['Election Year', 'election_year']) ?? reportName,
    date,
  );
  return buildOutcome({
    scope: 'NC',
    position: parsePosition(pick(raw, ['Support or Oppose', 'Position', 'position'])),
    electionYear,
    spenderName: pick(raw, ['Spender Name', 'Committee Name', 'spender_name']),
    spenderId: pick(raw, ['Spender SBoE ID', 'Committee SBoE ID', 'spender_id']),
    candidateName: joinCandidateName(
      pick(raw, ['Candidate Name', 'Candidate', 'candidate_name']),
      null,
      null,
    ),
    candidateId: pick(raw, ['Candidate SBoE ID', 'Candidate ID', 'candidate_id']),
    amountCents: parsePositiveCents(pick(raw, ['Amount', 'amount'])),
    date,
    reportId: reportName,
    sourceUrl: safeHttpsUrl(pick(raw, ['source_url']), STATE_IE_READER_META.NC.defaultSourceUrl),
  });
}

/** Parses one Minnesota Campaign Finance Board independent expenditure CSV row. */
export function parseMnIeRow(raw: Readonly<Record<string, unknown>>): StateIeParseOutcome {
  const rowType = pick(raw, ['Type', 'Expenditure type', 'type']);
  if (rowType !== null && !rowType.toUpperCase().includes('INDEPENDENT')) {
    return drop('ie_type_other');
  }
  const date = parseIsoDate(pick(raw, ['Date', 'Expenditure date', 'date']));
  const electionYear = parseElectionYear(
    pick(raw, ['Year', 'Election year', 'election_year']),
    date,
  );
  const spenderId = pick(raw, ['Spender reg num', 'Committee reg num', 'spender_id']);
  const candidateId = pick(raw, [
    'Affected committee reg num',
    'Affected candidate reg num',
    'candidate_id',
  ]);
  const reportId =
    pick(raw, ['Report ID', 'report_id']) ??
    (spenderId !== null && electionYear !== null
      ? `MN-IE-${spenderId}-${String(electionYear)}`
      : null);
  return buildOutcome({
    scope: 'MN',
    position: parsePosition(pick(raw, ['For or against', 'Position', 'position'])),
    electionYear,
    spenderName: pick(raw, ['Spender', 'Committee', 'spender_name']),
    spenderId,
    candidateName: joinCandidateName(
      pick(raw, ['Affected committee', 'Affected candidate', 'candidate_name']),
      null,
      null,
    ),
    candidateId,
    amountCents: parsePositiveCents(pick(raw, ['Amount', 'amount'])),
    date,
    reportId,
    sourceUrl: safeHttpsUrl(pick(raw, ['source_url']), STATE_IE_READER_META.MN.defaultSourceUrl),
  });
}

const TX_DCE_SCHEDULES: ReadonlySet<string> = new Set(['F1', 'DCE', 'G', 'F4']);

/** Parses one Texas Ethics Commission direct campaign expenditure / IE CSV row. */
export function parseTxIeRow(raw: Readonly<Record<string, unknown>>): StateIeParseOutcome {
  const infoOnly = pick(raw, ['infoOnlyFlag', 'INFO_ONLY_FLAG']);
  if (infoOnly !== null && infoOnly.toUpperCase() === 'Y') {
    return drop('info_only');
  }
  const sched = pick(raw, ['schedFormTypeCd', 'SCHED_FORM_TYPE_CD']);
  if (sched !== null && !TX_DCE_SCHEDULES.has(sched.toUpperCase())) {
    return drop('ie_schedule_other');
  }
  const date = parseIsoDate(pick(raw, ['expendDt', 'EXPEND_DT', 'date']));
  const electDate = parseIsoDate(pick(raw, ['electionDt', 'ELECTION_DT']));
  const electionYear = parseElectionYear(
    pick(raw, ['electionYear', 'election_year']) ?? electDate,
    date,
  );
  return buildOutcome({
    scope: 'TX',
    position: parsePosition(
      pick(raw, ['supportOpposeCd', 'beneSupportOpposeCd', 'position', 'SUPPORT_OPPOSE']),
    ),
    electionYear,
    spenderName: pick(raw, ['filerName', 'FILER_NAME', 'spender_name']),
    spenderId: pick(raw, ['filerIdent', 'FILER_IDENT', 'spender_id']),
    candidateName: joinCandidateName(
      pick(raw, ['candName', 'candidate_name']),
      pick(raw, ['candNameFirst', 'CAND_NAME_FIRST']),
      pick(raw, ['candNameLast', 'CAND_NAME_LAST']),
    ),
    candidateId: pick(raw, ['candFilerIdent', 'CAND_FILER_IDENT', 'candidate_id']),
    amountCents: parsePositiveCents(pick(raw, ['expendAmount', 'EXPEND_AMOUNT', 'amount'])),
    date,
    reportId: pick(raw, ['reportInfoIdent', 'REPORT_INFO_IDENT', 'report_id']),
    sourceUrl: safeHttpsUrl(pick(raw, ['source_url']), STATE_IE_READER_META.TX.defaultSourceUrl),
  });
}

/** Parses one Pennsylvania Department of State independent expenditure CSV row. */
export function parsePaIeRow(raw: Readonly<Record<string, unknown>>): StateIeParseOutcome {
  const date = parseIsoDate(pick(raw, ['EXPDATE', 'Date', 'date']));
  const electionYear = parseElectionYear(
    pick(raw, ['EYEAR', 'ElectionYear', 'election_year']),
    date,
  );
  return buildOutcome({
    scope: 'PA',
    position: parsePosition(pick(raw, ['Position', 'SupportOppose', 'SUP_OPP', 'position'])),
    electionYear,
    spenderName: pick(raw, ['FilerName', 'CommitteeName', 'FILERNAME', 'spender_name']),
    spenderId: pick(raw, ['FilerID', 'FILERID', 'spender_id']),
    candidateName: joinCandidateName(
      pick(raw, ['CandidateName', 'CANDIDATE', 'candidate_name']),
      null,
      null,
    ),
    candidateId: pick(raw, ['CandidateFilerID', 'candidate_id']),
    amountCents: parsePositiveCents(pick(raw, ['EXPAMT', 'Amount', 'amount'])),
    date,
    reportId: pick(raw, ['CampaignFinanceID', 'ReportID', 'report_id']),
    sourceUrl: safeHttpsUrl(pick(raw, ['source_url']), STATE_IE_READER_META.PA.defaultSourceUrl),
  });
}

/** Parses one Massachusetts OCPF independent expenditure report row. */
export function parseMaIeRow(raw: Readonly<Record<string, unknown>>): StateIeParseOutcome {
  const date = parseIsoDate(pick(raw, ['Date', 'Expenditure_Date', 'date']));
  const electionYear = parseElectionYear(
    pick(raw, ['Election_Year', 'Year', 'election_year']),
    date,
  );
  return buildOutcome({
    scope: 'MA',
    position: parsePosition(pick(raw, ['Position', 'Support_Oppose', 'position'])),
    electionYear,
    spenderName: pick(raw, ['Spender_Name', 'Committee_Name', 'spender_name']),
    spenderId: pick(raw, ['Spender_CPF_ID', 'CPF_ID', 'spender_id']),
    candidateName: joinCandidateName(pick(raw, ['Candidate_Name', 'candidate_name']), null, null),
    candidateId: pick(raw, ['Candidate_CPF_ID', 'candidate_id']),
    amountCents: parsePositiveCents(pick(raw, ['Amount', 'amount'])),
    date,
    reportId: pick(raw, ['Report_ID', 'report_id']),
    sourceUrl: safeHttpsUrl(pick(raw, ['source_url']), STATE_IE_READER_META.MA.defaultSourceUrl),
  });
}

/** Dispatches one raw record to the corresponding state's independent-expenditure parser. */
export function parseStateIeRow(
  scope: StateIeScope,
  raw: Readonly<Record<string, unknown>>,
): StateIeParseOutcome {
  switch (scope) {
    case 'WA':
      return parseWaIeRow(raw);
    case 'CA':
      return parseCaIeRow(raw);
    case 'TX':
      return parseTxIeRow(raw);
    case 'VA':
      return parseVaIeRow(raw);
    case 'NC':
      return parseNcIeRow(raw);
    case 'NY':
      return parseNyIeRow(raw);
    case 'MN':
      return parseMnIeRow(raw);
    case 'PA':
      return parsePaIeRow(raw);
    case 'MA':
      return parseMaIeRow(raw);
  }
}

// ---------------------------------------------------------------------------------------------
// Streaming iterators and StateMoneyAdapter.spending() bridge

/** Counts of rows read, emitted, and dropped during a streaming IE pass. */
export type StateIeStreamStats = {
  read: number;
  kept: number;
  dropped: Record<string, number>;
};

export function createIeStreamStats(): StateIeStreamStats {
  return { read: 0, kept: 0, dropped: {} };
}

/** Streams normalised `StateIeRow` objects from any sync or async iterable of raw records. */
export async function* streamStateIeRecords(
  scope: StateIeScope,
  records:
    Iterable<Readonly<Record<string, unknown>>> | AsyncIterable<Readonly<Record<string, unknown>>>,
  stats?: StateIeStreamStats,
): AsyncIterable<StateIeRow> {
  for await (const raw of records) {
    if (stats !== undefined) stats.read += 1;
    const outcome = parseStateIeRow(scope, raw);
    if (outcome.kind === 'drop') {
      if (stats !== undefined) {
        stats.dropped[outcome.reason] = (stats.dropped[outcome.reason] ?? 0) + 1;
      }
      continue;
    }
    if (stats !== undefined) stats.kept += 1;
    yield outcome.row;
  }
}

/**
 * Streams normalised `StateIeRow` objects directly from a CSV or TSV `Readable` stream using
 * `csv-parse`, keeping constant memory regardless of export size.
 */
export async function* streamStateIeCsv(
  scope: StateIeScope,
  stream: Readable,
  options: { readonly delimiter?: string; readonly stats?: StateIeStreamStats } = {},
): AsyncIterable<StateIeRow> {
  const delimiter = options.delimiter ?? STATE_IE_READER_META[scope].delimiter;
  const parser = stream.pipe(
    parse({
      columns: true,
      delimiter,
      bom: true,
      relax_column_count: true,
      skip_empty_lines: true,
      trim: true,
    }),
  );
  for await (const record of parser) {
    if (typeof record === 'object' && record !== null) {
      if (options.stats !== undefined) options.stats.read += 1;
      const outcome = parseStateIeRow(scope, record as Readonly<Record<string, unknown>>);
      if (outcome.kind === 'drop') {
        if (options.stats !== undefined) {
          options.stats.dropped[outcome.reason] = (options.stats.dropped[outcome.reason] ?? 0) + 1;
        }
        continue;
      }
      if (options.stats !== undefined) options.stats.kept += 1;
      yield outcome.row;
    }
  }
}

/**
 * Converts a normalised `StateIeRow` into a `StateSpendingRow` suitable for `buildStateReceipts()`
 * and `StateMoneyAdapter.spending()`, resolving the target candidate's state filer ID via
 * `resolveFilerId` (defaulting to `row.candidate_id`).
 */
export function toStateSpendingRow(
  row: StateIeRow,
  resolveFilerId: (ie: StateIeRow) => string | null = (ie) => ie.candidate_id,
): StateSpendingRow | null {
  const filerId = resolveFilerId(row);
  if (filerId === null || filerId.trim() === '') {
    return null;
  }
  return {
    filerId: filerId.trim(),
    sponsor: row.spender_name,
    position: row.position,
    amountCents: row.amount_cents,
    reportId: row.report_id,
    date: row.date,
  };
}

/**
 * Wraps a state IE stream into a `StateMoneyAdapter['spending']` hook that yields only rows
 * belonging to the requested `StateWindow` (matching both `filerIds` and window date/cycle bounds).
 */
export function createStateIeSpendingHook(
  readIeRows: (window: StateWindow) => AsyncIterable<StateIeRow>,
  resolveFilerId: (ie: StateIeRow) => string | null = (ie) => ie.candidate_id,
): (_ctx: unknown, window: StateWindow) => AsyncIterable<StateSpendingRow> {
  return async function* (_ctx, window) {
    for await (const ie of readIeRows(window)) {
      const spending = toStateSpendingRow(ie, resolveFilerId);
      if (spending === null) {
        continue;
      }
      if (!inStateWindow(window, spending.filerId, spending.date)) {
        continue;
      }
      if (window.rule === 'latest_campaign' && ie.election_year !== window.cycle) {
        continue;
      }
      yield spending;
    }
  };
}
