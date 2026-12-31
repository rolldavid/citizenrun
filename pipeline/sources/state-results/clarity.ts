// Clarity election-night reporting exports (PIPE-results-state): Colorado's statewide sites
// (`co-sos-results`) and county sites (`clarity-enr`) listed in data/clarity-elections.yaml. A site's
// published version comes from `<site>current_ver.txt`, then `<site><version>/reports/detailxml.zip`;
// nothing else on the host is read, and elections come only from the YAML, never from the host's
// own indexes. The same file lists Enhanced Voting election sites (`enhanced-voting`), each read
// from its election's `/data` answer, whose official flag is the certified status it states.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse as parseCsv } from 'csv-parse/sync';
import { IsoDateSchema, STATE_CODES, SafeUrlSchema, StateCodeSchema } from '@citizenrun/shared';
import type { StateCode } from '@citizenrun/shared';
import { z } from 'zod';
import { dataDir } from '../../lib/paths.ts';
import type { RunContext } from '../../lib/runner.ts';
import { parseXml } from '../../lib/xml.ts';
import { parseYamlWith } from '../../lib/yaml.ts';
import {
  SOURCE_ID as ENHANCED_VOTING_ID,
  dataApiUrl,
  enhancedVotingSite,
  parseEnhancedVotingClient,
  parseEnhancedVotingData,
} from '../enhanced-voting.ts';
import type { EnhancedVotingSite } from '../enhanced-voting.ts';
import { downloadExport } from './store.ts';
import {
  ContestAccumulator,
  cleanCell,
  countCell,
  decodeText,
  fetchPage,
  parseSeatCountFromTitle,
  parseVoteForInstruction,
  sortTallies,
  withZip,
} from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';
import { expandJointGovernorTallies, isJointGovernorTicketContest } from './ticket-split.ts';

function normalizeJointTicketChoice(raw: string): string {
  const lines = raw
    .replace(/&#(?:10|13|x0?[ad]);|<br\s*\/?>/giu, '\n')
    .split(/\r?\n+/u)
    .map((line) => line.trim())
    .filter((line) => line !== '');
  if (lines.length <= 1) return lines[0] ?? '';
  const joined = lines.join(' ');
  return /(?:\/|&|\s+\band\b\s+)/iu.test(joined) ? joined : lines.join(' / ');
}

export const SOURCE_IDS = ['clarity-enr'] as const;

export const CLARITY_HOST = 'results.enr.clarityelections.com';
/** Official county and state hosts serving Clarity ENR under their own domains. */
export const CLARITY_CUSTOM_HOSTS: ReadonlySet<string> = new Set([
  'www.dupageresults.gov',
  'dupageresults.gov',
  'www.enr-scvotes.org',
  'enr-scvotes.org',
  'electionresults.iowa.gov',
]);
export const CLARITY_ELECTIONS_FILE = 'clarity-elections.yaml';

/** True when `host` is Clarity's own host or a valid county/state custom Clarity host. */
export function isClarityHost(host: string): boolean {
  const lower = host.toLowerCase();
  return (
    lower === CLARITY_HOST ||
    lower.endsWith('.clarityelections.com') ||
    CLARITY_CUSTOM_HOSTS.has(lower) ||
    lower.endsWith('.gov') ||
    lower.endsWith('.us')
  );
}
/**
 * Clarity election sites whose `reports/detailxml.zip` publishes zero-vote placeholder tallies
 * while `json/en/summary.json` holds the full final vote counts (for example Essex County NJ 2023).
 */
export const CLARITY_SUMMARY_JSON_PREFERRED_SITES: ReadonlySet<string> = new Set([
  'https://results.enr.clarityelections.com/NJ/Essex/119027/',
]);

/** The one file of the detail archive the parser reads. */
export const DETAIL_XML = 'detail.xml';

export type ClarityScope = 'statewide' | 'county';
type ClaritySourceId = 'co-sos-results' | 'ia-clarity-results' | 'clarity-enr';

/**
 * The text marking the certified canvass, as data/sources.yaml records it (`certified_label`);
 * null: none recorded for the source.
 */
export const CLARITY_CERTIFIED_LABELS: Readonly<Record<ClaritySourceId, string | null>> = {
  'co-sos-results': null,
  'ia-clarity-results': null,
  'clarity-enr': null,
};

export const ClarityElectionSchema = z.strictObject({
  state: StateCodeSchema,
  county_fips: z
    .string()
    .regex(/^\d{5}$/)
    .nullable(), // null: a statewide site
  election_date: IsoDateSchema,
  /** The election as the page it was found on names it; null when it names none, absent on older entries. */
  kind: z.string().min(1).max(160).nullable().optional(),
  /**
   * True when the site's `detail.xml` strips jurisdiction names into duplicate generic headings
   * while `json/en/summary.json` carries full unit-qualified titles (e.g. DuPage County April 2023).
   */
  prefer_summary: z.boolean().optional(),
  site_url: SafeUrlSchema,
  found_on: SafeUrlSchema,
  found_on_read: IsoDateSchema,
});
export type ClarityElection = z.infer<typeof ClarityElectionSchema>;

/**
 * Verified Clarity multi-jurisdiction path aliases where a county's official Clarity URL uses a
 * combined-authority prefix rather than the two-letter state code (Winnebago-Rockford Combined).
 */
const CLARITY_PATH_ALIAS_STATE: Readonly<Record<string, StateCode>> = {
  'WRC/Winnebago': 'IL',
};

/** `/<ST>/<election id>/` for a statewide site, `/<ST>/<County>/<election id>/` (or `/WRC/Winnebago/<id>/`) for a county site. */
const SITE_PATH = /^\/([A-Z]{2,3})\/(?:([A-Za-z][A-Za-z0-9_.'%-]{0,60})\/)?(\d{1,9})\/$/u;

function clarityPathState(
  prefix: string | undefined,
  county: string | undefined,
): StateCode | null {
  if (prefix === undefined) return null;
  if (prefix.length === 2) {
    return stateOfCode(prefix);
  }
  if (county === undefined) return null;
  return CLARITY_PATH_ALIAS_STATE[`${prefix}/${county}`] ?? null;
}

function sitePath(siteUrl: string): RegExpExecArray | null {
  let url: URL;
  try {
    url = new URL(siteUrl);
  } catch {
    return null;
  }
  if (
    (url.protocol !== 'https:' && url.protocol !== 'http:') ||
    !isClarityHost(url.hostname) ||
    url.search !== '' ||
    url.hash !== ''
  ) {
    return null;
  }
  const match = SITE_PATH.exec(url.pathname);
  if (match === null) return null;
  return clarityPathState(match[1], match[2]) === null ? null : match;
}

/** True when the entry's site is a Clarity site (on Clarity's host or a valid county/state Clarity host). */
export function isClaritySite(siteUrl: string): boolean {
  return sitePath(siteUrl) !== null;
}

/**
 * Extracts the county name from a Clarity county site or stored export URL
 * (`/<ST>/<County>/<election id>/...`), converting underscores to spaces; null for statewide URLs.
 */
export function clarityCountyFromUrl(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (!isClarityHost(parsed.hostname)) return null;
  const match = /^\/([A-Z]{2,3})\/([A-Za-z][A-Za-z0-9_.'%-]{0,60})\/\d{1,9}(?:\/|$)/u.exec(
    parsed.pathname,
  );
  if (match === null || clarityPathState(match[1], match[2]) === null) return null;
  let segment = match[2] ?? '';
  try {
    segment = decodeURIComponent(segment);
  } catch {
    return null;
  }
  const county = segment.replaceAll('_', ' ').trim();
  return county === '' ? null : county;
}

/** One election site whichever host serves it: an Enhanced Voting election by its client and election. */
function siteKey(siteUrl: string): string {
  const site = enhancedVotingSite(siteUrl);
  return site === null ? siteUrl : `enhanced_voting:${site.key}`;
}

const COUNTY_CODE_RULE = 'a county site has a county code and a statewide site none';

/** The problem with an entry's site, or null: a Clarity site of the state, or an Enhanced Voting one. */
function siteProblem(entry: ClarityElection): { field: string; message: string } | null {
  if (isClaritySite(entry.site_url)) {
    const path = sitePath(entry.site_url);
    if (path === null || clarityPathState(path[1], path[2]) !== entry.state) {
      return { field: 'site_url', message: 'not a Clarity election site of the state' };
    }
    return (path[2] === undefined) !== (entry.county_fips === null)
      ? { field: 'county_fips', message: COUNTY_CODE_RULE }
      : null;
  }
  const site = enhancedVotingSite(entry.site_url);
  if (site === null || site.siteUrl !== entry.site_url || site.state !== entry.state) {
    return {
      field: 'site_url',
      message: 'not a Clarity or Enhanced Voting election site of the state',
    };
  }
  return (site.place === null) !== (entry.county_fips === null)
    ? { field: 'county_fips', message: COUNTY_CODE_RULE }
    : null;
}

export const ClarityElectionsSchema = z
  .array(ClarityElectionSchema)
  .max(20_000)
  .superRefine((list, ctx) => {
    const seen = new Set<string>();
    list.forEach((entry, index) => {
      const problem = siteProblem(entry);
      if (problem !== null) {
        ctx.addIssue({ code: 'custom', path: [index, problem.field], message: problem.message });
        if (problem.field === 'site_url') return;
      }
      const key = siteKey(entry.site_url);
      if (seen.has(key)) {
        ctx.addIssue({ code: 'custom', path: [index, 'site_url'], message: 'listed twice' });
      }
      seen.add(key);
    });
  });

/** data/clarity-elections.yaml, validated. */
export async function loadClarityElections(
  dir: string = dataDir(),
): Promise<readonly ClarityElection[]> {
  return parseYamlWith(
    await readFile(join(dir, CLARITY_ELECTIONS_FILE), 'utf8'),
    `data/${CLARITY_ELECTIONS_FILE}`,
    ClarityElectionsSchema,
  );
}

/** `<site>current_ver.txt`. */
export function currentVersionUrl(siteUrl: string): string {
  return new URL('current_ver.txt', siteUrl).toString();
}

/** `<site><version>/reports/detailxml.zip`. */
export function detailXmlUrl(siteUrl: string, version: string): string {
  return new URL(`${version}/reports/detailxml.zip`, siteUrl).toString();
}

/** `<site><version>/reports/summary.zip`. */
export function summaryZipUrl(siteUrl: string, version: string): string {
  return new URL(`${version}/reports/summary.zip`, siteUrl).toString();
}

/** `<site><version>/json/en/summary.json`, used when a Clarity site publishes no `detailxml.zip`. */
export function summaryJsonUrl(siteUrl: string, version: string): string {
  return new URL(`${version}/json/en/summary.json`, siteUrl).toString();
}

/** `<site><version>/json/en/electionsettings.json`, holding statewide `participatingcounties`. */
export function electionSettingsUrl(siteUrl: string, version: string): string {
  return new URL(`${version}/json/en/electionsettings.json`, siteUrl).toString();
}

export type ClarityParticipatingCounty = {
  /** Human-readable county name (`Black Hawk`, `O'Brien`). */
  readonly county: string;
  /** Raw county path token as listed in `participatingcounties` (`Black_Hawk`, `O'Brien`). */
  readonly rawCounty: string;
  readonly electionId: string;
  readonly version: string;
  readonly updatedAt: string | null;
};

const ParticipatingSettingsSchema = z.object({
  settings: z.object({
    electiondetails: z.object({
      participatingcounties: z.array(z.string()),
    }),
  }),
});

/**
 * Parses `settings.electiondetails.participatingcounties` from a statewide Clarity
 * `electionsettings.json` payload. Each entry has the form
 * `County|electionId|version[|updatedAt[|status]]`.
 */
export function parseParticipatingCounties(
  raw: unknown,
  source: string = SOURCE_FOR_ERRORS,
): readonly ClarityParticipatingCounty[] {
  let parsed: unknown = raw;
  if (raw instanceof Uint8Array) {
    try {
      parsed = JSON.parse(decodeText(raw));
    } catch {
      throw new ResultsFormatError(source, 'the electionsettings payload is not valid JSON');
    }
  }
  const checked = ParticipatingSettingsSchema.safeParse(parsed);
  if (!checked.success) {
    throw new ResultsFormatError(
      source,
      'the electionsettings payload has no participatingcounties list',
    );
  }
  const out: ClarityParticipatingCounty[] = [];
  const seen = new Set<string>();
  for (const line of checked.data.settings.electiondetails.participatingcounties) {
    const parts = line.split('|');
    const rawCounty = (parts[0] ?? '').trim();
    const electionId = (parts[1] ?? '').trim();
    const version = (parts[2] ?? '').trim();
    const updatedRaw = (parts[3] ?? '').trim();
    if (rawCounty === '' || !/^\d{1,9}$/u.test(electionId) || !/^\d{1,12}$/u.test(version)) {
      continue;
    }
    const county = rawCounty.replaceAll('%27', "'").replaceAll('_', ' ').trim();
    if (county === '') continue;
    const dedupeKey = `${county.toLowerCase()}|${electionId}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    out.push({
      county,
      rawCounty,
      electionId,
      version,
      updatedAt: updatedRaw === '' ? null : updatedRaw,
    });
  }
  out.sort((a, b) => a.county.localeCompare(b.county) || a.electionId.localeCompare(b.electionId));
  return out;
}

function encodeClarityCountyPath(rawCounty: string): string {
  // RFC 3986 percent-encoding including apostrophe (`O'Brien` -> `O%27Brien`) so county URLs are
  // accepted by both strict URL validators and Clarity hosts.
  return encodeURIComponent(rawCounty).replaceAll("'", '%27');
}

/** `<origin>/<ST>/<County>/<countyId>/` for a participating county child site. */
export function participatingCountySiteUrl(
  siteUrl: string,
  county: Pick<ClarityParticipatingCounty, 'rawCounty' | 'electionId'>,
): string {
  const parsed = new URL(siteUrl);
  const path = sitePath(siteUrl);
  if (path === null || path[1] === undefined) {
    throw new ResultsFormatError(SOURCE_FOR_ERRORS, 'siteUrl is not a Clarity election site');
  }
  const state = path[1];
  const segment = encodeClarityCountyPath(county.rawCounty);
  return `${parsed.origin}/${state}/${segment}/${county.electionId}/`;
}

function participatingCountyBaseUrl(
  siteUrl: string,
  county: Pick<ClarityParticipatingCounty, 'rawCounty' | 'electionId' | 'version'>,
): string {
  return `${participatingCountySiteUrl(siteUrl, county)}${county.version}/`;
}

/** `<origin>/<ST>/<County>/<countyId>/<countyVersion>/json/en/summary.json` for a participating county. */
export function participatingCountySummaryJsonUrl(
  siteUrl: string,
  county: Pick<ClarityParticipatingCounty, 'rawCounty' | 'electionId' | 'version'>,
): string {
  return `${participatingCountyBaseUrl(siteUrl, county)}json/en/summary.json`;
}

/** `<origin>/<ST>/<County>/<countyId>/<countyVersion>/reports/detailxml.zip` for a participating county. */
export function participatingCountyDetailXmlUrl(
  siteUrl: string,
  county: Pick<ClarityParticipatingCounty, 'rawCounty' | 'electionId' | 'version'>,
): string {
  return `${participatingCountyBaseUrl(siteUrl, county)}reports/detailxml.zip`;
}

/**
 * The settings file beside a Clarity export (statewide `detailxml.zip` or county-child
 * `json/en/summary.json`), preserving that export's own version number; null for another URL.
 */
export function claritySettingsUrl(exportUrl: string): string | null {
  if (/\/reports\/detailxml\.zip$/u.test(exportUrl)) {
    return exportUrl.replace(/\/reports\/detailxml\.zip$/u, '/json/en/electionsettings.json');
  }
  if (/\/json\/(?:en\/summary|sum)\.json$/u.test(exportUrl)) {
    return exportUrl.replace(
      /\/json\/(?:en\/summary|sum)\.json$/u,
      '/json/en/electionsettings.json',
    );
  }
  return null;
}

/** `https://results.enr.clarityelections.com/<ST>/elections.json`. */
export function clarityElectionsJsonUrl(state: StateCode): string {
  return `https://${CLARITY_HOST}/${state}/elections.json`;
}

function parseClarityDate(raw: string): string | null {
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/u.test(trimmed)) return trimmed;
  const slash = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/u.exec(trimmed);
  if (slash !== null) {
    const month = (slash[1] ?? '').padStart(2, '0');
    const day = (slash[2] ?? '').padStart(2, '0');
    const year = slash[3] ?? '';
    return `${year}-${month}-${day}`;
  }
  return null;
}

/**
 * Parses a statewide Clarity `elections.json` listing into `ClarityElection` entries.
 * Returns an empty list when the file is empty (some states publish an empty array).
 */
export function parseClarityElectionsJson(
  raw: Uint8Array,
  state: StateCode,
  foundOn: string = clarityElectionsJsonUrl(state),
  readOn: string = '2026-12-01',
  fromYear: number = 2018,
): readonly ClarityElection[] {
  const text = decodeText(raw).trim();
  if (text === '') return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  const items: unknown[] = Array.isArray(parsed)
    ? parsed
    : typeof parsed === 'object' &&
        parsed !== null &&
        Array.isArray((parsed as Record<string, unknown>)['elections'])
      ? ((parsed as Record<string, unknown>)['elections'] as unknown[])
      : [];
  const origin = new URL(foundOn).origin;
  const out: ClarityElection[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    if (typeof item !== 'object' || item === null) continue;
    const rec = item as Record<string, unknown>;
    const rawId = rec['id'] ?? rec['electionid'] ?? rec['electionId'] ?? rec['EID'] ?? rec['eid'];
    const id = typeof rawId === 'number' || typeof rawId === 'string' ? String(rawId).trim() : '';
    if (!/^\d{1,9}$/u.test(id)) continue;
    const rawDate =
      rec['date'] ??
      rec['electiondate'] ??
      rec['electionDate'] ??
      rec['ElectionDate'] ??
      rec['ED'] ??
      rec['ed'];
    const isoDate = typeof rawDate === 'string' ? parseClarityDate(rawDate) : null;
    if (isoDate === null || Number(isoDate.slice(0, 4)) < fromYear) continue;
    const rawName =
      rec['name'] ??
      rec['electionname'] ??
      rec['electionName'] ??
      rec['ElectionName'] ??
      rec['EN'] ??
      rec['en'];
    const kind =
      typeof rawName === 'string' && rawName.trim() !== '' ? rawName.trim().slice(0, 160) : null;
    const siteUrl = `${origin}/${state}/${id}/`;
    if (seen.has(siteUrl)) continue;
    seen.add(siteUrl);
    out.push({
      state,
      county_fips: null,
      election_date: isoDate,
      kind,
      site_url: siteUrl,
      found_on: foundOn,
      found_on_read: readOn,
    });
  }
  return out;
}

/** Deterministic stored filename for one county child's `summary.json`. */
export function countyChildFileName(
  county: Pick<ClarityParticipatingCounty, 'rawCounty' | 'electionId'>,
): string {
  const slug = county.rawCounty
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '');
  return `county-${slug || 'unit'}-${county.electionId}-summary.json`;
}

/**
 * Fetches every participating county child's `summary.json` beneath a statewide Clarity site.
 * Reads the state's `electionsettings.json` for `participatingcounties`, resolves each county
 * child's own version via the child's `current_ver.txt` (falling back to the child version in
 * `participatingcounties`, never the state's version), and downloads each child's `summary.json`.
 */
export async function fetchParticipatingCountyExports(
  ctx: RunContext,
  source: Pick<StateResultsSource, 'id' | 'state'>,
  input: {
    readonly date: string;
    readonly siteUrl: string;
    readonly stateVersion: string;
    readonly previous: StoredExport | null;
  },
): Promise<readonly StoredExport[]> {
  const settingsPage = await fetchPage(
    ctx,
    source,
    electionSettingsUrl(input.siteUrl, input.stateVersion),
  );
  if (settingsPage === null) return [];
  let counties: readonly ClarityParticipatingCounty[];
  try {
    counties = parseParticipatingCounties(settingsPage.bytes, source.id);
  } catch (error) {
    if (error instanceof ResultsFormatError) return [];
    throw error;
  }
  const stored: StoredExport[] = [];
  for (const county of counties) {
    const childSite = participatingCountySiteUrl(input.siteUrl, county);
    let childVersion = county.version;
    const verPage = await fetchPage(ctx, source, currentVersionUrl(childSite));
    if (verPage !== null) {
      try {
        childVersion = parseCurrentVersion(source.id, decodeText(verPage.bytes));
      } catch (error) {
        if (!(error instanceof ResultsFormatError)) throw error;
      }
    }
    const url = participatingCountySummaryJsonUrl(input.siteUrl, {
      rawCounty: county.rawCounty,
      electionId: county.electionId,
      version: childVersion,
    });
    const downloaded = await downloadExport(ctx, source, {
      date: input.date,
      url,
      fileName: countyChildFileName(county),
      previous: input.previous !== null && input.previous.url === url ? input.previous : null,
    });
    if (downloaded !== null) {
      stored.push(downloaded);
    }
  }
  return stored;
}

function normalizedClarityHeading(contestName: string): string {
  return contestName
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(CONTEST_PARTY, '')
    .replace(/\s+/gu, ' ')
    .trim()
    .toLowerCase();
}

function normalizedClarityCandidateKey(name: string): string {
  return name.replace(/\s+/gu, ' ').trim().toLowerCase();
}

function sumClarityCountySlices(slices: readonly ContestTally[]): ContestTally {
  const [first] = slices;
  if (first === undefined) {
    throw new Error('sumClarityCountySlices requires at least one tally');
  }
  const byCandidate = new Map<
    string,
    {
      readonly name: string;
      partyText: string | null;
      votes: number;
      writeIn: boolean;
    }
  >();
  let writeInTotal = 0;
  let magnitude: number | null = null;
  for (const slice of slices) {
    writeInTotal += slice.writeInTotal;
    if (slice.magnitude !== null && slice.magnitude > 0) {
      magnitude = magnitude === null ? slice.magnitude : Math.max(magnitude, slice.magnitude);
    }
    for (const candidate of slice.candidates) {
      const key = normalizedClarityCandidateKey(candidate.name);
      const existing = byCandidate.get(key);
      if (existing === undefined) {
        byCandidate.set(key, {
          name: candidate.name,
          partyText: candidate.partyText,
          votes: candidate.votes,
          writeIn: candidate.writeIn,
        });
      } else {
        existing.votes += candidate.votes;
        existing.partyText ??= candidate.partyText;
        existing.writeIn = existing.writeIn && candidate.writeIn;
      }
    }
  }
  const candidates = [...byCandidate.values()].sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  );
  return {
    contestName: first.contestName,
    districtText: first.districtText,
    jurisdictionText: null,
    partyText: first.partyText,
    electionLabel: first.electionLabel,
    magnitude,
    candidates,
    writeInTotal,
  };
}

/**
 * Deduplicates county-child exports against the statewide export of the same date: any contest
 * already reported statewide (or excluded by `excludeCountyContest`, such as multi-county
 * legislative districts that look local on county pages) is omitted from county child slices so
 * statewide contests are never duplicated or split across counties.
 *
 * When `mergeMultiCountyChildren` is true, any remaining contest reported by two or more distinct
 * counties (matched by `multiCountyContestKey`, defaulting to the normalized contest heading) has
 * its candidate votes and write-in totals summed across all participating counties BEFORE winner
 * ranking, emitting a single combined tally (`jurisdictionText: null`) and removing partial slices.
 */
export function dedupeClarityCountyChildren(
  exports: readonly {
    readonly stored: StoredExport;
    readonly tallies: readonly ContestTally[];
    readonly certifiedStated: boolean;
  }[],
  options?: {
    readonly excludeCountyContest?: (tally: ContestTally) => boolean;
    readonly mergeMultiCountyChildren?: boolean;
    readonly multiCountyContestKey?: (tally: ContestTally) => string | null;
  },
): readonly {
  readonly stored: StoredExport;
  readonly tallies: readonly ContestTally[];
  readonly certifiedStated: boolean;
}[] {
  const statewideHeadings = new Set<string>();
  for (const item of exports) {
    if (clarityCountyFromUrl(item.stored.url) !== null) continue;
    for (const tally of item.tallies) {
      statewideHeadings.add(normalizedClarityHeading(tally.contestName));
    }
  }
  const filtered = exports.map((item) => {
    if (clarityCountyFromUrl(item.stored.url) === null) return item;
    const kept = item.tallies.filter((tally) => {
      if (statewideHeadings.has(normalizedClarityHeading(tally.contestName))) return false;
      if (options?.excludeCountyContest?.(tally) === true) return false;
      return true;
    });
    return { ...item, tallies: kept };
  });

  if (options?.mergeMultiCountyChildren !== true) {
    return filtered;
  }

  type GroupBucket = {
    readonly firstIndex: number;
    readonly counties: Set<string>;
    readonly slices: ContestTally[];
  };
  const groups = new Map<string, GroupBucket>();
  filtered.forEach((item, index) => {
    const countyFromUrl = clarityCountyFromUrl(item.stored.url);
    if (countyFromUrl === null) return;
    for (const tally of item.tallies) {
      const key =
        options.multiCountyContestKey?.(tally) ?? normalizedClarityHeading(tally.contestName);
      if (key === '') continue;
      const county = (tally.jurisdictionText ?? countyFromUrl).trim().toLowerCase();
      let bucket = groups.get(key);
      if (bucket === undefined) {
        bucket = { firstIndex: index, counties: new Set(), slices: [] };
        groups.set(key, bucket);
      }
      bucket.counties.add(county);
      bucket.slices.push(tally);
    }
  });

  const mergedByFirstIndex = new Map<number, ContestTally[]>();
  const mergedKeys = new Set<string>();
  for (const [key, bucket] of groups) {
    if (bucket.counties.size < 2) continue;
    mergedKeys.add(key);
    const list = mergedByFirstIndex.get(bucket.firstIndex) ?? [];
    list.push(sumClarityCountySlices(bucket.slices));
    mergedByFirstIndex.set(bucket.firstIndex, list);
  }
  if (mergedKeys.size === 0) {
    return filtered;
  }

  return filtered.map((item, index) => {
    if (clarityCountyFromUrl(item.stored.url) === null) return item;
    const remaining = item.tallies.filter((tally) => {
      const key =
        options.multiCountyContestKey?.(tally) ?? normalizedClarityHeading(tally.contestName);
      return !mergedKeys.has(key);
    });
    const mergedHere = mergedByFirstIndex.get(index);
    if (mergedHere === undefined || mergedHere.length === 0) {
      return { ...item, tallies: remaining };
    }
    return { ...item, tallies: sortTallies([...remaining, ...mergedHere]) };
  });
}

/** The site's published version, as `current_ver.txt` holds it. */
export function parseCurrentVersion(source: string, text: string): string {
  const version = text.trim();
  if (!/^\d{1,12}$/u.test(version)) {
    throw new ResultsFormatError(source, 'current_ver.txt holds no version number');
  }
  return version;
}

// --- detail.xml ---------------------------------------------------------------------------------

type XmlNode = Record<string, unknown>;

function nodes(value: unknown): XmlNode[] {
  if (value === undefined || value === null) return [];
  const list = Array.isArray(value) ? (value as unknown[]) : [value];
  return list.filter((item): item is XmlNode => typeof item === 'object' && item !== null);
}

function attr(node: XmlNode, name: string): string | undefined {
  const value = node[`@_${name}`];
  return typeof value === 'string' ? value : undefined;
}

function textOf(value: unknown): string | null {
  const text = typeof value === 'string' ? value.trim() : '';
  return text === '' ? null : text;
}

/**
 * A primary contest's party, as its text ends: `... - Democratic Party`, `... - Democratic`,
 * a county site's party code (`County Commissioner 5th District - DEM`, `Sheriff - Rep`),
 * or a parenthesized party marker (`State Representative District 34 (DEM)`, `Mayor (D)`).
 */
const CONTEST_PARTY =
  /(?:\s[-\u2013\u2014]\s([^-]*\S\s+Party|Democratic|Republican|Libertarian|Green|DEM|Dem|REP|Rep|LIB|Lib|GRN|Grn)|\s\((Democratic|Republican|Libertarian|Green|DEM|Dem|REP|Rep|LIB|Lib|GRN|Grn|D|R|L|G)\))$/u;
/** A party code a choice of a primary carries, in the forms CONTEST_PARTY reads. */
const CHOICE_PARTY =
  /^(?:[^-]*\S\s+Party|Democratic|Republican|Libertarian|Green|DEM|Dem|REP|Rep|LIB|Lib|GRN|Grn)$/u;
/** Leading party prefix used by county primary exports (`DEM Tax Collector ...`, `DEM - Mayor ...`, `Democratic Supervisor ...`). */
const LEADING_CONTEST_PARTY =
  /^(?:\((DEM|Dem|REP|Rep|LIB|Lib|GRN|Grn|D|R|L|G)\)|(?:(Democratic|Republican|Libertarian|Green|DEM|Dem|REP|Rep|LIB|Lib|GRN|Grn)(?:\s+Party)?))(?:\s*[-\u2013\u2014:]\s*|\s+)/u;
/** An election the export names a primary or a primary runoff (`2022 Primary`, `MAY 2018 PRIMARY RUNOFF`). */
const PRIMARY_ELECTION = /\bprimary\b/iu;
/** A named write-in choice: `Jane Doe (Write-In)`. */
const NAMED_WRITE_IN = /^(.+?)\s*\(Write-In\)$/iu;

/** A choice's party code; a number is an index of the site's colour table, not a party. */
function choiceParty(code: string | undefined): string | null {
  const text = (code ?? '').trim();
  return text === '' || /^\d+$/u.test(text) ? null : text;
}

const SOURCE_FOR_ERRORS = 'clarity';

/** The party codes a primary's own name may give (`2020 Republican Primary`, `2020 DEM Primary`). */
const LABEL_PARTIES: readonly (readonly [string, RegExp])[] = [
  ['DEM', /\b(?:Democratic|DEM)\b/iu],
  ['REP', /\b(?:Republican|REP)\b/iu],
];

/**
 * A primary contest whose text names no party takes the one party code every candidate carries
 * (a joint primary lists each party's contest under the same text: `County Judge` twice, its
 * choices `REP` in one and `DEM` in the other), else the one party the election's name gives (a
 * site of one party's primary). A general election's contest, or one whose party neither names
 * alone, keeps its party unread.
 */
function withChoiceParty(tally: ContestTally): ContestTally {
  const label = tally.electionLabel ?? '';
  if (tally.partyText !== null || !PRIMARY_ELECTION.test(label)) return tally;
  const named = tally.candidates.filter((candidate) => !candidate.writeIn);
  const parties = new Set(named.map((candidate) => candidate.partyText));
  const [only] = parties;
  if (parties.size === 1 && only !== undefined && only !== null && CHOICE_PARTY.test(only)) {
    return { ...tally, partyText: only };
  }
  const labelled = LABEL_PARTIES.filter(([, test]) => test.test(label));
  const [one] = labelled;
  return labelled.length === 1 && one !== undefined ? { ...tally, partyText: one[0] } : tally;
}

export type ClarityParseOptions = {
  /** Called with the count of empty-named contest rows skipped rather than failing the whole file. */
  readonly onSkippedEmpty?: (count: number) => void;
};

/**
 * The tallies of one Clarity `detail.xml`. A candidate's votes are its `Choice`'s `totalVotes` alone,
 * never the sum of its `VoteType` children as well. A statewide file (with `ElectionVoterTurnout`)
 * reads the per-county `County` votes of each choice only to name the county when one county holds
 * every vote of the contest; a county site's file names its `Region` as every contest's county. A
 * primary contest's party is its text's ending, else its candidates' one party code.
 */
/**
 * Strips a leading ALL-CAPS party prefix from a Clarity choice label (for example `NON Jane Sample`
 * in New Jersey nonpartisan school-board races, or `DEM John Sample` when the choice's own `party`
 * attribute is `DEM`). Never strips mixed-case or lowercase words so real first names stay intact.
 */
export function stripLeadingChoiceParty(rawChoice: string, partyAttr: string | null): string {
  const trimmed = rawChoice.trim();
  const match = /^([A-Z]{2,6})\s+(.+)$/u.exec(trimmed);
  if (match === null) return rawChoice;
  const prefix = match[1];
  const rest = match[2];
  if (prefix === undefined || rest === undefined || rest.trim() === '') return rawChoice;
  if (prefix === 'NON') return rest.trim();
  if (partyAttr !== null && prefix === partyAttr.trim().toUpperCase()) return rest.trim();
  return rawChoice;
}

export function parseClarityDetailXml(
  raw: Uint8Array,
  scope?: ClarityScope,
  source: string = SOURCE_FOR_ERRORS,
  options?: ClarityParseOptions,
): readonly ContestTally[] {
  let doc: unknown;
  try {
    doc = parseXml(decodeText(raw));
  } catch {
    throw new ResultsFormatError(source, 'the export is not well-formed XML');
  }
  const [root] = nodes((doc as XmlNode | null)?.['ElectionResult']);
  if (root === undefined) {
    throw new ResultsFormatError(source, 'the export is not a Clarity detail XML');
  }
  const statewide = root['ElectionVoterTurnout'] !== undefined;
  const fileScope: ClarityScope = statewide ? 'statewide' : 'county';
  if (scope !== undefined && scope !== fileScope) {
    throw new ResultsFormatError(source, `a ${fileScope} export where a ${scope} one was listed`);
  }
  const region = textOf(root['Region']);
  if (!statewide && region === null) {
    throw new ResultsFormatError(source, 'a county export names no region');
  }
  const electionLabel = textOf(root['ElectionName']);
  const tallies: ContestTally[] = [];
  let skippedEmpty = 0;
  for (const contest of nodes(root['Contest'])) {
    const contestName = (attr(contest, 'text') ?? '').trim().replace(/\s+/gu, ' ');
    if (contestName === '') {
      skippedEmpty += 1;
      continue;
    }
    const rawVoteFor = countCell(source, attr(contest, 'voteFor'));
    const voteFor =
      rawVoteFor !== null && rawVoteFor > 0 ? rawVoteFor : parseSeatCountFromTitle(contestName);
    const partyMatch = CONTEST_PARTY.exec(contestName);
    const trailingParty = partyMatch?.[1] ?? partyMatch?.[2] ?? null;
    const leadingMatch =
      trailingParty === null && electionLabel !== null && PRIMARY_ELECTION.test(electionLabel)
        ? LEADING_CONTEST_PARTY.exec(contestName)
        : null;
    const leadingParty = leadingMatch?.[1] ?? leadingMatch?.[2] ?? null;
    const accumulator = new ContestAccumulator(contestName, {
      districtText: null,
      partyText: trailingParty ?? leadingParty,
      electionLabel,
    });
    const isJointGov = isJointGovernorTicketContest(contestName);
    const countyVotes = new Map<string, number>();
    for (const choice of nodes(contest['Choice'])) {
      const rawPartyAttr = attr(choice, 'party') ?? null;
      const rawText = attr(choice, 'text') ?? '';
      const normalizedText = isJointGov ? normalizeJointTicketChoice(rawText) : rawText;
      const text = stripLeadingChoiceParty(normalizedText, rawPartyAttr);
      const votes = countCell(source, attr(choice, 'totalVotes'));
      if (votes === null) {
        throw new ResultsFormatError(source, 'a choice has no total');
      }
      const named = NAMED_WRITE_IN.exec(text.trim());
      accumulator.add({
        choice: text,
        namedWriteIn: named === null ? null : (named[1] ?? null),
        partyText: choiceParty(rawPartyAttr ?? undefined),
        votes,
        place: null,
        magnitude: voteFor,
      });
      if (!statewide) continue;
      for (const voteType of nodes(choice['VoteType'])) {
        for (const county of nodes(voteType['County'])) {
          const name = (attr(county, 'name') ?? '').trim();
          const countyCount = countCell(source, attr(county, 'votes')) ?? 0;
          if (name !== '') countyVotes.set(name, (countyVotes.get(name) ?? 0) + countyCount);
        }
      }
    }
    let jurisdiction: string | null = region;
    if (statewide) {
      const holding = [...countyVotes].filter(([, votes]) => votes > 0).map(([name]) => name);
      const [only] = holding;
      jurisdiction = holding.length === 1 && only !== undefined ? only : null;
    }
    tallies.push(withChoiceParty(accumulator.tally(source, jurisdiction)));
  }
  if (skippedEmpty > 0) {
    options?.onSkippedEmpty?.(skippedEmpty);
  }
  return sortTallies(expandJointGovernorTallies(tallies).tallies);
}

const ClaritySummaryContestSchema = z.object({
  C: z.string().nullable().optional(),
  VF: z.union([z.number(), z.string()]).nullable().optional(),
  CH: z.array(z.string()),
  P: z.array(z.string().nullable().optional()).optional(),
  V: z.array(z.union([z.number(), z.string()])),
});

const ClaritySummaryPayloadSchema = z.union([
  z.array(ClaritySummaryContestSchema),
  z.object({ Contests: z.array(ClaritySummaryContestSchema) }),
]);

function parseSummaryVoteFor(
  source: string,
  raw: number | string | null | undefined,
  contestName: string,
): number | null {
  if (raw !== undefined && raw !== null) {
    const cleaned = cleanCell(String(raw));
    if (cleaned !== '') {
      if (/^-?\d{1,12}$/u.test(cleaned)) {
        const n = countCell(source, cleaned);
        if (n !== null && n > 0) return n;
      } else {
        const parsed = parseVoteForInstruction(cleaned);
        if (parsed !== null && parsed > 0) return parsed;
      }
    }
  }
  return parseSeatCountFromTitle(contestName);
}

/**
 * The tallies of one Clarity `json/en/summary.json` (array of contests) or `json/sum.json`
 * (`{ Contests: [...] }`), used when a site publishes no `reports/detailxml.zip`.
 */
export function parseClaritySummaryJson(
  raw: Uint8Array,
  source: string = SOURCE_FOR_ERRORS,
  electionLabel: string | null = null,
  jurisdiction: string | null = null,
  options?: ClarityParseOptions,
): readonly ContestTally[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(decodeText(raw));
  } catch {
    throw new ResultsFormatError(source, 'the export is not valid Clarity summary JSON');
  }
  const checked = ClaritySummaryPayloadSchema.safeParse(parsed);
  if (!checked.success) {
    throw new ResultsFormatError(source, 'the export is not a Clarity summary JSON payload');
  }
  const contests = Array.isArray(checked.data) ? checked.data : checked.data.Contests;
  const tallies: ContestTally[] = [];
  let skippedEmpty = 0;
  for (const contest of contests) {
    const contestName = (contest.C ?? '').trim().replace(/\s+/gu, ' ');
    if (contestName === '') {
      skippedEmpty += 1;
      continue;
    }
    if (contest.CH.length !== contest.V.length) {
      throw new ResultsFormatError(source, 'a contest choice count disagrees with its vote count');
    }
    const voteFor = parseSummaryVoteFor(source, contest.VF, contestName);
    const partyMatch = CONTEST_PARTY.exec(contestName);
    const trailingParty = partyMatch?.[1] ?? partyMatch?.[2] ?? null;
    const leadingMatch =
      trailingParty === null && electionLabel !== null && PRIMARY_ELECTION.test(electionLabel)
        ? LEADING_CONTEST_PARTY.exec(contestName)
        : null;
    const leadingParty = leadingMatch?.[1] ?? leadingMatch?.[2] ?? null;
    const accumulator = new ContestAccumulator(contestName, {
      districtText: null,
      partyText: trailingParty ?? leadingParty,
      electionLabel,
    });
    const isJointGov = isJointGovernorTicketContest(contestName);
    for (let i = 0; i < contest.CH.length; i += 1) {
      const rawPartyAttr = contest.P?.[i] ?? null;
      const rawChoiceText = contest.CH[i] ?? '';
      const normalizedChoiceText = isJointGov
        ? normalizeJointTicketChoice(rawChoiceText)
        : rawChoiceText;
      const choiceText = stripLeadingChoiceParty(normalizedChoiceText, rawPartyAttr);
      const rawVotes = contest.V[i];
      const votes = countCell(source, rawVotes === undefined ? undefined : String(rawVotes));
      if (votes === null) {
        throw new ResultsFormatError(source, 'a choice has no total');
      }
      const named = NAMED_WRITE_IN.exec(choiceText.trim());
      accumulator.add({
        choice: choiceText,
        namedWriteIn: named === null ? null : (named[1] ?? null),
        partyText: choiceParty(rawPartyAttr ?? undefined),
        votes,
        place: null,
        magnitude: voteFor,
      });
    }
    tallies.push(withChoiceParty(accumulator.tally(source, jurisdiction)));
  }
  if (skippedEmpty > 0) {
    options?.onSkippedEmpty?.(skippedEmpty);
  }
  return sortTallies(expandJointGovernorTallies(tallies).tallies);
}

/** True when the export's `detail.xml` carries the source's certified label as written (A4 rule 3); never without a label. */
export function carriesCertifiedLabel(detailXml: Uint8Array, label: string | null): boolean {
  return label !== null && label !== '' && decodeText(detailXml).includes(label);
}

// --- Local contest electorate extraction (registered voters & ballots cast) ---------------------

/**
 * Registered voters and ballots cast for one local contest from a county Clarity file.
 * Clarity sums whole precincts that touch the contest, so counts are upper bounds (`at_most`)
 * unless precincts nest cleanly. Never populated from statewide Clarity files (which sum every
 * county a contest touches and severely overcount districts).
 */
export type ClarityContestElectorate = {
  readonly contestName: string;
  readonly county: string | null;
  readonly registeredVoters: number;
  readonly ballotsCast: number;
  readonly countyRegistered: number;
  readonly precinctCount: number | null;
  readonly isSubCounty: boolean;
  readonly basis: 'at_most';
};

const VOTE_FOR_SUFFIX_RE = /\s*\(Vote\s+For.*?\)\s*$/iu;

function cleanClarityContestName(raw: string): string {
  return raw.replace(VOTE_FOR_SUFFIX_RE, '').replace(/\s+/gu, ' ').trim();
}

/**
 * Extracts registered voters and ballots cast per contest from a county Clarity `detail.xml` by
 * summing `VoterTurnout/Precincts/Precinct` over the distinct whole precincts participating in
 * each contest. Refuses statewide files (`scope === 'statewide'` or `<ElectionVoterTurnout>`
 * present) so statewide county totals are never misattributed to local contests, and omits
 * contests with `0` registered voters (not supplied).
 */
export function parseClarityDetailXmlElectorate(
  raw: Uint8Array,
  scope: ClarityScope = 'county',
  source: string = SOURCE_FOR_ERRORS,
): readonly ClarityContestElectorate[] {
  if (scope === 'statewide') return [];
  let doc: unknown;
  try {
    doc = parseXml(decodeText(raw));
  } catch {
    throw new ResultsFormatError(source, 'the export is not well-formed XML');
  }
  const [root] = nodes((doc as XmlNode | null)?.['ElectionResult']);
  if (root === undefined) {
    throw new ResultsFormatError(source, 'the export is not a Clarity detail XML');
  }
  // Statewide Clarity exports carry <ElectionVoterTurnout> and sum entire counties per contest;
  // never derive local contest electorate counts from a statewide export.
  if (root['ElectionVoterTurnout'] !== undefined) {
    return [];
  }
  const county = textOf(root['Region']);
  const [turnout] = nodes(root['VoterTurnout']);
  if (turnout === undefined) return [];

  const precinctStats = new Map<string, { registered: number; ballots: number }>();
  for (const precinctsContainer of nodes(turnout['Precincts'])) {
    for (const precinct of nodes(precinctsContainer['Precinct'])) {
      const name = (attr(precinct, 'name') ?? '').trim();
      if (name === '') continue;
      const registered = countCell(source, attr(precinct, 'totalVoters')) ?? 0;
      const ballots = countCell(source, attr(precinct, 'ballotsCast')) ?? 0;
      precinctStats.set(name, { registered, ballots });
    }
  }
  const totalFromRoot = countCell(source, attr(turnout, 'totalVoters')) ?? 0;
  const sumAllPrecincts = [...precinctStats.values()].reduce((sum, p) => sum + p.registered, 0);
  const countyRegistered = totalFromRoot > 0 ? totalFromRoot : sumAllPrecincts;
  if (countyRegistered <= 0 || precinctStats.size === 0) return [];

  const byContest = new Map<string, ClarityContestElectorate>();
  for (const contest of nodes(root['Contest'])) {
    const contestName = cleanClarityContestName(attr(contest, 'text') ?? '');
    if (contestName === '') continue;

    const participating = new Set<string>();
    for (const directPrecinct of nodes(contest['Precinct'])) {
      const name = (attr(directPrecinct, 'name') ?? '').trim();
      if (name !== '' && precinctStats.has(name)) participating.add(name);
    }
    for (const choice of nodes(contest['Choice'])) {
      for (const voteType of nodes(choice['VoteType'])) {
        for (const precinct of nodes(voteType['Precinct'])) {
          const name = (attr(precinct, 'name') ?? '').trim();
          if (name !== '' && precinctStats.has(name)) participating.add(name);
        }
      }
    }
    if (participating.size === 0) continue;

    let registeredVoters = 0;
    let ballotsCast = 0;
    for (const name of participating) {
      const stat = precinctStats.get(name);
      if (stat === undefined) continue;
      registeredVoters += stat.registered;
      ballotsCast += stat.ballots;
    }
    // 0 means registered voters were not supplied by the county file.
    if (registeredVoters <= 0) continue;

    const existing = byContest.get(contestName);
    if (existing === undefined || registeredVoters > existing.registeredVoters) {
      byContest.set(contestName, {
        contestName,
        county,
        registeredVoters,
        ballotsCast,
        countyRegistered,
        precinctCount: participating.size,
        isSubCounty: registeredVoters > 0 && registeredVoters < countyRegistered,
        basis: 'at_most',
      });
    }
  }

  return [...byContest.values()].sort((a, b) => a.contestName.localeCompare(b.contestName));
}

/**
 * Extracts registered voters and ballots cast per contest from a county Clarity `summary.csv`.
 * Refuses statewide files (`scope === 'statewide'`) and treats `0` registered voters as not supplied.
 */
export function parseClaritySummaryCsvElectorate(
  csvText: string,
  scope: ClarityScope = 'county',
  county: string | null = null,
  source: string = SOURCE_FOR_ERRORS,
): readonly ClarityContestElectorate[] {
  if (scope === 'statewide') return [];
  const cleaned = csvText.replace(/^\uFEFF/u, '');
  let records: Record<string, string>[];
  try {
    records = parseCsv(cleaned, {
      columns: (headers: string[]) => headers.map((h) => h.trim().toLowerCase()),
      skip_empty_lines: true,
      relax_column_count: true,
    });
  } catch {
    throw new ResultsFormatError(source, 'the summary CSV is not valid CSV');
  }
  const byContest = new Map<string, { registered: number; ballots: number }>();
  for (const row of records) {
    const rawName = row['contest name'] ?? row['contest_name'] ?? '';
    const contestName = cleanClarityContestName(rawName);
    if (contestName === '') continue;
    const regRaw = (row['registered voters'] ?? row['registered_voters'] ?? '')
      .replaceAll(',', '')
      .trim();
    const balRaw = (row['ballots cast'] ?? row['ballots_cast'] ?? '').replaceAll(',', '').trim();
    const registered = regRaw === '' ? 0 : (countCell(source, regRaw) ?? 0);
    const ballots = balRaw === '' ? 0 : (countCell(source, balRaw) ?? 0);
    const prev = byContest.get(contestName);
    if (prev === undefined || registered > prev.registered) {
      byContest.set(contestName, { registered, ballots });
    }
  }
  const allRegs = [...byContest.values()].map((v) => v.registered).filter((n) => n > 0);
  if (allRegs.length === 0) return [];
  const countyRegistered = Math.max(...allRegs);

  const out: ClarityContestElectorate[] = [];
  for (const [contestName, stats] of byContest) {
    if (stats.registered <= 0) continue;
    out.push({
      contestName,
      county,
      registeredVoters: stats.registered,
      ballotsCast: stats.ballots,
      countyRegistered,
      precinctCount: null,
      isSubCounty: stats.registered > 0 && stats.registered < countyRegistered,
      basis: 'at_most',
    });
  }
  return out.sort((a, b) => a.contestName.localeCompare(b.contestName));
}

/**
 * Extracts registered voters and ballots cast per contest from a county Clarity `summary.zip`.
 * Refuses statewide files (`scope === 'statewide'`).
 */
export async function parseClaritySummaryZipElectorate(
  raw: Uint8Array,
  scope: ClarityScope = 'county',
  county: string | null = null,
  source: string = SOURCE_FOR_ERRORS,
): Promise<readonly ClarityContestElectorate[]> {
  if (scope === 'statewide') return [];
  return withZip(source, raw, async (zip) => {
    const csvEntry = zip.names.find((name) => /\.csv$/iu.test(name));
    if (csvEntry === undefined) {
      throw new ResultsFormatError(source, 'the summary archive holds no CSV file');
    }
    const text = decodeText(await zip.read(csvEntry));
    return parseClaritySummaryCsvElectorate(text, scope, county, source);
  });
}

// --- the sources ----------------------------------------------------------------------------------

function sourceIdOf(state: StateCode, scope: ClarityScope): ClaritySourceId {
  if (scope === 'county') return 'clarity-enr';
  if (state === 'CO') return 'co-sos-results';
  if (state === 'IA') return 'ia-clarity-results';
  throw new Error(`no statewide Clarity source is registered for ${state}`);
}

function siteFileName(entry: ClarityElection, kind: 'detailxml' | 'summary' = 'detailxml'): string {
  const id = sitePath(entry.site_url)?.[3] ?? 'site';
  const suffix = kind === 'detailxml' ? 'detailxml.zip' : 'summary.json';
  return entry.county_fips === null ? `${id}-${suffix}` : `${entry.county_fips}-${id}-${suffix}`;
}

const STATES: ReadonlySet<string> = new Set(STATE_CODES);

/** The state of a two-letter code a URL holds, upper case; null when it is no state's. */
function stateOfCode(code: string | undefined): StateCode | null {
  const upper = code?.toUpperCase();
  return upper !== undefined && STATES.has(upper) ? (upper as StateCode) : null;
}

/** `/<ST>/<County>/<election id>/<version>/(reports/detailxml.zip|json/.../summary.json|json/sum.json)`: a county site's stored export. */
const COUNTY_EXPORT_PATH =
  /^\/([A-Z]{2,3})\/([A-Za-z][A-Za-z0-9_.'%-]{0,60})\/\d{1,9}\/\d{1,12}\/(?:reports\/detailxml\.zip|json\/(?:en\/summary|sum)\.json)$/u;

/** The state a stored county export's URL names (its site's path); null for any other URL. */
export function clarityExportState(url: string): StateCode | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (!isClarityHost(parsed.hostname)) return null;
  const match = COUNTY_EXPORT_PATH.exec(parsed.pathname);
  return match === null ? null : clarityPathState(match[1], match[2]);
}

/**
 * Extracts an election label from a county results page URL slug when `kind` is absent in the YAML
 * (for example `.../june-13--2026--joint-run-off-election-results.html`); returns null for generic
 * index pages.
 */
export function clarityLabelFromFoundOn(foundOn: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(foundOn);
  } catch {
    return null;
  }
  const segments = parsed.pathname.split('/').filter((segment) => segment !== '');
  const tail = segments[segments.length - 1];
  if (tail === undefined) return null;
  const cleaned = decodeURIComponent(tail)
    .replace(/\.(?:html?|aspx?|php|pdf)$/iu, '')
    .replace(/[-_]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  if (
    cleaned === '' ||
    !/\b(?:special|recall|primary|run[\s-]?off|general|municipal|uniform|consolidated)\b/iu.test(
      cleaned,
    )
  ) {
    return null;
  }
  return cleaned;
}

export type ClaritySourceOptions = {
  /** Also fetch participating county-child `summary.json` exports beneath each statewide site. */
  readonly includeCountyChildren?: boolean;
  /** Optional predicate to exclude non-local contests from county-child exports. */
  readonly excludeCountyContest?: (tally: ContestTally) => boolean;
  /** Sum county-child tallies spanning two or more counties before winner ranking. */
  readonly mergeMultiCountyChildren?: boolean;
  /** Optional canonical grouping key for summing multi-county contests across county children. */
  readonly multiCountyContestKey?: (tally: ContestTally) => string | null;
};

/**
 * A Clarity results source: Colorado's statewide sites (`co-sos-results`) or the county sites of
 * one state (`clarity-enr`), each listed in data/clarity-elections.yaml. Contests reach offices
 * through the contest inventory. A county source downloads every listed county site of a date,
 * each under the state's dataset id of the date (storeIdOf, so no other state's run lists it), and
 * returns the first in county order; every stored county export of the state's date is read.
 */
export function claritySource(
  state: StateCode,
  scope: ClarityScope,
  elections: (ctx?: RunContext) => Promise<readonly ClarityElection[]> = () =>
    loadClarityElections(),
  certifiedLabel: string | null = CLARITY_CERTIFIED_LABELS[sourceIdOf(state, scope)],
  options?: ClaritySourceOptions,
): StateResultsSource {
  const id = sourceIdOf(state, scope);
  const withChildren = scope === 'statewide' && options?.includeCountyChildren === true;
  const listed = async (ctx?: RunContext): Promise<readonly ClarityElection[]> =>
    (await elections(ctx))
      .filter(
        (entry) =>
          entry.state === state &&
          isClaritySite(entry.site_url) &&
          (entry.county_fips === null) === (scope === 'statewide'),
      )
      .sort(
        (a, b) =>
          (a.county_fips ?? '').localeCompare(b.county_fips ?? '') ||
          a.site_url.localeCompare(b.site_url),
      );
  const source: StateResultsSource = {
    id,
    state,
    status: 'export',
    resolver: 'inventory',
    // An export whose detail.xml carries the label states its results are certified (A1).
    certifiedLabel,
    // A county source or statewide source with county children stores multiple exports per date.
    severalPerDate: scope === 'county' || withChildren,
    // Backfill listed past Clarity elections conservatively (1 date per run) to avoid rate limits.
    backfillListedDates: true,
    backfillLimit: 1,
    // 2: a county site's party code ending a primary contest's name is the contest's party.
    // 3: a primary contest naming no party takes its candidates' one party code.
    // 4: preserve county on summary JSON, skip empty contest names, and parse -1 voteFor from titles.
    // 5: extract leading/trailing party prefixes and parenthesized single-letter party markers.
    // 6: support combined-authority county paths, prefer summary JSON where detail XML omits unit names,
    //    preserve participating county names on child exports, and treat empty Clarity responses as unread.
    parserVersion: 6,

    ...(scope === 'county'
      ? {
          async expectedSitePrefixes(date: string): Promise<readonly string[]> {
            return (await listed())
              .filter((entry) => entry.election_date === date)
              .map((entry) => entry.site_url);
          },
        }
      : {}),

    async listDates(ctx: RunContext): Promise<readonly string[] | null> {
      return [...new Set((await listed(ctx)).map((entry) => entry.election_date))].sort();
    },

    async fetchDate(
      ctx: RunContext,
      date: string,
      previous: StoredExport | null,
    ): Promise<StoredExport | null> {
      let first: StoredExport | null = null;
      for (const entry of (await listed(ctx)).filter((e) => e.election_date === date)) {
        const page = await fetchPage(ctx, source, currentVersionUrl(entry.site_url));
        if (page === null) continue;
        const versionText = decodeText(page.bytes).trim();
        if (versionText === '') {
          // Clarity periodically serves empty 200 answers to cloud runners: count an empty answer
          // as unread rather than aborting other county sites on the same date.
          ctx.log.warn('results_export.empty_response', {
            state,
            source: id,
            date,
            county_fips: entry.county_fips,
          });
          continue;
        }
        const version = parseCurrentVersion(id, versionText);
        const sitePrevious = previous?.url.startsWith(entry.site_url) ? previous : null;
        let stored: StoredExport | null = null;
        if (
          entry.prefer_summary === true ||
          CLARITY_SUMMARY_JSON_PREFERRED_SITES.has(entry.site_url)
        ) {
          stored = await downloadExport(ctx, source, {
            date,
            url: summaryJsonUrl(entry.site_url, version),
            fileName: siteFileName(entry, 'summary'),
            previous: sitePrevious,
          });
        } else {
          const xmlUrl = detailXmlUrl(entry.site_url, version);
          stored = await downloadExport(ctx, source, {
            date,
            url: xmlUrl,
            fileName: siteFileName(entry, 'detailxml'),
            previous: sitePrevious,
          });
          // Some newer statewide and county Clarity sites omit `reports/detailxml.zip` (404) and
          // publish `json/en/summary.json` instead. Only fall back when we do not already hold
          // this XML URL.
          if (stored === null && sitePrevious?.url !== xmlUrl) {
            stored = await downloadExport(ctx, source, {
              date,
              url: summaryJsonUrl(entry.site_url, version),
              fileName: siteFileName(entry, 'summary'),
              previous: sitePrevious,
            });
          }
        }
        first ??= stored;
        if (withChildren) {
          const children = await fetchParticipatingCountyExports(ctx, source, {
            date,
            siteUrl: entry.site_url,
            stateVersion: version,
            previous,
          });
          first ??= children[0] ?? null;
        }
      }
      return first;
    },

    parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
      const trimmed = decodeText(raw).trimStart();
      if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
        return Promise.resolve().then(() => parseClaritySummaryJson(raw, id));
      }
      return withZip(id, raw, async (zip) => {
        if (!zip.names.includes(DETAIL_XML)) {
          throw new ResultsFormatError(id, 'the archive holds no detail.xml');
        }
        return parseClarityDetailXml(await zip.read(DETAIL_XML), scope, id);
      });
    },

    async parseStored(stored: StoredExport, raw: Uint8Array): Promise<readonly ContestTally[]> {
      const trimmed = decodeText(raw).trimStart();
      if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
        const county = clarityCountyFromUrl(stored.url);
        let label: string | null = null;
        try {
          const entry = (await listed()).find((item) => stored.url.startsWith(item.site_url));
          if (entry !== undefined) {
            label = entry.kind ?? clarityLabelFromFoundOn(entry.found_on);
          }
        } catch {
          label = null;
        }
        return parseClaritySummaryJson(raw, id, label, county);
      }
      return withZip(id, raw, async (zip) => {
        if (!zip.names.includes(DETAIL_XML)) {
          throw new ResultsFormatError(id, 'the archive holds no detail.xml');
        }
        return parseClarityDetailXml(await zip.read(DETAIL_XML), scope, id);
      });
    },
    ...(withChildren
      ? {
          aggregateDateExports: (
            exports: readonly {
              readonly stored: StoredExport;
              readonly tallies: readonly ContestTally[];
              readonly certifiedStated: boolean;
            }[],
          ) =>
            dedupeClarityCountyChildren(exports, {
              ...(options.excludeCountyContest !== undefined
                ? { excludeCountyContest: options.excludeCountyContest }
                : {}),
              ...(options.mergeMultiCountyChildren !== undefined
                ? { mergeMultiCountyChildren: options.mergeMultiCountyChildren }
                : {}),
              ...(options.multiCountyContestKey !== undefined
                ? { multiCountyContestKey: options.multiCountyContestKey }
                : {}),
            }),
        }
      : {}),
  };
  return source;
}

// --- Enhanced Voting ----------------------------------------------------------------------------

/** `<origin>/results/public/api/elections/<client>/<election>/data`: the client of a stored answer. */
const DATA_URL_CLIENT =
  /^\/results\/public\/api\/elections\/([A-Za-z0-9][A-Za-z0-9.-]{1,79})\/([A-Za-z0-9_-]{1,121})\/data$/u;

/**
 * The stored file of a site's answer: its county (`state` for a statewide site), client and
 * election, so two sites of a state with the same election id on one date are two files.
 */
export function enhancedVotingFileName(
  countyFips: string | null,
  site: Pick<EnhancedVotingSite, 'client' | 'election'>,
): string {
  return `${countyFips ?? 'state'}-${site.client}-${site.election}-data.json`;
}

/**
 * The client, election and state of a stored answer's URL (a state code, a state-name slug, or a
 * county client ending in `-<state code>`); null for any other URL.
 */
export function enhancedVotingAnswerSite(
  url: string,
): { readonly client: string; readonly election: string; readonly state: StateCode } | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const match = DATA_URL_CLIENT.exec(parsed.pathname);
  const client = match?.[1];
  const election = match?.[2];
  if (client === undefined || election === undefined) return null;
  const parsedClient = parseEnhancedVotingClient(client);
  if (parsedClient === null) return null;
  const state = stateOfCode(parsedClient.state);
  if (state === null) return null;
  return { client, election, state };
}

/** A stored answer's scope from its URL: a statewide client (state code or state name) is statewide. */
export function enhancedVotingScope(dataUrl: string): 'county' | 'statewide' {
  const client = DATA_URL_CLIENT.exec(new URL(dataUrl).pathname)?.[1];
  const parsedClient = client === undefined ? null : parseEnhancedVotingClient(client);
  if (parsedClient === null) {
    throw new ResultsFormatError(
      ENHANCED_VOTING_ID,
      'the stored answer is not an election data URL',
    );
  }
  return parsedClient.place === null ? 'statewide' : 'county';
}

/**
 * The Enhanced Voting sites of one state listed in data/clarity-elections.yaml (`enhanced-voting`):
 * each election's `/data` answer, stored one per site under the state's dataset id of the date
 * (storeIdOf), so no other state's run lists it. A county site's
 * contests are in its county; the answer's official flag is the certified status the export states
 * (A1). Contests reach offices through the contest inventory; no request lists the elections.
 */
export function enhancedVotingSource(
  state: StateCode,
  elections: () => Promise<readonly ClarityElection[]> = loadClarityElections,
): StateResultsSource {
  const id = ENHANCED_VOTING_ID;
  const listed = async () =>
    (await elections())
      .filter((entry) => entry.state === state && !isClaritySite(entry.site_url))
      .flatMap((entry) => {
        const site = enhancedVotingSite(entry.site_url);
        return site === null ? [] : [{ entry, site }];
      })
      .sort(
        (a, b) =>
          (a.entry.county_fips ?? '').localeCompare(b.entry.county_fips ?? '') ||
          a.entry.site_url.localeCompare(b.entry.site_url),
      );
  const source: StateResultsSource = {
    id,
    state,
    status: 'export',
    resolver: 'inventory',
    // The answer's own official flag says whether it is certified; no label is read.
    certifiedLabel: null,
    severalPerDate: true,
    backfillListedDates: true,
    // 3: treat aggregate write-in labels such as "Scattering" with isQualifiedWriteIn as writeInTotal.
    parserVersion: 3,

    async expectedSitePrefixes(date: string): Promise<readonly string[]> {
      return (await listed())
        .filter(({ entry }) => entry.election_date === date)
        .map(({ site }) => dataApiUrl(site));
    },

    async listDates(): Promise<readonly string[] | null> {
      return [...new Set((await listed()).map(({ entry }) => entry.election_date))].sort();
    },

    async fetchDate(
      ctx: RunContext,
      date: string,
      previous: StoredExport | null,
    ): Promise<StoredExport | null> {
      let first: StoredExport | null = null;
      const onDate = (await listed()).filter(({ entry }) => entry.election_date === date);
      for (const { entry, site } of onDate) {
        const url = dataApiUrl(site);
        const stored = await downloadExport(ctx, source, {
          date,
          url,
          fileName: enhancedVotingFileName(entry.county_fips, site),
          previous: previous?.url === url ? previous : null,
        });
        first ??= stored;
      }
      return first;
    },

    // Without the stored file's URL the scope is not known: no contest is placed in a county.
    parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
      return Promise.resolve().then(() => parseEnhancedVotingData(raw, 'statewide', id).tallies);
    },

    parseStored(stored: StoredExport, raw: Uint8Array): Promise<readonly ContestTally[]> {
      return Promise.resolve().then(
        () => parseEnhancedVotingData(raw, enhancedVotingScope(stored.url), id).tallies,
      );
    },

    certifiedStored(stored: StoredExport, raw: Uint8Array): Promise<boolean> {
      return Promise.resolve().then(
        () => parseEnhancedVotingData(raw, enhancedVotingScope(stored.url), id).certified,
      );
    },
  };
  return source;
}
