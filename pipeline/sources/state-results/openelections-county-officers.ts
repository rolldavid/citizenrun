// OpenElections county officer results extractor for multi-cycle county office coverage:
// - Kansas statewide 2024 + 2026 general precinct CSVs (`20241105__ks__general__precinct.csv` and
//   `20261103__ks__general__precinct.csv`), combining both staggered halves of county commissions
//   (including counties that expanded from 3 to 5 seats—never capping at stale board sizes).
// - California 2026 county CSVs (Fresno, Lake, Tuolumne, Modoc) for County Recorder / Clerk-Recorder
//   and other county row offices.
// - Missouri 2024 general precinct CSV (`20241105__mo__general__precinct.csv`) for County Surveyors
//   and county offices.
// - New York 2026 county CSVs, summing fusion party lines for the same candidate within a contest
//   before choosing winners (never choosing a single party line prematurely).
//
// Strictly computes winners from summed candidate votes (>0, no write-ins, no ties at cutoff),
// strips personal contact data, detects content changes via SHA-256, and preserves last-good
// results on fetch/parse failure.
import { createHash } from 'node:crypto';
import { looksPersonal, nameKey, parseName } from '@citizenrun/shared';
import { parse as parseCsv } from 'csv-parse/sync';
import type { RunContext } from '../../lib/runner.ts';
import { fetchBody, words } from '../state-local-rosters/types.ts';
import { cleanCell, decodeText, fetchPage, parseJsonPayload, sortTallies } from './read.ts';
import { downloadExport } from './store.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, ResultsSourceId, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['openelections-county-officers'] as const;
const SOURCE_NAME: ResultsSourceId = SOURCE_IDS[0];
const MAX_CSV_BYTES = 45_000_000;
const COMMIT_SHA_RE = /^[0-9a-f]{40}$/u;
const GITHUB_API_BASE = 'https://api.github.com';
const GITHUB_RAW_BASE = 'https://raw.githubusercontent.com';

export type OpenElectionsCountyTarget = {
  readonly state: 'KS' | 'CA' | 'MO' | 'NY';
  readonly electionDate: string;
  readonly repo: string;
  readonly filePath: string;
  readonly countyFilter?: readonly string[];
  readonly sumFusionLines: boolean;
};

/** Verified OpenElections county officer source targets across KS, CA, MO, and NY. */
export const OPENELECTIONS_COUNTY_TARGETS: readonly OpenElectionsCountyTarget[] = [
  {
    state: 'KS',
    electionDate: '2024-11-05',
    repo: 'openelections-data-ks',
    filePath: '2024/20241105__ks__general__precinct.csv',
    sumFusionLines: false,
  },
  {
    state: 'KS',
    electionDate: '2026-11-03',
    repo: 'openelections-data-ks',
    filePath: '2026/20261103__ks__general__precinct.csv',
    sumFusionLines: false,
  },
  {
    state: 'CA',
    electionDate: '2026-11-03',
    repo: 'openelections-data-ca',
    filePath: '2026/counties/20261103__ca__general__fresno__precinct.csv',
    countyFilter: ['Fresno'],
    sumFusionLines: false,
  },
  {
    state: 'CA',
    electionDate: '2026-11-03',
    repo: 'openelections-data-ca',
    filePath: '2026/counties/20261103__ca__general__lake__precinct.csv',
    countyFilter: ['Lake'],
    sumFusionLines: false,
  },
  {
    state: 'CA',
    electionDate: '2026-11-03',
    repo: 'openelections-data-ca',
    filePath: '2026/counties/20261103__ca__general__tuolumne__precinct.csv',
    countyFilter: ['Tuolumne'],
    sumFusionLines: false,
  },
  {
    state: 'CA',
    electionDate: '2026-11-03',
    repo: 'openelections-data-ca',
    filePath: '2026/counties/20261103__ca__general__modoc__precinct.csv',
    countyFilter: ['Modoc'],
    sumFusionLines: false,
  },
  {
    state: 'MO',
    electionDate: '2024-11-05',
    repo: 'openelections-data-mo',
    filePath: '2024/20241105__mo__general__precinct.csv',
    sumFusionLines: false,
  },
];

export type CountyOfficeFamily =
  | 'County Commission'
  | 'County Recorder'
  | 'County Surveyor'
  | 'County Clerk'
  | 'County Treasurer'
  | 'County Collector'
  | 'County Assessor'
  | 'County Executive'
  | 'County Legislature'
  | 'County Attorney'
  | 'County Auditor'
  | 'Circuit Clerk'
  | 'Public Administrator'
  | 'Director of Elections'
  | 'Associate Circuit Judge'
  | 'Sheriff'
  | 'Coroner'
  | 'Township Clerk'
  | 'Appraisal District Director';

export type CountyResultProvenance = 'archive_copy' | 'primary_county';

export type OpenElectionsCountyWinner = {
  readonly state: string;
  readonly county: string;
  readonly officeFamily: CountyOfficeFamily;
  readonly rawOffice: string;
  readonly district: string | null;
  readonly electionDate: string;
  readonly candidateName: string;
  /** All ballot party lines carried by the winning candidate (multiple on NY fusion ballots). */
  readonly partyLines: readonly string[];
  readonly votes: number;
  readonly margin: number | null;
  readonly sourceUrl: string;
  readonly provenance: CountyResultProvenance;
  readonly verifiedByPrimary: boolean;
};

export type OpenElectionsCountyParseResult = {
  readonly state: string;
  readonly electionDate: string;
  readonly contentHash: string;
  readonly winners: readonly OpenElectionsCountyWinner[];
  readonly contestCount: number;
  readonly tiedContests: number;
  readonly droppedContact: number;
  readonly droppedWriteIns: number;
};

export type OpenElectionsCountyLoadResult =
  | {
      readonly kind: 'ok';
      readonly result: OpenElectionsCountyParseResult;
      readonly changed: boolean;
      readonly preservedLastGood: false;
    }
  | {
      readonly kind: 'preserved_last_good';
      readonly result: OpenElectionsCountyParseResult;
      readonly changed: false;
      readonly preservedLastGood: true;
      readonly reason: string;
    }
  | {
      readonly kind: 'failed';
      readonly result: null;
      readonly changed: false;
      readonly preservedLastGood: false;
      readonly reason: string;
    };

const NON_CANDIDATE_LABELS = new Set([
  '',
  'ballots cast',
  'blank',
  'blank votes',
  'no candidate',
  'no candidate filed',
  'none',
  'over votes',
  'overvotes',
  'over vote',
  'overvote',
  'registered voters',
  'total',
  'total votes',
  'under votes',
  'undervotes',
  'under vote',
  'undervote',
]);

const WRITE_IN_RE =
  /^(?:write[\s-]*ins?|write[\s-]*in\s+(?:votes?|totals?|candidate)|unqualified\s+write[\s-]*in|scattered|scattering)$|\(\s*write[\s-]*in\s*\)\s*$/iu;

const VOTE_MODE_COLS = ['election_day', 'early_voting', 'absentee', 'provisional', 'mail'] as const;

function normHeader(raw: string): string {
  return raw
    .replace(/^\uFEFF/u, '')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/gu, '');
}

function getCol(row: Readonly<Record<string, string>>, names: readonly string[]): string {
  const lowered = new Map<string, string>();
  for (const [k, v] of Object.entries(row)) {
    lowered.set(normHeader(k), v);
  }
  for (const n of names) {
    const val = lowered.get(n);
    if (val !== undefined) return cleanCell(val);
  }
  return '';
}

function parseWholeVotes(raw: string): number {
  const cleaned = raw.replaceAll(',', '').trim();
  if (cleaned === '' || !/^\d{1,12}$/u.test(cleaned)) return 0;
  return Number(cleaned);
}

function rowVotes(row: Readonly<Record<string, string>>): number {
  const direct = getCol(row, ['votes', 'total_votes', 'totalvotes', 'vote_count']);
  if (direct !== '') return parseWholeVotes(direct);
  let sum = 0;
  for (const col of VOTE_MODE_COLS) {
    const v = getCol(row, [col]);
    if (v !== '') sum += parseWholeVotes(v);
  }
  return sum;
}

/**
 * Classifies an OpenElections `office` string into a canonical county office family.
 * Explicitly rejects state-level offices (e.g., `State Treasurer`, `State Auditor`, `Attorney
 * General`, `Secretary of State`, `State Representative`, `State Senator`) so statewide races
 * never leak into county offices.
 */
export function classifyCountyOffice(rawOffice: string): CountyOfficeFamily | null {
  const text = words(rawOffice);
  if (text === '' || looksPersonal(text)) return null;

  // Reject state/federal offices explicitly (e.g., "State Treasurer" must not match County Treasurer).
  if (
    /\b(?:u\.?s\.?|united\s+states|president|governor|lieutenant\s+governor|secretary\s+of\s+state|attorney\s+general|state\s+treasurer|state\s+auditor|state\s+senat|state\s+rep|state\s+assembly|congress|supreme\s+court|appellate)\b/iu.test(
      text,
    )
  ) {
    return null;
  }

  if (
    /\b(?:presiding\s+commissioner|county\s+commissioner|(?:eastern|western)\s+(?:district\s+)?commissioner|board\s+of\s+county\s+commissioners|county\s+commission|county\s+council(?:\s+member)?|county\s+supervisor|board\s+of\s+supervisors)\b/iu.test(
      text,
    )
  ) {
    return 'County Commission';
  }
  if (/\b(?:county\s+legislat|county\s+board)\b/iu.test(text)) {
    return 'County Legislature';
  }
  if (/\bcounty\s+executive\b/iu.test(text)) {
    return 'County Executive';
  }
  if (/\bdirector\s+of\s+elections\b/iu.test(text)) {
    return 'Director of Elections';
  }
  if (/\b(?:county\s+surveyor|surveyor)\b/iu.test(text)) {
    return 'County Surveyor';
  }
  if (
    /\b(?:circuit\s+clerk|clerk\s+of\s+the\s+circuit\s+court)\b/iu.test(text) &&
    !/\brecorder\b/iu.test(text)
  ) {
    return 'Circuit Clerk';
  }
  if (
    /\b(?:county\s+recorder|recorder\s+of\s+deeds|clerk[\s/-]+recorder|assessor[\s/-]+recorder|assessor[\s/-]+county\s+clerk[\s/-]+recorder|county\s+clerk[\s/-]+recorder)\b/iu.test(
      text,
    )
  ) {
    return 'County Recorder';
  }
  if (/\b(?:county\s+clerk|clerk\s+of\s+the\s+county\s+commission)\b/iu.test(text)) {
    return 'County Clerk';
  }
  if (/\btownship\s+clerk\b/iu.test(text) || /\bclerk\b.*\btownship\b/iu.test(text)) {
    return 'Township Clerk';
  }
  if (
    /\b(?:collector[\s-]+treasurer|collector\s+of\s+revenue|county\s+collector)\b/iu.test(text) ||
    /^collector$/iu.test(text)
  ) {
    return 'County Collector';
  }
  if (/\b(?:county\s+treasurer|treasurer)\b/iu.test(text)) {
    return 'County Treasurer';
  }
  if (/\b(?:county\s+assessor|assessor)\b/iu.test(text)) {
    return 'County Assessor';
  }
  if (/\b(?:county\s+attorney|prosecuting\s+attorney)\b/iu.test(text)) {
    return 'County Attorney';
  }
  if (/\b(?:county\s+auditor|auditor)\b/iu.test(text)) {
    return 'County Auditor';
  }
  if (/\bpublic\s+administrator\b/iu.test(text)) {
    return 'Public Administrator';
  }
  if (/\bassociate\s+circuit\s+judge\b/iu.test(text)) {
    return 'Associate Circuit Judge';
  }
  if (/\b(?:county\s+)?sheriff\b/iu.test(text)) {
    return 'Sheriff';
  }
  if (/\b(?:county\s+)?coroner\b/iu.test(text)) {
    return 'Coroner';
  }
  if (
    /\b(?:appraisal\s+district|cad|hcad|mcad)\b/iu.test(text) &&
    /\b(?:board|director|directors|place|position)\b/iu.test(text)
  ) {
    return 'Appraisal District Director';
  }
  return null;
}

/** Strips leading report title/banner lines before the actual CSV header row. */
function stripCsvBannerLines(raw: string): string {
  const lines = raw.replace(/^\uFEFF/u, '').split(/\r?\n/u);
  const headerIdx = lines.findIndex((line) => {
    const lowered = line.toLowerCase();
    return (
      lowered.includes(',') &&
      /\b(?:office|contest|race)\b/u.test(lowered) &&
      /\b(?:candidate|choice)\b/u.test(lowered)
    );
  });
  if (headerIdx > 0) {
    return lines.slice(headerIdx).join('\n');
  }
  return lines.join('\n');
}

const INLINE_PARTY_RE =
  /^(?<name>.+?)\s*\((?<party>REP|DEM|LIB|GRN|CON|IND|NP|Republican|Democratic|Libertarian|Nonpartisan)\)\s*$/iu;

function splitInlineCandidateParty(
  rawCandidate: string,
  rawParty: string,
): { readonly candidate: string; readonly party: string } {
  if (rawParty !== '') return { candidate: rawCandidate, party: rawParty };
  const m = INLINE_PARTY_RE.exec(rawCandidate);
  if (m?.groups?.['name'] && m.groups['party']) {
    return { candidate: m.groups['name'].trim(), party: m.groups['party'].trim() };
  }
  return { candidate: rawCandidate, party: rawParty };
}

function normalizeCounty(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/\s+county$/iu, '')
    .trim();
  if (cleaned === '' || looksPersonal(cleaned) || !/^[A-Za-z][A-Za-z.' -]{1,40}$/u.test(cleaned)) {
    return null;
  }
  return `${cleaned} County`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses an OpenElections precinct or county CSV file and extracts deterministic vote-based county
 * officer winners. When `sumFusionLines` is true (New York), sums all party ballot lines for the
 * same candidate in a contest before selecting the winner and retains all fusion party lines.
 */
export function parseOpenElectionsCountyCsv(
  csvText: string,
  opts: {
    readonly state: string;
    readonly electionDate: string;
    readonly sourceUrl: string;
    readonly defaultCounty?: string | null | undefined;
    readonly sumFusionLines?: boolean | undefined;
    readonly provenance?: CountyResultProvenance | undefined;
    readonly verifiedByPrimary?: boolean | undefined;
  },
): OpenElectionsCountyParseResult {
  const cleanedCsv = stripCsvBannerLines(csvText);
  if (cleanedCsv.trim() === '') {
    throw new ResultsFormatError(SOURCE_NAME, 'OpenElections CSV payload is empty');
  }

  let records: Record<string, string>[];
  try {
    records = parseCsv(cleanedCsv, {
      columns: true,
      skip_empty_lines: true,
      relax_column_count: true,
      trim: true,
    });
  } catch {
    throw new ResultsFormatError(SOURCE_NAME, 'OpenElections CSV could not be parsed');
  }

  type CandAgg = {
    displayName: string;
    votes: number;
    partyLines: Set<string>;
  };

  type ContestAgg = {
    readonly county: string;
    readonly officeFamily: CountyOfficeFamily;
    readonly rawOffice: string;
    readonly district: string | null;
    readonly candidates: Map<string, CandAgg>;
    writeInVotes: number;
  };

  const contests = new Map<string, ContestAgg>();
  let droppedContact = 0;
  let droppedWriteIns = 0;

  for (const record of records) {
    const rawOffice = getCol(record, ['office', 'contest', 'contest_name', 'contestname', 'race']);
    const family = classifyCountyOffice(rawOffice);
    if (family === null) continue;

    const rawCounty = getCol(record, ['county', 'county_name']) || (opts.defaultCounty ?? '');
    const county = normalizeCounty(rawCounty);
    if (county === null) continue;

    const rawDistrict = getCol(record, ['district', 'seat']);
    const district = rawDistrict !== '' ? rawDistrict : null;
    const rawCandidateField = getCol(record, [
      'candidate',
      'candidate_name',
      'candidatename',
      'candidatechoice',
      'choice_name',
      'choicename',
      'choice',
    ]);
    const rawPartyField = getCol(record, ['party', 'party_name']);
    const { candidate: rawCandidate, party: rawParty } = splitInlineCandidateParty(
      rawCandidateField,
      rawPartyField,
    );

    if (
      looksPersonal(rawCandidate) ||
      looksPersonal(rawOffice) ||
      looksPersonal(rawDistrict) ||
      looksPersonal(rawCounty)
    ) {
      droppedContact += 1;
      continue;
    }

    const loweredCand = rawCandidate.toLowerCase();
    if (NON_CANDIDATE_LABELS.has(loweredCand)) continue;

    const votes = rowVotes(record);
    const contestKey = `${county}|${family}|${rawOffice.toLowerCase()}|${(district ?? '').toLowerCase()}`;
    let agg = contests.get(contestKey);
    if (agg === undefined) {
      agg = {
        county,
        officeFamily: family,
        rawOffice,
        district,
        candidates: new Map<string, CandAgg>(),
        writeInVotes: 0,
      };
      contests.set(contestKey, agg);
    }

    if (WRITE_IN_RE.test(rawCandidate)) {
      droppedWriteIns += 1;
      agg.writeInVotes += votes;
      continue;
    }

    const parsedName = parseName(rawCandidate, 'auto');
    if (parsedName.last === null) continue;

    const personNorm = nameKey(parsedName.first, parsedName.last) ?? loweredCand;
    const candKey =
      opts.sumFusionLines === true ? personNorm : `${personNorm}|${rawParty.toLowerCase()}`;

    const existing = agg.candidates.get(candKey);
    if (existing !== undefined) {
      existing.votes += votes;
      if (rawParty !== '') existing.partyLines.add(rawParty);
    } else {
      const partyLines = new Set<string>();
      if (rawParty !== '') partyLines.add(rawParty);
      agg.candidates.set(candKey, {
        displayName: rawCandidate,
        votes,
        partyLines,
      });
    }
  }

  const winners: OpenElectionsCountyWinner[] = [];
  let tiedContests = 0;

  for (const contest of contests.values()) {
    const ranked = [...contest.candidates.values()]
      .filter((c) => c.votes > 0)
      .sort((a, b) => b.votes - a.votes || byteOrder(a.displayName, b.displayName));

    const leader = ranked[0];
    if (leader === undefined) continue;
    const runnerUp = ranked[1];
    if (runnerUp !== undefined && leader.votes === runnerUp.votes) {
      tiedContests += 1;
      continue;
    }
    if (contest.writeInVotes > 0 && leader.votes <= contest.writeInVotes) {
      continue;
    }

    winners.push({
      state: opts.state.toUpperCase(),
      county: contest.county,
      officeFamily: contest.officeFamily,
      rawOffice: contest.rawOffice,
      district: contest.district,
      electionDate: opts.electionDate,
      candidateName: leader.displayName,
      partyLines: [...leader.partyLines].sort(byteOrder),
      votes: leader.votes,
      margin: runnerUp !== undefined ? leader.votes - runnerUp.votes : null,
      sourceUrl: opts.sourceUrl,
      provenance: opts.provenance ?? 'archive_copy',
      verifiedByPrimary: opts.verifiedByPrimary ?? false,
    });
  }

  winners.sort((a, b) =>
    byteOrder(
      `${a.state}|${a.county}|${a.officeFamily}|${a.district ?? ''}|${a.candidateName}`,
      `${b.state}|${b.county}|${b.officeFamily}|${b.district ?? ''}|${b.candidateName}`,
    ),
  );

  const contentHash = createHash('sha256')
    .update(
      JSON.stringify(
        winners.map((w) => [
          w.county,
          w.officeFamily,
          w.district,
          w.candidateName,
          w.partyLines,
          w.votes,
        ]),
      ),
    )
    .digest('hex');

  return {
    state: opts.state.toUpperCase(),
    electionDate: opts.electionDate,
    contentHash,
    winners,
    contestCount: contests.size,
    tiedContests,
    droppedContact,
    droppedWriteIns,
  };
}

/**
 * Merges staggered multi-cycle county commission winners (such as Kansas 2024 + 2026) by
 * `(state, county, officeFamily, district)`, keeping the newer election when the same seat ran in
 * both cycles and preserving all districts across expanded 5-member boards (never capping at 3).
 */
export function mergeStaggeredCountyWinners(
  cycles: readonly (readonly OpenElectionsCountyWinner[])[],
): readonly OpenElectionsCountyWinner[] {
  const bySeat = new Map<string, OpenElectionsCountyWinner>();
  for (const cycle of cycles) {
    for (const winner of cycle) {
      const seatKey = [
        winner.state,
        winner.county.toLowerCase(),
        winner.officeFamily,
        (winner.district ?? winner.rawOffice).toLowerCase(),
      ].join('|');
      const existing = bySeat.get(seatKey);
      if (existing === undefined || winner.electionDate > existing.electionDate) {
        bySeat.set(seatKey, winner);
      }
    }
  }
  return [...bySeat.values()].sort((a, b) =>
    byteOrder(
      `${a.state}|${a.county}|${a.officeFamily}|${a.district ?? ''}|${a.electionDate}`,
      `${b.state}|${b.county}|${b.officeFamily}|${b.district ?? ''}|${b.electionDate}`,
    ),
  );
}

/**
 * Fetches one OpenElections county CSV at a pinned GitHub commit SHA with SHA-256 change detection
 * and last-good preservation on fetch or parse failure.
 */
export async function readOpenElectionsCountyTarget(
  ctx: RunContext,
  target: OpenElectionsCountyTarget,
  opts: {
    readonly commitSha: string;
    readonly previous?: OpenElectionsCountyParseResult | null;
  },
): Promise<OpenElectionsCountyLoadResult> {
  const previous = opts.previous ?? null;
  const preserve = (reason: string): OpenElectionsCountyLoadResult =>
    previous !== null
      ? {
          kind: 'preserved_last_good',
          result: previous,
          changed: false,
          preservedLastGood: true,
          reason,
        }
      : {
          kind: 'failed',
          result: null,
          changed: false,
          preservedLastGood: false,
          reason,
        };

  if (!COMMIT_SHA_RE.test(opts.commitSha)) {
    return preserve('unpinned_commit_sha');
  }

  const url = pinnedOpenElectionsRawUrl(target.repo, opts.commitSha, target.filePath);
  if (url === null) {
    return preserve('invalid_target_path');
  }
  const fetched = await fetchBody(ctx, url, {
    class: 'dataset',
    maxBytes: MAX_CSV_BYTES,
    state: target.state,
  });
  if (fetched.kind !== 'ok') {
    return preserve(`fetch_${fetched.kind}`);
  }

  try {
    const parsed = parseOpenElectionsCountyCsv(Buffer.from(fetched.bytes).toString('utf8'), {
      state: target.state,
      electionDate: target.electionDate,
      sourceUrl: fetched.finalUrl,
      defaultCounty: target.countyFilter?.length === 1 ? (target.countyFilter[0] ?? null) : null,
      sumFusionLines: target.sumFusionLines,
      provenance: 'archive_copy',
      verifiedByPrimary: false,
    });
    return {
      kind: 'ok',
      result: parsed,
      changed: previous === null || previous.contentHash !== parsed.contentHash,
      preservedLastGood: false,
    };
  } catch (err) {
    const reason = err instanceof ResultsFormatError ? err.message : 'parse_error';
    return preserve(reason);
  }
}

/** Builds a pinned raw GitHub URL for a single explicit OpenElections file; null if unpinned or unsafe. */
export function pinnedOpenElectionsRawUrl(
  repo: string,
  commitSha: string,
  filePath: string,
): string | null {
  if (!/^openelections-(?:data|sources)-[a-z]{2}$/u.test(repo)) return null;
  if (!COMMIT_SHA_RE.test(commitSha)) return null;
  const cleanedPath = filePath.trim();
  if (
    cleanedPath === '' ||
    cleanedPath.startsWith('/') ||
    cleanedPath.endsWith('/') ||
    cleanedPath.includes('..') ||
    /[*?\\]/u.test(cleanedPath)
  ) {
    return null;
  }
  const encoded = cleanedPath.split('/').map(encodeURIComponent).join('/');
  return `${GITHUB_RAW_BASE}/openelections/${repo}/${commitSha}/${encoded}`;
}

/**
 * Parses an OpenElections county/precinct CSV into `ContestTally[]` for `StateResultsSource`,
 * keeping only classified county/township offices, stripping personal contact data, aggregating
 * votes across precincts/modes, and marking the election label with archive-copy provenance.
 */
export function parseOpenElectionsCountyTallies(
  csvText: string,
  opts: {
    readonly state: string;
    readonly electionDate: string;
    readonly defaultCounty?: string | null | undefined;
    readonly sumFusionLines?: boolean | undefined;
    readonly provenance?: CountyResultProvenance | undefined;
  },
): readonly ContestTally[] {
  const cleanedCsv = stripCsvBannerLines(csvText);
  if (cleanedCsv.trim() === '') {
    throw new ResultsFormatError(SOURCE_NAME, 'OpenElections CSV payload is empty');
  }
  let records: Record<string, string>[];
  try {
    records = parseCsv(cleanedCsv, {
      columns: true,
      skip_empty_lines: true,
      relax_column_count: true,
      trim: true,
    });
  } catch {
    throw new ResultsFormatError(SOURCE_NAME, 'OpenElections CSV could not be parsed');
  }

  type CandAgg = {
    name: string;
    partyLines: Set<string>;
    votes: number;
  };
  type ContestAgg = {
    readonly county: string;
    readonly rawOffice: string;
    readonly district: string | null;
    readonly candidates: Map<string, CandAgg>;
    writeInTotal: number;
  };

  const contests = new Map<string, ContestAgg>();

  for (const record of records) {
    const rawOffice = getCol(record, ['office', 'contest', 'contest_name', 'contestname', 'race']);
    const family = classifyCountyOffice(rawOffice);
    if (family === null) continue;

    const rawCounty = getCol(record, ['county', 'county_name']) || (opts.defaultCounty ?? '');
    const county = normalizeCounty(rawCounty);
    if (county === null) continue;

    const rawDistrict = getCol(record, ['district', 'seat']);
    const district = rawDistrict !== '' ? rawDistrict : null;
    const rawCandidateField = getCol(record, [
      'candidate',
      'candidate_name',
      'candidatename',
      'candidatechoice',
      'choice_name',
      'choicename',
      'choice',
    ]);
    const rawPartyField = getCol(record, ['party', 'party_name']);
    const { candidate: rawCandidate, party: rawParty } = splitInlineCandidateParty(
      rawCandidateField,
      rawPartyField,
    );

    if (
      looksPersonal(rawCandidate) ||
      looksPersonal(rawOffice) ||
      looksPersonal(rawDistrict) ||
      looksPersonal(rawCounty)
    ) {
      continue;
    }
    const loweredCand = rawCandidate.toLowerCase();
    if (NON_CANDIDATE_LABELS.has(loweredCand)) continue;

    const votes = rowVotes(record);
    const contestKey = `${county}|${family}|${rawOffice.toLowerCase()}|${(district ?? '').toLowerCase()}`;
    let agg = contests.get(contestKey);
    if (agg === undefined) {
      agg = {
        county,
        rawOffice,
        district,
        candidates: new Map<string, CandAgg>(),
        writeInTotal: 0,
      };
      contests.set(contestKey, agg);
    }

    if (WRITE_IN_RE.test(rawCandidate)) {
      agg.writeInTotal += votes;
      continue;
    }

    const parsedName = parseName(rawCandidate, 'auto');
    if (parsedName.last === null) continue;

    const personNorm = nameKey(parsedName.first, parsedName.last) ?? loweredCand;
    const candKey =
      opts.sumFusionLines === true ? personNorm : `${personNorm}|${rawParty.toLowerCase()}`;

    const existing = agg.candidates.get(candKey);
    if (existing !== undefined) {
      existing.votes += votes;
      if (rawParty !== '') existing.partyLines.add(rawParty);
    } else {
      const partyLines = new Set<string>();
      if (rawParty !== '') partyLines.add(rawParty);
      agg.candidates.set(candKey, {
        name: rawCandidate,
        partyLines,
        votes,
      });
    }
  }

  const year = opts.electionDate.slice(0, 4);
  const provenance = opts.provenance ?? 'archive_copy';
  const electionLabel =
    provenance === 'archive_copy'
      ? `${year} General Election (archive copy)`
      : `${year} General Election`;

  const tallies: ContestTally[] = [];
  for (const contest of contests.values()) {
    const candidates = [...contest.candidates.values()]
      .map((c) => {
        const parties = [...c.partyLines].sort(byteOrder);
        return {
          name: c.name,
          partyText: parties.length === 0 ? null : parties.join('/'),
          votes: c.votes,
          writeIn: false,
        };
      })
      .sort((a, b) => b.votes - a.votes || byteOrder(a.name, b.name));

    tallies.push({
      contestName: contest.rawOffice,
      jurisdictionText: contest.county,
      districtText: contest.district,
      partyText: null,
      electionLabel,
      magnitude: null,
      candidates,
      writeInTotal: contest.writeInTotal,
    });
  }

  return sortTallies(tallies);
}

const KS_TARGETS_BY_DATE: ReadonlyMap<string, OpenElectionsCountyTarget> = new Map(
  OPENELECTIONS_COUNTY_TARGETS.filter((t) => t.state === 'KS').map((t) => [t.electionDate, t]),
);

/** Election dates served by the Kansas OpenElections county officer caller (`2024-11-05`, `2026-11-03`). */
export const KS_OPENELECTIONS_DATES: readonly string[] = Object.freeze(
  [...KS_TARGETS_BY_DATE.keys()].sort(),
);

async function resolvePinnedHeadCommit(
  ctx: RunContext,
  source: Pick<StateResultsSource, 'id' | 'state'>,
  repo: string,
): Promise<string | null> {
  const headUrl = `${GITHUB_API_BASE}/repos/openelections/${repo}/commits/HEAD`;
  const page = await fetchPage(ctx, source, headUrl);
  if (page === null) return null;
  const parsed = parseJsonPayload(source.id, page.bytes);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new ResultsFormatError(source.id, 'GitHub commits/HEAD payload is not an object');
  }
  const sha = (parsed as Record<string, unknown>)['sha'];
  if (typeof sha !== 'string' || !COMMIT_SHA_RE.test(sha)) {
    throw new ResultsFormatError(
      source.id,
      'GitHub commits/HEAD response has no 40-hex commit SHA',
    );
  }
  return sha;
}

/**
 * Kansas OpenElections county officer results source (`openelections-county-officers`): reads the
 * Kansas 2024 and Nov 3 2026 statewide precinct CSVs from pinned GitHub commits. Rows are kept as
 * archive/copy provenance (`certifiedStored` always returns `false`) until primary county canvass
 * verification confirms them.
 */
export const ksOpenElectionsCountyResults: StateResultsSource = {
  id: SOURCE_NAME,
  state: 'KS',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: null,
  backfillListedDates: true,
  parserVersion: 1,

  listDates(): Promise<readonly string[] | null> {
    return Promise.resolve(KS_OPENELECTIONS_DATES);
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const target = KS_TARGETS_BY_DATE.get(date);
    if (target === undefined) return null;
    const commitSha = await resolvePinnedHeadCommit(ctx, ksOpenElectionsCountyResults, target.repo);
    if (commitSha === null) return null;
    const url = pinnedOpenElectionsRawUrl(target.repo, commitSha, target.filePath);
    if (url === null) return null;
    const fileName = target.filePath.split('/').at(-1) ?? `ks-${date}.csv`;
    return downloadExport(ctx, ksOpenElectionsCountyResults, {
      date,
      url,
      fileName,
      previous,
      maxBytes: MAX_CSV_BYTES,
    });
  },

  parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    return Promise.resolve().then(() =>
      parseOpenElectionsCountyTallies(decodeText(raw), {
        state: 'KS',
        electionDate: date,
        provenance: 'archive_copy',
      }),
    );
  },

  // Archive copy provenance: never self-certifies until primary county canvass verification confirms it.
  certifiedStored(): Promise<boolean> {
    return Promise.resolve(false);
  },
};

export const KS_SOURCE: StateResultsSource = ksOpenElectionsCountyResults;
