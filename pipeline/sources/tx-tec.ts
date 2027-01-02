// The Texas Ethics Commission's campaign-finance database (PIPE-state-finance, D-324): the
// ending balance of each candidate-and-officeholder filer's newest report as officeholder cash, and
// campaign treasurer appointments as `committee_registered` filings. Cash is the balance the filer
// reported; nothing here adds amounts. The zip names contributors and filers' addresses: only the filer
// and cover-sheet files are opened, address, phone, email and treasurer columns are never read, and no
// name, address or amount is logged (D-084).
//
// The zip is downloaded on the filings schedule (its host's robots.txt is recorded and no longer
// limits the request, D-982); an edition seeded with `datasets seed` is read the same way. Its
// files (`filers.csv`, `cover.csv`), column headers, and state-level office codes are recorded in
// `data/sources.yaml` (`tx-tec-cf`) and `CFS-Codes.txt`; judicial, county, and local office codes
// stay unmapped so local incumbents' cash stays not known (D-324).
import { Readable } from 'node:stream';
import { parse as parseCsv } from 'csv-parse/sync';
import { addDays } from '@citizenrun/rules';
import { IsoDateSchema } from '@citizenrun/shared';
import type { AllowedFilingRow } from '@citizenrun/shared';
import { loadParseContext } from '../filings/context.ts';
import { joinNameColumns, nameParts } from '../filings/name-parts.ts';
import { bodySha256, putRawSnapshot } from '../filings/raw-snapshot.ts';
import { filingParty } from '../filings/status-map.ts';
import { FilingFetchError, FilingFormatError } from '../filings/types.ts';
import type {
  AdapterContext,
  ContestOffice,
  FilingAdapter,
  ParseContext,
  ParseResult,
  ParsedFiling,
  RawSnapshot,
} from '../filings/types.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { CsvFormatError, readDelimited } from '../lib/csv.ts';
import { loadSources } from '../lib/data-files.ts';
import type { RunContext } from '../lib/runner.ts';
import { listZip, openZipEntry } from '../lib/zip.ts';
import type { EditionRecord } from './dataset.ts';
import {
  EDITION_RECORD_FILE,
  EditionRecordSchema,
  datasetTempFile,
  readEditionRecord,
} from './dataset.ts';
import { dollarsToCents } from './fec.ts';
import type { FinanceAdapter, FinanceBalance } from './finance.ts';

export const SOURCE_IDS = ['tx-tec'] as const;

export const TX_TEC_ID = 'tx-tec';

/** The zip's dataset id under `datasets/`. */
export const TX_TEC_DATASET = 'tx-tec';

/** The largest zip the download accepts. */
export const TX_TEC_MAX_BYTES = 2_000_000_000;

/** Editions are conditionally revalidated on every run so due-date filings are never held stale. */
export const TX_TEC_FRESH_DAYS = 0;

/** The Commission's campaign-finance search page, the source page of a filer's rows: no per-filer page of the Commission at a stable address is known. */
export const TX_TEC_SEARCH_PAGE =
  'https://www.ethics.texas.gov/data-reports/campaign-finance/search/';

/** The source page of one filer's rows. */
export function txTecFilerUrl(): string {
  // The filer id is not part of the address: no stable per-filer page is known.
  return TX_TEC_SEARCH_PAGE;
}

export type TxTecEdition = {
  readonly edition: string;
  readonly objectKey: string;
  readonly sourceUrl: string;
};

/** How dates are written in the zip's files. */
export type TxTecDateForm = 'yyyymmdd' | 'mm/dd/yyyy' | 'iso';

/**
 * The zip's files and the columns the readers use, each named as the file's header names it. Every
 * other column (addresses, phones, emails, treasurers) is only in the header check and never read.
 */
export type TxTecLayout = {
  readonly encoding: 'utf8' | 'latin1';
  readonly dateForm: TxTecDateForm;
  readonly filersFile: string;
  readonly coversFile: string;
  readonly filerColumns: readonly string[];
  readonly coverColumns: readonly string[];
  readonly filer: {
    readonly ident: string;
    readonly type: string;
    readonly status: string;
    readonly nameLast: string;
    readonly nameFirst: string;
    readonly nameMiddle: string | null;
    readonly nameSuffix: string | null;
    readonly heldOfficeCode: string;
    readonly heldOfficeDistrict: string;
    readonly heldOfficePlace: string;
    readonly soughtOfficeCode: string;
    readonly soughtOfficeDistrict: string;
    readonly soughtOfficePlace: string;
    readonly soughtOfficeDescription: string | null;
    readonly party: string | null;
    readonly appointedOn: string;
    /** Optional fallback date column when `appointedOn` is blank (e.g. `filerEffStartDt`). */
    readonly appointedOnFallback?: string | null;
    /** Optional end-date columns; a non-empty cell marks an ended appointment and is skipped. */
    readonly stopDateColumns?: readonly string[];
  };
  readonly cover: {
    readonly filerIdent: string;
    readonly periodEnd: string;
    readonly received: string;
    /** The layout's total of political contributions maintained at period end. */
    readonly balance: string;
    /** Optional information-only flag column; rows marked `Y` are superseded and skipped. */
    readonly infoOnlyFlag?: string | null;
  };
  /** The filer type of candidates and officeholders. */
  readonly candidateFilerType: string;
  /** The status value of an active filer. */
  readonly activeStatus: string;
};

/** The verified 132-column header of `filers.csv` in `TEC_CF_CSV.zip` (recorded in `data/sources.yaml`). */
const TX_TEC_FILER_HEADER: readonly string[] = Object.freeze([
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
]);

/** The verified 128-column header of `cover.csv` in `TEC_CF_CSV.zip` (recorded in `data/sources.yaml`). */
const TX_TEC_COVER_HEADER: readonly string[] = Object.freeze([
  'recordType',
  'formTypeCd',
  'reportInfoIdent',
  'receivedDt',
  'infoOnlyFlag',
  'filerIdent',
  'filerTypeCd',
  'filerName',
  'reportTypeCd1',
  'reportTypeCd2',
  'reportTypeCd3',
  'reportTypeCd4',
  'reportTypeCd5',
  'reportTypeCd6',
  'reportTypeCd7',
  'reportTypeCd8',
  'reportTypeCd9',
  'reportTypeCd10',
  'sourceCategoryCd',
  'dueDt',
  'filedDt',
  'periodStartDt',
  'periodEndDt',
  'unitemizedContribAmount',
  'totalContribAmount',
  'unitemizedExpendAmount',
  'totalExpendAmount',
  'loanBalanceAmount',
  'contribsMaintainedAmount',
  'unitemizedPledgeAmount',
  'unitemizedLoanAmount',
  'totalInterestEarnedAmount',
  'electionDt',
  'electionTypeCd',
  'electionTypeDescr',
  'noActivityFlag',
  'politicalPartyCd',
  'politicalDivisionCd',
  'politicalPartyOtherDescr',
  'politicalPartyCountyCd',
  'timelyCorrectionFlag',
  'semiannualCheckboxFlag',
  'highContribThreshholdCd',
  'softwareRelease',
  'internetVisibleFlag',
  'signerPrintedName',
  'addrChangeFilerFlag',
  'addrChangeTreasFlag',
  'addrChangeChairFlag',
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
  'filerHoldOfficeCd',
  'filerHoldOfficeDistrict',
  'filerHoldOfficePlace',
  'filerHoldOfficeDescr',
  'filerHoldOfficeCountyCd',
  'filerHoldOfficeCountyDescr',
  'filerSeekOfficeCd',
  'filerSeekOfficeDistrict',
  'filerSeekOfficePlace',
  'filerSeekOfficeDescr',
  'filerSeekOfficeCountyCd',
  'filerSeekOfficeCountyDescr',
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
]);

/** The verified `TEC_CF_CSV.zip` layout; every address, phone, email and treasurer column is ignored. */
export const TX_TEC_LAYOUT: TxTecLayout | null = Object.freeze({
  encoding: 'latin1',
  dateForm: 'yyyymmdd',
  filersFile: 'filers.csv',
  coversFile: 'cover.csv',
  filerColumns: TX_TEC_FILER_HEADER,
  coverColumns: TX_TEC_COVER_HEADER,
  filer: Object.freeze({
    ident: 'filerIdent',
    type: 'filerTypeCd',
    status: 'committeeStatusCd',
    nameLast: 'filerNameLast',
    nameFirst: 'filerNameFirst',
    nameMiddle: null,
    nameSuffix: 'filerNameSuffixCd',
    heldOfficeCode: 'filerHoldOfficeCd',
    heldOfficeDistrict: 'filerHoldOfficeDistrict',
    heldOfficePlace: 'filerHoldOfficePlace',
    soughtOfficeCode: 'ctaSeekOfficeCd',
    soughtOfficeDistrict: 'ctaSeekOfficeDistrict',
    soughtOfficePlace: 'ctaSeekOfficePlace',
    soughtOfficeDescription: 'ctaSeekOfficeDescr',
    party: null,
    appointedOn: 'treasEffStartDt',
    appointedOnFallback: 'filerEffStartDt',
    stopDateColumns: Object.freeze(['treasEffStopDt', 'filerEffStopDt']),
  }),
  cover: Object.freeze({
    filerIdent: 'filerIdent',
    periodEnd: 'periodEndDt',
    received: 'receivedDt',
    balance: 'contribsMaintainedAmount',
    infoOnlyFlag: 'infoOnlyFlag',
  }),
  candidateFilerType: 'COH',
  activeStatus: '',
});

/** The filer file's header, checked at read time. */
export const TX_TEC_FILER_COLUMNS: readonly string[] | null = TX_TEC_LAYOUT.filerColumns;

/** The cover-sheet file's header, checked at read time. */
export const TX_TEC_COVER_COLUMNS: readonly string[] | null = TX_TEC_LAYOUT.coverColumns;

export type TxTecOfficeCode = {
  readonly officeTypeId: string;
  readonly district: 'statewide' | 'sldu' | 'sldl' | 'title_label';
  readonly title: string | null;
};

/**
 * The layout's office codes that name a non-judicial state-level office of Texas's scope (D-080).
 * Every judicial, county, party, and local office code stays unmapped so local incumbents' cash
 * stays not known (D-324).
 */
export const TX_TEC_OFFICE_CODES: Readonly<Record<string, TxTecOfficeCode>> = Object.freeze({
  GOVERNOR: { officeTypeId: 'governor', district: 'statewide', title: null },
  LTGOVERNOR: {
    officeTypeId: 'statewide-executive-other',
    district: 'statewide',
    title: 'Lieutenant Governor',
  },
  ATTYGEN: { officeTypeId: 'attorney-general', district: 'statewide', title: null },
  COMPTROLLER: { officeTypeId: 'state-treasurer', district: 'statewide', title: null },
  LANDCOMM: {
    officeTypeId: 'oil-gas-land-commission',
    district: 'statewide',
    title: 'Commissioner of the General Land Office',
  },
  AGRICULTUR: {
    officeTypeId: 'statewide-executive-other',
    district: 'statewide',
    title: 'Commissioner of Agriculture',
  },
  RRCOMM: {
    officeTypeId: 'oil-gas-land-commission',
    district: 'statewide',
    title: 'Railroad Commissioner',
  },
  RRCOMM_UNEXPIRED: {
    officeTypeId: 'oil-gas-land-commission',
    district: 'statewide',
    title: 'Railroad Commissioner',
  },
  STATEEDU: { officeTypeId: 'state-education-board', district: 'title_label', title: null },
  STATESEN: { officeTypeId: 'state-senate', district: 'sldu', title: null },
  STATEREP: { officeTypeId: 'state-house', district: 'sldl', title: null },
});

/** NFKC, upper case, every character but letters and digits to one space, trimmed. */
function normalised(text: string): string {
  return text
    .normalize('NFKC')
    .toUpperCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** The district number of a cell, leading zeros removed; null when the cell is not a number. */
function districtNumber(cell: string): string | null {
  const match = /^0*(\d{1,3})$/u.exec(cell.trim());
  return match === null ? null : (match[1] ?? null);
}

/** `resolveTxTecOffice` over a given code table. */
export function resolveTxTecOfficeWith(
  codes: Readonly<Record<string, TxTecOfficeCode>>,
  officeText: string,
  offices: readonly ContestOffice[],
): string | null {
  const [code = '', district = ''] = officeText.split('|');
  const entry = Object.hasOwn(codes, code.trim()) ? codes[code.trim()] : undefined;
  if (entry === undefined) {
    return null;
  }
  const candidates = offices.filter(
    (office) => office.officeTypeId === entry.officeTypeId && office.jurisdictionKey === 'state:TX',
  );
  let matches: readonly ContestOffice[];
  switch (entry.district) {
    case 'statewide': {
      const title = entry.title === null ? null : normalised(entry.title);
      matches =
        title === null
          ? candidates
          : candidates.filter((office) => normalised(office.title) === title);
      break;
    }
    case 'sldu':
    case 'sldl': {
      const number = districtNumber(district);
      const key = number === null ? null : `tiger:${entry.district}:48${number.padStart(3, '0')}`;
      matches = candidates.filter((office) => office.districtKey === key);
      break;
    }
    case 'title_label': {
      const number = districtNumber(district);
      matches =
        number === null
          ? []
          : candidates.filter((office) => normalised(office.title).endsWith(` DISTRICT ${number}`));
      break;
    }
  }
  return matches.length === 1 ? (matches[0]?.slug ?? null) : null;
}

/** Office text of a balance or registration: "<office code>|<district>|<place>", codes as written. Returns the office slug or null. */
export function resolveTxTecOffice(
  officeText: string,
  offices: readonly ContestOffice[],
): string | null {
  return resolveTxTecOfficeWith(TX_TEC_OFFICE_CODES, officeText, offices);
}

/** A cell's date as ISO, or null when it is not a real date in the layout's form. */
function isoDate(cell: string, form: TxTecDateForm): string | null {
  const text = cell.trim();
  let iso: string | null = null;
  if (form === 'iso') {
    iso = text;
  } else if (form === 'yyyymmdd') {
    const match = /^(\d{4})(\d{2})(\d{2})$/u.exec(text);
    iso = match === null ? null : `${match[1] ?? ''}-${match[2] ?? ''}-${match[3] ?? ''}`;
  } else {
    const match = /^(\d{2})\/(\d{2})\/(\d{4})$/u.exec(text);
    iso = match === null ? null : `${match[3] ?? ''}-${match[1] ?? ''}-${match[2] ?? ''}`;
  }
  return iso !== null && IsoDateSchema.safeParse(iso).success ? iso : null;
}

/** The column indexes of a header, after checking it equals the layout's; a difference fails the read. */
function checkHeader(
  header: readonly string[],
  expected: readonly string[],
): (name: string) => number {
  if (
    header.length !== expected.length ||
    header.some((column, index) => column.trim() !== expected[index])
  ) {
    throw new FilingFormatError('the header is not the layout of the Commission file');
  }
  return (name) => {
    const index = expected.indexOf(name);
    if (index === -1) {
      throw new FilingFormatError('the layout names a column its header lacks');
    }
    return index;
  };
}

function cellAt(record: readonly string[], index: number): string {
  return (record[index] ?? '').trim();
}

/** The records of a CSV byte stream, header first; a malformed line fails the read as a format error. */
async function* csvRecords(
  bytes: AsyncIterable<Uint8Array>,
  encoding: 'utf8' | 'latin1',
): AsyncIterable<readonly string[]> {
  try {
    for await (const { record } of readDelimited(Readable.from(bytes), {
      delimiter: ',',
      header: true,
      encoding,
    })) {
      yield record;
    }
  } catch (error) {
    if (error instanceof CsvFormatError) {
      throw new FilingFormatError('a line of the Commission file is malformed');
    }
    throw error;
  }
}

/** The layout a reader works with; reading with no known layout is refused. */
export class TxTecLayoutUnknownError extends Error {
  override readonly name = 'TxTecLayoutUnknownError';
}

function requireLayout(layout: TxTecLayout | null): TxTecLayout {
  if (layout === null) {
    throw new TxTecLayoutUnknownError('the layout of the Commission zip is not known yet');
  }
  return layout;
}

type FilerOffice = { readonly filerName: string; readonly officeText: string };

/** The candidate-and-officeholder filers that hold an office, by filer id. */
async function officeholdingFilers(
  filers: AsyncIterable<Uint8Array>,
  layout: TxTecLayout,
): Promise<Map<string, FilerOffice>> {
  const out = new Map<string, FilerOffice>();
  let column: ((name: string) => number) | null = null;
  for await (const record of csvRecords(filers, layout.encoding)) {
    if (column === null) {
      column = checkHeader(record, layout.filerColumns);
      continue;
    }
    const f = layout.filer;
    if (cellAt(record, column(f.type)) !== layout.candidateFilerType) {
      continue;
    }
    const code = cellAt(record, column(f.heldOfficeCode));
    const ident = cellAt(record, column(f.ident));
    const filerName = joinNameColumns({
      first: cellAt(record, column(f.nameFirst)),
      middle: f.nameMiddle === null ? null : cellAt(record, column(f.nameMiddle)),
      last: cellAt(record, column(f.nameLast)),
      suffix: f.nameSuffix === null ? null : cellAt(record, column(f.nameSuffix)),
    });
    if (code === '' || ident === '' || filerName === null) {
      continue;
    }
    out.set(ident, {
      filerName,
      officeText: `${code}|${cellAt(record, column(f.heldOfficeDistrict))}|${cellAt(record, column(f.heldOfficePlace))}`,
    });
  }
  if (column === null) {
    throw new FilingFormatError('the filer file has no header');
  }
  return out;
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/**
 * Pure, over the filer and cover-sheet CSV byte streams of one edition: per candidate-and-officeholder
 * filer that holds an office, the balance of the cover row with the latest period end (ties: the
 * latest received date, so an amendment replaces its report), skipping a row whose balance is empty,
 * negative or unreadable. Balances come in filer id order.
 */
export async function* readTxTecBalances(input: {
  readonly filers: AsyncIterable<Uint8Array>;
  readonly covers: AsyncIterable<Uint8Array>;
  readonly sourceUrlFor: (filerIdent: string) => string;
  readonly layout?: TxTecLayout | null;
}): AsyncIterable<FinanceBalance> {
  const layout = requireLayout(input.layout === undefined ? TX_TEC_LAYOUT : input.layout);
  const filers = await officeholdingFilers(input.filers, layout);
  const newest = new Map<string, { periodEnd: string; received: string; cents: number }>();
  let column: ((name: string) => number) | null = null;
  for await (const record of csvRecords(input.covers, layout.encoding)) {
    if (column === null) {
      column = checkHeader(record, layout.coverColumns);
      continue;
    }
    const c = layout.cover;
    if (
      c.infoOnlyFlag !== undefined &&
      c.infoOnlyFlag !== null &&
      cellAt(record, column(c.infoOnlyFlag)) === 'Y'
    ) {
      continue;
    }
    const ident = cellAt(record, column(c.filerIdent));
    if (!filers.has(ident)) {
      continue;
    }
    const balance = cellAt(record, column(c.balance));
    const cents = balance === '' ? null : dollarsToCents(balance);
    const periodEnd = isoDate(cellAt(record, column(c.periodEnd)), layout.dateForm);
    const received = isoDate(cellAt(record, column(c.received)), layout.dateForm) ?? '';
    if (cents === null || cents < 0 || periodEnd === null) {
      continue;
    }
    const seen = newest.get(ident);
    if (
      seen === undefined ||
      periodEnd > seen.periodEnd ||
      (periodEnd === seen.periodEnd && received > seen.received)
    ) {
      newest.set(ident, { periodEnd, received, cents });
    }
  }
  if (column === null) {
    throw new FilingFormatError('the cover-sheet file has no header');
  }
  for (const ident of [...newest.keys()].sort(byteOrder)) {
    const report = newest.get(ident);
    const filer = filers.get(ident);
    if (report === undefined || filer === undefined) {
      continue;
    }
    yield {
      filerName: filer.filerName,
      officeText: filer.officeText,
      endingBalanceCents: report.cents,
      reportDate: report.periodEnd,
      sourceUrl: input.sourceUrlFor(ident),
    };
  }
}

/** The PIPE-expand window: with no past general known, appointments since today minus this many days count. */
const APPOINTMENT_WINDOW_DAYS = 400;

/** The most recent past general of an office, else today minus the window. */
function appointedAfter(officeSlug: string, ctx: ParseContext): string {
  let latest: string | null = null;
  for (const election of ctx.elections) {
    if (
      election.officeSlug === officeSlug &&
      election.kind === 'general' &&
      election.date < ctx.today &&
      (latest === null || election.date > latest)
    ) {
      latest = election.date;
    }
  }
  return latest ?? addDays(ctx.today, -APPOINTMENT_WINDOW_DAYS);
}

/** The office's earliest election on or after today: the party's primary when the party is known, else (or with none) its general. */
function registrationElection(
  officeSlug: string,
  party: string | null,
  ctx: ParseContext,
): { date: string; kind: 'primary' | 'general' } | null {
  const upcoming = ctx.elections
    .filter((election) => election.officeSlug === officeSlug && election.date >= ctx.today)
    .sort((a, b) => byteOrder(`${a.date}|${a.key}`, `${b.date}|${b.key}`));
  const primary =
    party === null
      ? undefined
      : upcoming.find((election) => election.kind === 'primary' && election.party === party);
  if (primary !== undefined) {
    return { date: primary.date, kind: 'primary' };
  }
  const general = upcoming.find((election) => election.kind === 'general');
  return general === undefined ? null : { date: general.date, kind: 'general' };
}

/** `parseTxTecRegistrations` with a given layout and code table. */
export function parseTxTecRegistrationsWith(
  raw: Uint8Array,
  ctx: ParseContext,
  deps: {
    readonly layout: TxTecLayout | null;
    readonly codes: Readonly<Record<string, TxTecOfficeCode>>;
    readonly sourceUrlFor: (filerIdent: string) => string;
  },
): ParseResult {
  if (deps.layout === null) {
    throw new FilingFormatError('the layout of the Commission zip is not known yet');
  }
  const layout = deps.layout;
  let text = Buffer.from(raw).toString(layout.encoding);
  if (text.startsWith('﻿')) {
    text = text.slice(1);
  }
  if (text.trimStart().startsWith('<')) {
    throw new FilingFormatError('the body is not the filer file');
  }
  const records = parseCsvText(text);
  const [header, ...data] = records;
  if (header === undefined) {
    throw new FilingFormatError('the filer file has no header');
  }
  const column = checkHeader(header, layout.filerColumns);
  const f = layout.filer;
  const rows: ParsedFiling[] = [];
  const partyLabels = new Set<string>();
  let errors = 0;
  for (const record of data) {
    if (record.length !== layout.filerColumns.length) {
      errors++;
      continue;
    }
    if (
      cellAt(record, column(f.type)) !== layout.candidateFilerType ||
      cellAt(record, column(f.status)) !== layout.activeStatus ||
      (f.stopDateColumns?.some((stopCol) => cellAt(record, column(stopCol)) !== '') ?? false)
    ) {
      continue;
    }
    const code = cellAt(record, column(f.soughtOfficeCode));
    const district = cellAt(record, column(f.soughtOfficeDistrict));
    const place = cellAt(record, column(f.soughtOfficePlace));
    const codeText = `${code}|${district}|${place}`;
    const officeSlug =
      code === '' ? null : resolveTxTecOfficeWith(deps.codes, codeText, ctx.offices);
    if (officeSlug === null) {
      continue;
    }
    const rawAppointedOn =
      cellAt(record, column(f.appointedOn)) ||
      (f.appointedOnFallback !== undefined && f.appointedOnFallback !== null
        ? cellAt(record, column(f.appointedOnFallback))
        : '');
    const appointedOn = isoDate(rawAppointedOn, layout.dateForm);
    if (appointedOn === null) {
      errors++;
      continue;
    }
    if (appointedOn <= appointedAfter(officeSlug, ctx)) {
      continue;
    }
    const name = joinNameColumns({
      first: cellAt(record, column(f.nameFirst)),
      middle: f.nameMiddle === null ? null : cellAt(record, column(f.nameMiddle)),
      last: cellAt(record, column(f.nameLast)),
      suffix: f.nameSuffix === null ? null : cellAt(record, column(f.nameSuffix)),
    });
    const partyLabel = f.party === null ? '' : cellAt(record, column(f.party));
    if (partyLabel !== '') {
      partyLabels.add(partyLabel);
    }
    const party = filingParty(partyLabel === '' ? null : partyLabel);
    const election = registrationElection(officeSlug, party, ctx);
    const ident = cellAt(record, column(f.ident));
    if (name === null || ident === '' || election === null) {
      errors++;
      continue;
    }
    const description =
      f.soughtOfficeDescription === null ? '' : cellAt(record, column(f.soughtOfficeDescription));
    const row: AllowedFilingRow = {
      name,
      ...nameParts(name, 'last_first'),
      office_text: description === '' ? codeText : description,
      district_text: district === '' ? null : district,
      jurisdiction_text: 'Texas',
      party,
      filed_on: null,
      status: 'committee_registered',
      election_date: election.date,
      source_url: deps.sourceUrlFor(ident),
    };
    rows.push({ row, electionKind: election.kind, officeHint: officeSlug, facts: [] });
  }
  return { rows, errors, partyLabels: [...partyLabels].sort(byteOrder), statusLabels: [] };
}

/** The records of a whole CSV text; a malformed file is a format error. */
function parseCsvText(text: string): string[][] {
  try {
    return parseCsv(text, { relax_column_count: true });
  } catch {
    // The parser's message can quote a field of the file, so it is not passed on.
    throw new FilingFormatError('the filer file is not a CSV file');
  }
}

/** Pure: the filer CSV's bytes to registration rows (status committee_registered). */
export function parseTxTecRegistrations(raw: Uint8Array, ctx: ParseContext): ParseResult {
  return parseTxTecRegistrationsWith(raw, ctx, {
    layout: TX_TEC_LAYOUT,
    codes: TX_TEC_OFFICE_CODES,
    sourceUrlFor: txTecFilerUrl,
  });
}

/** The zip's URL and file name from the `tx-tec` entry of `data/sources.yaml`. */
async function zipOfSource(): Promise<{ url: string; file: string }> {
  const entry = (await loadSources()).find((source) => source.id === TX_TEC_ID);
  if (entry === undefined) {
    throw new Error('data/sources.yaml has no tx-tec entry');
  }
  const file = new URL(entry.url).pathname.split('/').pop() ?? '';
  return { url: entry.url, file };
}

/** The zip a record lists: the file named as the source names it, else its only `.zip` file. */
function zipOfRecord(record: EditionRecord, file: string): string | null {
  if (record.files.some((entry) => entry.name === file)) {
    return file;
  }
  const zips = record.files.filter((entry) => entry.name.toLowerCase().endsWith('.zip'));
  return zips.length === 1 ? (zips[0]?.name ?? null) : null;
}

type StoredEdition = TxTecEdition & { readonly record: EditionRecord; readonly file: string };

/** The newest edition under datasets/tx-tec/ whose record lists a zip that is stored, or null. */
async function newestEdition(ctx: RunContext, file: string): Promise<StoredEdition | null> {
  const prefix = `datasets/${TX_TEC_DATASET}/`;
  const editions = new Set<string>();
  for await (const info of ctx.bucket.list(prefix)) {
    const edition = info.key.slice(prefix.length).split('/')[0];
    if (edition !== undefined && edition !== '') {
      editions.add(edition);
    }
  }
  for (const edition of [...editions].sort(byteOrder).reverse()) {
    const record = await readEditionRecord(ctx, TX_TEC_DATASET, edition);
    const name = record === null ? null : zipOfRecord(record, file);
    if (record === null || name === null) {
      continue;
    }
    const objectKey = bucketKeys.dataset(TX_TEC_DATASET, edition, name);
    if ((await ctx.bucket.head(objectKey)) !== null) {
      return { edition, objectKey, sourceUrl: record.source_url, record, file: name };
    }
  }
  return null;
}

function asEdition(stored: StoredEdition | null): TxTecEdition | null {
  return stored === null
    ? null
    : { edition: stored.edition, objectKey: stored.objectKey, sourceUrl: stored.sourceUrl };
}

const HTML = /^text\/html\b/i;

/**
 * Ensures an edition under datasets/tx-tec/ by issuing a conditional download (dataset class,
 * maxBytes 2_000_000_000, streamed with fetcher.download) against the newest stored edition's
 * ETag / Last-Modified on every run so due-date filings are never held stale. On not_modified,
 * refusal, challenge or error: the newest existing edition, else null.
 */
export async function ensureTxTecEdition(ctx: RunContext): Promise<TxTecEdition | null> {
  const { url, file } = await zipOfSource();
  const newest = await newestEdition(ctx, file);
  const listed = newest?.record.files.find((entry) => entry.name === newest.file) ?? null;
  const hasValidator = listed !== null && (listed.etag !== null || listed.last_modified !== null);
  if (newest !== null && newest.record.seeded && !hasValidator && newest.edition >= ctx.today) {
    ctx.log.info('tx_tec.edition', { edition: newest.edition, outcome: 'kept', answer: 'seeded' });
    return asEdition(newest);
  }
  const partKey = bucketKeys.dataset(TX_TEC_DATASET, ctx.today, `${file}.part-${ctx.runId}`);
  let result;
  try {
    result = await ctx.fetcher.download(
      {
        url,
        class: 'dataset',
        maxBytes: TX_TEC_MAX_BYTES,
        ...(listed === null
          ? {}
          : { conditional: { etag: listed.etag, lastModified: listed.last_modified } }),
      },
      partKey,
    );
  } catch (error) {
    await ctx.bucket.delete([partKey]);
    throw error;
  }
  if (result.kind !== 'ok' || HTML.test(result.contentType ?? '')) {
    await ctx.bucket.delete([partKey]);
    ctx.log.info('tx_tec.edition', {
      edition: newest?.edition ?? null,
      outcome: 'kept',
      answer: result.kind === 'ok' ? 'page' : result.kind,
    });
    return asEdition(newest);
  }
  const part = await ctx.bucket.getStream(partKey);
  if (part === null) {
    return asEdition(newest);
  }
  const objectKey = bucketKeys.dataset(TX_TEC_DATASET, ctx.today, file);
  const written = await ctx.bucket.putStream(
    objectKey,
    part.body,
    result.contentType ?? 'application/zip',
  );
  await ctx.bucket.delete([partKey]);
  const record: EditionRecord = {
    dataset: TX_TEC_DATASET,
    edition: ctx.today,
    downloaded_on: ctx.today,
    source_url: url,
    seeded: false,
    files: [
      {
        name: file,
        url,
        sha256: written.sha256,
        bytes: written.bytes,
        etag: result.etag,
        last_modified: result.lastModified,
      },
    ],
  };
  await ctx.bucket.putJson(
    bucketKeys.dataset(TX_TEC_DATASET, ctx.today, EDITION_RECORD_FILE),
    record,
    EditionRecordSchema,
  );
  ctx.log.info('tx_tec.edition', { edition: ctx.today, outcome: 'downloaded' });
  return { edition: ctx.today, objectKey, sourceUrl: url };
}

/** The bytes of one member of a stored zip. */
async function memberBytes(
  ctx: RunContext,
  objectKey: string,
  member: string,
): Promise<Uint8Array> {
  const temp = await datasetTempFile(ctx, objectKey, '.zip');
  try {
    const names = (await listZip(temp.path)).map((entry) => entry.name);
    if (!names.includes(member)) {
      throw new FilingFormatError('the zip has no member of the layout');
    }
    const chunks: Buffer[] = [];
    for await (const chunk of await openZipEntry(temp.path, member)) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
    }
    return Buffer.concat(chunks);
  } finally {
    await temp.remove();
  }
}

/** The Commission's finance adapter over a given layout. */
export function createTxTecFinance(deps: {
  readonly layout: TxTecLayout | null;
  readonly codes: Readonly<Record<string, TxTecOfficeCode>>;
}): FinanceAdapter {
  return {
    id: TX_TEC_ID,
    state: 'TX',
    async *balances(ctx) {
      const edition = await ensureTxTecEdition(ctx);
      if (edition === null) {
        return;
      }
      if (deps.layout === null) {
        ctx.log.warn('tx_tec.layout_unknown', { edition: edition.edition });
        return;
      }
      const layout = deps.layout;
      const temp = await datasetTempFile(ctx, edition.objectKey, '.zip');
      try {
        yield* readTxTecBalances({
          filers: await openZipEntry(temp.path, layout.filersFile),
          covers: await openZipEntry(temp.path, layout.coversFile),
          sourceUrlFor: txTecFilerUrl,
          layout,
        });
      } finally {
        await temp.remove();
      }
    },
    async *registrations(ctx) {
      const edition = await ensureTxTecEdition(ctx);
      if (edition === null) {
        return;
      }
      if (deps.layout === null) {
        ctx.log.warn('tx_tec.layout_unknown', { edition: edition.edition });
        return;
      }
      const filers = await memberBytes(ctx, edition.objectKey, deps.layout.filersFile);
      const parse = await loadParseContext(ctx, 'TX', ctx.today);
      const result = parseTxTecRegistrationsWith(filers, parse, {
        layout: deps.layout,
        codes: deps.codes,
        sourceUrlFor: txTecFilerUrl,
      });
      for (const filing of result.rows) {
        yield filing.row;
      }
    },
  };
}

export const txTecFinance: FinanceAdapter = createTxTecFinance({
  layout: TX_TEC_LAYOUT,
  codes: TX_TEC_OFFICE_CODES,
});

/** The registrations filing adapter over a given layout and code table. */
export function createTxTecRegistrationsAdapter(deps: {
  readonly layout: TxTecLayout | null;
  readonly codes: Readonly<Record<string, TxTecOfficeCode>>;
}): FilingAdapter {
  return {
    id: TX_TEC_ID,
    state: 'TX',
    class: 'single_file',
    conditional: false,
    coversLocalOffices: false,
    async fetch(ctx: AdapterContext): Promise<RawSnapshot | null> {
      const edition = await ensureTxTecEdition(ctx.run);
      if (edition === null) {
        return null;
      }
      if (deps.layout === null) {
        throw new FilingFetchError(
          'fetch_failed',
          'the layout of the Commission zip is not known yet',
        );
      }
      const body = await memberBytes(ctx.run, edition.objectKey, deps.layout.filersFile);
      if (ctx.previous !== null && bodySha256(body) === ctx.previous.sha256) {
        return null;
      }
      // The filer file carries filers' addresses: it is kept where raw lists live.
      return putRawSnapshot(ctx.run.bucket, {
        state: 'TX',
        source: TX_TEC_ID,
        now: ctx.run.now,
        ext: 'csv',
        body,
        url: edition.sourceUrl,
        status: 200,
      });
    },
    parse: (raw, ctx) =>
      parseTxTecRegistrationsWith(raw, ctx, {
        layout: deps.layout,
        codes: deps.codes,
        sourceUrlFor: txTecFilerUrl,
      }),
  };
}

export const txTecRegistrationsAdapter: FilingAdapter = createTxTecRegistrationsAdapter({
  layout: TX_TEC_LAYOUT,
  codes: TX_TEC_OFFICE_CODES,
});
