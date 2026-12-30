// Generalized ElectionStats / Civera county and municipal archive reader: supports both v2 CSV
// search exports (`/api/download_search.csv`) and v1 HTML search pages (`/eng/contests/search/...`),
// strips Civera non-candidate count rows (`Registered Voters`, `Total Votes Cast`,
// `Total Ballots Cast`, `Blanks`, `Under Votes`, `Over Votes`), and enforces public-host-only
// access by rejecting Civera staging hosts (`*.elstats2.civera.com`).
import type { StateCode } from '@citizenrun/shared';
import { load } from 'cheerio';
import { parse as parseCsv } from 'csv-parse/sync';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { parseVoteFor } from './county-canvass-pdf.ts';
import {
  ContestAccumulator,
  cleanCell,
  countCell,
  decodeText,
  fetchPage,
  sortTallies,
} from './read.ts';
import { downloadExport, listStoredExports, verifiedAtOf } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, ResultsSourceId, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['civera-archives'] as const;

export type CiveraArchiveVersion = 'v1' | 'v2';

export type CiveraArchiveConfig = {
  readonly tenant: string;
  readonly state: StateCode;
  readonly jurisdiction: string;
  readonly host: string;
  readonly version: CiveraArchiveVersion;
  readonly newestElection?: string | null | undefined;
  readonly historyFrom?: string | undefined;
  readonly readsSeatCount?: boolean | undefined;
};

export type CiveraArchiveEvent = {
  readonly id: number;
  readonly date: string;
  readonly label: string;
};

export type CiveraParseOptions = {
  readonly date?: string | undefined;
  readonly yearFrom?: number | undefined;
  readonly yearTo?: number | undefined;
  readonly excludePrimaries?: boolean | undefined;
};

const DEFAULT_HISTORY_FROM = '2022-01-01';

// --- Public Host Guard (Reject Staging Hosts) ----------------------------------------------------

const STAGING_CIVERA_HOST_RE = /(?:^|\.)elstats2\.civera\.com$/iu;
const VALID_DNS_HOSTNAME_RE =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/iu;
const PRIVATE_OR_LOCAL_HOST_RE =
  /^(?:localhost|.*\.local|.*\.internal|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+)$/iu;

/** True when a hostname or URL targets a Civera staging/pre-prod host (`*.elstats2.civera.com`). */
export function isStagingCiveraHost(hostOrUrl: string): boolean {
  const trimmed = hostOrUrl.trim();
  if (trimmed === '') return false;
  let hostname = trimmed;
  if (trimmed.includes('://')) {
    try {
      hostname = new URL(trimmed).hostname;
    } catch {
      return STAGING_CIVERA_HOST_RE.test(trimmed);
    }
  }
  return STAGING_CIVERA_HOST_RE.test(hostname.toLowerCase());
}

/** Validates that a Civera archive host is a public county/city production hostname, never staging. */
export function assertPublicCiveraHost(hostOrUrl: string, sourceId = 'civera-archives'): string {
  const trimmed = hostOrUrl.trim();
  if (trimmed === '') {
    throw new ResultsFormatError(sourceId, 'Civera archive host is empty');
  }
  let hostname = trimmed.toLowerCase();
  if (trimmed.includes('://')) {
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      throw new ResultsFormatError(sourceId, `invalid Civera archive URL: ${trimmed}`);
    }
    if (parsed.protocol !== 'https:') {
      throw new ResultsFormatError(sourceId, `Civera archive URL must use https: ${trimmed}`);
    }
    hostname = parsed.hostname.toLowerCase();
  }
  if (STAGING_CIVERA_HOST_RE.test(hostname)) {
    throw new ResultsFormatError(
      sourceId,
      `Civera staging host is forbidden (public county hosts only): ${hostname}`,
    );
  }
  if (!VALID_DNS_HOSTNAME_RE.test(hostname) || PRIVATE_OR_LOCAL_HOST_RE.test(hostname)) {
    throw new ResultsFormatError(sourceId, `invalid public Civera hostname: ${hostname}`);
  }
  return hostname;
}

// --- Junk Candidate Row Stripping ----------------------------------------------------------------

const CIVERA_JUNK_CANDIDATES: ReadonlySet<string> = new Set([
  'REGISTERED VOTERS',
  'TOTAL REGISTERED VOTERS',
  'TOTAL VOTES CAST',
  'TOTAL BALLOTS CAST',
  'TOTAL VOTES',
  'BALLOTS CAST',
  'TIMES CAST',
  'TIMES COUNTED',
  'BLANKS',
  'BLANK',
  'BLANK VOTES',
  'BLANK BALLOTS',
  'BLANK/VOID',
  'UNDER VOTES',
  'UNDERVOTES',
  'UNDERVOTE',
  'UNDER VOTE',
  'OVER VOTES',
  'OVERVOTES',
  'OVERVOTE',
  'OVER VOTE',
  'CONTEST TOTAL',
  'CONTEST TOTALS',
  'CAST VOTES',
  'SPOILED',
  'VOID',
  'VOIDS',
  'NO CANDIDATE',
  'NONE',
  'NONE OF THESE CANDIDATES',
  'NONE OF THE ABOVE',
  'NOT ASSIGNED',
  'UNASSIGNED',
  'TURNOUT',
  'VOTER TURNOUT',
  'PRECINCTS REPORTING',
]);

const CIVERA_AGGREGATE_WRITEINS: ReadonlySet<string> = new Set([
  'WRITE-IN',
  'WRITE-INS',
  'WRITE IN',
  'WRITE INS',
  'WRITEIN',
  'WRITEINS',
  'WRITE-IN VOTES',
  'WRITE IN VOTES',
  'WRITE-IN TOTALS',
  'WRITE IN TOTALS',
  'ALL OTHERS',
  'OTHERS',
  'ALL OTHER VOTES',
  'SCATTERING',
  'SCATTERED',
  'UNRESOLVED WRITE-IN',
  'UNRESOLVED WRITE-INS',
  'UNQUALIFIED WRITE-INS',
  'MISC',
]);

const UNKNOWN_CANDIDATE = 'UNKNOWN CANDIDATE';

/** True when a candidate label is a Civera statistical/non-candidate row that must be stripped. */
export function isCiveraJunkCandidate(name: string): boolean {
  const upper = cleanCell(name).replace(/\s+/gu, ' ').toUpperCase();
  if (upper === '') return true;
  if (CIVERA_JUNK_CANDIDATES.has(upper)) return true;
  if (
    /^(?:TOTAL\s+(?:VOTES|BALLOTS|REGISTERED)|REGISTERED\s+VOTERS|UNDER\s*VOTES?|OVER\s*VOTES?|BLANKS?)\b/u.test(
      upper,
    )
  ) {
    return true;
  }
  return false;
}

/** Classifies a Civera row choice into a junk count line, an aggregate write-in line, or a candidate. */
export function classifyCiveraChoice(
  name: string,
): 'junk' | 'aggregate_writein' | 'unknown_candidate' | 'candidate' {
  const upper = cleanCell(name).replace(/\s+/gu, ' ').toUpperCase();
  if (upper === UNKNOWN_CANDIDATE) return 'unknown_candidate';
  if (isCiveraJunkCandidate(upper)) return 'junk';
  if (CIVERA_AGGREGATE_WRITEINS.has(upper)) return 'aggregate_writein';
  return 'candidate';
}

// --- Verified Public County/City Archive Registry ------------------------------------------------

/**
 * Verified public county and municipal ElectionStats / Civera archive hosts.
 * Excludes all staging-only hosts (`*.elstats2.civera.com`), refused hosts, and broken certificates.
 */
export const CIVERA_PUBLIC_ARCHIVES: readonly CiveraArchiveConfig[] = Object.freeze([
  // v2 CSV API public county/city hosts
  {
    tenant: 'contracostaca',
    state: 'CA',
    jurisdiction: 'Contra Costa County',
    host: 'pastresults.contracostavote.gov',
    version: 'v2',
    newestElection: '2026-06-02',
  },
  {
    tenant: 'deltaco',
    state: 'CO',
    jurisdiction: 'Delta County',
    host: 'deltaco.elstats3.civera.com',
    version: 'v2',
    newestElection: '2026-06-30',
  },
  {
    tenant: 'dentontx',
    state: 'TX',
    jurisdiction: 'Denton County',
    host: 'dentontx.elstats3.civera.com',
    version: 'v2',
    newestElection: '2024-06-15',
  },
  {
    tenant: 'donaananm',
    state: 'NM',
    jurisdiction: 'Dona Ana County',
    host: 'donaananm.elstats3.civera.com',
    version: 'v2',
    newestElection: '2025-11-04',
  },
  {
    tenant: 'gloucesternj',
    state: 'NJ',
    jurisdiction: 'Gloucester County',
    host: 'electionhistory.gloucestercountynj.gov',
    version: 'v2',
    newestElection: '2026-11-03',
  },
  {
    tenant: 'humboldtca',
    state: 'CA',
    jurisdiction: 'Humboldt County',
    host: 'humboldtca.elstats.civera.com',
    version: 'v2',
    newestElection: '2026-11-03',
  },
  {
    tenant: 'jimwellstx',
    state: 'TX',
    jurisdiction: 'Jim Wells County',
    host: 'electionhistory.jimwellscountyelections.gov',
    version: 'v2',
    newestElection: '2026-11-03',
  },
  {
    tenant: 'laplataco',
    state: 'CO',
    jurisdiction: 'La Plata County',
    host: 'laplataco.elstats3.civera.com',
    version: 'v2',
    newestElection: '2024-11-05',
  },
  {
    tenant: 'laportetx',
    state: 'TX',
    jurisdiction: 'City of La Porte',
    host: 'laportetx.elstats3.civera.com',
    version: 'v2',
    newestElection: '2026-05-02',
  },
  {
    tenant: 'larimerco',
    state: 'CO',
    jurisdiction: 'Larimer County',
    host: 'larimerco.elstats3.civera.com',
    version: 'v2',
    newestElection: '2024-11-05',
  },
  {
    tenant: 'macombmi',
    state: 'MI',
    jurisdiction: 'Macomb County',
    host: 'pastelections.macombgov.org',
    version: 'v2',
    newestElection: '2026-08-04',
  },
  {
    tenant: 'marinca',
    state: 'CA',
    jurisdiction: 'Marin County',
    host: 'pastelections.marincounty.gov',
    version: 'v2',
    newestElection: '2026-11-03',
  },
  {
    tenant: 'mesaco',
    state: 'CO',
    jurisdiction: 'Mesa County',
    host: 'electionstats.mesacounty.us',
    version: 'v2',
    newestElection: '2026-06-30',
  },
  {
    tenant: 'sanjoaquinca',
    state: 'CA',
    jurisdiction: 'San Joaquin County',
    host: 'electionstats.sjgov.org',
    version: 'v2',
    newestElection: '2026-06-02',
  },
  {
    tenant: 'sanmiguelco',
    state: 'CO',
    jurisdiction: 'San Miguel County',
    host: 'sanmiguelco.elstats3.civera.com',
    version: 'v2',
    newestElection: '2026-06-30',
  },
  {
    tenant: 'sanpatriciotx',
    state: 'TX',
    jurisdiction: 'San Patricio County',
    host: 'electionstats.sanpatriciocountytx.gov',
    version: 'v2',
    newestElection: '2025-11-04',
  },
  {
    tenant: 'santafenm',
    state: 'NM',
    jurisdiction: 'Santa Fe County',
    host: 'santafenm.elstats3.civera.com',
    version: 'v2',
    newestElection: '2024-11-05',
  },
  {
    tenant: 'sonomaca',
    state: 'CA',
    jurisdiction: 'Sonoma County',
    host: 'electionstats.sonomacounty.ca.gov',
    version: 'v2',
    newestElection: '2024-11-05',
  },
  {
    tenant: 'tompkinsny',
    state: 'NY',
    jurisdiction: 'Tompkins County',
    host: 'electionhistory.tompkinscountyny.gov',
    version: 'v2',
    newestElection: '2026-06-23',
  },
  {
    tenant: 'yoloca',
    state: 'CA',
    jurisdiction: 'Yolo County',
    host: 'electionstats.elections.yolocounty.gov',
    version: 'v2',
    newestElection: '2026-06-02',
  },
  {
    tenant: 'yumaco',
    state: 'CO',
    jurisdiction: 'Yuma County',
    host: 'pastelections.yumacounty.net',
    version: 'v2',
    newestElection: '2024-11-05',
  },
  {
    tenant: 'vivote',
    state: 'VI',
    jurisdiction: 'U.S. Virgin Islands',
    host: 'electionarchive.vivote.gov',
    version: 'v2',
    newestElection: '2026-11-03',
    historyFrom: '2010-01-01',
    readsSeatCount: true,
  },

  // v1 HTML search public county hosts
  {
    tenant: 'hancockil',
    state: 'IL',
    jurisdiction: 'Hancock County',
    host: 'electionstats.hancockcounty-il.gov',
    version: 'v1',
    newestElection: '2026-03-17',
  },
  {
    tenant: 'lakeco',
    state: 'CO',
    jurisdiction: 'Lake County',
    host: 'electionhistory.lakecountyco.gov',
    version: 'v1',
    newestElection: '2026-11-03',
  },
  {
    tenant: 'macoupinil',
    state: 'IL',
    jurisdiction: 'Macoupin County',
    host: 'pastresults.macoupinvotes.gov',
    version: 'v1',
    newestElection: '2026-03-17',
  },
  {
    tenant: 'marquettemi',
    state: 'MI',
    jurisdiction: 'Marquette County',
    host: 'electionarchive.mqtco.org',
    version: 'v1',
    newestElection: '2026-11-03',
  },
  {
    tenant: 'montroseco',
    state: 'CO',
    jurisdiction: 'Montrose County',
    host: 'electionstats.montrosecounty.net',
    version: 'v1',
    newestElection: '2026-11-03',
  },
  {
    tenant: 'peoriail',
    state: 'IL',
    jurisdiction: 'Peoria County',
    host: 'electionarchive.peoriaelections.gov',
    version: 'v1',
    newestElection: '2026-03-17',
  },
  {
    tenant: 'saguacheco',
    state: 'CO',
    jurisdiction: 'Saguache County',
    host: 'saguachepastelections.colorado.gov',
    version: 'v1',
    newestElection: '2026-11-03',
  },
  {
    tenant: 'tooeleut',
    state: 'UT',
    jurisdiction: 'Tooele County',
    host: 'electionarchive.tooeleco.gov',
    version: 'v1',
    newestElection: '2026-11-03',
  },
  {
    tenant: 'tuolumneca',
    state: 'CA',
    jurisdiction: 'Tuolumne County',
    host: 'electionhistory.tuolumnecounty.ca.gov',
    version: 'v1',
    newestElection: '2026-06-02',
  },
  {
    tenant: 'washtenawmi',
    state: 'MI',
    jurisdiction: 'Washtenaw County',
    host: 'electionarchive.washtenaw.org',
    version: 'v1',
    newestElection: '2025-11-04',
  },
]);

const CA_CIVERA_TENANTS: ReadonlySet<string> = new Set([
  'contracostaca',
  'humboldtca',
  'marinca',
  'sanjoaquinca',
  'yoloca',
]);

/** The five California county v2 ElectionStats archives wired into STATE_RESULTS_SOURCES.CA. */
export const CA_CIVERA_ARCHIVES: readonly CiveraArchiveConfig[] = Object.freeze(
  CIVERA_PUBLIC_ARCHIVES.filter(
    (entry) =>
      entry.state === 'CA' && entry.version === 'v2' && CA_CIVERA_TENANTS.has(entry.tenant),
  ),
);

const KNOWN_TENANT_METADATA: ReadonlyMap<
  string,
  { readonly state: StateCode; readonly jurisdiction: string }
> = new Map(
  CIVERA_PUBLIC_ARCHIVES.map((entry) => [
    entry.tenant,
    { state: entry.state, jurisdiction: entry.jurisdiction },
  ]),
);

function parseCompactIsoDate(raw: string): string | null {
  const trimmed = cleanCell(raw);
  if (/^\d{4}-\d{2}-\d{2}$/u.test(trimmed)) return trimmed;
  const compact = /^(\d{4})(\d{2})(\d{2})$/u.exec(trimmed);
  if (compact?.[1] !== undefined && compact[2] !== undefined && compact[3] !== undefined) {
    return `${compact[1]}-${compact[2]}-${compact[3]}`;
  }
  return null;
}

const VALID_STATE_CODES: ReadonlySet<string> = new Set([
  'AL',
  'AK',
  'AZ',
  'AR',
  'CA',
  'CO',
  'CT',
  'DE',
  'DC',
  'FL',
  'GA',
  'HI',
  'ID',
  'IL',
  'IN',
  'IA',
  'KS',
  'KY',
  'LA',
  'ME',
  'MD',
  'MA',
  'MI',
  'MN',
  'MS',
  'MO',
  'MT',
  'NE',
  'NV',
  'NH',
  'NJ',
  'NM',
  'NY',
  'NC',
  'ND',
  'OH',
  'OK',
  'OR',
  'PA',
  'RI',
  'SC',
  'SD',
  'TN',
  'TX',
  'UT',
  'VT',
  'VA',
  'WA',
  'WV',
  'WI',
  'WY',
  'VI',
]);

/**
 * Loads public county/city ElectionStats hosts from the vendor counties CSV format, filtering out
 * staging-only tenants (`*.elstats2.civera.com`), refused hosts, and non-DNS placeholders.
 */
export function parseCiveraVendorCsv(csvText: string): readonly CiveraArchiveConfig[] {
  const rows: string[][] = parseCsv(csvText, {
    delimiter: ',',
    relax_column_count: true,
    skip_empty_lines: true,
    record_delimiter: ['\r\n', '\n'],
  });
  const [header, ...body] = rows;
  if (header === undefined) return [];
  const col = (name: string): number =>
    header.findIndex((h) => cleanCell(h).toLowerCase() === name.toLowerCase());
  const vendorIdx = col('vendor');
  const tenantIdx = col('tenant');
  const addressIdx = col('public address');
  const versionIdx = col('version');
  const newestIdx = col('newest election');
  const noteIdx = col('note');
  const refusalIdx = col('refusal_on_record');
  if (vendorIdx === -1 || tenantIdx === -1 || addressIdx === -1 || versionIdx === -1) {
    return [];
  }

  const out: CiveraArchiveConfig[] = [];
  for (const row of body) {
    if (cleanCell(row[vendorIdx]).toLowerCase() !== 'electionstats') continue;
    const tenant = cleanCell(row[tenantIdx]).toLowerCase();
    const rawHost = cleanCell(row[addressIdx]);
    const versionRaw = cleanCell(row[versionIdx]).toLowerCase();
    const note = noteIdx === -1 ? '' : cleanCell(row[noteIdx]).toLowerCase();
    const refusal = refusalIdx === -1 ? '' : cleanCell(row[refusalIdx]);
    if (refusal !== '' || /\b(?:refused|certificate fails|staging|blocked)\b/iu.test(note)) {
      continue;
    }
    if (versionRaw !== 'v1' && versionRaw !== 'v2') continue;
    if (isStagingCiveraHost(rawHost)) continue;

    let validatedHost: string;
    try {
      validatedHost = assertPublicCiveraHost(rawHost);
    } catch {
      continue;
    }

    const known = KNOWN_TENANT_METADATA.get(tenant);
    const suffixState = tenant.slice(-2).toUpperCase();
    const state =
      known?.state ?? (VALID_STATE_CODES.has(suffixState) ? (suffixState as StateCode) : null);
    if (state === null) continue;

    const fallbackJurisdiction =
      tenant.slice(0, -2).charAt(0).toUpperCase() + tenant.slice(1, -2) + ' County';

    out.push({
      tenant,
      state,
      jurisdiction: known?.jurisdiction ?? fallbackJurisdiction,
      host: validatedHost,
      version: versionRaw,
      newestElection: newestIdx === -1 ? null : parseCompactIsoDate(row[newestIdx] ?? ''),
    });
  }
  return out;
}

// --- URL Builders (v1 and v2) --------------------------------------------------------------------

/** Builds the v2 ElectionStats search page URL (`https://<host>/search`). */
export function buildCiveraV2SearchUrl(
  archive: Pick<CiveraArchiveConfig, 'host' | 'tenant'>,
): string {
  const host = assertPublicCiveraHost(archive.host, archive.tenant);
  return `https://${host}/search`;
}

/**
 * Builds the v2 ElectionStats CSV download URL (`/api/download_search.csv?search=...`) for either
 * specific event IDs or an inclusive year range, optionally filtered to specific office IDs.
 */
export function buildCiveraV2DownloadUrl(
  archive: Pick<CiveraArchiveConfig, 'host' | 'tenant'>,
  query:
    | { readonly eventIds: readonly number[]; readonly officeIds?: readonly number[] | undefined }
    | {
        readonly yearFrom: number;
        readonly yearTo: number;
        readonly officeIds?: readonly number[] | undefined;
      },
): string {
  const host = assertPublicCiveraHost(archive.host, archive.tenant);
  const globalFilter =
    'eventIds' in query
      ? { events: [...query.eventIds].sort((a, b) => a - b) }
      : { years: { from: query.yearFrom, to: query.yearTo } };
  const offices =
    query.officeIds !== undefined
      ? [...query.officeIds].sort((a, b) => a - b).map((id) => ({ id }))
      : [];
  const search = {
    global: globalFilter,
    ballotQuestions: { text: '', types: [], number: '', divisions: [] },
    contests: { candidates: [], divisions: [], offices },
    specialElectionsOnly: false,
    voterStats: false,
    stages: [],
  };
  return `https://${host}/api/download_search.csv?search=${encodeURIComponent(JSON.stringify(search))}`;
}

/**
 * Builds a v1 ElectionStats HTML contest search URL (`/eng/contests/search/year_from:Y/year_to:Y`).
 * v1 search responses cap at 1,000 contests per page, so callers should query one year at a time
 * (`yearFrom === yearTo`).
 */
export function buildCiveraV1SearchUrl(
  archive: Pick<CiveraArchiveConfig, 'host' | 'tenant'>,
  options: {
    readonly yearFrom: number;
    readonly yearTo: number;
    readonly stage?: string | undefined;
  },
): string {
  const host = assertPublicCiveraHost(archive.host, archive.tenant);
  const base = `https://${host}/eng/contests/search/year_from:${String(options.yearFrom)}/year_to:${String(options.yearTo)}`;
  if (options.stage !== undefined && options.stage.trim() !== '') {
    return `${base}/stage:${encodeURIComponent(options.stage.trim())}`;
  }
  return base;
}

// --- v2 Search Page Events & CSV Parser ----------------------------------------------------------

const MONTHS: Readonly<Record<string, string>> = Object.freeze({
  Jan: '01',
  Feb: '02',
  Mar: '03',
  Apr: '04',
  May: '05',
  Jun: '06',
  Jul: '07',
  Aug: '08',
  Sep: '09',
  Oct: '10',
  Nov: '11',
  Dec: '12',
});

const NextDataSchema = z.object({
  props: z.object({
    pageProps: z.object({
      suggestions: z.object({
        events: z.array(z.object({ id: z.int().min(1), name: z.string() })),
        offices: z.array(z.object({ id: z.int().min(1), name: z.string() })).optional(),
      }),
    }),
  }),
});

/** Extracts matching office suggestion IDs from a v2 ElectionStats `/search` page. */
export function parseCiveraV2OfficeIds(
  sourceId: string,
  html: string,
  pattern: RegExp,
): readonly number[] {
  const $ = load(html);
  const json = $('script#__NEXT_DATA__').text();
  let data: z.infer<typeof NextDataSchema>;
  try {
    data = NextDataSchema.parse(JSON.parse(json));
  } catch {
    throw new ResultsFormatError(sourceId, 'the search page carries no list of offices');
  }
  return (data.props.pageProps.suggestions.offices ?? [])
    .filter((office) => pattern.test(office.name))
    .map((office) => office.id)
    .sort((a, b) => a - b);
}

/** Extracts election events (`id`, ISO `date`, `label`) from a v2 ElectionStats `/search` page. */
export function parseCiveraV2Events(sourceId: string, html: string): readonly CiveraArchiveEvent[] {
  const $ = load(html);
  const json = $('script#__NEXT_DATA__').text();
  let data: z.infer<typeof NextDataSchema>;
  try {
    data = NextDataSchema.parse(JSON.parse(json));
  } catch {
    throw new ResultsFormatError(sourceId, 'the search page carries no list of elections');
  }
  const events: CiveraArchiveEvent[] = [];
  for (const event of data.props.pageProps.suggestions.events) {
    const named = /^(?<y>\d{4}) (?<m>[A-Z][a-z]{2}) (?<d>\d{2}) - (?<label>.+)$/u.exec(event.name);
    const month = MONTHS[named?.groups?.['m'] ?? ''];
    if (named !== null && month !== undefined) {
      events.push({
        id: event.id,
        date: `${named.groups?.['y'] ?? ''}-${month}-${named.groups?.['d'] ?? ''}`,
        label: (named.groups?.['label'] ?? '').trim(),
      });
      continue;
    }
    const iso = /^(?<date>\d{4}-\d{2}-\d{2})\s*[-–—]\s*(?<label>.+)$/u.exec(event.name);
    if (iso?.groups?.['date'] !== undefined) {
      events.push({
        id: event.id,
        date: iso.groups['date'],
        label: (iso.groups['label'] ?? '').trim(),
      });
    }
  }
  return events;
}

const REQUIRED_V2_COLUMNS = [
  'contest_id',
  'election_date',
  'office_name',
  'candidate_name',
  'division_type',
  'division_name',
  'votes',
] as const;

const DIVISION_PRIORITY = [
  'Territory',
  'County',
  'Island',
  'District',
  'Locality',
  'City/Town',
  'Municipality',
  'Township',
  'Ward',
  'Precinct',
  'Polling Place',
] as const;

const ROW_DEDUPE_KEYS = [
  'division_id',
  'division_name',
  'candidate_id',
  'candidate_name',
  'candidate_party_id',
  'vote_channel',
] as const;

type CsvRow = Readonly<Record<string, string>>;

function csvCell(row: CsvRow, key: string): string {
  return cleanCell(row[key]);
}

function selectDivisionLevel(sourceId: string, rows: readonly CsvRow[]): readonly CsvRow[] {
  for (const level of DIVISION_PRIORITY) {
    const matched = rows.filter((row) => csvCell(row, 'division_type') === level);
    if (matched.length > 0) return matched;
  }
  const levels = new Set(rows.map((row) => csvCell(row, 'division_type')));
  if (levels.size !== 1) {
    throw new ResultsFormatError(
      sourceId,
      'a contest is reported at multiple unknown division levels',
    );
  }
  return rows;
}

function deduplicateV2Rows(sourceId: string, rows: readonly CsvRow[]): readonly CsvRow[] {
  const seen = new Map<string, string>();
  const out: CsvRow[] = [];
  for (const row of rows) {
    const key = ROW_DEDUPE_KEYS.map((col) => csvCell(row, col)).join('|');
    const votes = csvCell(row, 'votes');
    const prior = seen.get(key);
    if (prior === undefined) {
      seen.set(key, votes);
      out.push(row);
    } else if (prior !== votes) {
      throw new ResultsFormatError(
        sourceId,
        'a division carries conflicting vote counts for the same candidate',
      );
    }
  }
  return out;
}

const ELECTIONWIDE_TOTAL_CHANNEL_RE = /^electionwide\s*[-–—]\s*total$/iu;
const AGGREGATE_TOTAL_CHANNEL_RE = /(?:^|\s[-–—]\s)total$/iu;

/**
 * Prevents double-counting when a Civera v2 export includes an aggregate total vote channel
 * (such as `Electionwide - Total` or `Cumulative - Total` in Sonoma County) alongside component
 * channels (`Vote by Mail`, `Vote Center`). Prefers `Electionwide - Total` when it carries votes;
 * otherwise keeps only non-total component channels when component channels are present.
 */
function selectVoteChannels(sourceId: string, rows: readonly CsvRow[]): readonly CsvRow[] {
  const channels = new Set(rows.map((row) => csvCell(row, 'vote_channel')));
  if (channels.size <= 1) return rows;

  const electionwideRows = rows.filter((row) =>
    ELECTIONWIDE_TOTAL_CHANNEL_RE.test(csvCell(row, 'vote_channel')),
  );
  if (electionwideRows.length > 0) {
    const hasVotes = electionwideRows.some((row) => {
      const votes = countCell(sourceId, row['votes']);
      return votes !== null && votes > 0;
    });
    if (hasVotes) return electionwideRows;
  }

  const componentRows = rows.filter(
    (row) => !AGGREGATE_TOTAL_CHANNEL_RE.test(csvCell(row, 'vote_channel')),
  );
  if (componentRows.length > 0) return componentRows;

  return electionwideRows.length > 0 ? electionwideRows : rows;
}

const CIVERA_SUPERVISOR_OFFICE_RE = /\b(?:board of supervisors|supervisor(?:s|ial)?)\b/iu;
const CIVERA_NON_COUNTY_SUPERVISOR_RE = /\b(?:soil|conservation|water|elections?)\b/iu;

function extractSupervisorDistrictNumber(text: string): number | null {
  const clean = text.trim();
  if (clean === '') return null;
  const distWord =
    /(?:supervisorial\s+)?(?:district|dist\.?)\s*(?:no\.?\s*|#\s*)?(\d{1,2})\b/iu.exec(clean);
  const ordinal = /\b(\d{1,2})(?:st|nd|rd|th)\s+(?:supervisorial\s+)?(?:district|dist\.?)\b/iu.exec(
    clean,
  );
  const bare = /^(\d{1,2})$/u.exec(clean);
  const raw = distWord?.[1] ?? ordinal?.[1] ?? bare?.[1];
  if (raw === undefined) return null;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= 12 ? n : null;
}

/**
 * Parses a v2 ElectionStats CSV download into CitizenRun `ContestTally` records.
 * Supports both 26-column and 30-column schemas, deduplicates multi-parent division rows, strips
 * all Civera junk candidate rows, ignores per-precinct `is_winner` flags (winners are derived
 * strictly from vote totals), omits district text for `district_type === 'County'`, folds
 * supervisor district numbers into the contest title, and keeps single-candidate contests when
 * small counts are privacy-masked with `*`.
 */
export function parseCiveraV2Csv(
  archive: Pick<CiveraArchiveConfig, 'tenant' | 'jurisdiction' | 'host' | 'readsSeatCount'>,
  text: string,
  options?: CiveraParseOptions,
): readonly ContestTally[] {
  const sourceId = `civera-${archive.tenant}`;
  assertPublicCiveraHost(archive.host, sourceId);

  let rows: string[][];
  try {
    rows = parseCsv(text, {
      delimiter: ',',
      relax_column_count: false,
      skip_empty_lines: true,
      record_delimiter: ['\r\n', '\n'],
    });
  } catch {
    throw new ResultsFormatError(sourceId, 'the export is not a well-formed CSV file');
  }
  const [header, ...body] = rows;
  if (header === undefined) {
    throw new ResultsFormatError(sourceId, 'the CSV export is empty');
  }
  const headerTrimmed = header.map((col) => cleanCell(col));
  for (const required of REQUIRED_V2_COLUMNS) {
    if (!headerTrimmed.includes(required)) {
      throw new ResultsFormatError(
        sourceId,
        `the CSV header is missing required column "${required}"`,
      );
    }
  }

  const byContest = new Map<string, CsvRow[]>();
  for (const values of body) {
    const row: CsvRow = Object.fromEntries(headerTrimmed.map((col, i) => [col, values[i] ?? '']));
    if (csvCell(row, 'question_text') !== '' || csvCell(row, 'office_name') === '') continue;

    const rawDate = csvCell(row, 'election_date');
    if (options?.date !== undefined && !rawDate.startsWith(options.date)) continue;
    const year = Number(rawDate.slice(0, 4));
    if (options?.yearFrom !== undefined && (!Number.isInteger(year) || year < options.yearFrom)) {
      continue;
    }
    if (options?.yearTo !== undefined && (!Number.isInteger(year) || year > options.yearTo)) {
      continue;
    }

    const contestId = csvCell(row, 'contest_id');
    if (contestId === '') {
      throw new ResultsFormatError(sourceId, 'a candidate row names no contest_id');
    }
    const list = byContest.get(contestId) ?? [];
    list.push(row);
    byContest.set(contestId, list);
  }

  const readsSeatCount = archive.readsSeatCount !== false;
  const tallies: ContestTally[] = [];

  for (const contestRows of byContest.values()) {
    const first = contestRows[0];
    if (first === undefined) continue;

    const summed = selectVoteChannels(
      sourceId,
      deduplicateV2Rows(sourceId, selectDivisionLevel(sourceId, contestRows)),
    );
    const nonJunk = summed.filter(
      (row) => classifyCiveraChoice(csvCell(row, 'candidate_name')) !== 'junk',
    );
    const hasStar = nonJunk.some((row) => csvCell(row, 'votes') === '*');
    if (hasStar) {
      // Keep a single-candidate contest when small counts (e.g. write-ins or tiny precincts) are
      // privacy-masked with `*`, provided the lone candidate carries positive numeric votes.
      const distinctCandidates = new Set<string>();
      let hasPositiveVotes = false;
      for (const row of nonJunk) {
        const name = csvCell(row, 'candidate_name');
        if (classifyCiveraChoice(name) !== 'candidate') continue;
        distinctCandidates.add(name.toUpperCase());
        const rawVotes = csvCell(row, 'votes');
        if (rawVotes !== '*' && rawVotes !== '') {
          const parsed = countCell(sourceId, rawVotes);
          if (parsed !== null && parsed > 0) hasPositiveVotes = true;
        }
      }
      if (distinctCandidates.size !== 1 || !hasPositiveVotes) continue;
    }

    const districtType = csvCell(first, 'district_type');
    const districtName = csvCell(first, 'district_name');
    const officeName = csvCell(first, 'office_name');
    const modifier = csvCell(first, 'office_modifier');
    let contestTitle = modifier === '' ? officeName : `${officeName} ${modifier}`;
    let districtText: string | null = /^(?:state|county)$/iu.test(districtType)
      ? null
      : districtName || null;

    if (
      CIVERA_SUPERVISOR_OFFICE_RE.test(contestTitle) &&
      !CIVERA_NON_COUNTY_SUPERVISOR_RE.test(contestTitle)
    ) {
      const supDistrict = extractSupervisorDistrictNumber(districtName);
      if (supDistrict !== null) {
        if (
          extractSupervisorDistrictNumber(contestTitle) === null &&
          !/\b\d{1,2}\s*$/u.test(contestTitle)
        ) {
          contestTitle = `${contestTitle}, District ${String(supDistrict)}`;
        }
        districtText = null;
      }
    }

    const acc = new ContestAccumulator(contestTitle, {
      districtText,
      partyText: csvCell(first, 'primary_party') || null,
      electionLabel: csvCell(first, 'election_type') || null,
    });

    for (const row of nonJunk) {
      const candidateName = csvCell(row, 'candidate_name');
      const role = classifyCiveraChoice(candidateName);
      const rawVotes = csvCell(row, 'votes');
      // Privacy-masked `*` cells in kept single-candidate contests contribute 0 rather than failing.
      const votes = rawVotes === '*' ? 0 : (countCell(sourceId, rawVotes) ?? 0);

      if (role === 'junk') continue;
      if (role === 'unknown_candidate') {
        if (votes !== 0) {
          throw new ResultsFormatError(
            sourceId,
            'votes are counted for an unnamed Unknown Candidate',
          );
        }
        continue;
      }
      if (role === 'aggregate_writein') {
        acc.writeInTotal += votes;
        continue;
      }

      const rawSeats = readsSeatCount ? countCell(sourceId, row['number_seats']) : null;
      // Intentionally ignore `is_winner`: Civera marks it per precinct (2-3 candidates per contest);
      // winners are determined strictly from summed vote totals.
      acc.add({
        choice: candidateName,
        namedWriteIn: null,
        partyText: csvCell(row, 'candidate_party_name') || null,
        votes,
        place: archive.jurisdiction,
        magnitude: rawSeats !== null && rawSeats > 0 ? rawSeats : null,
      });
    }

    const built = acc.tally(sourceId, archive.jurisdiction);
    if (built.candidates.length > 0 || built.writeInTotal > 0) {
      tallies.push(built);
    }
  }

  return sortTallies(tallies);
}

// --- v1 HTML Search Page Parser ("ran for N seats") ----------------------------------------------

const RAN_FOR_SEATS_RE =
  /\bran\s+for\s+(?<count>\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+seats?\b/iu;

const V1_NUMBER_WORDS: Readonly<Record<string, number>> = Object.freeze({
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
});

/** Extracts the contest seat count from ElectionStats v1 text (`"ran for 3 seats"`, `"ran for 1 seat"`, `"ran unopposed"`, `"won unopposed"`, `"ran (69%)"`, `"won (54%)"`, `"Vote for Two"`). */
export function parseCiveraV1SeatCount(text: string): number | null {
  const ranMatch = RAN_FOR_SEATS_RE.exec(text);
  const raw = ranMatch?.groups?.['count']?.toLowerCase();
  if (raw !== undefined) {
    if (/^\d+$/u.test(raw)) {
      const parsed = Number(raw);
      return parsed > 0 ? parsed : null;
    }
    return V1_NUMBER_WORDS[raw] ?? null;
  }
  const voteFor = parseVoteFor(text);
  if (voteFor !== null) return voteFor;
  if (/\b(?:ran|won)\s+(?:unopposed|\(\s*\d{1,3}(?:\.\d+)?%\s*\))/iu.test(text)) return 1;
  return null;
}

const V1_WRITE_IN_MARKER = /\(Write-?In\)/iu;
const V1_PRIMARY_STAGE =
  /^(Democratic|Republican|Libertarian|Green(?:-Rainbow)?|Constitution|Nonpartisan)\s+Primary$/iu;
const V1_BALLOT_QUESTION_RE =
  /\b(?:ballot\s+question|referendum|proposition|constitutional\s+amendment|millage|bond\s+proposal)\b/iu;

function parseV1Votes(sourceId: string, raw: string): number | null {
  const stripped = cleanCell(raw).replace(/,(?=\d{3}(?:\D|$))/gu, '');
  if (stripped === '' || stripped === '-' || stripped === '*') return null;
  if (!/^\d{1,12}$/u.test(stripped)) {
    throw new ResultsFormatError(sourceId, `invalid vote count "${raw}" in v1 HTML`);
  }
  return Number(stripped);
}

function readV1OfficeCell(cell: ReturnType<ReturnType<typeof load>>): string {
  const modifier = cleanCell(cell.find('.office-modifier').first().text()).replace(/\s+/gu, ' ');
  if (modifier === '') {
    return cleanCell(cell.text()).replace(/\s+/gu, ' ');
  }
  const cloned = cell.clone();
  cloned.find('.office-modifier').remove();
  const base = cleanCell(cloned.text()).replace(/\s+/gu, ' ');
  return base === '' ? modifier : `${base} ${modifier}`;
}

/**
 * Parses an ElectionStats v1 HTML contest search page (`/eng/contests/search/...`) into CitizenRun
 * `ContestTally` records. Extracts `"ran for N seats"` magnitudes, strips junk count rows
 * (`Registered Voters`, `Total Votes Cast`, `Total Ballots Cast`, `Blanks`, `Under Votes`,
 * `Over Votes`), preserves named write-ins, and sums aggregate write-in rows into `writeInTotal`.
 */
export function parseCiveraV1Html(
  archive: Pick<CiveraArchiveConfig, 'tenant' | 'jurisdiction' | 'host'>,
  html: string,
  options?: CiveraParseOptions,
): readonly ContestTally[] {
  const sourceId = `civera-${archive.tenant}`;
  assertPublicCiveraHost(archive.host, sourceId);

  const $ = load(html);
  const table = $('table#search_results_table');
  const contestRows =
    table.length > 0
      ? table
          .find(
            '> tbody > tr.election_item, > tbody > tr.contest_item, > tbody > tr[id^="contest-id-"]',
          )
          .toArray()
      : $('.election_item, .contest_item, tr[id^="contest-id-"]').toArray();

  if (contestRows.length === 0) {
    throw new ResultsFormatError(sourceId, 'the v1 search page contains no contest items');
  }

  const tallies: ContestTally[] = [];

  for (const itemEl of contestRows) {
    const item = $(itemEl);
    const isTableRow = itemEl.tagName.toLowerCase() === 'tr';

    let rowYearStr = '';
    let rowDateIso: string | null = null;
    let office = '';
    let districtRaw = '';
    let stage = '';
    let rowContextText = '';
    let summaryText = '';
    let candRows: ReturnType<typeof $> = $('');

    if (isTableRow) {
      const thYear =
        item.children('th.year').first().length > 0
          ? item.children('th.year').first()
          : item.children('th').first();
      const cells = item.children('td');
      rowContextText = cleanCell(item.text()).replace(/\s+/gu, ' ');
      summaryText = cleanCell(item.find('summary').first().text()).replace(/\s+/gu, ' ');

      if (thYear.length > 0) {
        const dataSort = cleanCell(thYear.attr('data-sort'));
        const sortDate = /^(\d{4})(\d{2})(\d{2})/u.exec(dataSort);
        if (sortDate?.[1] !== undefined && sortDate[2] !== undefined && sortDate[3] !== undefined) {
          rowDateIso = `${sortDate[1]}-${sortDate[2]}-${sortDate[3]}`;
        }
        rowYearStr = cleanCell(thYear.text()) || (rowDateIso ?? '');
        stage = cleanCell(
          item.children('td.stage, td.election-type').first().text() || cells.eq(0).text(),
        ).replace(/\s+/gu, ' ');
        const officeCell =
          item.children('td.office').first().length > 0
            ? item.children('td.office').first()
            : cells.eq(1);
        office = readV1OfficeCell(officeCell);
        districtRaw = cleanCell(
          item.children('td.division, td.district').first().text() || cells.eq(2).text(),
        ).replace(/\s+/gu, ' ');
        candRows = item.find('table.candidates > tbody > tr');
        if (candRows.length === 0) {
          candRows = item.find('table.candidates tr');
        }
        if (candRows.length === 0) {
          candRows = item.find('tr[class*="candidate-id-"]');
        }
      } else {
        rowYearStr = cleanCell(cells.eq(0).text());
        office = cleanCell(cells.eq(1).text()).replace(/\s+/gu, ' ');
        districtRaw = cleanCell(cells.eq(2).text()).replace(/\s+/gu, ' ');
        stage = cleanCell(cells.eq(3).text()).replace(/\s+/gu, ' ');
        candRows = cells.eq(4).find('table.candidates > tbody > tr');
        if (candRows.length === 0) {
          candRows = item.find('table.candidates tr');
        }
      }
    } else {
      rowContextText = cleanCell(item.text()).replace(/\s+/gu, ' ');
      summaryText = cleanCell(item.find('summary').first().text()).replace(/\s+/gu, ' ');
      const sortAttr = cleanCell(item.find('[data-sort]').first().attr('data-sort'));
      const sortDate = /^(\d{4})(\d{2})(\d{2})/u.exec(sortAttr);
      if (sortDate?.[1] !== undefined && sortDate[2] !== undefined && sortDate[3] !== undefined) {
        rowDateIso = `${sortDate[1]}-${sortDate[2]}-${sortDate[3]}`;
      }
      rowYearStr = cleanCell(item.find('.year, .election-date, .date').first().text());
      office = cleanCell(item.find('.office, .contest-name, h2, h3').first().text()).replace(
        /\s+/gu,
        ' ',
      );
      districtRaw = cleanCell(item.find('.division, .district').first().text()).replace(
        /\s+/gu,
        ' ',
      );
      stage = cleanCell(item.find('.stage, .election-type').first().text()).replace(/\s+/gu, ' ');
      candRows = item.find('table.candidates tbody tr, table tbody tr');
    }

    if (office === '' || V1_BALLOT_QUESTION_RE.test(office)) continue;

    if (options?.excludePrimaries === true && /\bprimary\b/iu.test(stage)) continue;

    const yearMatch = /\b(20\d{2})\b/u.exec(rowYearStr || rowContextText);
    const year =
      rowDateIso !== null
        ? Number(rowDateIso.slice(0, 4))
        : yearMatch?.[1] !== undefined
          ? Number(yearMatch[1])
          : null;
    if (options?.date !== undefined) {
      if (rowDateIso !== null) {
        if (rowDateIso !== options.date) continue;
      } else {
        const wantYear = Number(options.date.slice(0, 4));
        if (year !== null && year !== wantYear) continue;
      }
    }
    if (options?.yearFrom !== undefined && (year === null || year < options.yearFrom)) continue;
    if (options?.yearTo !== undefined && (year === null || year > options.yearTo)) continue;

    const magnitude = parseCiveraV1SeatCount(summaryText || rowContextText);
    const primaryMatch = V1_PRIMARY_STAGE.exec(stage);
    const districtText =
      districtRaw === '' || /^(?:statewide|countywide|at[- ]large)$/iu.test(districtRaw)
        ? null
        : districtRaw;
    const electionLabel =
      stage !== ''
        ? year !== null
          ? `${String(year)} ${stage}`
          : stage
        : year !== null
          ? String(year)
          : null;

    const acc = new ContestAccumulator(office, {
      districtText,
      partyText: primaryMatch?.[1] ?? null,
      electionLabel,
    });

    candRows.each((_, candEl) => {
      const tr = $(candEl);
      if (
        tr.hasClass('other-candidates') ||
        tr.hasClass('more_info') ||
        tr.hasClass('and-n-more')
      ) {
        return;
      }

      const rawName = cleanCell(
        tr.find('.candidate .name').first().text() ||
          tr.find('.candidate-name').first().text() ||
          tr.children('.candidate').first().text() ||
          tr.children('th, td').not('.number, .votes').first().text(),
      ).replace(/\s+/gu, ' ');

      const voteCellText = cleanCell(
        tr.children('td.number').first().text() ||
          tr.children('td.votes').first().text() ||
          tr.children('td').last().text(),
      );

      if (tr.hasClass('non_candidate')) {
        if (
          tr.hasClass('n_all_other_votes') ||
          classifyCiveraChoice(rawName) === 'aggregate_writein'
        ) {
          const votes = parseV1Votes(sourceId, voteCellText);
          if (votes !== null) {
            acc.writeInTotal += votes;
          }
        }
        return;
      }

      const votes = parseV1Votes(sourceId, voteCellText);
      if (votes === null) return;

      const role = classifyCiveraChoice(rawName);
      if (role === 'junk') return;
      if (role === 'unknown_candidate') {
        if (votes !== 0) {
          throw new ResultsFormatError(
            sourceId,
            'votes are counted for Unknown Candidate in v1 HTML',
          );
        }
        return;
      }
      if (role === 'aggregate_writein') {
        acc.writeInTotal += votes;
        return;
      }

      const partyRaw = cleanCell(
        tr.find('.candidate .party').first().text() || tr.find('.party').first().text(),
      ).replace(/\s+/gu, ' ');
      const isWriteIn = V1_WRITE_IN_MARKER.test(partyRaw) || V1_WRITE_IN_MARKER.test(rawName);
      const cleanName = rawName.replace(V1_WRITE_IN_MARKER, '').trim();
      const cleanParty = partyRaw.replace(V1_WRITE_IN_MARKER, '').trim();
      if (cleanName === '') return;

      acc.add({
        choice: cleanName,
        namedWriteIn: isWriteIn ? cleanName : null,
        partyText: cleanParty === '' ? null : cleanParty,
        votes,
        place: archive.jurisdiction,
        magnitude,
      });
    });

    const built = acc.tally(sourceId, archive.jurisdiction);
    if (built.candidates.length > 0 || built.writeInTotal > 0) {
      tallies.push(built);
    }
  }

  return sortTallies(tallies);
}

// --- StateResultsSource Factory ------------------------------------------------------------------

/**
 * Wraps any verified public county/city ElectionStats archive (v1 or v2) as a `StateResultsSource`.
 * Refuses to construct a source for any staging host (`*.elstats2.civera.com`).
 */
export function createCiveraArchiveSource(
  archive: CiveraArchiveConfig,
  options?: {
    readonly sourceId?: ResultsSourceId | undefined;
    readonly countyScoped?: boolean | undefined;
  },
): StateResultsSource {
  assertPublicCiveraHost(archive.host, archive.tenant);
  const sourceId: ResultsSourceId = options?.sourceId ?? 'civera-archives';
  const historyFrom = archive.historyFrom ?? DEFAULT_HISTORY_FROM;

  if (archive.version === 'v2') {
    const eventsByRun = new WeakMap<RunContext, Promise<readonly CiveraArchiveEvent[] | null>>();
    const source: StateResultsSource = {
      id: sourceId,
      state: archive.state,
      status: 'export',
      resolver: 'inventory',
      severalPerDate: true,
      countyScoped: options?.countyScoped ?? true,
      certifiedLabel: null,
      // Spread archive backfill calls to 1 past date per run so ElectionStats hosts do not 429.
      backfillListedDates: true,
      backfillLimit: 1,
      parserVersion: 2,

      async listDates(ctx: RunContext): Promise<readonly string[] | null> {
        const events = await runEvents(ctx);
        if (events === null) return null;
        return [...new Set(events.map((e) => e.date))].filter((date) => date >= historyFrom).sort();
      },

      async fetchDate(
        ctx: RunContext,
        date: string,
        previous: StoredExport | null,
      ): Promise<StoredExport | null> {
        const events = await runEvents(ctx);
        if (events === null) {
          throw new ResultsFetchError(sourceId, 'search_page_not_found');
        }
        const ids = events.filter((e) => e.date === date).map((e) => e.id);
        if (ids.length === 0) return null;
        return downloadExport(ctx, source, {
          date,
          url: buildCiveraV2DownloadUrl(archive, { eventIds: ids }),
          fileName: `${archive.tenant}-download_search.csv`,
          previous,
        });
      },

      parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
        return Promise.resolve().then(() => parseCiveraV2Csv(archive, decodeText(raw), { date }));
      },
    };

    function runEvents(ctx: RunContext): Promise<readonly CiveraArchiveEvent[] | null> {
      let pending = eventsByRun.get(ctx);
      if (pending === undefined) {
        pending = fetchPage(ctx, source, buildCiveraV2SearchUrl(archive)).then((page) =>
          page === null ? null : parseCiveraV2Events(sourceId, decodeText(page.bytes)),
        );
        eventsByRun.set(ctx, pending);
      }
      return pending;
    }

    return source;
  }

  // v1 HTML search archive source
  const source: StateResultsSource = {
    id: sourceId,
    state: archive.state,
    status: 'export',
    resolver: 'inventory',
    severalPerDate: true,
    countyScoped: true,
    certifiedLabel: null,
    parserVersion: 2,

    listDates(): Promise<readonly string[] | null> {
      return Promise.resolve(null);
    },

    async fetchDate(
      ctx: RunContext,
      date: string,
      previous: StoredExport | null,
    ): Promise<StoredExport | null> {
      const year = Number(date.slice(0, 4));
      if (!Number.isInteger(year) || year < 2000 || year > 2100) return null;
      return downloadExport(ctx, source, {
        date,
        url: buildCiveraV1SearchUrl(archive, { yearFrom: year, yearTo: year }),
        fileName: `${archive.tenant}-${String(year)}.html`,
        previous,
      });
    },

    parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
      return Promise.resolve().then(() => parseCiveraV1Html(archive, decodeText(raw), { date }));
    },
  };

  return source;
}

/** Verified Gloucester County, NJ ElectionStats v2 archive configuration. */
export const GLOUCESTER_NJ_ARCHIVE: CiveraArchiveConfig = (() => {
  const found = CIVERA_PUBLIC_ARCHIVES.find((a) => a.tenant === 'gloucesternj');
  if (found === undefined) {
    throw new Error('gloucesternj missing from CIVERA_PUBLIC_ARCHIVES');
  }
  return found;
})();

/** Gloucester County, NJ ElectionStats CSV results source (county committees and local contests). */
export const njGloucesterCiveraResults: StateResultsSource = createCiveraArchiveSource(
  GLOUCESTER_NJ_ARCHIVE,
  {
    sourceId: 'nj-gloucester-civera',
    countyScoped: true,
  },
);

function archiveForStored(
  archives: readonly CiveraArchiveConfig[],
  stored: Pick<StoredExport, 'url' | 'objectKey'>,
): CiveraArchiveConfig | null {
  try {
    const host = new URL(stored.url).hostname.toLowerCase();
    const byHost = archives.find((a) => a.host.toLowerCase() === host);
    if (byHost !== undefined) return byHost;
  } catch {
    // Fall through to objectKey tenant prefix match.
  }
  const file = stored.objectKey.split('/').at(-1)?.toLowerCase() ?? '';
  return archives.find((a) => file.startsWith(`${a.tenant}-`)) ?? null;
}

/**
 * Multi-county ElectionStats / Civera archive source (`civera-archives`) for a state.
 * Sets `severalPerDate: true` and `countyScoped: true` so every county CSV resolves through the
 * county resolver, enforces a 1-request-per-day per-host cap (Contra Costa and Marin return HTTP
 * 429 on second downloads), and isolates per-host fetch failures so one rate-limited host never
 * blocks the remaining counties.
 */
export function civeraArchivesSource(
  state: StateCode,
  archives: readonly CiveraArchiveConfig[] = state === 'CA'
    ? CA_CIVERA_ARCHIVES
    : CIVERA_PUBLIC_ARCHIVES.filter((entry) => entry.state === state),
): StateResultsSource {
  const validated = archives.map((archive) => {
    assertPublicCiveraHost(archive.host, archive.tenant);
    return archive;
  });
  const sourceId: ResultsSourceId = 'civera-archives';
  const eventsByRun = new WeakMap<
    RunContext,
    Map<string, Promise<readonly CiveraArchiveEvent[] | null>>
  >();
  const downloadedHostsByRun = new WeakMap<RunContext, Set<string>>();

  const source: StateResultsSource = {
    id: sourceId,
    state,
    status: 'export',
    resolver: 'inventory',
    severalPerDate: true,
    countyScoped: true,
    certifiedLabel: null,
    parserVersion: 2,

    async listDates(ctx: RunContext): Promise<readonly string[] | null> {
      const dates = new Set<string>();
      for (const archive of validated) {
        if (archive.version !== 'v2') continue;
        const historyFrom = archive.historyFrom ?? DEFAULT_HISTORY_FROM;
        try {
          const events = await runArchiveEvents(ctx, archive);
          if (events === null) continue;
          for (const event of events) {
            if (event.date >= historyFrom) dates.add(event.date);
          }
        } catch (error) {
          if (error instanceof ResultsFetchError || error instanceof ResultsFormatError) continue;
          throw error;
        }
      }
      return dates.size === 0 ? null : [...dates].sort();
    },

    async fetchDate(
      ctx: RunContext,
      date: string,
      previous: StoredExport | null,
    ): Promise<StoredExport | null> {
      const existing = await listStoredExports(ctx, source);
      let seenHosts = downloadedHostsByRun.get(ctx);
      if (seenHosts === undefined) {
        seenHosts = new Set<string>();
        downloadedHostsByRun.set(ctx, seenHosts);
      }
      let first: StoredExport | null = null;
      let lastError: ResultsFetchError | ResultsFormatError | null = null;
      let attempted = 0;
      let succeeded = 0;

      for (const archive of validated) {
        if (archive.version !== 'v2') continue;
        const hostKey = archive.host.toLowerCase();
        // Enforce 1 download request per day per host (Contra Costa and Marin answer 429 on a 2nd download).
        if (seenHosts.has(hostKey)) continue;
        const hostStored = existing.filter((item) => archiveForStored([archive], item) !== null);
        const alreadyFetchedToday = hostStored.some(
          (item) => verifiedAtOf(item).slice(0, 10) >= ctx.today,
        );
        if (alreadyFetchedToday) continue;

        const prevForHost =
          hostStored
            .filter((item) => item.date === date)
            .sort((a, b) => (b.fetchedAt > a.fetchedAt ? 1 : -1))[0] ??
          (previous !== null && archiveForStored([archive], previous) !== null ? previous : null);

        try {
          const events = await runArchiveEvents(ctx, archive);
          if (events === null) continue;
          const ids = events.filter((e) => e.date === date).map((e) => e.id);
          if (ids.length === 0) continue;
          attempted += 1;
          seenHosts.add(hostKey);
          const stored = await downloadExport(ctx, source, {
            date,
            url: buildCiveraV2DownloadUrl(archive, { eventIds: ids }),
            fileName: `${archive.tenant}-download_search.csv`,
            previous: prevForHost,
          });
          succeeded += 1;
          first ??= stored;
        } catch (error) {
          if (error instanceof ResultsFetchError || error instanceof ResultsFormatError) {
            lastError = error;
            continue;
          }
          throw error;
        }
      }

      if (attempted > 0 && succeeded === 0 && lastError !== null) {
        throw lastError;
      }
      return first;
    },

    parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
      const [only] = validated;
      if (validated.length === 1 && only !== undefined) {
        return Promise.resolve().then(() =>
          only.version === 'v2'
            ? parseCiveraV2Csv(only, decodeText(raw), { date })
            : parseCiveraV1Html(only, decodeText(raw), { date }),
        );
      }
      return Promise.reject(
        new ResultsFormatError(
          sourceId,
          'parseStored is required for multi-county Civera archives',
        ),
      );
    },

    parseStored(stored: StoredExport, raw: Uint8Array): Promise<readonly ContestTally[]> {
      const archive = archiveForStored(validated, stored);
      if (archive === null) {
        return Promise.reject(
          new ResultsFormatError(
            sourceId,
            'no configured Civera archive matches the stored export',
          ),
        );
      }
      return Promise.resolve().then(() =>
        archive.version === 'v2'
          ? parseCiveraV2Csv(archive, decodeText(raw), { date: stored.date })
          : parseCiveraV1Html(archive, decodeText(raw), { date: stored.date }),
      );
    },
  };

  function runArchiveEvents(
    ctx: RunContext,
    archive: CiveraArchiveConfig,
  ): Promise<readonly CiveraArchiveEvent[] | null> {
    let byTenant = eventsByRun.get(ctx);
    if (byTenant === undefined) {
      byTenant = new Map();
      eventsByRun.set(ctx, byTenant);
    }
    let pending = byTenant.get(archive.tenant);
    if (pending === undefined) {
      pending = fetchPage(ctx, source, buildCiveraV2SearchUrl(archive)).then((page) =>
        page === null
          ? null
          : parseCiveraV2Events(`civera-${archive.tenant}`, decodeText(page.bytes)),
      );
      byTenant.set(archive.tenant, pending);
    }
    return pending;
  }

  return source;
}
