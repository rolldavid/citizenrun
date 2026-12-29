// Rhode Island's results (`ri-boe-results`, PIPE-results-state): the Board of Elections' results
// portals. Elections from 2024 specials onward are published on the Enhanced Voting portal
// (`electionresults.ri.gov`), whose jurisdiction endpoint lists each election and whose `/data`
// JSON returns all federal, statewide, General Assembly, and municipal contests with official
// certification state (`isOfficialResults`). Historical 2018-2024 elections remain on the state
// portal (`www.ri.gov/election/results/`), where each election's `statewide.json` names its date
// and its data page links a fixed-width zip (`<kind><year>l.zip`: contest 1-4, candidate 5-7,
// precinct 8-11, votes 12-17, party 102-104, district type 105-107, district code 108-111,
// contest title 112-167, candidate name 168-205, precinct name 206-235, district name 236-260,
// votes allowed 261-262, referendum flag 263).
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  DATA_MAX_BYTES,
  parseEnhancedVotingElection,
  parseEnhancedVotingSeatCount,
} from '../enhanced-voting.ts';
import { downloadExport } from './store.ts';
import {
  ContestAccumulator,
  cleanCell,
  decodeText,
  fetchPage,
  sortTallies,
  withZip,
} from './read.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, ResultsSourceId, StateResultsSource, StoredExport } from './types.ts';

const SOURCE_ID: string = 'ri-boe-results';
export const SOURCE_IDS = [SOURCE_ID] as const;

export const RI_INDEX_URL = 'https://www.ri.gov/election/results/';
/** The Board of Elections portal heading once an election's results are certified. */
export const RI_CERTIFIED_LABEL = 'Official results';
const JSON_BASE = 'https://rigov.s3.amazonaws.com/election/results/';

const ENHANCED_HOST = 'https://electionresults.ri.gov';
const ENHANCED_CLIENT = 'RhodeIsland';
/** The Board of Elections Enhanced Voting jurisdiction endpoint listing recent and current elections. */
export const RI_JURISDICTION_URL = `${ENHANCED_HOST}/results/public/api/jurisdictions/${ENHANCED_CLIENT}`;

/** The `/data` JSON URL for a Rhode Island Enhanced Voting election slug. */
export function riElectionDataUrl(publicElectionId: string): string {
  return `${ENHANCED_HOST}/results/public/api/elections/${ENHANCED_CLIENT}/${encodeURIComponent(publicElectionId)}/data`;
}

/** The election page that carries the official/unofficial label for a stored RI data zip URL. */
export function riElectionPageUrl(storedUrl: string): string | null {
  const match = /^(https:\/\/www\.ri\.gov\/election\/results\/\d{4}\/[a-z_]+\/)data\//u.exec(
    storedUrl,
  );
  return match?.[1] ?? null;
}
/** The oldest election date read (D-1016). */
const HISTORY_FROM = '2018-01-01';

/** One election of the index: `2024/general_election`. */
export type RiElection = { readonly path: string; readonly date: string };

const LINE_LENGTH = 263;

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** The index's elections as `<year>/<kind>` paths. */
export function riElectionPaths(html: string): readonly string[] {
  const $ = load(html);
  const paths = new Set<string>();
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href') ?? '';
    const match = /^(?:\/election\/results\/)?(?<path>\d{4}\/[a-z_]+)\/$/u.exec(href);
    if (match?.groups?.['path'] !== undefined) paths.add(match.groups['path']);
  });
  return [...paths].sort();
}

const StatewideSchema = z.object({ election_date: z.string() });

/** The date of an election's `statewide.json`: `November 05, 2024` or `2024-11-05` is 2024-11-05. */
export function riElectionDate(json: string): string {
  let parsed;
  try {
    parsed = StatewideSchema.parse(JSON.parse(json));
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the election summary names no date');
  }
  const trimmed = parsed.election_date.trim();
  if (/^\d{4}-\d{2}-\d{2}$/u.test(trimmed)) return trimmed;
  const match = /^(?<m>[A-Z][a-z]+) (?<d>\d{1,2}), (?<y>\d{4})$/u.exec(trimmed);
  const month = MONTHS.indexOf(match?.groups?.['m'] ?? '');
  if (match === null || month < 0) {
    throw new ResultsFormatError(
      SOURCE_ID,
      'the election summary has a date the reader does not know',
    );
  }
  const day = (match.groups?.['d'] ?? '').padStart(2, '0');
  return `${match.groups?.['y'] ?? ''}-${String(month + 1).padStart(2, '0')}-${day}`;
}

/** The long results file a data page links: `rigen2024l.zip`, `ripri2018l.zip`, `ppp2024l.zip`, `rispec2023l.zip`. */
export function riLongZip(html: string): string | null {
  const $ = load(html);
  let found: string | null = null;
  $('a[href]').each((_, el) => {
    const href = ($(el).attr('href') ?? '').trim();
    if (found === null && /(?:^|\/)[a-z][a-z0-9_-]*\d{4}[a-z0-9_-]*l\.zip$/iu.test(href)) {
      found = href;
    }
  });
  return found;
}

type Line = {
  readonly contest: string;
  readonly party: string;
  readonly districtType: string;
  readonly title: string;
  readonly name: string;
  readonly precinct: string;
  readonly districtName: string;
  readonly votes: number;
  readonly allowed: number;
};

function readLine(line: string): Line | null {
  if (
    (line.length !== LINE_LENGTH && line.length !== LINE_LENGTH - 1) ||
    !/^\d{17}$/u.test(line.slice(0, 17))
  ) {
    throw new ResultsFormatError(SOURCE_ID, 'a line of the results file has an unknown layout');
  }
  // A referendum's lines are no candidate contest.
  const flag = line[262];
  if (flag === 'Y') return null;
  if (flag !== undefined && flag !== ' ' && flag !== 'N') {
    throw new ResultsFormatError(SOURCE_ID, 'a line of the results file has an unknown flag');
  }
  const allowed = line.slice(260, 262).trim();
  if (!/^\d*$/u.test(allowed)) {
    throw new ResultsFormatError(SOURCE_ID, 'a line of the results file has an unknown seat count');
  }
  return {
    contest: line.slice(0, 4),
    votes: Number(line.slice(11, 17)),
    party: line.slice(101, 104).trim(),
    districtType: line.slice(104, 107).trim(),
    title: cleanCell(line.slice(111, 167)),
    name: cleanCell(line.slice(167, 205)),
    precinct: cleanCell(line.slice(205, 235)),
    districtName: cleanCell(line.slice(235, 260)),
    allowed: allowed === '' ? 0 : Number(allowed),
  };
}

/** A precinct's town: `Barrington 0101`, `Barrington Limited` and `Barrington Presidential` are Barrington's. */
function townOf(precinct: string): string | null {
  return (
    /^(?<town>.+?) (?:\d+[A-Z]?|Limited|Presidential|Mail|Provisional|Early)$/iu.exec(precinct)
      ?.groups?.['town'] ?? null
  );
}

/** A candidate's name without the party code some files put before it, and without the incumbent's `*`. */
function candidateName(line: Line): string {
  let name = line.name;
  if (line.party !== '' && name.startsWith(`${line.party} `))
    name = name.slice(line.party.length + 1);
  return name.replace(/\s*\*$/u, '').trim();
}

/** The file's kind from its name: `rigen`, `ripri`, `ppp`, `rippp`, `rispecial`, `rispec`, `spec`. */
function fileKind(entry: string): { label: string; primary: boolean } {
  const base = (entry.split('/').at(-1) ?? entry).toLowerCase();
  if (base.startsWith('rigen') || /^gen\d{4}/u.test(base)) {
    return { label: 'General Election', primary: false };
  }
  if (base.startsWith('ripri') || /^pri\d{4}/u.test(base)) {
    return { label: 'Statewide Primary', primary: true };
  }
  if (base.startsWith('ppp') || base.startsWith('rippp')) {
    return { label: 'Presidential Preference Primary', primary: true };
  }
  if (base.startsWith('rispec') || base.startsWith('spec') || /special/u.test(base)) {
    const isPrimary = /pri/u.test(base);
    return {
      label: isPrimary ? 'Special Primary Election' : 'Special Election',
      primary: isPrimary,
    };
  }
  throw new ResultsFormatError(SOURCE_ID, 'the results file has a name the reader does not know');
}

const PARTY_PREFIX = /^(?<party>[A-Z]{3}) (?<rest>.+)$/u;
const TEMPORARY_COMMISSION = /\bcharter\s+review\s+commission\b/iu;

/**
 * The tallies of one long results file: each contest's lines summed over its precincts, the one
 * town they lie in as its jurisdiction. A primary's party is the party its candidates' lines carry,
 * or the party code a special primary puts before the contest's title.
 */
export function parseRiText(text: string, entry: string): readonly ContestTally[] {
  const kind = fileKind(entry);
  const byContest = new Map<string, Line[]>();
  for (const raw of text.split(/\r?\n/u)) {
    if (raw.trim() === '') continue;
    const line = readLine(raw);
    if (line === null) continue;
    const list = byContest.get(line.contest) ?? [];
    list.push(line);
    byContest.set(line.contest, list);
  }
  const tallies: ContestTally[] = [];
  for (const lines of byContest.values()) {
    const first = lines[0];
    if (first === undefined) continue;
    const parties = new Set(
      lines.filter((l) => l.party !== '' && l.party !== 'NON').map((l) => l.party),
    );
    let title = first.title;
    if (TEMPORARY_COMMISSION.test(title)) continue;
    let party: string | null = null;
    const prefixed = PARTY_PREFIX.exec(title);
    const prefix = prefixed?.groups?.['party'];
    if (prefix !== undefined && parties.size === 1 && parties.has(prefix)) {
      title = prefixed?.groups?.['rest'] ?? title;
      party = prefix;
    } else if (kind.primary) {
      const [only] = parties;
      party = parties.size === 1 && only !== undefined ? only : null;
    }
    // A statewide contest names no district type, or the whole state as `Countywide`.
    const statewide = first.districtType === '' || first.districtType === 'CTW';
    const contest = new ContestAccumulator(title, {
      districtText: statewide ? null : first.districtName || null,
      partyText: party,
      electionLabel: kind.label,
    });
    const towns = new Set<string>();
    for (const line of lines) {
      const town = townOf(line.precinct);
      if (town !== null) towns.add(town);
      contest.add({
        choice: candidateName(line),
        namedWriteIn: null,
        partyText: line.party === 'NON' ? null : line.party || null,
        votes: line.votes,
        place: null,
        magnitude: line.allowed,
      });
    }
    const [town] = towns;
    tallies.push(contest.tally(SOURCE_ID, towns.size === 1 && town !== undefined ? town : null));
  }
  return sortTallies(tallies);
}

const TextsSchema = z
  .array(z.object({ languageId: z.string().nullable(), text: z.string().nullable() }))
  .nullable();

const FlexibleVoteForSchema = z
  .union([z.number().int().min(0), z.string(), TextsSchema])
  .nullable()
  .optional();

const RiJurisdictionSchema = z.object({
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

const RiEnhancedOptionSchema = z.object({
  name: TextsSchema,
  voteCount: z.number().int().min(0).nullable(),
  party: z.object({ abbreviation: z.string().nullable() }).nullable().optional(),
  isWriteIn: z.boolean().nullable().optional(),
  isQualifiedWriteIn: z.boolean().nullable().optional(),
});

const RiEnhancedBallotItemSchema = z.object({
  name: TextsSchema,
  voteFor: FlexibleVoteForSchema,
  contestType: z.string().nullable().optional(),
  partyName: z.string().nullable().optional(),
  summaryResults: z
    .object({ ballotOptions: z.array(RiEnhancedOptionSchema).nullable() })
    .nullable(),
});

const RiEnhancedDataSchema = z.object({
  jurisdiction: z.object({ name: TextsSchema }),
  election: z.object({
    name: TextsSchema,
    electionDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}/u)
      .nullable(),
    isOfficialResults: z.boolean().nullable(),
    isPrimary: z.boolean().nullable().optional(),
  }),
  ballotItems: z.array(RiEnhancedBallotItemSchema),
});

/** One election listed on Rhode Island's Enhanced Voting jurisdiction endpoint. */
export type RiEnhancedElection = {
  readonly id: string;
  readonly date: string;
  readonly name: string;
};

export type RiElectionKind = 'general' | 'primary' | 'special' | 'referendum_only' | 'recount';

export type RiClassifiedElection = RiEnhancedElection & {
  readonly kind: RiElectionKind;
  /** True when the election name indicates one or more candidate seats (not solely referenda). */
  readonly hasCandidateSeat: boolean;
  /** Canonical Rhode Island municipalities named in the election title. */
  readonly municipalities: readonly string[];
  /** Municipalities whose clause in the title includes a candidate seat (excluding referendum-only clauses). */
  readonly candidateSeatMunicipalities: readonly string[];
};

export type RiJurisdictionDiff = {
  readonly added: readonly RiClassifiedElection[];
  readonly removed: readonly RiClassifiedElection[];
  readonly total: number;
};

/** All 39 Rhode Island cities and towns sorted longest-first so compound names match before substrings. */
const RI_MUNICIPALITIES_LONGEST_FIRST: readonly string[] = Object.freeze(
  [
    'Barrington',
    'Bristol',
    'Burrillville',
    'Central Falls',
    'Charlestown',
    'Coventry',
    'Cranston',
    'Cumberland',
    'East Greenwich',
    'East Providence',
    'Exeter',
    'Foster',
    'Glocester',
    'Hopkinton',
    'Jamestown',
    'Johnston',
    'Lincoln',
    'Little Compton',
    'Middletown',
    'Narragansett',
    'New Shoreham',
    'Newport',
    'North Kingstown',
    'North Providence',
    'North Smithfield',
    'Pawtucket',
    'Portsmouth',
    'Providence',
    'Richmond',
    'Scituate',
    'Smithfield',
    'South Kingstown',
    'Tiverton',
    'Warren',
    'Warwick',
    'West Greenwich',
    'West Warwick',
    'Westerly',
    'Woonsocket',
  ].sort((a, b) => b.length - a.length),
);

const RI_SEAT_WORDS_RE =
  /\b(?:council|senate|house|representative|senator|school|mayor|ward|district|probate|moderator|committee)\b/iu;
const RI_REFERENDUM_ONLY_RE = /\breferend(?:um|a)\b/iu;

function extractRiMunicipalities(name: string): readonly string[] {
  let remaining = name;
  const found: string[] = [];
  for (const muni of RI_MUNICIPALITIES_LONGEST_FIRST) {
    const escaped = muni.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
    const re = new RegExp(`\\b${escaped}\\b`, 'iu');
    if (re.test(remaining)) {
      found.push(muni);
      remaining = remaining.replace(new RegExp(`\\b${escaped}\\b`, 'giu'), ' ');
    }
  }
  return found.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** Classifies a Rhode Island Enhanced Voting jurisdiction entry by election kind and named towns. */
export function classifyRiEnhancedElection(election: RiEnhancedElection): RiClassifiedElection {
  const name = election.name;
  const municipalities = extractRiMunicipalities(name);

  // Split multi-event special election titles into clauses so referendum-only clauses
  // (e.g. "Special Referenda North Smithfield") do not pollute candidate-seat towns.
  const clauses = name
    .split(/(?=\bSpecial\s+(?:Election|Elections|Referend(?:um|a))\b)/iu)
    .map((c) => c.trim())
    .filter(Boolean);
  const candidateSeatSet = new Set<string>();
  let anyNonPrimarySpecialSeat = false;
  for (const clause of clauses) {
    const isReferendumOnlyClause =
      RI_REFERENDUM_ONLY_RE.test(clause) && !RI_SEAT_WORDS_RE.test(clause);
    if (isReferendumOnlyClause) continue;
    if (!/\bprimary\b/iu.test(clause) && RI_SEAT_WORDS_RE.test(clause)) {
      anyNonPrimarySpecialSeat = true;
    }
    if (RI_SEAT_WORDS_RE.test(clause) || !RI_REFERENDUM_ONLY_RE.test(clause)) {
      for (const muni of extractRiMunicipalities(clause)) {
        candidateSeatSet.add(muni);
      }
    }
  }
  const candidateSeatMunicipalities = [...candidateSeatSet].sort((a, b) =>
    a < b ? -1 : a > b ? 1 : 0,
  );

  let kind: RiElectionKind;
  let hasCandidateSeat: boolean;

  if (/\brecount\b/iu.test(name)) {
    kind = 'recount';
    hasCandidateSeat = true;
  } else if (/\bgeneral\s+election\b/iu.test(name)) {
    kind = 'general';
    hasCandidateSeat = true;
  } else if (/\bprimary\b/iu.test(name) && !anyNonPrimarySpecialSeat) {
    kind = 'primary';
    hasCandidateSeat = true;
  } else if (RI_REFERENDUM_ONLY_RE.test(name) && !RI_SEAT_WORDS_RE.test(name)) {
    kind = 'referendum_only';
    hasCandidateSeat = false;
  } else {
    kind = 'special';
    hasCandidateSeat = !RI_REFERENDUM_ONLY_RE.test(name) || RI_SEAT_WORDS_RE.test(name);
  }

  return {
    ...election,
    kind,
    hasCandidateSeat,
    municipalities,
    candidateSeatMunicipalities,
  };
}

/**
 * Compares two snapshots of Rhode Island's Enhanced Voting jurisdiction listing to detect newly
 * published elections (`added`) on the daily poll.
 */
export function detectRiJurisdictionChanges(
  previous: readonly RiEnhancedElection[],
  current: readonly RiEnhancedElection[],
): RiJurisdictionDiff {
  const prevIds = new Set(previous.map((e) => e.id));
  const currIds = new Set(current.map((e) => e.id));
  const added = current
    .filter((e) => !prevIds.has(e.id))
    .map(classifyRiEnhancedElection)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id.localeCompare(b.id)));
  const removed = previous
    .filter((e) => !currIds.has(e.id))
    .map(classifyRiEnhancedElection)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id.localeCompare(b.id)));
  return { added, removed, total: current.length };
}

/**
 * Returns municipalities that held an intervening candidate-seat special election strictly between
 * `afterDate` and `beforeDate` (for example between the November 2024 and November 2026 general
 * elections), where a 2024 general winner alone is not proof of a sitting holder.
 */
export function riInterveningSpecialMunicipalities(
  elections: readonly RiEnhancedElection[],
  afterDate: string,
  beforeDate: string,
): ReadonlySet<string> {
  const places = new Set<string>();
  for (const raw of elections) {
    if (raw.date <= afterDate || raw.date >= beforeDate) continue;
    const classified = classifyRiEnhancedElection(raw);
    if (classified.kind !== 'special' || !classified.hasCandidateSeat) continue;
    for (const muni of classified.candidateSeatMunicipalities) {
      places.add(muni.toLowerCase());
    }
  }
  return places;
}

/** Reads and classifies Rhode Island's live Enhanced Voting jurisdiction election list. */
export async function listRiEnhancedElections(
  ctx: RunContext,
): Promise<readonly RiClassifiedElection[] | null> {
  const elections = await runEnhancedElections(ctx);
  if (elections === null) return null;
  return elections.map(classifyRiEnhancedElection);
}

function englishText(texts: z.infer<typeof TextsSchema> | undefined): string {
  const list = (texts ?? []).filter((entry) => (entry.text ?? '').trim() !== '');
  const chosen = list.find((entry) => entry.languageId === 'en') ?? list[0];
  return chosen?.text?.trim().replace(/\s+/gu, ' ') ?? '';
}

function cleanElectionLabel(raw: string): string | null {
  const cleaned = cleanCell(raw.replace(/<[^>]*>/gu, ' '))
    .replace(/\s+/gu, ' ')
    .trim();
  return cleaned === '' ? null : cleaned.slice(0, 200);
}

/** True when `raw` begins with a JSON object (`{`), after an optional UTF-8 BOM and whitespace. */
function isJsonBytes(raw: Uint8Array): boolean {
  let i = 0;
  if (raw.length >= 3 && raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf) {
    i = 3;
  }
  while (
    i < raw.length &&
    (raw[i] === 0x20 || raw[i] === 0x09 || raw[i] === 0x0a || raw[i] === 0x0d)
  ) {
    i += 1;
  }
  return raw[i] === 0x7b;
}

/** Parses Rhode Island's Enhanced Voting jurisdiction JSON into its listed elections. */
export function parseRiJurisdiction(raw: Uint8Array): readonly RiEnhancedElection[] {
  let json: unknown;
  try {
    json = JSON.parse(decodeText(raw)) as unknown;
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the jurisdiction listing is not JSON');
  }
  const parsed = RiJurisdictionSchema.safeParse(json);
  if (!parsed.success) {
    throw new ResultsFormatError(SOURCE_ID, 'the jurisdiction listing has an unexpected shape');
  }
  return (parsed.data.elections ?? []).map((election) => ({
    id: election.publicElectionId,
    date: election.electionDate.slice(0, 10),
    name: cleanElectionLabel(englishText(election.name)) ?? '',
  }));
}

/**
 * Picks the main Enhanced Voting election when multiple entries share a date: skips recount-only
 * entries when a regular election exists and prefers statewide general/primary elections over
 * single-race specials.
 */
export function selectRiEnhancedElection(
  elections: readonly RiEnhancedElection[],
  date: string,
): RiEnhancedElection | null {
  const onDate = elections.filter((election) => election.date === date);
  if (onDate.length === 0) return null;
  if (onDate.length === 1) return onDate[0] ?? null;
  const nonRecount = onDate.filter((election) => !/\brecount\b/iu.test(election.name));
  const pool = nonRecount.length > 0 ? nonRecount : onDate;
  const score = (election: RiEnhancedElection): number => {
    const name = election.name;
    if (/\bgeneral\s+election\b/iu.test(name)) return 4;
    if (/\bstatewide\s+primary\b/iu.test(name)) return 3;
    if (/\bpresidential\s+preference\s+primary\b/iu.test(name)) return 3;
    if (/\bgeneral\b|\bprimary\b/iu.test(name)) return 2;
    return 1;
  };
  return (
    [...pool].sort((a, b) => score(b) - score(a) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0] ??
    null
  );
}

const ENHANCED_PARTY_PREFIX = /^(?<party>DEM|REP|LIB|GRN|MOD)\s+(?<rest>.+)$/u;
const NON_PARTISAN_PREFIX = /^Non[- ]?Partisan\s+/iu;
const QUESTION_CONTEST_TYPE =
  /\b(?:ballot\s*measure|question|measure|referendum|proposition|amendment)\b/iu;
const YES_NO_CHOICE = /^(?:yes|no|for|against|approve|reject|retain|do not retain)$/iu;
const PRIMARY_LABEL = /\bprimary\b/iu;
const RI_DISTRICT_TITLE =
  /^(?:Senator in General Assembly|Representative in General Assembly|Representative in Congress)\s+District\s+0*([1-9]\d?)$/iu;

/**
 * Splits a Rhode Island Enhanced Voting contest title: removes an optional leading party prefix
 * (`DEM `, `REP `), moves a leading `"Town: "` prefix into `jurisdictionText`, and strips
 * `"Non-Partisan"` from the office title (e.g. `"Central Falls: Non-Partisan City Council Ward 1"`
 * -> `{ contestName: "City Council Ward 1", jurisdictionText: "Central Falls" }`).
 */
export function normalizeRiContestTitle(rawTitle: string): {
  readonly contestName: string;
  readonly jurisdictionText: string | null;
  readonly partyPrefix: string | null;
} {
  let rest = cleanCell(rawTitle).replace(/\s+/gu, ' ');
  let partyPrefix: string | null = null;
  const prefixed = ENHANCED_PARTY_PREFIX.exec(rest);
  if (prefixed?.groups?.['party'] !== undefined && prefixed.groups['rest'] !== undefined) {
    partyPrefix = prefixed.groups['party'];
    rest = prefixed.groups['rest'].trim();
  }
  const colonIdx = rest.indexOf(':');
  if (colonIdx > 0) {
    const place = rest.slice(0, colonIdx).trim();
    const office = rest
      .slice(colonIdx + 1)
      .trim()
      .replace(NON_PARTISAN_PREFIX, '')
      .trim();
    if (place !== '' && office !== '') {
      return { contestName: office, jurisdictionText: place, partyPrefix };
    }
  }
  return {
    contestName: rest.replace(NON_PARTISAN_PREFIX, '').trim(),
    jurisdictionText: null,
    partyPrefix,
  };
}

function normalizeRiContestParty(raw: string | null | undefined): string | null {
  const cleaned = cleanCell(raw ?? undefined);
  if (cleaned === '') return null;
  const upper = cleaned.toUpperCase();
  if (upper === 'NON' || upper === 'NONPARTISAN' || upper === 'NON-PARTISAN') return null;
  if (upper === 'DEMOCRAT' || upper === 'DEMOCRATIC' || upper === 'DEM') return 'DEM';
  if (upper === 'REPUBLICAN' || upper === 'REP') return 'REP';
  return cleaned;
}

function normalizeRiCandidateParty(raw: string | null | undefined): string | null {
  const cleaned = cleanCell(raw ?? undefined);
  if (cleaned === '') return null;
  const upper = cleaned.toUpperCase();
  if (upper === 'NON' || upper === 'NONPARTISAN' || upper === 'NON-PARTISAN') return null;
  return cleaned;
}

function cleanEnhancedCandidateName(rawName: string, partyAbbr: string | null): string {
  let name = cleanCell(rawName).replace(/\s+/gu, ' ');
  if (partyAbbr !== null && partyAbbr !== '') {
    const paren = /\s*\(([^()]+)\)\s*$/u.exec(name);
    if (paren?.[1] !== undefined && paren[1].trim().toLowerCase() === partyAbbr.toLowerCase()) {
      name = name.slice(0, paren.index).trim();
    }
  }
  return name.replace(/\s*\*$/u, '').trim();
}

function parseEnhancedMagnitude(
  voteFor: z.infer<typeof FlexibleVoteForSchema>,
  contestName: string,
): number | null {
  if (typeof voteFor === 'number') {
    return voteFor >= 1 && voteFor <= 500 ? voteFor : null;
  }
  if (typeof voteFor === 'string') {
    return parseEnhancedVotingSeatCount([{ languageId: 'en', text: voteFor }], contestName);
  }
  return parseEnhancedVotingSeatCount(voteFor ?? null, contestName);
}

/**
 * Parses one Rhode Island Enhanced Voting `/data` JSON payload into contest tallies: drops ballot
 * measures and Yes/No referenda, splits `"Town: Office"` titles into `jurisdictionText` +
 * `contestName`, strips `"Non-Partisan"` and candidate trailing party tags, preserves multi-seat
 * `voteFor` magnitudes and write-in totals, and maps primary party labels.
 */
export function parseRiEnhancedData(raw: Uint8Array): readonly ContestTally[] {
  let json: unknown;
  try {
    json = JSON.parse(decodeText(raw)) as unknown;
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the answer is not JSON');
  }
  const parsed = RiEnhancedDataSchema.safeParse(json);
  if (!parsed.success) {
    throw new ResultsFormatError(SOURCE_ID, 'the answer is not an Enhanced Voting election data');
  }
  const { election, ballotItems } = parsed.data;
  const electionLabel = cleanElectionLabel(englishText(election.name));
  const isPrimary =
    election.isPrimary === true || (electionLabel !== null && PRIMARY_LABEL.test(electionLabel));

  const tallies: ContestTally[] = [];
  for (const item of ballotItems) {
    if (item.contestType && QUESTION_CONTEST_TYPE.test(item.contestType)) continue;
    const rawTitle = englishText(item.name);
    if (rawTitle === '') {
      throw new ResultsFormatError(SOURCE_ID, 'a contest has no name');
    }
    const options = item.summaryResults?.ballotOptions ?? [];
    if (options.length === 0) continue;
    const nonWriteInNames = options
      .filter((opt) => opt.isWriteIn !== true || opt.isQualifiedWriteIn === true)
      .map((opt) => englishText(opt.name))
      .filter((name) => name !== '');
    if (nonWriteInNames.length > 0 && nonWriteInNames.every((name) => YES_NO_CHOICE.test(name))) {
      continue;
    }

    const { contestName, jurisdictionText, partyPrefix } = normalizeRiContestTitle(rawTitle);
    if (contestName === '' || TEMPORARY_COMMISSION.test(contestName)) continue;

    const optionParties = new Set(
      options
        .map((opt) => normalizeRiCandidateParty(opt.party?.abbreviation))
        .filter((p): p is string => p !== null),
    );
    let partyText = normalizeRiContestParty(item.partyName);
    if (partyText === null && partyPrefix !== null) {
      partyText = partyPrefix;
    } else if (partyText === null && isPrimary && optionParties.size === 1) {
      partyText = [...optionParties][0] ?? null;
    }

    const districtMatch = RI_DISTRICT_TITLE.exec(contestName);
    const districtText =
      districtMatch?.[1] !== undefined ? `District ${String(Number(districtMatch[1]))}` : null;

    const contest = new ContestAccumulator(contestName, {
      districtText,
      partyText,
      electionLabel,
    });
    const magnitude = parseEnhancedMagnitude(item.voteFor, contestName);

    for (const option of options) {
      if (option.voteCount === null) {
        throw new ResultsFormatError(SOURCE_ID, 'a choice has no total');
      }
      const rawOptionName = englishText(option.name);
      const rawPartyAbbr = cleanCell(option.party?.abbreviation ?? undefined) || null;
      const party = normalizeRiCandidateParty(rawPartyAbbr);
      const qualified = option.isQualifiedWriteIn === true;
      const isUnnamedWriteIn = option.isWriteIn === true && !qualified;
      const cleanedName = cleanEnhancedCandidateName(rawOptionName, rawPartyAbbr);
      contest.add({
        choice: isUnnamedWriteIn ? 'Write-in' : cleanedName,
        namedWriteIn: qualified ? cleanedName : null,
        partyText: party,
        votes: option.voteCount,
        place: null,
        magnitude,
      });
    }
    tallies.push(contest.tally(SOURCE_ID, jurisdictionText));
  }
  return sortTallies(tallies);
}

/** The archive's long results file: the one text file at the zip's top level. */
async function readZip(raw: Uint8Array): Promise<readonly ContestTally[]> {
  return withZip(SOURCE_ID, raw, async (zip) => {
    const entries = zip.names.filter(
      (name) =>
        !name.includes('/') && /^[a-z][a-z0-9_-]*\d{4}[a-z0-9_-]*l\.(?:txt|asc)$/iu.test(name),
    );
    const [entry] = entries;
    if (entry === undefined || entries.length > 1) {
      throw new ResultsFormatError(SOURCE_ID, 'the zip holds no one long results file');
    }
    const bytes = await zip.read(entry);
    return parseRiText(new TextDecoder('latin1').decode(bytes), entry);
  });
}

const electionsByRun = new WeakMap<RunContext, Promise<readonly RiElection[] | null>>();
const enhancedElectionsByRun = new WeakMap<
  RunContext,
  Promise<readonly RiEnhancedElection[] | null>
>();

/** The index's elections from 2018 on with their dates, read once per run. */
function runElections(ctx: RunContext): Promise<readonly RiElection[] | null> {
  let elections = electionsByRun.get(ctx);
  if (elections === undefined) {
    elections = (async () => {
      const index = await fetchPage(ctx, SOURCE, RI_INDEX_URL);
      if (index === null) return null;
      const out: RiElection[] = [];
      for (const path of riElectionPaths(new TextDecoder().decode(index.bytes))) {
        if (path.slice(0, 4) < HISTORY_FROM.slice(0, 4)) continue;
        const summary = await fetchPage(ctx, SOURCE, `${JSON_BASE}${path}/statewide.json`);
        // An election with no summary is not listed.
        if (summary === null) continue;
        out.push({ path, date: riElectionDate(new TextDecoder().decode(summary.bytes)) });
      }
      return out;
    })();
    electionsByRun.set(ctx, elections);
  }
  return elections;
}

/** Elections listed on Rhode Island's Enhanced Voting portal, read once per run. */
function runEnhancedElections(ctx: RunContext): Promise<readonly RiEnhancedElection[] | null> {
  let elections = enhancedElectionsByRun.get(ctx);
  if (elections === undefined) {
    elections = fetchPage(ctx, SOURCE, RI_JURISDICTION_URL).then((page) =>
      page === null ? null : parseRiJurisdiction(page.bytes),
    );
    enhancedElectionsByRun.set(ctx, elections);
  }
  return elections;
}

export const SOURCE: StateResultsSource = {
  // The id joins ResultsSourceId when the reader is registered.
  id: SOURCE_ID as ResultsSourceId,
  state: 'RI',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: RI_CERTIFIED_LABEL,
  parserVersion: 4,

  async listDates(ctx: RunContext): Promise<readonly string[] | null> {
    const legacy = await runElections(ctx);
    const enhanced = await runEnhancedElections(ctx);
    if (legacy === null && enhanced === null) return null;
    return [
      ...new Set([...(legacy ?? []).map((e) => e.date), ...(enhanced ?? []).map((e) => e.date)]),
    ]
      .filter((d) => d >= HISTORY_FROM)
      .sort();
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const enhanced = await runEnhancedElections(ctx);
    const enhancedElection = enhanced === null ? null : selectRiEnhancedElection(enhanced, date);
    if (enhancedElection !== null) {
      return downloadExport(ctx, SOURCE, {
        date,
        url: riElectionDataUrl(enhancedElection.id),
        fileName: `${enhancedElection.id}.json`,
        previous,
        maxBytes: DATA_MAX_BYTES,
      });
    }
    const elections = await runElections(ctx);
    if (elections === null) {
      if (enhanced === null) throw new ResultsFetchError(SOURCE_ID, 'index_not_found');
      return null;
    }
    const onDate = elections.filter((e) => e.date === date);
    const [election] = onDate;
    if (election === undefined) return null;
    if (onDate.length > 1) throw new ResultsFetchError(SOURCE_ID, 'two_elections_one_date');
    const dataUrl = `${RI_INDEX_URL}${election.path}/data/`;
    const page = await fetchPage(ctx, SOURCE, dataUrl);
    if (page === null) return null;
    const zip = riLongZip(new TextDecoder().decode(page.bytes));
    if (zip === null) return null;
    return downloadExport(ctx, SOURCE, { date, url: `${dataUrl}${zip}`, fileName: zip, previous });
  },

  parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
    if (isJsonBytes(raw)) {
      return Promise.resolve().then(() => parseRiEnhancedData(raw));
    }
    return readZip(raw);
  },

  certifiedStored(_stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    if (!isJsonBytes(raw)) return Promise.resolve(false);
    return Promise.resolve().then(() => {
      try {
        const json = JSON.parse(decodeText(raw)) as { election?: unknown };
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

  certifiedLabelUrl(stored: StoredExport): string | null {
    return riElectionPageUrl(stored.url);
  },
};

export const riResults: StateResultsSource = SOURCE;
