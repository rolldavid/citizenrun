// The Texas Ethics Commission's campaign treasurer appointments as candidate registrations: the filer
// index (`filers.csv`) of its campaign-finance download, one row per filer account with the office
// the appointment names, the appointment's start and stop dates, and the filer's, treasurer's,
// assistant treasurer's and chair's addresses and phones (D-084). `parse` checks the whole header
// and reads each row by the indexes of the allow-listed columns only.
//
// A candidate or officeholder filer (`COH`, `JCOH`, `SCC`) whose appointment is open and names the
// office sought is a registration for the first general election of that office on or after the
// appointment; one whose election is before today is a past candidacy and is counted, not written.
// A filer of another type is a committee, and an appointment that names no office is not a
// candidacy: both are counted and written nowhere.
import { parse as parseCsv } from 'csv-parse/sync';
import { novemberElectionDay } from '@citizenrun/rules';
import { IsoDateSchema, looksPersonal } from '@citizenrun/shared';
import type { AllowedFilingRow, ElectionKind } from '@citizenrun/shared';
import type { Fetcher } from '../../../lib/fetch/types.ts';
import { TX_TEC_SEARCH_PAGE } from '../../../sources/tx-tec.ts';
import { filingKey } from '../../filing-key.ts';
import { joinNameColumns, nameParts } from '../../name-parts.ts';
import { FilingFormatError } from '../../types.ts';
import type { FilingAdapter, ParseContext, ParseResult, ParsedFiling } from '../../types.ts';
import { isUnknownOffice, officeText, officeTitle, resolveOffice } from './contest-map.ts';
import { TX_FINANCE_SOURCE_ID, TX_FINANCE_STATE, fetchTxFinance } from './fetch.ts';
import { TX_FINANCE_PRESENCE_STATUS } from './status-map.ts';

/** The filer index's header, in order (the Commission's record layout `FilerData`, read 2026-12-07). */
export const TX_FINANCE_COLUMNS: readonly string[] = [
  'recordType',
  'filerIdent',
  'filerTypeCd',
  'filerName',
  'unexpendContribFilerFlag',
  'modifiedElectCycleFlag',
  'filerJdiCd',
  'committeeStatusCd',
  'ctaSeekOfficeCd',
  'ctaSeekOfficeDistrict',
  'ctaSeekOfficePlace',
  'ctaSeekOfficeDescr',
  'ctaSeekOfficeCountyCd',
  'ctaSeekOfficeCountyDescr',
  'filerPersentTypeCd',
  'filerNameOrganization',
  'filerNameLast',
  'filerNameSuffixCd',
  'filerNameFirst',
  'filerNamePrefixCd',
  'filerNameShort',
  'filerStreetAddr1',
  'filerStreetAddr2',
  'filerStreetCity',
  'filerStreetStateCd',
  'filerStreetCountyCd',
  'filerStreetCountryCd',
  'filerStreetPostalCode',
  'filerStreetRegion',
  'filerMailingAddr1',
  'filerMailingAddr2',
  'filerMailingCity',
  'filerMailingStateCd',
  'filerMailingCountyCd',
  'filerMailingCountryCd',
  'filerMailingPostalCode',
  'filerMailingRegion',
  'filerPrimaryUsaPhoneFlag',
  'filerPrimaryPhoneNumber',
  'filerPrimaryPhoneExt',
  'filerHoldOfficeCd',
  'filerHoldOfficeDistrict',
  'filerHoldOfficePlace',
  'filerHoldOfficeDescr',
  'filerHoldOfficeCountyCd',
  'filerHoldOfficeCountyDescr',
  'filerFilerpersStatusCd',
  'filerEffStartDt',
  'filerEffStopDt',
  'contestSeekOfficeCd',
  'contestSeekOfficeDistrict',
  'contestSeekOfficePlace',
  'contestSeekOfficeDescr',
  'contestSeekOfficeCountyCd',
  'contestSeekOfficeCountyDescr',
  'treasPersentTypeCd',
  'treasNameOrganization',
  'treasNameLast',
  'treasNameSuffixCd',
  'treasNameFirst',
  'treasNamePrefixCd',
  'treasNameShort',
  'treasStreetAddr1',
  'treasStreetAddr2',
  'treasStreetCity',
  'treasStreetStateCd',
  'treasStreetCountyCd',
  'treasStreetCountryCd',
  'treasStreetPostalCode',
  'treasStreetRegion',
  'treasMailingAddr1',
  'treasMailingAddr2',
  'treasMailingCity',
  'treasMailingStateCd',
  'treasMailingCountyCd',
  'treasMailingCountryCd',
  'treasMailingPostalCode',
  'treasMailingRegion',
  'treasPrimaryUsaPhoneFlag',
  'treasPrimaryPhoneNumber',
  'treasPrimaryPhoneExt',
  'treasAppointorNameLast',
  'treasAppointorNameFirst',
  'treasFilerpersStatusCd',
  'treasEffStartDt',
  'treasEffStopDt',
  'assttreasPersentTypeCd',
  'assttreasNameOrganization',
  'assttreasNameLast',
  'assttreasNameSuffixCd',
  'assttreasNameFirst',
  'assttreasNamePrefixCd',
  'assttreasNameShort',
  'assttreasStreetAddr1',
  'assttreasStreetAddr2',
  'assttreasStreetCity',
  'assttreasStreetStateCd',
  'assttreasStreetCountyCd',
  'assttreasStreetCountryCd',
  'assttreasStreetPostalCode',
  'assttreasStreetRegion',
  'assttreasPrimaryUsaPhoneFlag',
  'assttreasPrimaryPhoneNumber',
  'assttreasPrimaryPhoneExt',
  'assttreasAppointorNameLast',
  'assttreasAppointorNameFirst',
  'chairPersentTypeCd',
  'chairNameOrganization',
  'chairNameLast',
  'chairNameSuffixCd',
  'chairNameFirst',
  'chairNamePrefixCd',
  'chairNameShort',
  'chairStreetAddr1',
  'chairStreetAddr2',
  'chairStreetCity',
  'chairStreetStateCd',
  'chairStreetCountyCd',
  'chairStreetCountryCd',
  'chairStreetPostalCode',
  'chairStreetRegion',
  'chairMailingAddr1',
  'chairMailingAddr2',
  'chairMailingCity',
  'chairMailingStateCd',
  'chairMailingCountyCd',
  'chairMailingCountryCd',
  'chairMailingPostalCode',
  'chairMailingRegion',
  'chairPrimaryUsaPhoneFlag',
  'chairPrimaryPhoneNumber',
  'chairPrimaryPhoneExt',
];

/** The filer types of candidates and officeholders: candidate/officeholder, judicial, and state or county party chair. */
export const TX_FINANCE_CANDIDATE_TYPES: ReadonlySet<string> = new Set(['COH', 'JCOH', 'SCC']);

/** The names are separate columns, joined as `<last>, <first> <suffix>` and parsed last name first (PIPE-filings). */
export const TX_FINANCE_NAME_FORMAT: 'last_first' | 'first_last' = 'last_first';

/** The indexes of the columns `parse` reads; nothing else of a row is read. */
const COLUMN = {
  filerIdent: TX_FINANCE_COLUMNS.indexOf('filerIdent'),
  filerType: TX_FINANCE_COLUMNS.indexOf('filerTypeCd'),
  ctaCode: TX_FINANCE_COLUMNS.indexOf('ctaSeekOfficeCd'),
  ctaDistrict: TX_FINANCE_COLUMNS.indexOf('ctaSeekOfficeDistrict'),
  ctaPlace: TX_FINANCE_COLUMNS.indexOf('ctaSeekOfficePlace'),
  ctaDescription: TX_FINANCE_COLUMNS.indexOf('ctaSeekOfficeDescr'),
  ctaCounty: TX_FINANCE_COLUMNS.indexOf('ctaSeekOfficeCountyDescr'),
  nameLast: TX_FINANCE_COLUMNS.indexOf('filerNameLast'),
  nameSuffix: TX_FINANCE_COLUMNS.indexOf('filerNameSuffixCd'),
  nameFirst: TX_FINANCE_COLUMNS.indexOf('filerNameFirst'),
  filerStart: TX_FINANCE_COLUMNS.indexOf('filerEffStartDt'),
  filerStop: TX_FINANCE_COLUMNS.indexOf('filerEffStopDt'),
  contestCode: TX_FINANCE_COLUMNS.indexOf('contestSeekOfficeCd'),
  contestDistrict: TX_FINANCE_COLUMNS.indexOf('contestSeekOfficeDistrict'),
  contestPlace: TX_FINANCE_COLUMNS.indexOf('contestSeekOfficePlace'),
  contestDescription: TX_FINANCE_COLUMNS.indexOf('contestSeekOfficeDescr'),
  contestCounty: TX_FINANCE_COLUMNS.indexOf('contestSeekOfficeCountyDescr'),
  appointed: TX_FINANCE_COLUMNS.indexOf('treasEffStartDt'),
  treasurerStop: TX_FINANCE_COLUMNS.indexOf('treasEffStopDt'),
} as const;

/** What a parse counted besides its rows: registrations that are not candidacies, and why. */
export type RegistrationCounts = {
  /** An appointment that names no office sought: not a candidacy. */
  readonly noOffice: number;
  /** A committee's or a party's filer account, which is not a candidate's. */
  readonly notCandidate: number;
  /** An appointment the Commission has ended. */
  readonly ended: number;
  /** An account with no appointment or account start date (the index's records from before the dates were kept). */
  readonly undated: number;
  /** A candidacy whose election is before today. */
  readonly pastElection: number;
};

export type RegistrationParseResult = ParseResult & { readonly counts: RegistrationCounts };

function cell(record: readonly string[], index: number): string {
  return (record[index] ?? '').trim();
}

/** `yyyyMMdd` as ISO, or null when it is not a real date in that form. */
function isoDate(value: string): string | null {
  const match = /^(\d{4})(\d{2})(\d{2})$/u.exec(value);
  if (match === null) {
    return null;
  }
  const iso = `${match[1] ?? ''}-${match[2] ?? ''}-${match[3] ?? ''}`;
  // A real calendar day: it survives a round trip through the UTC calendar.
  const real =
    !Number.isNaN(Date.parse(`${iso}T00:00:00Z`)) &&
    new Date(`${iso}T00:00:00Z`).toISOString().slice(0, 10) === iso;
  return real && IsoDateSchema.safeParse(iso).success ? iso : null;
}

/** The office the appointment names, else the office the Commission's ballot data names; null for none. */
function soughtOffice(record: readonly string[]): {
  readonly title: string;
  readonly district: string;
  readonly place: string;
  readonly county: string;
} | null {
  const sets = [
    [COLUMN.ctaCode, COLUMN.ctaDistrict, COLUMN.ctaPlace, COLUMN.ctaDescription, COLUMN.ctaCounty],
    [
      COLUMN.contestCode,
      COLUMN.contestDistrict,
      COLUMN.contestPlace,
      COLUMN.contestDescription,
      COLUMN.contestCounty,
    ],
  ] as const;
  for (const [code, district, place, description, county] of sets) {
    const title = officeTitle(cell(record, code), cell(record, description));
    if (title !== null) {
      return {
        title,
        district: cell(record, district),
        place: cell(record, place),
        county: cell(record, county),
      };
    }
  }
  return null;
}

/** The first even-year November general on or after `day`: Texas elects its state and district offices in even years. */
export function nextTexasGeneral(day: string): string {
  let year = Number(day.slice(0, 4));
  for (;;) {
    if (year % 2 === 0 && novemberElectionDay(year) >= day) {
      return novemberElectionDay(year);
    }
    year++;
  }
}

/** The longest term of an office the Texas rules place (statewide officers and state senators): its next general is at most this many years after an appointment. */
const LONGEST_PLACED_TERM_YEARS = 4;

/**
 * The registration's election: the first general of the placed office on or after the appointment,
 * when it falls within one term of it (the party is not in the index, so the party's primary
 * cannot be chosen); otherwise, and with no office hint, the first even-year November general on
 * or after the appointment. An appointment older than a term is not matched to a far election the
 * context happens to hold.
 */
export function txFinanceElection(
  officeHint: string | null,
  appointedOn: string,
  parse: ParseContext,
): { date: string; kind: ElectionKind } {
  if (officeHint !== null) {
    const general = parse.elections
      .filter(
        (election) =>
          election.officeSlug === officeHint &&
          election.kind === 'general' &&
          election.date >= appointedOn &&
          Number(election.date.slice(0, 4)) - Number(appointedOn.slice(0, 4)) <=
            LONGEST_PLACED_TERM_YEARS,
      )
      .map((election) => election.date)
      .sort()[0];
    if (general !== undefined) {
      return { date: general, kind: 'general' };
    }
  }
  return { date: nextTexasGeneral(appointedOn), kind: 'general' };
}

/** Pure: the filer index's bytes to registration rows, with the counts of filers that are not candidacies. */
export function parseTxFinance(raw: Uint8Array, parse: ParseContext): RegistrationParseResult {
  let text = new TextDecoder('utf-8').decode(raw);
  if (text.startsWith('﻿')) {
    text = text.slice(1);
  }
  if (text.trimStart().startsWith('<')) {
    throw new FilingFormatError('the body is not the filer index');
  }
  let records: string[][];
  try {
    records = parseCsv(text, { relax_column_count: true });
  } catch {
    // The parser's message can quote a field of the index, so it is not passed on.
    throw new FilingFormatError('the body is not a CSV file');
  }
  const [header, ...data] = records;
  if (
    header === undefined ||
    header.length !== TX_FINANCE_COLUMNS.length ||
    header.some((column, index) => column.trim() !== TX_FINANCE_COLUMNS[index])
  ) {
    throw new FilingFormatError('the header is not the layout of the filer index');
  }
  const filings = new Map<string, ParsedFiling>();
  const counts = { noOffice: 0, notCandidate: 0, ended: 0, undated: 0, pastElection: 0 };
  let errors = 0;
  for (const record of data) {
    if (record.length !== TX_FINANCE_COLUMNS.length) {
      errors++;
      continue;
    }
    if (!TX_FINANCE_CANDIDATE_TYPES.has(cell(record, COLUMN.filerType))) {
      counts.notCandidate++;
      continue;
    }
    if (cell(record, COLUMN.treasurerStop) !== '' || cell(record, COLUMN.filerStop) !== '') {
      counts.ended++;
      continue;
    }
    const office = soughtOffice(record);
    if (office === null) {
      if (
        isUnknownOffice(cell(record, COLUMN.ctaCode), cell(record, COLUMN.ctaDescription)) ||
        isUnknownOffice(cell(record, COLUMN.contestCode), cell(record, COLUMN.contestDescription))
      ) {
        errors++;
        continue;
      }
      counts.noOffice++;
      continue;
    }
    // The treasurer appointment's start, else the account's start when the index gives only that.
    const started = cell(record, COLUMN.appointed) || cell(record, COLUMN.filerStart);
    if (started === '') {
      counts.undated++;
      continue;
    }
    const appointedOn = isoDate(started);
    const name = joinNameColumns({
      first: cell(record, COLUMN.nameFirst),
      middle: null,
      last: cell(record, COLUMN.nameLast),
      suffix: cell(record, COLUMN.nameSuffix),
    });
    const ident = cell(record, COLUMN.filerIdent);
    if (appointedOn === null || name === null || ident === '') {
      errors++;
      continue;
    }
    const draft: AllowedFilingRow = {
      name,
      ...nameParts(name, TX_FINANCE_NAME_FORMAT),
      office_text: officeText(office.title, office.district, office.place, office.county),
      district_text: office.district === '' ? null : `District ${office.district}`,
      jurisdiction_text: office.county === '' ? 'Texas' : office.county,
      party: null,
      filed_on: appointedOn,
      status: TX_FINANCE_PRESENCE_STATUS,
      election_date: nextTexasGeneral(appointedOn),
      source_url: TX_TEC_SEARCH_PAGE,
    };
    const officeHint = resolveOffice(draft, parse);
    const election = txFinanceElection(officeHint, appointedOn, parse);
    if (election.date < parse.today) {
      counts.pastElection++;
      continue;
    }
    const row: AllowedFilingRow = { ...draft, election_date: election.date };
    if (Object.values(row).some((value) => typeof value === 'string' && looksPersonal(value))) {
      // A cell that carries contact data never leaves the parser (D-084).
      errors++;
      continue;
    }
    const key = filingKey({
      state: TX_FINANCE_STATE,
      source: TX_FINANCE_SOURCE_ID,
      electionDate: row.election_date,
      officeText: row.office_text,
      rawName: row.name,
    });
    const seen = filings.get(key);
    if (seen === undefined) {
      filings.set(key, { row, electionKind: election.kind, officeHint, facts: [] });
    } else if (JSON.stringify(seen.row) !== JSON.stringify(row)) {
      // Two filer accounts of one person for one contest that disagree: the first is kept, the other counted.
      errors++;
    }
  }
  const withheld = Object.values(counts).reduce((sum, n) => sum + n, 0);
  return {
    rows: [...filings.values()],
    errors,
    partyLabels: [],
    statusLabels: [],
    counts,
    withheld,
  };
}

/** The adapter with its own fetcher, or the run's when `fetcher` is null. */
export function createTxFinance(deps: { fetcher: Fetcher | null }): FilingAdapter {
  return {
    id: TX_FINANCE_SOURCE_ID,
    state: TX_FINANCE_STATE,
    class: 'single_file',
    conditional: true,
    coversLocalOffices: false,
    fetch: (ctx) => fetchTxFinance(ctx, deps.fetcher ?? ctx.run.fetcher),
    parse: parseTxFinance,
  };
}

/** The Texas finance-registration adapter; its fetch uses the run's fetcher. */
export const txFinance: FilingAdapter = createTxFinance({ fetcher: null });
