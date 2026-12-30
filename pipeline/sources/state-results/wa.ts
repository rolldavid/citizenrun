// Washington's statewide results (`wa-results`): supports both the Secretary of State's
// Enhanced Voting portal (`results.votewa.gov`, 2026+ elections with `isOfficialResults`
// certification flags) and the legacy `results.vote.wa.gov/results/<YYYYMMDD>/export.html`
// All Counties CSV exports (2018-2025).
import { load } from 'cheerio';
import { parse as parseCsv } from 'csv-parse/sync';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  DATA_MAX_BYTES,
  parseEnhancedVotingData,
  parseEnhancedVotingElection,
} from '../enhanced-voting.ts';
import { downloadExport } from './store.ts';
import {
  ContestAccumulator,
  countCell,
  decodeText,
  fetchPage,
  parseJsonPayload,
  sortTallies,
} from './read.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['wa-results'] as const;

/** All 39 Washington county base names (lowercase) for explicit cross-county heading checks. */
const WA_COUNTY_BASE_NAMES: readonly string[] = Object.freeze([
  'adams',
  'asotin',
  'benton',
  'chelan',
  'clallam',
  'clark',
  'columbia',
  'cowlitz',
  'douglas',
  'ferry',
  'franklin',
  'garfield',
  'grant',
  'grays harbor',
  'island',
  'jefferson',
  'king',
  'kitsap',
  'kittitas',
  'klickitat',
  'lewis',
  'lincoln',
  'mason',
  'okanogan',
  'pacific',
  'pend oreille',
  'pierce',
  'san juan',
  'skagit',
  'skamania',
  'snohomish',
  'spokane',
  'stevens',
  'thurston',
  'wahkiakum',
  'walla walla',
  'whatcom',
  'whitman',
  'yakima',
]);

const WA_EXPLICIT_COUNTY_RE = new RegExp(
  `\\b(${WA_COUNTY_BASE_NAMES.map((n) => n.replaceAll(' ', '\\s+')).join('|')})\\s+county\\b`,
  'giu',
);

const WA_EXPLICIT_COMMISSIONER_AUTHORITY_RE =
  /\b(?:county|public\s+utility|pud\b|port\s+of\b|port\s+district|fire(?:\s+protection)?\s+district|water(?:\s*(?:&|and)\s*sewer)?\s+district|sewer\s+district|hospital\s+district|cemetery\s+district|park(?:\s*(?:&|and)\s*recreation)?\s+district|diking|drainage|flood|irrigation|metropolitan\s+park|public\s+lands|insurance)\b/iu;

const WA_GENERIC_COMMISSIONER_RE =
  /^(?:commissioner|comm\.?)(?:[,\s-]+(?:(?:residency\s+)?(?:dist(?:rict)?\.?|pos(?:ition)?\.?)\s*)?(?:no\.?\s*|#\s*)?\d{1,2}(?:\s+comm\.?\s*dist\.?\s*\d{1,2})?)?(?:\s*\([^)]*\))?$/iu;

const WA_COMMISSIONER_DIST_NUMS_RE =
  /\b(?:(?:residency\s+)?(?:dist(?:rict)?\.?|comm\.?\s*dist\.?|pos(?:ition)?\.?)\s*(?:no\.?\s*|#\s*)?|(?:commissioner|comm\.?)\s*(?:,|[-–—])?\s*(?:no\.?\s*|#\s*))0*(\d{1,2})\b/giu;

const WA_PROSECUTOR_ROLE_RE = /\b(?:prosecuting\s+attorney|prosecutor|pros\.?\s*atty\.?)\b/iu;

const WA_ALLOWED_TERM_PAREN_RE =
  /^(?:(?:\d+[- ]?years?\s+)?short\s*(?:&|and)\s*full\s+term|(?:\d+[- ]?years?\s+)?unexpired\s+term|full\s+term|short\s+term)$/iu;

const WA_COMBINED_TERM_RE = /\(\s*(?:\d+[- ]?years?\s+)?short\s*(?:&|and)\s*full\s+term\s*\)/iu;

/**
 * Extracts every explicit `<Name> County` mention from a raw Washington contest heading
 * (canonicalized as lowercase `<base> county`) before any prefix/suffix cleanup runs.
 */
export function extractExplicitWaCounties(heading: string): readonly string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  for (const match of heading.matchAll(WA_EXPLICIT_COUNTY_RE)) {
    const base = match[1]?.toLowerCase().replace(/\s+/gu, ' ').trim();
    if (base === undefined || base === '') continue;
    const full = `${base} county`;
    if (!seen.has(full)) {
      seen.add(full);
      found.push(full);
    }
  }
  return found;
}

/**
 * True when a Washington commissioner heading omits its issuing authority (e.g. generic
 * `Commissioner District 1`, `Commissioner #1`, or `Commissioner Pos. 2`), where a public
 * utility district, port, or fire district in the same county can print the identical title.
 * Callers must fail closed rather than promoting such headings to county commissioner seats.
 */
export function isAmbiguousWaCommissionerHeading(heading: string): boolean {
  const trimmed = heading.replace(/\s+/gu, ' ').trim();
  if (trimmed === '') return false;
  if (WA_EXPLICIT_COMMISSIONER_AUTHORITY_RE.test(trimmed)) return false;
  if (extractExplicitWaCounties(trimmed).length > 0) return false;
  return WA_GENERIC_COMMISSIONER_RE.test(trimmed);
}

/**
 * Extracts all distinct commissioner district/position numbers appearing after the `Commissioner` /
 * `Comm.` role word in a Washington heading (ignoring district numbers inside the preceding
 * authority name such as `Public Utility District 3` or `Hospital District 2`). Returns more than
 * one number when a heading carries conflicting numbers (e.g. `District 3 Comm Dist 2`).
 */
export function extractWaCommissionerNumbers(heading: string): readonly number[] {
  const roleMatch = /\b(?:commissioner|comm\.?)\b/iu.exec(heading);
  if (roleMatch === null) return [];
  const afterRole = heading.slice(roleMatch.index).replace(/\([^)]*term[^)]*\)/giu, ' ');
  const nums = new Set<number>();
  for (const match of afterRole.matchAll(WA_COMMISSIONER_DIST_NUMS_RE)) {
    const n = Number(match[1]);
    if (Number.isSafeInteger(n) && n > 0) nums.add(n);
  }
  return [...nums].sort((a, b) => a - b);
}

export type WaCountyTitleGuardResult =
  | {
      readonly ok: true;
      readonly combinedTerm: boolean;
      readonly commissionerDistrict: number | null;
    }
  | {
      readonly ok: false;
      readonly reason:
        | 'invalid_reporting_county'
        | 'cross_county_conflict'
        | 'ambiguous_commissioner_authority'
        | 'conflicting_commissioner_district'
        | 'unsupported_prosecutor_scope';
    };

/**
 * Precondition guard for Washington county-scoped contest headings:
 * 1. Rejects any heading mentioning a Washington county other than `reportingCounty`.
 * 2. Fails closed on generic authority-absent commissioner headings (`Commissioner District 1`,
 *    `Commissioner #1`, `Commissioner Pos. 2`) that collide with PUD / port / fire races.
 * 3. Rejects commissioner headings carrying two different district numbers (`District 3 Comm Dist 2`)
 *    while allowing matching repeated numbers (`District 3 Comm Dist 3`).
 * 4. Rejects prosecutor headings with arbitrary parenthetical scope qualifiers while preserving
 *    recognized combined/unexpired term suffixes (`(Short & Full Term)`).
 */
export function evaluateWaCountyTitleGuard(
  heading: string,
  reportingCounty: string | null,
): WaCountyTitleGuardResult {
  const normalizedHeading = heading.replace(/\s+/gu, ' ').trim();
  const explicitCounties = extractExplicitWaCounties(normalizedHeading);

  if (reportingCounty !== null) {
    const expected = reportingCounty.replace(/\s+/gu, ' ').trim().toLowerCase();
    if (!expected.endsWith(' county')) {
      return { ok: false, reason: 'invalid_reporting_county' };
    }
    for (const mentioned of explicitCounties) {
      if (mentioned !== expected) {
        return { ok: false, reason: 'cross_county_conflict' };
      }
    }
  } else if (explicitCounties.length > 1) {
    return { ok: false, reason: 'cross_county_conflict' };
  }

  if (isAmbiguousWaCommissionerHeading(normalizedHeading)) {
    return { ok: false, reason: 'ambiguous_commissioner_authority' };
  }

  const commNums = extractWaCommissionerNumbers(normalizedHeading);
  if (commNums.length > 1) {
    return { ok: false, reason: 'conflicting_commissioner_district' };
  }

  if (WA_PROSECUTOR_ROLE_RE.test(normalizedHeading)) {
    for (const paren of normalizedHeading.matchAll(/\(([^)]+)\)/gu)) {
      const inner = paren[1]?.trim() ?? '';
      if (inner !== '' && !WA_ALLOWED_TERM_PAREN_RE.test(inner)) {
        return { ok: false, reason: 'unsupported_prosecutor_scope' };
      }
    }
  }

  return {
    ok: true,
    combinedTerm: WA_COMBINED_TERM_RE.test(normalizedHeading),
    commissionerDistrict: commNums[0] ?? null,
  };
}

const SOURCE_ID = 'wa-results';
const LEGACY_HOST_URL = 'https://results.vote.wa.gov';
const VOTEWA_HOST_URL = 'https://results.votewa.gov';
const VOTEWA_CLIENT = 'washington';
const HISTORY_FROM = '2018-01-01';
const WA_ENHANCED_FROM = '2026-01-01';

/** Verified 2018–2025 Washington primary and general election dates published on legacy VoteWA. */
export const WA_LEGACY_DATES: readonly string[] = Object.freeze([
  '2018-08-07',
  '2018-11-06',
  '2019-08-06',
  '2019-11-05',
  '2020-08-04',
  '2020-11-03',
  '2021-08-03',
  '2021-11-02',
  '2022-08-02',
  '2022-11-08',
  '2023-08-01',
  '2023-11-07',
  '2024-08-06',
  '2024-11-05',
  '2025-08-05',
  '2025-11-04',
]);

/** Ballot-measure choice strings in Washington county exports (never elected offices). */
const WA_MEASURE_CHOICE =
  /^(?:yes|no|approved|rejected|approve|reject|for|against|maintained|repealed|in favor of|opposed to|levy[\s.]+(?:yes|no)|bonds?[\s.]+(?:yes|no)|(?:yes|no)\s+on\b.*)$/iu;

const WA_WRITEIN_CHOICE = /^write[- ]?ins?$/iu;

function isWaMeasureChoices(choices: ReadonlySet<string>): boolean {
  if (choices.size === 0) return false;
  let sawMeasureChoice = false;
  for (const choice of choices) {
    if (WA_WRITEIN_CHOICE.test(choice)) continue;
    if (!WA_MEASURE_CHOICE.test(choice)) return false;
    sawMeasureChoice = true;
  }
  return sawMeasureChoice;
}

function normalizeWaCandidateKey(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/gu, ' ');
}

export const WA_JURISDICTION_URL = `${VOTEWA_HOST_URL}/results/public/api/jurisdictions/${VOTEWA_CLIENT}`;

const TextsSchema = z
  .array(z.object({ languageId: z.string().nullable(), text: z.string().nullable() }))
  .nullable();

const JurisdictionSchema = z.object({
  elections: z
    .array(
      z.object({
        publicElectionId: z.string().min(1),
        electionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}/u),
        name: TextsSchema.optional(),
      }),
    )
    .nullable(),
});

export type WaElection = {
  readonly id: string;
  readonly date: string;
  readonly name: string;
};

/** The header of the legacy "All Counties" CSV. */
export const WA_RESULTS_COLUMNS: readonly string[] = [
  'County',
  'Race',
  'Candidate',
  'Party',
  'Votes',
  'PercentageOfTotalVotes',
  'JurisdictionName',
];

function englishText(texts: z.infer<typeof TextsSchema> | undefined): string {
  const list = (texts ?? []).filter((entry) => (entry.text ?? '').trim() !== '');
  const chosen = list.find((entry) => entry.languageId === 'en') ?? list[0];
  return chosen?.text?.trim().replace(/\s+/gu, ' ') ?? '';
}

/** Parses the VoteWA Enhanced Voting jurisdiction JSON into listed elections. */
export function parseWaJurisdiction(raw: Uint8Array): readonly WaElection[] {
  const json = parseJsonPayload(SOURCE_ID, raw);
  const parsed = JurisdictionSchema.safeParse(json);
  if (!parsed.success) {
    throw new ResultsFormatError(SOURCE_ID, 'the jurisdiction listing has an unexpected shape');
  }
  return (parsed.data.elections ?? []).map((election) => ({
    id: election.publicElectionId,
    date: election.electionDate.slice(0, 10),
    name: englishText(election.name),
  }));
}

/** Enhanced Voting `/data` endpoint for a VoteWA statewide election slug. */
export function waElectionDataUrl(publicElectionId: string): string {
  return `${VOTEWA_HOST_URL}/results/public/api/elections/${VOTEWA_CLIENT}/${encodeURIComponent(publicElectionId)}/data`;
}

/** Legacy VoteWA export page URL for 2018-2025 elections. */
export function waExportPageUrl(date: string): string {
  return `${LEGACY_HOST_URL}/results/${date.replaceAll('-', '')}/export.html`;
}

/** The "All Counties" CSV link of a legacy export page, resolved against the page's URL; null when absent. */
export function allCountiesCsvUrl(html: string, pageUrl: string): string | null {
  const $ = load(html);
  let found: string | null = null;
  $('tr').each((_, row) => {
    if (found !== null) return;
    const cells = $(row).children('td');
    if (cells.first().text().trim() !== 'All Counties') return;
    cells.find('a[href]').each((__, anchor) => {
      const href = $(anchor).attr('href') ?? '';
      if (found === null && /\.csv$/iu.test(href.replace(/[?#].*$/u, ''))) {
        found = new URL(href, pageUrl).toString();
      }
    });
  });
  return found;
}

/** `(Prefers Democratic Party)` as written, without its outer parentheses; blank is null. */
function partyCell(value: string | undefined): string | null {
  const text = (value ?? '')
    .trim()
    .replace(/^\((.*)\)$/u, '$1')
    .trim();
  return text === '' ? null : text;
}

function decodeHtmlEntities(value: string): string {
  return value
    .replaceAll('&quot;', '"')
    .replaceAll('&amp;', '&')
    .replaceAll('&#39;', "'")
    .replaceAll('&apos;', "'");
}

function isJsonBytes(raw: Uint8Array): boolean {
  let i = 0;
  if (raw.length >= 3 && raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf) i = 3;
  while (
    i < raw.length &&
    (raw[i] === 0x20 || raw[i] === 0x09 || raw[i] === 0x0a || raw[i] === 0x0d)
  ) {
    i += 1;
  }
  return raw[i] === 0x7b;
}

/**
 * Parses one legacy "All Counties" CSV: separates county-level contests with identical titles
 * (such as `Sheriff` across counties), joins multi-county races only when counties share named
 * candidates, and skips ballot measures (`Yes`/`No`, `Approved`/`Rejected`, `Levy Yes`/`Levy No`).
 */
export function parseWaText(text: string): readonly ContestTally[] {
  let rows: string[][];
  try {
    rows = parseCsv(text, {
      delimiter: ',',
      relax_column_count: false,
      skip_empty_lines: true,
      record_delimiter: ['\r\n', '\n'],
    });
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the export is not a well-formed CSV file');
  }
  const [header, ...body] = rows;
  if (
    header === undefined ||
    header.length !== WA_RESULTS_COLUMNS.length ||
    header.some((cell, i) => cell !== WA_RESULTS_COLUMNS[i])
  ) {
    throw new ResultsFormatError(SOURCE_ID, 'the export has a header the reader does not know');
  }

  type WaSliceRow = {
    readonly county: string;
    readonly choice: string;
    readonly partyText: string | null;
    readonly votes: number;
  };
  type WaCountySlice = {
    readonly county: string;
    readonly rows: WaSliceRow[];
    readonly namedCandidates: Set<string>;
    readonly rawChoices: Set<string>;
  };

  const byRaceAndJuris = new Map<
    string,
    { readonly contestName: string; readonly counties: Map<string, WaCountySlice> }
  >();

  for (const [rawCounty, race, candidate, party, votes, , jurisdictionName] of body) {
    const contestName = (race ?? '').trim();
    if (contestName === '') {
      throw new ResultsFormatError(SOURCE_ID, 'a row names no race');
    }
    const county = (rawCounty ?? '').trim();
    const juris = (jurisdictionName ?? '').trim();
    const bucketKey = `${contestName}\u0000${juris}`;
    let bucket = byRaceAndJuris.get(bucketKey);
    if (bucket === undefined) {
      bucket = { contestName, counties: new Map() };
      byRaceAndJuris.set(bucketKey, bucket);
    }
    let slice = bucket.counties.get(county);
    if (slice === undefined) {
      slice = { county, rows: [], namedCandidates: new Set(), rawChoices: new Set() };
      bucket.counties.set(county, slice);
    }
    const decodedChoice = decodeHtmlEntities(candidate ?? '').trim();
    const parsedVotes = countCell(SOURCE_ID, votes) ?? 0;
    slice.rows.push({
      county,
      choice: decodedChoice,
      partyText: partyCell(party),
      votes: parsedVotes,
    });
    if (decodedChoice !== '') {
      slice.rawChoices.add(decodedChoice);
      if (!WA_WRITEIN_CHOICE.test(decodedChoice) && !WA_MEASURE_CHOICE.test(decodedChoice)) {
        slice.namedCandidates.add(normalizeWaCandidateKey(decodedChoice));
      }
    }
  }

  const tallies: ContestTally[] = [];
  for (const { contestName, counties } of byRaceAndJuris.values()) {
    const slices = [...counties.values()].filter((slice) => !isWaMeasureChoices(slice.rawChoices));
    if (slices.length === 0) continue;

    // Group county slices into connected components whenever two counties share at least one named candidate.
    const parent = slices.map((_, idx) => idx);
    const find = (i: number): number => {
      let cur = i;
      while (parent[cur] !== cur) {
        parent[cur] = parent[parent[cur] ?? cur] ?? cur;
        cur = parent[cur] ?? cur;
      }
      return cur;
    };
    const unite = (a: number, b: number): void => {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent[rb] = ra;
    };

    const byCandidate = new Map<string, number>();
    for (let i = 0; i < slices.length; i += 1) {
      const slice = slices[i];
      if (slice === undefined) continue;
      for (const cand of slice.namedCandidates) {
        const prev = byCandidate.get(cand);
        if (prev === undefined) {
          byCandidate.set(cand, i);
        } else {
          unite(prev, i);
        }
      }
    }

    const components = new Map<number, WaCountySlice[]>();
    for (let i = 0; i < slices.length; i += 1) {
      const slice = slices[i];
      if (slice === undefined) continue;
      const root = find(i);
      const group = components.get(root) ?? [];
      group.push(slice);
      components.set(root, group);
    }

    for (const group of components.values()) {
      const contest = new ContestAccumulator(contestName, {
        districtText: null,
        partyText: null,
        electionLabel: null,
      });
      for (const slice of group) {
        for (const item of slice.rows) {
          contest.add({
            choice: item.choice,
            namedWriteIn: null,
            partyText: item.partyText,
            votes: item.votes,
            place: item.county || null,
            magnitude: null,
          });
        }
      }
      tallies.push(contest.tally(SOURCE_ID));
    }
  }
  return sortTallies(tallies);
}

/** Parses one VoteWA Enhanced Voting `/data` JSON export into statewide tallies. */
export function parseWaEnhancedData(raw: Uint8Array): readonly ContestTally[] {
  return parseEnhancedVotingData(raw, 'statewide', SOURCE_ID).tallies;
}

const electionsByRun = new WeakMap<RunContext, Promise<readonly WaElection[] | null>>();

function runElections(ctx: RunContext): Promise<readonly WaElection[] | null> {
  let promise = electionsByRun.get(ctx);
  if (promise === undefined) {
    promise = fetchPage(ctx, waResults, WA_JURISDICTION_URL).then((page) =>
      page === null ? null : parseWaJurisdiction(page.bytes),
    );
    electionsByRun.set(ctx, promise);
  }
  return promise;
}

export const waResults: StateResultsSource = {
  id: SOURCE_ID,
  state: 'WA',
  status: 'export',
  resolver: 'inventory',
  parserVersion: 3,

  async listDates(ctx: RunContext): Promise<readonly string[] | null> {
    const combined = new Set<string>(WA_LEGACY_DATES);
    try {
      const elections = await runElections(ctx);
      for (const election of elections ?? []) {
        if (election.date >= HISTORY_FROM) {
          combined.add(election.date);
        }
      }
    } catch (error) {
      if (!(error instanceof ResultsFetchError)) throw error;
    }
    return [...combined].sort();
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    if (date >= WA_ENHANCED_FROM) {
      let listed: readonly WaElection[] | null = null;
      try {
        listed = await runElections(ctx);
      } catch (error) {
        if (!(error instanceof ResultsFetchError)) throw error;
      }
      const match = listed?.find((election) => election.date === date);
      if (match !== undefined) {
        return downloadExport(ctx, waResults, {
          date,
          url: waElectionDataUrl(match.id),
          fileName: `${match.id}-data.json`,
          previous,
          maxBytes: DATA_MAX_BYTES,
        });
      }
    }
    const page = await fetchPage(ctx, waResults, waExportPageUrl(date));
    if (page === null) {
      return null;
    }
    const url = allCountiesCsvUrl(decodeText(page.bytes), page.finalUrl);
    if (url === null) {
      throw new ResultsFetchError(SOURCE_ID, 'no_all_counties_link');
    }
    const fileName = decodeURIComponent(new URL(url).pathname.split('/').at(-1) ?? 'export.csv');
    return downloadExport(ctx, waResults, { date, url, fileName, previous });
  },

  parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
    return Promise.resolve().then(() =>
      isJsonBytes(raw) ? parseWaEnhancedData(raw) : parseWaText(decodeText(raw)),
    );
  },

  certifiedStored(_stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    return Promise.resolve().then(() => {
      if (!isJsonBytes(raw)) return false;
      try {
        const json = parseJsonPayload(SOURCE_ID, raw) as { election?: unknown };
        if (json.election === undefined) return false;
        return parseEnhancedVotingElection(
          Buffer.from(JSON.stringify(json.election), 'utf8'),
          SOURCE_ID,
        ).certified;
      } catch {
        return false;
      }
    });
  },
};
