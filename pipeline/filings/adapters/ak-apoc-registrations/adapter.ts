// Alaska Public Offices Commission (APOC) open campaign registrations adapter.
// Reads ONLY the six named public non-PII columns from the MIT-licensed APOC release mirror
// (`Report Year`, `Display Name`, `Election`, `Municipality`, `Office`, `Status`) and strips all
// remaining columns (bank names, home addresses, phones, emails, treasurer contacts) in memory
// before any bytes are stored or parsed. Every emitted candidate row is labeled
// `committee_registered` (registered to raise money, not on the ballot).
import { createHash } from 'node:crypto';
import { parse as parseCsv } from 'csv-parse/sync';
import { novemberElectionDay } from '@citizenrun/rules';
import { looksPersonal } from '@citizenrun/shared';
import type { AllowedFilingRow, ElectionKind } from '@citizenrun/shared';
import type { Fetcher, FetchResult } from '../../../lib/fetch/types.ts';
import { assertHostAvailable, recordHostFailure } from '../../host-guard.ts';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { rawSnapshotKey, recordRawSnapshot } from '../../raw-snapshot.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type {
  AdapterContext,
  FilingAdapter,
  ParseContext,
  ParseResult,
  ParsedFiling,
  RawSnapshot,
} from '../../types.ts';

export const AK_APOC_REGISTRATIONS_SOURCE_ID = 'ak-apoc-registrations';
export const AK_APOC_STATE = 'AK';

export const AK_APOC_RELEASE_PAGE = 'https://github.com/NickCrews/apoc-data/releases/latest';
export const AK_APOC_RELEASE_API =
  'https://api.github.com/repos/NickCrews/apoc-data/releases/latest';
export const AK_APOC_ASSET_NAME = 'candidate_registration.csv';

/** The ONLY six columns read or retained from APOC candidate_registration.csv (zero PII). */
export const AK_APOC_ALLOWED_COLUMNS = [
  'Report Year',
  'Display Name',
  'Election',
  'Municipality',
  'Office',
  'Status',
] as const;

const COL = {
  reportYear: 0,
  displayName: 1,
  election: 2,
  municipality: 3,
  office: 4,
  status: 5,
} as const;

const YEAR_RE = /^\d{4}$/u;

function clean(text: string | null | undefined): string {
  return (text ?? '').replace(/\s+/gu, ' ').trim();
}

function csvQuote(value: string): string {
  const sanitized = value.replace(/\r?\n/gu, ' ');
  return /[",]/u.test(sanitized) ? `"${sanitized.replaceAll('"', '""')}"` : sanitized;
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function decodeUtf8(raw: Uint8Array): string {
  const text = new TextDecoder('utf-8').decode(raw);
  return text.startsWith('\ufeff') ? text.slice(1) : text;
}

function parseRecords(raw: Uint8Array): string[][] {
  const text = decodeUtf8(raw);
  if (text.trimStart().startsWith('<') || text.trimStart().startsWith('{')) {
    throw new FilingFormatError('the body is not an APOC candidate registrations CSV');
  }
  try {
    return parseCsv(text, { relax_column_count: true, skip_empty_lines: true });
  } catch {
    throw new FilingFormatError('the body is not a valid CSV file');
  }
}

function findAllowedColumnIndexes(header: readonly string[]): readonly number[] {
  const folded = header.map((col) => clean(col));
  const indexes = AK_APOC_ALLOWED_COLUMNS.map((wanted) => folded.indexOf(wanted));
  if (indexes.some((idx) => idx === -1)) {
    throw new FilingFormatError(
      'APOC candidate registrations CSV is missing required public columns',
    );
  }
  return indexes;
}

/**
 * Strips an upstream APOC `candidate_registration.csv` in memory down to ONLY the six named
 * public non-PII columns (`AK_APOC_ALLOWED_COLUMNS`). Bank names, home addresses, phones, emails,
 * and all other columns are discarded immediately and never persisted.
 */
export function stripApocRegistrationsCsv(raw: Uint8Array): Uint8Array {
  const records = parseRecords(raw);
  const [header, ...data] = records;
  if (header === undefined) {
    throw new FilingFormatError('APOC candidate registrations CSV is empty');
  }
  const indexes = findAllowedColumnIndexes(header);
  const lines: string[] = [AK_APOC_ALLOWED_COLUMNS.map(csvQuote).join(',')];
  for (const record of data) {
    const projected = indexes.map((idx) => clean(record[idx]));
    if (projected.every((cell) => cell === '')) continue;
    lines.push(projected.map(csvQuote).join(','));
  }
  return new Uint8Array(Buffer.from(`${lines.join('\n')}\n`, 'utf8'));
}

function normalizePlace(raw: string): string {
  return clean(raw)
    .toLowerCase()
    .replace(/,\s*(?:city and borough|city of|borough of|municipality of|city|borough)$/iu, '')
    .replace(/^(?:city and borough of|city of|municipality of|borough of)\s+/iu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

/** Maps verified Alaska municipal registrations to canonical office slugs where unambiguous. */
export function mapAkApocOfficeSlug(municipality: string, office: string): string | null {
  const place = normalizePlace(municipality);
  const off = clean(office).toLowerCase();
  if (place === 'cordova') {
    if (off === 'mayor') return 'ak-cordova-city-mayor';
    if (off.includes('council')) return 'ak-cordova-city-governing-body';
    if (off.includes('school')) return 'ak-cordova-city-school-district-school-board';
  }
  if (place === 'anchorage') {
    if (off === 'mayor') return 'ak-anchorage-municipality-mayor-of-anchorage';
    if (off.includes('school')) return 'ak-anchorage-school-district';
  }
  return null;
}

function resolveElectionForRegistration(
  officeHint: string | null,
  municipality: string,
  year: number,
  parse: ParseContext,
): { readonly date: string; readonly kind: ElectionKind } {
  const yearPrefix = String(year);
  if (officeHint !== null) {
    const matching = parse.elections.filter(
      (election) => election.officeSlug === officeHint && election.date.startsWith(yearPrefix),
    );
    const general = matching.find((election) => election.kind === 'general') ?? matching[0];
    if (general !== undefined) {
      return { date: general.date, kind: general.kind };
    }
  }
  // Cordova's verified regular municipal election is the first Tuesday of March (2027-03-02).
  if (normalizePlace(municipality) === 'cordova' && year === 2027) {
    return { date: '2027-03-02', kind: 'general' };
  }
  return { date: novemberElectionDay(year), kind: 'general' };
}

export type AkApocRegistrationCounts = {
  readonly noOffice: number;
  readonly pastElection: number;
};

export type AkApocParseResult = ParseResult & { readonly counts: AkApocRegistrationCounts };

/**
 * Pure parser: reads ONLY the six named non-PII columns from either a stripped 6-column CSV or an
 * upstream APOC CSV, emits `committee_registered` rows (registered to raise money, not on the
 * ballot), withholds blank-office or past-election registrations, and rejects any personal data.
 */
export function parseAkApocRegistrations(
  raw: Uint8Array,
  parse: ParseContext,
  sourceUrl: string = AK_APOC_RELEASE_PAGE,
): AkApocParseResult {
  const records = parseRecords(raw);
  const [header, ...data] = records;
  if (header === undefined) {
    throw new FilingFormatError('APOC candidate registrations CSV is empty');
  }
  const indexes = findAllowedColumnIndexes(header);

  const filings = new Map<string, ParsedFiling>();
  const statusLabels = new Set<string>();
  const counts = { noOffice: 0, pastElection: 0 };
  let errors = 0;

  for (const record of data) {
    const reportYear = clean(record[indexes[COL.reportYear] ?? -1]);
    const displayName = clean(record[indexes[COL.displayName] ?? -1]);
    const electionName = clean(record[indexes[COL.election] ?? -1]);
    const municipality = clean(record[indexes[COL.municipality] ?? -1]);
    const office = clean(record[indexes[COL.office] ?? -1]);
    const statusLabel = clean(record[indexes[COL.status] ?? -1]);

    if (
      reportYear === '' &&
      displayName === '' &&
      electionName === '' &&
      municipality === '' &&
      office === ''
    ) {
      continue;
    }

    if (statusLabel !== '') {
      statusLabels.add(statusLabel);
    }

    if (office === '') {
      counts.noOffice += 1;
      continue;
    }

    if (displayName === '' || !YEAR_RE.test(reportYear)) {
      errors += 1;
      continue;
    }

    const year = Number(reportYear);
    const officeHint = mapAkApocOfficeSlug(municipality, office);
    const election = resolveElectionForRegistration(officeHint, municipality, year, parse);
    if (election.date < parse.today) {
      counts.pastElection += 1;
      continue;
    }

    const place = municipality !== '' ? municipality : electionName;
    const officeText = place !== '' ? `${office}, ${place}` : office;
    const nameFormat = displayName.includes(',') ? 'last_first' : 'first_last';

    const row: AllowedFilingRow = {
      name: displayName,
      ...nameParts(displayName, nameFormat),
      office_text: officeText,
      district_text: null,
      jurisdiction_text: municipality !== '' ? municipality : null,
      party: null,
      filed_on: null,
      // Campaign finance registrations represent registered to raise money, not ballot access.
      status: 'committee_registered',
      election_date: election.date,
      source_url: sourceUrl,
    };

    if (Object.values(row).some((value) => typeof value === 'string' && looksPersonal(value))) {
      errors += 1;
      continue;
    }

    const key = filingKey({
      state: AK_APOC_STATE,
      source: AK_APOC_REGISTRATIONS_SOURCE_ID,
      electionDate: row.election_date,
      officeText: row.office_text,
      rawName: row.name,
    });
    const existing = filings.get(key);
    if (existing === undefined) {
      filings.set(key, {
        row,
        electionKind: election.kind,
        officeHint,
        facts: [],
      });
    } else if (JSON.stringify(existing.row) !== JSON.stringify(row)) {
      errors += 1;
    }
  }

  return {
    rows: [...filings.values()],
    errors,
    partyLabels: [],
    statusLabels: [...statusLabels].sort(byteOrder),
    counts,
    withheld: counts.noOffice + counts.pastElection,
  };
}

function fetchError(
  run: AdapterContext['run'],
  url: string,
  result: Exclude<FetchResult, { kind: 'ok' | 'not_modified' }>,
): FilingFetchError {
  return recordHostFailure(run, url, result);
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * Fetches the latest APOC release metadata, reads `candidate_registration.csv` in memory, strips
 * all columns except `AK_APOC_ALLOWED_COLUMNS` before writing to the bucket, and never persists
 * bank names, addresses, phones, or emails.
 */
export async function fetchAkApocRegistrations(
  ctx: AdapterContext,
  fetcher: Fetcher,
): Promise<RawSnapshot | null> {
  assertHostAvailable(ctx.run, AK_APOC_RELEASE_API);
  const release = await fetcher.fetch({
    url: AK_APOC_RELEASE_API,
    class: 'api',
    state: AK_APOC_STATE,
  });
  if (release.kind !== 'ok') {
    if (release.kind === 'not_modified') return null;
    throw fetchError(ctx.run, AK_APOC_RELEASE_API, release);
  }
  const releaseBytes = await ctx.run.bucket.getBytes(release.cacheKey);
  if (releaseBytes === null) {
    throw new FilingFetchError('fetch_failed', 'release metadata missing from cache');
  }
  let assetUrl: string | null = null;
  try {
    const parsed = JSON.parse(decodeUtf8(releaseBytes)) as {
      readonly assets?: readonly {
        readonly name?: string;
        readonly browser_download_url?: string;
      }[];
    };
    const asset = parsed.assets?.find((item) => item.name === AK_APOC_ASSET_NAME);
    if (
      typeof asset?.browser_download_url === 'string' &&
      asset.browser_download_url.startsWith(
        'https://github.com/NickCrews/apoc-data/releases/download/',
      )
    ) {
      assetUrl = asset.browser_download_url;
    }
  } catch {
    throw new FilingFetchError('fetch_failed', 'invalid GitHub release JSON');
  }
  if (assetUrl === null) {
    throw new FilingFetchError('fetch_failed', 'APOC candidate_registration.csv asset not found');
  }

  // Stream into a temporary key only to read, immediately strip to 6 non-PII columns, and delete
  // the raw key if downloaded — or fetch via transient bytes when available.
  const tempKey = `${rawSnapshotKey(AK_APOC_STATE, AK_APOC_REGISTRATIONS_SOURCE_ID, ctx.run.now, 'csv')}.tmp`;
  assertHostAvailable(ctx.run, assetUrl);
  const download = await fetcher.download(
    {
      url: assetUrl,
      class: 'dataset',
      state: AK_APOC_STATE,
      purpose: `transient:${AK_APOC_REGISTRATIONS_SOURCE_ID}`,
    },
    tempKey,
  );
  if (download.kind === 'not_modified') {
    return null;
  }
  if (download.kind !== 'ok') {
    throw fetchError(ctx.run, assetUrl, download);
  }

  let stripped: Uint8Array;
  try {
    const rawBytes = await ctx.run.bucket.getBytes(tempKey);
    if (rawBytes === null) {
      throw new FilingFetchError('fetch_failed', 'downloaded APOC CSV missing');
    }
    stripped = stripApocRegistrationsCsv(rawBytes);
  } finally {
    await ctx.run.bucket.delete([tempKey]);
  }

  const strippedSha = sha256Hex(stripped);
  const previous = ctx.previous;
  if (previous !== null && previous.sha256 === strippedSha) {
    return null;
  }

  const bodyKey = rawSnapshotKey(
    AK_APOC_STATE,
    AK_APOC_REGISTRATIONS_SOURCE_ID,
    ctx.run.now,
    'csv',
  );
  await ctx.run.bucket.putBytes(bodyKey, stripped, 'text/csv; charset=utf-8');
  return recordRawSnapshot(ctx.run.bucket, {
    bodyKey,
    url: assetUrl,
    fetchedAt: ctx.run.now.toISOString(),
    status: download.status,
    etag: download.etag,
    lastModified: download.lastModified,
    sha256: strippedSha,
    bytes: stripped.byteLength,
  });
}

export function createAkApocRegistrations(deps: { fetcher: Fetcher | null }): FilingAdapter {
  return {
    id: AK_APOC_REGISTRATIONS_SOURCE_ID,
    state: AK_APOC_STATE,
    class: 'single_file',
    conditional: false,
    coversLocalOffices: true,
    fetch: (ctx) => fetchAkApocRegistrations(ctx, deps.fetcher ?? ctx.run.fetcher),
    parse: (raw, parse) => parseAkApocRegistrations(raw, parse),
  };
}

/** Registered Alaska APOC open campaign registrations adapter (zero PII retained). */
export const akApocRegistrations: FilingAdapter = createAkApocRegistrations({ fetcher: null });
