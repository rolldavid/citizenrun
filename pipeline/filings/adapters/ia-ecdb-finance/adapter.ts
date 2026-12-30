// Iowa Ethics and Campaign Disclosure Board candidate committee registrations adapter
// (`ia-ecdb-finance`): reads Iowa Data Hub dataset 704 ("Registered Political Candidates,
// Committees and Entities in Iowa", https://data.iowa.gov/catalog/dataset/704).
//
// Privacy: dataset 704 contains 21 contact/PII columns (candidate, chair, treasurer, parent, and
// contact addresses, phones, and emails). Those columns are NEVER mapped, read into output rows,
// logged, or persisted to bucket storage. `stripIaEcdbCommittees` projects raw CSV or ZIP-of-CSV
// exports strictly in memory down to ONLY the 10 allow-listed public columns before writing a
// sanitized snapshot to `raw/filings/IA/ia-ecdb-finance/`.
//
// Status: every row is labeled `committee_registered` because campaign finance registrations
// indicate a committee registered to raise money, not ballot qualification.
import { createHash } from 'node:crypto';
import { parse as parseCsv } from 'csv-parse/sync';
import yauzl from 'yauzl';
import { novemberElectionDay } from '@citizenrun/rules';
import { IsoDateSchema, looksPersonal } from '@citizenrun/shared';
import type { AllowedFilingRow, ElectionKind } from '@citizenrun/shared';
import type { PipelineFetcher } from '../../../lib/fetch/fetcher.ts';
import { FormExportError, openFormSession } from '../../../lib/fetch/form-export.ts';
import type { FormSession } from '../../../lib/fetch/form-export.ts';
import type { RunContext } from '../../../lib/runner.ts';
import {
  IA_COMMITTEES_MAX_BYTES,
  IA_COMMITTEES_PAGE,
  IA_DOWNLOAD_STEPS,
  IA_DOWNLOAD_TIMEOUT_MS,
  IA_EXPORT_SELECTOR,
  IA_EXPORT_VISIBLE_TIMEOUT_MS,
} from '../../../sources/states/ia-ecdb.ts';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { putRawSnapshot } from '../../raw-snapshot.ts';
import { filingParty } from '../../status-map.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type {
  AdapterContext,
  FilingAdapter,
  ParseContext,
  ParseResult,
  ParsedFiling,
  RawSnapshot,
} from '../../types.ts';

export const IA_ECDB_FINANCE_SOURCE_ID = 'ia-ecdb-finance';
export const IA_ECDB_FINANCE_STATE = 'IA';
export const IA_ECDB_FINANCE_PAGE = IA_COMMITTEES_PAGE;

/** The ONLY 10 public non-PII columns read or retained from dataset 704. */
export const IA_ECDB_FINANCE_COLUMNS = [
  'committee_number',
  'committee_type',
  'committee_name',
  'candidate_name',
  'office_sought',
  'district',
  'party',
  'county',
  'election_year',
  'election_date',
] as const;

/** Contact/PII columns present in dataset 704 that must never be mapped, logged, or stored. */
export const IA_ECDB_FORBIDDEN_COLUMNS: readonly string[] = [
  'chair_name',
  'chair_address',
  'chair_city_state_zip',
  'chair_phone',
  'chair_email',
  'treasurer_name',
  'treasurer_address',
  'treasurer_city_state_zip',
  'treasurer_phone',
  'treasurer_email',
  'parent_entity',
  'parent_address',
  'parent_city_state_zip',
  'contact_name',
  'contact_address',
  'contact_city_state_zip',
  'contact_phone',
  'candidate_address',
  'candidate_city_state_zip',
  'candidate_phone',
  'candidate_email',
];

const COL = {
  committeeNumber: 0,
  committeeType: 1,
  committeeName: 2,
  candidateName: 3,
  officeSought: 4,
  district: 5,
  party: 6,
  county: 7,
  electionYear: 8,
  electionDate: 9,
} as const;

const NON_CANDIDATE_COMMITTEE_TYPE =
  /\b(?:pac|political action|central committee|party|ballot issue|independent expenditure|express advocacy|statewide issue|local issue)\b/iu;

const CANDIDATE_OFFICE_COMMITTEE_TYPES: Readonly<Record<string, string>> = {
  'state house': 'State Representative',
  'state senate': 'State Senator',
  governor: 'Governor',
  'attorney general': 'Attorney General',
  'secretary of state': 'Secretary of State',
  'auditor of state': 'Auditor of State',
  'treasurer of state': 'Treasurer of State',
  'secretary of agriculture': 'Secretary of Agriculture',
};

const YEAR_RE = /^\d{4}$/u;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/u;
const SLASH_DATE_RE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s.*)?$/u;
const NO_DISTRICT_RE = /^(?:n\/a|none|statewide|at[- ]?large|0+)?$/iu;

function clean(text: string | null | undefined): string {
  return (text ?? '').replace(/\s+/gu, ' ').trim();
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function csvQuote(value: string): string {
  const sanitized = value.replace(/\r?\n/gu, ' ');
  return /[",]/u.test(sanitized) ? `"${sanitized.replaceAll('"', '""')}"` : sanitized;
}

function decodeUtf8(raw: Uint8Array): string {
  const text = new TextDecoder('utf-8').decode(raw);
  return text.startsWith('\ufeff') ? text.slice(1) : text;
}

function isZip(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;
}

function parseIsoOrSlashDate(raw: string): string | null {
  const text = clean(raw);
  if (text === '') return null;
  let iso: string | null = null;
  const isoMatch = ISO_DATE_RE.exec(text);
  if (isoMatch !== null) {
    iso = `${isoMatch[1] ?? ''}-${isoMatch[2] ?? ''}-${isoMatch[3] ?? ''}`;
  } else {
    const slashMatch = SLASH_DATE_RE.exec(text);
    if (slashMatch !== null) {
      iso = `${slashMatch[3] ?? ''}-${(slashMatch[1] ?? '').padStart(2, '0')}-${(slashMatch[2] ?? '').padStart(2, '0')}`;
    }
  }
  if (iso === null || !IsoDateSchema.safeParse(iso).success) return null;
  const date = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === iso ? iso : null;
}

function parseCsvRecords(bytes: Uint8Array): string[][] {
  const text = decodeUtf8(bytes);
  if (text.trimStart().startsWith('<') || text.trimStart().startsWith('{')) {
    throw new FilingFormatError('the body is not an Iowa ECDB committees CSV');
  }
  try {
    return parseCsv(text, { relax_column_count: true, skip_empty_lines: true });
  } catch {
    throw new FilingFormatError('the body is not a valid CSV file');
  }
}

function findColumnIndexes(header: readonly string[]): readonly number[] {
  const folded = header.map((col) => clean(col).toLowerCase());
  const indexes = IA_ECDB_FINANCE_COLUMNS.map((wanted) => folded.indexOf(wanted));
  if (indexes.some((idx) => idx === -1)) {
    throw new FilingFormatError('Iowa ECDB committees CSV is missing required public columns');
  }
  return indexes;
}

async function extractZipCsvBytes(bytes: Uint8Array): Promise<Uint8Array[]> {
  let zip: yauzl.ZipFile;
  try {
    zip = await yauzl.fromBufferPromise(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length), {
      lazyEntries: true,
    });
  } catch {
    throw new FilingFormatError('Iowa ECDB committees archive is not a readable ZIP');
  }
  try {
    const entries = await new Promise<yauzl.Entry[]>((resolvePromise, reject) => {
      const seen: yauzl.Entry[] = [];
      zip.on('error', reject);
      zip.on('end', () => {
        resolvePromise(seen);
      });
      zip.on('entry', (entry: yauzl.Entry) => {
        seen.push(entry);
        zip.readEntry();
      });
      zip.readEntry();
    });
    const csvEntries = entries
      .filter((entry) => entry.fileName.toLowerCase().endsWith('.csv'))
      .sort((a, b) => byteOrder(a.fileName, b.fileName));
    if (csvEntries.length === 0) {
      throw new FilingFormatError('Iowa ECDB committees ZIP contains no CSV files');
    }
    const parts: Uint8Array[] = [];
    for (const entry of csvEntries) {
      const stream = await zip.openReadStreamPromise(entry);
      const chunks: Buffer[] = [];
      for await (const chunk of stream as AsyncIterable<Buffer>) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      parts.push(new Uint8Array(Buffer.concat(chunks)));
    }
    return parts;
  } finally {
    zip.close();
  }
}

/**
 * Projects a raw Iowa ECDB dataset 704 export (either plain CSV or ZIP of CSVs) strictly in memory
 * down to ONLY the 10 allow-listed non-PII columns (`IA_ECDB_FINANCE_COLUMNS`), immediately
 * discarding all 21 address, phone, email, chair, and treasurer contact columns.
 */
export async function stripIaEcdbCommittees(raw: Uint8Array): Promise<Uint8Array> {
  const csvParts = isZip(raw) ? await extractZipCsvBytes(raw) : [raw];
  const lines: string[] = [IA_ECDB_FINANCE_COLUMNS.map(csvQuote).join(',')];
  for (const part of csvParts) {
    const records = parseCsvRecords(part);
    const [header, ...data] = records;
    if (header === undefined) {
      throw new FilingFormatError('Iowa ECDB committees CSV is empty');
    }
    const indexes = findColumnIndexes(header);
    for (const record of data) {
      const projected = indexes.map((idx) => clean(record[idx]));
      if (projected.every((cell) => cell === '')) continue;
      lines.push(projected.map(csvQuote).join(','));
    }
  }
  return new Uint8Array(Buffer.from(`${lines.join('\n')}\n`, 'utf8'));
}

export type IaEcdbRegistrationCounts = {
  readonly notCandidate: number;
  readonly noOffice: number;
  readonly pastElection: number;
};

export type IaEcdbParseResult = ParseResult & { readonly counts: IaEcdbRegistrationCounts };

function resolveOfficeTitle(officeSought: string, committeeType: string): string {
  if (officeSought !== '') return officeSought;
  return CANDIDATE_OFFICE_COMMITTEE_TYPES[committeeType.toLowerCase()] ?? '';
}

function electionKindForDate(date: string, parse: ParseContext): ElectionKind {
  const matched = parse.elections.find((election) => election.date === date);
  return matched?.kind ?? 'general';
}

/**
 * Pure parser: reads ONLY the 10 allow-listed public columns from a stripped or raw dataset 704
 * CSV, keeps candidate committees with a named office for upcoming elections, labels every row
 * `committee_registered`, and rejects any value containing personal contact details.
 */
export function parseIaEcdbFinance(
  raw: Uint8Array,
  parse: ParseContext,
  sourceUrl: string = IA_ECDB_FINANCE_PAGE,
): IaEcdbParseResult {
  const records = parseCsvRecords(raw);
  const [header, ...data] = records;
  if (header === undefined) {
    throw new FilingFormatError('Iowa ECDB committees CSV is empty');
  }
  const indexes = findColumnIndexes(header);

  const filings = new Map<string, ParsedFiling>();
  const partyLabels = new Set<string>();
  const counts = { notCandidate: 0, noOffice: 0, pastElection: 0 };
  let errors = 0;

  for (const record of data) {
    const committeeNumber = clean(record[indexes[COL.committeeNumber] ?? -1]);
    const committeeType = clean(record[indexes[COL.committeeType] ?? -1]);
    const candidateName = clean(record[indexes[COL.candidateName] ?? -1]);
    const officeSought = clean(record[indexes[COL.officeSought] ?? -1]);
    const districtRaw = clean(record[indexes[COL.district] ?? -1]);
    const partyRaw = clean(record[indexes[COL.party] ?? -1]);
    const countyRaw = clean(record[indexes[COL.county] ?? -1]);
    const electionYearRaw = clean(record[indexes[COL.electionYear] ?? -1]);
    const electionDateRaw = clean(record[indexes[COL.electionDate] ?? -1]);

    if (
      committeeNumber === '' &&
      committeeType === '' &&
      candidateName === '' &&
      officeSought === ''
    ) {
      continue;
    }

    if (NON_CANDIDATE_COMMITTEE_TYPE.test(committeeType) || candidateName === '') {
      counts.notCandidate += 1;
      continue;
    }

    const officeTitle = resolveOfficeTitle(officeSought, committeeType);
    if (officeTitle === '') {
      counts.noOffice += 1;
      continue;
    }

    const explicitDate = parseIsoOrSlashDate(electionDateRaw);
    if (electionDateRaw !== '' && explicitDate === null) {
      errors += 1;
      continue;
    }
    let electionDate = explicitDate;
    if (electionDate === null) {
      if (!YEAR_RE.test(electionYearRaw)) {
        errors += 1;
        continue;
      }
      electionDate = novemberElectionDay(Number(electionYearRaw));
    }
    if (electionDate < parse.today) {
      counts.pastElection += 1;
      continue;
    }

    if (partyRaw !== '') {
      partyLabels.add(partyRaw);
    }

    const district =
      districtRaw === '' || NO_DISTRICT_RE.test(districtRaw)
        ? null
        : /^\d+$/u.test(districtRaw)
          ? `District ${districtRaw}`
          : districtRaw;
    const county = countyRaw === '' ? null : countyRaw;
    const officeText = [officeTitle, district, county]
      .filter((part): part is string => part !== null)
      .join(', ');
    const nameFormat = candidateName.includes(',') ? 'last_first' : 'first_last';

    const row: AllowedFilingRow = {
      name: candidateName,
      ...nameParts(candidateName, nameFormat),
      office_text: officeText,
      district_text: district,
      jurisdiction_text: county,
      party: filingParty(partyRaw === '' ? null : partyRaw),
      filed_on: null,
      status: 'committee_registered',
      election_date: electionDate,
      source_url: sourceUrl,
    };

    if (Object.values(row).some((value) => typeof value === 'string' && looksPersonal(value))) {
      errors += 1;
      continue;
    }

    const key = filingKey({
      state: IA_ECDB_FINANCE_STATE,
      source: IA_ECDB_FINANCE_SOURCE_ID,
      electionDate: row.election_date,
      officeText: row.office_text,
      rawName: row.name,
    });
    const existing = filings.get(key);
    if (existing === undefined) {
      filings.set(key, {
        row,
        electionKind: electionKindForDate(electionDate, parse),
        officeHint: null,
        facts: [],
      });
    } else if (JSON.stringify(existing.row) !== JSON.stringify(row)) {
      errors += 1;
    }
  }

  return {
    rows: [...filings.values()],
    errors,
    partyLabels: [...partyLabels].sort(byteOrder),
    statusLabels: ['committee_registered'],
    counts,
    withheld: counts.notCandidate + counts.noOffice + counts.pastElection,
  };
}

export type IaEcdbFinanceDeps = {
  readonly openSession?: (ctx: RunContext) => Promise<FormSession>;
};

function pipelineFetcherOf(fetcher: RunContext['fetcher']): PipelineFetcher {
  const candidate = fetcher as Partial<PipelineFetcher>;
  if (
    typeof candidate.robotsFor !== 'function' ||
    typeof candidate.acquireHostSlot !== 'function' ||
    typeof candidate.reportChallenge !== 'function'
  ) {
    throw new FilingFetchError('fetch_failed', 'fetcher does not support browser form exports');
  }
  return fetcher as PipelineFetcher;
}

function fromFormExportError(error: unknown): FilingFetchError {
  if (!(error instanceof FormExportError)) {
    return new FilingFetchError('fetch_failed');
  }
  switch (error.reason) {
    case 'disallowed':
      return new FilingFetchError('disallowed');
    case 'challenge':
      return new FilingFetchError('challenge');
    case 'control_missing':
    case 'sign_in_form':
    case 'timeout':
    case 'too_large':
    case 'http_status':
      return new FilingFetchError('fetch_failed', error.reason);
  }
}

/**
 * Exports dataset 704 via the Iowa Data Hub Download control in memory, immediately strips all 21
 * contact/PII columns down to `IA_ECDB_FINANCE_COLUMNS`, and writes only the sanitized CSV
 * snapshot to bucket storage when its SHA-256 changes.
 */
export async function fetchIaEcdbFinance(
  ctx: AdapterContext,
  deps: IaEcdbFinanceDeps = {},
): Promise<RawSnapshot | null> {
  const openSession =
    deps.openSession ??
    ((run: RunContext) => openFormSession(pipelineFetcherOf(run.fetcher), run.log));
  let exportedBytes: Uint8Array;
  const session = await openSession(ctx.run);
  try {
    const exported = await session.exportAfterForm({
      pageUrl: IA_ECDB_FINANCE_PAGE,
      state: IA_ECDB_FINANCE_STATE,
      steps: IA_DOWNLOAD_STEPS,
      exportSelector: IA_EXPORT_SELECTOR,
      exportVisibleTimeoutMs: IA_EXPORT_VISIBLE_TIMEOUT_MS,
      downloadTimeoutMs: IA_DOWNLOAD_TIMEOUT_MS,
      maxBytes: IA_COMMITTEES_MAX_BYTES,
    });
    exportedBytes = exported.bytes;
  } catch (error) {
    if (error instanceof FormExportError) {
      throw fromFormExportError(error);
    }
    throw error;
  } finally {
    await session.close();
  }

  const stripped = await stripIaEcdbCommittees(exportedBytes);
  const sha256 = createHash('sha256').update(stripped).digest('hex');
  if (ctx.previous !== null && ctx.previous.sha256 === sha256) {
    return null;
  }

  return putRawSnapshot(ctx.run.bucket, {
    state: IA_ECDB_FINANCE_STATE,
    source: IA_ECDB_FINANCE_SOURCE_ID,
    now: ctx.run.now,
    ext: 'csv',
    body: stripped,
    url: IA_ECDB_FINANCE_PAGE,
    status: 200,
  });
}

export function createIaEcdbFinance(deps: IaEcdbFinanceDeps = {}): FilingAdapter {
  return {
    id: IA_ECDB_FINANCE_SOURCE_ID,
    state: IA_ECDB_FINANCE_STATE,
    class: 'single_file',
    conditional: false,
    coversLocalOffices: true,
    fetch: (ctx) => fetchIaEcdbFinance(ctx, deps),
    parse: (raw, parse) => parseIaEcdbFinance(raw, parse),
  };
}

/** Registered Iowa ECDB candidate committee registrations adapter (zero PII retained). */
export const iaEcdbFinance: FilingAdapter = createIaEcdbFinance();
