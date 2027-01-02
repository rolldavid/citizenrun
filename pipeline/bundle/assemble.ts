// Step 2 of the bundle writer: each bundle file's rows from the stages that own them, and the
// parties file's rows from the party keys those rows name (B-parties, D-944).
import {
  BPartySchema,
  IsoDateSchema,
  nameKey,
  nameKeyReadings,
  parseName,
} from '@citizenrun/shared';
import type {
  BCampaignLink,
  BCommitteeMembership,
  BContactPoint,
  BDistrict,
  BDistrictFallback,
  BDistrictRegistration,
  BElection,
  BElectorContest,
  BFiling,
  BFilingTrack,
  BFinanceReportDeadline,
  BForm,
  BGeometry,
  BGivenNameAlias,
  BJurisdiction,
  BLegislativeCommittee,
  BOffice,
  BOfficePayYear,
  BOfficePower,
  BOfficeholder,
  BParty,
  BPerson,
  BPersonAlias,
  BPersonMerge,
  BPowerPhrases,
  BResult,
  BSearchSynonym,
  BZipCentroid,
  NameParts,
} from '@citizenrun/shared';
import { samePersonByKnownNickname } from '../sources/state-local-rosters/party-table.ts';
import { expiredTxChair } from '../sources/state-local-rosters/tx-precinct-scope.ts';
import {
  justicePeriod,
  VT_JP_URL,
  vtJusticeTermEndForQuote,
} from '../sources/state-local-rosters/vt-justice-scope.ts';
import type { SeatStateRow, TurnoverEvidenceRow } from '../stages/derive/output.ts';
import { normalizeSeatLabel } from '../stages/derive/vacancies.ts';
import {
  effectiveEvidenceDate,
  evaluateTurnoverFreshness,
  isFutureRunningTermEnd,
  isOutgoingTermEnd,
} from '../stages/shared/turnover.ts';
import { annualOnlyConflicts } from './coop-assignments.ts';
import { doublePeople } from './double-people.ts';
import { mayorAssignments } from './mayor-assignments.ts';
import type { PartiesFile, PowerPhrasesRow, SearchSynonymRow } from '../lib/data-files.ts';
import type { Fact } from '../lib/facts.ts';
import { PARTY_LABEL_RANK, normaliseParty, partyName } from '../lib/party.ts';
import type { PartyAliases, PrintedPartyLabel } from '../lib/party.ts';
import type { StageId, StageMeta } from '../lib/runner.ts';
import { listRowOf } from '../stages/local/later-vote-rows.ts';
import { stateElections } from '../stages/shared/elections-io.ts';
import type { OfficeRefRow } from '../stages/shared/office-ref.ts';
import type { AssetRow, BundleInputs, NationInputs, StateInputs } from './inputs.ts';
import { appendAll } from '../lib/arrays.ts';
import { combinePersonMergeCandidates } from './person-merges.ts';
import type { PersonMergeCandidate } from './person-merges.ts';
import { RECORD_ACTIVITY_ON, withRecordActivity } from './record-activity.ts';
import type { PowerIssues, RecordActivityRecords } from './record-activity.ts';

/** The rows of the full-bundle files of revisions 0 to 2. */
export type AssembledRows = {
  jurisdictions: BJurisdiction[];
  districts: BDistrict[];
  district_fallbacks: BDistrictFallback[];
  offices: BOffice[];
  office_powers: BOfficePower[];
  office_pay_years: BOfficePayYear[];
  elections: BElection[];
  filing_tracks: BFilingTrack[];
  results: BResult[];
  people: BPerson[];
  person_aliases: BPersonAlias[];
  officeholders: BOfficeholder[];
  given_name_aliases: BGivenNameAlias[];
  power_phrases: BPowerPhrases[];
  search_synonyms: BSearchSynonym[];
  forms: BForm[];
  /** Stage 7's registered voters (B-district_registrations), written from revision 11; sorted by key. */
  district_registrations?: BDistrictRegistration[];
  /** The finance-reports stage's report deadlines (B-finance_report_deadlines), written from revision 15; sorted by key. */
  finance_report_deadlines?: BFinanceReportDeadline[];
  /** The campaign-links stage's links (B-campaign_links), written from revision 15; sorted by key. */
  campaign_links?: BCampaignLink[];
  /** Stage 9's Open States legislative committees, written from revision 17; sorted by key. */
  legislative_committees?: BLegislativeCommittee[];
  /** Stage 9's Open States committee memberships, written from revision 17; sorted by key. */
  committee_memberships?: BCommitteeMembership[];
  /** Official contact points written from revision 35; sorted by key. */
  contact_points?: BContactPoint[];
  /** Proof-gated person merge pairs written from revision 42; sorted by key. */
  person_merges?: BPersonMerge[];
};

/** The files a full bundle carries, in BundleFileNameSchema's order; a writer emits those of its revision (filesOfRevision). */
export const FULL_FILES = [
  'jurisdictions',
  'districts',
  'district_fallbacks',
  'offices',
  'office_powers',
  'elections',
  'filing_tracks',
  'results',
  'people',
  'person_aliases',
  'officeholders',
  'given_name_aliases',
  'power_phrases',
  'search_synonyms',
  'forms',
] as const satisfies readonly (keyof AssembledRows)[];
export type FullFileName = (typeof FULL_FILES)[number];

/** The stage that wrote a row and when it finished, keyed `<table>|<source_key>`. */
export type OriginIndex = ReadonlyMap<
  string,
  { readonly origin: StageId; readonly finishedAt: string }
>;

export type AssembledState = {
  readonly state: string;
  readonly rows: AssembledRows;
  /** The facts whose rows exist in the state's rows. */
  readonly facts: readonly Fact[];
  readonly origins: OriginIndex;
  /** Explicit seat states (`empty_since`, `leaves_on`, `suspended`) passed from stage 10. */
  readonly seatStates?: readonly SeatStateRow[];
  /** Candidate person merges collected during assembly, evaluated by the writer's proof gate. */
  readonly personMergeCandidates?: readonly PersonMergeCandidate[];
  /**
   * This step's counts for the coverage stats (`holder_office_missing`, `holder_left_to_local`,
   * `fact_row_missing`, `known_elections_superseded`).
   */
  readonly counts: Readonly<Record<string, number>>;
};

export type Assembled = {
  readonly states: readonly AssembledState[];
  readonly givenNameAliases: readonly BGivenNameAlias[];
  /** The national lists of data/power-phrases.yaml and data/search-synonyms.yaml as bundle rows. */
  readonly powerPhrases: readonly BPowerPhrases[];
  readonly searchSynonyms: readonly BSearchSynonym[];
  /** Every geometry row of each state: stage 1, stage 2's floterial districts, co-ops and stage 4. */
  readonly geometry: ReadonlyMap<string, readonly BGeometry[]>;
  readonly zipCentroids: readonly BZipCentroid[];
  /** Every stage's office refs, keyed by slug. */
  readonly officeRefs: ReadonlyMap<string, OfficeRefRow>;
  /** Stage 9's asset rows that a kept person's photo names, by path, in byte order. */
  readonly assets: readonly AssetRow[];
  /** The elector contests of the nation's two offices with their results (B-elector_contests). */
  readonly electorContests: readonly BElectorContest[];
  /** The nation's own rows of the people it leaves to a state's row, by key. */
  readonly nationPeople: ReadonlyMap<string, BPerson>;
  /** Candidate person merges passed to the bundle writer's strict proof gate. */
  readonly personMergeCandidates?: readonly PersonMergeCandidate[];
};

/** The coverage counters of the nation (PIPE-coverage-stats, `US`). */
export type ElectorCounts = {
  readonly nation_offices: number;
  readonly elector_contests: number;
  readonly elector_results: number;
  readonly elector_conflicts: number;
};

/**
 * Stage 2's elector contests with stage 7's results merged by `source_key` (B-elector_contests):
 * a result of a contest stage 2 wrote fills its popular and electoral figures, its certification,
 * source and check, and its `candidates` proof, and keeps stage 2's electors, allocation, ballot
 * access and election; a result of a contest stage 2 did not write (an election outside its
 * window) is kept as stage 7 wrote it. Sorted by key.
 */
export function mergeElectorContests(
  contests: readonly BElectorContest[],
  results: readonly BElectorContest[],
): { rows: BElectorContest[]; results: number; conflicts: number } {
  const byKey = new Map(contests.map((contest) => [contest.source_key, contest]));
  for (const result of results) {
    const known = byKey.get(result.source_key);
    if (known === undefined) {
      byKey.set(result.source_key, result);
      continue;
    }
    const candidates = result.field_meta['candidates'];
    byKey.set(result.source_key, {
      ...known,
      total_votes: result.total_votes,
      winner_votes: result.winner_votes,
      margin_votes: result.margin_votes,
      candidates: result.candidates,
      certified: result.certified,
      source_url: result.source_url,
      checked_at: result.checked_at,
      field_meta: candidates === undefined ? known.field_meta : { ...known.field_meta, candidates },
    });
  }
  const rows = [...byKey.values()].sort((a, b) => byteOrder(a.source_key, b.source_key));
  const conflicts = rows.filter(
    (row) => (row.field_meta['candidates']?.conflict ?? []).length > 0,
  ).length;
  return { rows, results: results.length, conflicts };
}

export function emptyRows(): AssembledRows {
  return {
    jurisdictions: [],
    districts: [],
    district_fallbacks: [],
    offices: [],
    office_powers: [],
    office_pay_years: [],
    elections: [],
    filing_tracks: [],
    results: [],
    people: [],
    person_aliases: [],
    officeholders: [],
    given_name_aliases: [],
    power_phrases: [],
    search_synonyms: [],
    forms: [],
    district_registrations: [],
    finance_report_deadlines: [],
    campaign_links: [],
    legislative_committees: [],
    committee_memberships: [],
    contact_points: [],
  };
}

const DISPLAY_ROMAN_NUMERALS: ReadonlySet<string> = new Set([
  'II',
  'III',
  'IV',
  'V',
  'VI',
  'VII',
  'VIII',
]);

const DISPLAY_SUFFIX_CANONICAL: Readonly<Record<string, string>> = Object.freeze({
  JR: 'Jr.',
  'JR.': 'Jr.',
  SR: 'Sr.',
  'SR.': 'Sr.',
  II: 'II',
  III: 'III',
  IV: 'IV',
  V: 'V',
  VI: 'VI',
  VII: 'VII',
  VIII: 'VIII',
  PHD: 'Ph.D.',
  'PH.D.': 'Ph.D.',
  MD: 'M.D.',
  'M.D.': 'M.D.',
  ESQ: 'Esq.',
  'ESQ.': 'Esq.',
});

const DISPLAY_SPECIAL_SURNAMES: Readonly<Record<string, string>> = Object.freeze({
  MACARTHUR: 'MacArthur',
  MACDONALD: 'MacDonald',
  MACKENZIE: 'MacKenzie',
  MACLEOD: 'MacLeod',
  MACMILLAN: 'MacMillan',
  MACGREGOR: 'MacGregor',
  MACINTYRE: 'MacIntyre',
  MACLEAN: 'MacLean',
  MACNEIL: 'MacNeil',
  MACFARLANE: 'MacFarlane',
  MACPHERSON: 'MacPherson',
  MACBRIDE: 'MacBride',
  MACALLISTER: 'MacAllister',
  MACAULAY: 'MacAulay',
  MACCORMICK: 'MacCormick',
  DESANTIS: 'DeSantis',
  DEBLASIO: 'DeBlasio',
  DEWINE: 'DeWine',
  DELAURO: 'DeLauro',
  DESAULNIER: 'DeSaulnier',
  DEGETTE: 'DeGette',
  DELUCA: 'DeLuca',
  DELEO: 'DeLeo',
  DEMARCO: 'DeMarco',
  DEANGELIS: 'DeAngelis',
  DEBOSE: 'DeBose',
  DEFOREST: 'DeForest',
  DEGROOT: 'DeGroot',
  DEHAVEN: 'DeHaven',
  DELONG: 'DeLong',
  DENIRO: 'DeNiro',
  DEVRIES: 'DeVries',
  DEWITT: 'DeWitt',
  DEYOUNG: 'DeYoung',
  DIFRANCO: 'DiFranco',
  DINAPOLI: 'DiNapoli',
  DIMAGGIO: 'DiMaggio',
  DIBLASI: 'DiBlasi',
  DICARLO: 'DiCarlo',
  DIPASQUALE: 'DiPasquale',
  LAHOOD: 'LaHood',
  LAMALFA: 'LaMalfa',
  LAROSE: 'LaRose',
  LAFOLLETTE: 'LaFollette',
  LAGUARDIA: 'LaGuardia',
  LAPORTE: 'LaPorte',
  LARUE: 'LaRue',
  LATOUR: 'LaTour',
  LEPAGE: 'LePage',
  LESAGE: 'LeSage',
  LEBLANC: 'LeBlanc',
  LECLAIR: 'LeClair',
  LEFEBVRE: 'LeFebvre',
  LEMAY: 'LeMay',
  DUPONT: 'DuPont',
  DUBOIS: 'DuBois',
  VANMETER: 'VanMeter',
  VANHOOSE: 'VanHoose',
  VANDERBILT: 'Vanderbilt',
  VANZANDT: 'VanZandt',
  VANDYKE: 'VanDyke',
  FITZGERALD: 'FitzGerald',
});

const DISPLAY_KEEP_UPPER_MONOGRAMS: ReadonlySet<string> = new Set([
  'AJ',
  'BJ',
  'CJ',
  'DJ',
  'EJ',
  'JD',
  'JJ',
  'JP',
  'JR',
  'JT',
  'KC',
  'KJ',
  'LJ',
  'MJ',
  'PJ',
  'RJ',
  'TJ',
]);

const NON_NAME_PAREN_RE =
  /\b(?:district|ward|precinct|seat|place|position|area|zone|division|at-?large|write-?in|incumbent|democrat|republican|independent|nonpartisan|libertarian|green|party|county|city|town|village|borough)\b|\d/iu;

function isAllCapsText(text: string): boolean {
  return /[A-Z]/u.test(text) && !/[a-z]/u.test(text);
}

function titleCaseSegment(segment: string): string {
  if (segment === '') return '';
  const upper = segment.toUpperCase();
  const special = DISPLAY_SPECIAL_SURNAMES[upper];
  if (special !== undefined) return special;
  if (/^MC[A-Z]{2,}$/u.test(upper)) {
    return `Mc${upper.charAt(2)}${upper.slice(3).toLowerCase()}`;
  }
  return `${upper.charAt(0)}${upper.slice(1).toLowerCase()}`;
}

function formatAllCapsToken(token: string, index: number, totalTokens: number): string {
  if (token === '') return '';
  // Preserve surrounding quotation marks or parentheses on nickname tokens like `"BOB"` or `'CHRIS'`.
  const quoteWrap = /^([("'“‘]+)(.+?)([)"'”’.,;]+)$/u.exec(token);
  if (quoteWrap?.[1] !== undefined && quoteWrap[2] !== undefined && quoteWrap[3] !== undefined) {
    return `${quoteWrap[1]}${formatAllCapsToken(quoteWrap[2], index, totalTokens)}${quoteWrap[3]}`;
  }
  const leading = /^([("'“‘]+)(.+)$/u.exec(token);
  if (leading?.[1] !== undefined && leading[2] !== undefined) {
    return `${leading[1]}${formatAllCapsToken(leading[2], index, totalTokens)}`;
  }
  const trailing = /^(.+?)([)"'”’,;]+)$/u.exec(token);
  if (trailing?.[1] !== undefined && trailing[2] !== undefined) {
    return `${formatAllCapsToken(trailing[1], index, totalTokens)}${trailing[2]}`;
  }

  const upper = token.toUpperCase();
  const isTrailing = index === totalTokens - 1 && totalTokens > 1;
  if (isTrailing && Object.hasOwn(DISPLAY_SUFFIX_CANONICAL, upper)) {
    return DISPLAY_SUFFIX_CANONICAL[upper] ?? token;
  }
  if (DISPLAY_ROMAN_NUMERALS.has(upper) && index > 0) {
    return upper;
  }
  // Single-letter or dotted initials (`A`, `A.`, `J.R.`, `T.J.`).
  if (/^(?:[A-Z]\.?){1,3}$/u.test(upper) && (upper.includes('.') || upper.length === 1)) {
    return upper;
  }
  // Two-letter consonant initial monograms in leading position (`TJ`, `JD`, `AJ`, `RJ`).
  if (index === 0 && DISPLAY_KEEP_UPPER_MONOGRAMS.has(upper)) {
    return upper;
  }
  if (token.includes('-')) {
    return token
      .split('-')
      .map((part, partIdx, arr) => formatAllCapsToken(part, partIdx, arr.length))
      .join('-');
  }
  if (token.includes("'")) {
    const parts = token.split("'");
    if (parts.length === 2 && parts[0] !== undefined && parts[1] !== undefined) {
      const prefixUpper = parts[0].toUpperCase();
      if (prefixUpper.length === 1 && /^[ODL]$/u.test(prefixUpper)) {
        return `${prefixUpper}'${titleCaseSegment(parts[1])}`;
      }
      return `${titleCaseSegment(parts[0])}'${titleCaseSegment(parts[1])}`;
    }
    return parts.map((p) => titleCaseSegment(p)).join("'");
  }
  if (upper === 'ST.') return 'St.';
  if (upper === 'DR.') return 'Dr.';
  return titleCaseSegment(token);
}

function formatAllCapsTokens(text: string): string {
  const tokens = text.trim().split(/\s+/u).filter(Boolean);
  return tokens.map((tok, idx) => formatAllCapsToken(tok, idx, tokens.length)).join(' ');
}

function isSuffixOnly(text: string): boolean {
  const cleaned = text.trim().toUpperCase();
  return Object.hasOwn(DISPLAY_SUFFIX_CANONICAL, cleaned);
}

function extractTrailingPublicName(text: string): string | null {
  const match = /^(.+?)\s*\(([^()]+)\)\s*$/u.exec(text);
  if (match?.[1] === undefined || match[2] === undefined) return null;
  const outer = match[1].trim();
  const inner = match[2].trim();
  if (!isAllCapsText(outer)) return null;
  if (NON_NAME_PAREN_RE.test(inner)) return null;
  const innerWords = inner.split(/\s+/u).filter(Boolean);
  if (innerWords.length < 2) return null;
  const outerTokens = new Set(
    outer
      .toLowerCase()
      .replace(/[^a-z]+/gu, ' ')
      .split(/\s+/u)
      .filter((t) => t.length >= 2),
  );
  const innerTokens = inner
    .toLowerCase()
    .replace(/[^a-z]+/gu, ' ')
    .split(/\s+/u)
    .filter((t) => t.length >= 2);
  if (!innerTokens.some((t) => outerTokens.has(t))) return null;
  return isAllCapsText(inner) ? formatAllCapsTokens(inner) : inner;
}

/**
 * Normalizes a person display name when writing people into the bundle:
 * - Extracts the public name inside trailing parentheses when a register writes an ALL-CAPS legal
 *   name followed by the public name (e.g. `MILOSCIA MARK A (Mark Miloscia)` -> `Mark Miloscia`).
 * - Converts ALL-CAPS `LAST, FIRST [MIDDLE]` (and `LAST, FIRST, JR.`) into first-name-first
 *   natural casing (`AAGARD, JAMES ADDISON` -> `James Addison Aagard`).
 * - Normalizes ALL-CAPS natural-order names (`AARON BASHIR` -> `Aaron Bashir`) while handling
 *   `McDonald`, `MacArthur`, `DeSantis`, `O'Brien`, `Van Der ...`, Roman numerals (`II`, `III`,
 *   `IV`), and suffixes (`Jr.`, `Sr.`), and leaving already mixed-case names or ambiguous token
 *   orders untouched.
 */
export function formatBundlePersonDisplayName(raw: string): string {
  const collapsed = raw.trim().replace(/\s+/gu, ' ');
  if (collapsed === '') return raw;

  const publicFromParens = extractTrailingPublicName(collapsed);
  if (publicFromParens !== null) {
    return publicFromParens;
  }

  if (!isAllCapsText(collapsed)) {
    return collapsed;
  }

  if (collapsed.includes(',')) {
    const parts = collapsed
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);
    if (parts.length === 2 && parts[0] !== undefined && parts[1] !== undefined) {
      if (isSuffixOnly(parts[1])) {
        const suffix = DISPLAY_SUFFIX_CANONICAL[parts[1].toUpperCase()] ?? parts[1];
        return `${formatAllCapsTokens(parts[0])}, ${suffix}`;
      }
      // Check if trailing token of surname part is a suffix (`SMITH JR., JOHN`).
      const surnameTokens = parts[0].split(/\s+/u).filter(Boolean);
      const maybeSuffix = surnameTokens.at(-1);
      if (surnameTokens.length >= 2 && maybeSuffix !== undefined && isSuffixOnly(maybeSuffix)) {
        const surnameOnly = surnameTokens.slice(0, -1).join(' ');
        const suffix = DISPLAY_SUFFIX_CANONICAL[maybeSuffix.toUpperCase()] ?? maybeSuffix;
        return `${formatAllCapsTokens(parts[1])} ${formatAllCapsTokens(surnameOnly)} ${suffix}`;
      }
      return `${formatAllCapsTokens(parts[1])} ${formatAllCapsTokens(parts[0])}`;
    }
    if (
      parts.length === 3 &&
      parts[0] !== undefined &&
      parts[1] !== undefined &&
      parts[2] !== undefined &&
      isSuffixOnly(parts[2])
    ) {
      const suffix = DISPLAY_SUFFIX_CANONICAL[parts[2].toUpperCase()] ?? parts[2];
      return `${formatAllCapsTokens(parts[1])} ${formatAllCapsTokens(parts[0])} ${suffix}`;
    }
    // Ambiguous comma structure: normalize tokens in place without reordering.
    return parts.map((p) => formatAllCapsTokens(p)).join(', ');
  }

  return formatAllCapsTokens(collapsed);
}

function normalizeBundlePerson(person: BPerson): BPerson {
  const formatted = formatBundlePersonDisplayName(person.name);
  return formatted === person.name ? person : { ...person, name: formatted };
}

/** Every state's rows in one set, with the national lists. */
export function combineRows(
  states: readonly { readonly rows: AssembledRows }[],
  givenNameAliases: readonly BGivenNameAlias[] = [],
  national: {
    readonly powerPhrases?: readonly BPowerPhrases[];
    readonly searchSynonyms?: readonly BSearchSynonym[];
  } = {},
): AssembledRows {
  const out = emptyRows();
  for (const { rows } of states) {
    for (const file of FULL_FILES) {
      appendAll(out[file] as unknown[], rows[file]);
    }
  }
  out.people = out.people.map(normalizeBundlePerson);
  out.office_pay_years = states
    .flatMap(({ rows }) => rows.office_pay_years)
    .sort((a, b) => byteOrder(a.source_key, b.source_key));
  const registrations = states.flatMap(({ rows }) => rows.district_registrations ?? []);
  out.district_registrations = registrations.sort((a, b) => byteOrder(a.source_key, b.source_key));
  out.finance_report_deadlines = uniqueByKey(
    states.flatMap(({ rows }) => rows.finance_report_deadlines ?? []),
  );
  out.campaign_links = uniqueByKey(states.flatMap(({ rows }) => rows.campaign_links ?? []));
  out.legislative_committees = uniqueByKey(
    states.flatMap(({ rows }) => rows.legislative_committees ?? []),
  );
  out.committee_memberships = uniqueByKey(
    states.flatMap(({ rows }) => rows.committee_memberships ?? []),
  );
  out.contact_points = uniqueByKey(states.flatMap(({ rows }) => rows.contact_points ?? []));
  appendAll(out.given_name_aliases, givenNameAliases);
  appendAll(out.power_phrases, national.powerPhrases ?? []);
  appendAll(out.search_synonyms, national.searchSynonyms ?? []);
  return out;
}

function hasHighCodeUnit(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    if (value.charCodeAt(i) >= 0xd800) return true;
  }
  return false;
}

function byteOrder(a: string, b: string): number {
  if (a === b) return 0;
  if (!hasHighCodeUnit(a) && !hasHighCodeUnit(b)) {
    return a < b ? -1 : 1;
  }
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

/** One row per source key, the first kept, sorted by key: a row two states' outputs carry is written once. */
function uniqueByKey<T extends { readonly source_key: string }>(rows: readonly T[]): T[] {
  const byKey = new Map<string, T>();
  for (const row of rows) {
    if (!byKey.has(row.source_key)) byKey.set(row.source_key, row);
  }
  return [...byKey.values()].sort((a, b) => byteOrder(a.source_key, b.source_key));
}

type Origins = Map<string, { origin: StageId; finishedAt: string }>;

function record<T extends { source_key: string }>(
  origins: Origins,
  table: string,
  rows: readonly T[],
  origin: StageId,
  meta: StageMeta | null,
): readonly T[] {
  if (meta !== null) {
    const entry = { origin, finishedAt: meta.finished_at };
    for (const row of rows) {
      origins.set(`${table}|${row.source_key}`, entry);
    }
  }
  return rows;
}

/** What the body-level record count of B-offices reads (D-948); null when it is not written. */
type RecordActivityContext = {
  readonly records: RecordActivityRecords;
  readonly powers: readonly PowerIssues[];
} | null;

function assembleState(
  input: StateInputs,
  activity: RecordActivityContext = null,
  today?: string,
  previousMayorKeys?: ReadonlySet<string>,
): {
  state: AssembledState;
  geometry: BGeometry[];
  refs: OfficeRefRow[];
  assets: AssetRow[];
} {
  const origins: Origins = new Map();
  const counts = {
    holder_office_missing: 0,
    holder_left_to_local: 0,
    fact_row_missing: 0,
    known_elections_superseded: 0,
  };
  const { base, known, coops, expand, deadlines, people: s09 } = input;
  const rows = emptyRows();

  rows.jurisdictions = [
    ...record(origins, 'jurisdictions', base.jurisdictions, 's01-base', base.meta),
    ...record(origins, 'jurisdictions', coops.jurisdictions, 's02-coops', coops.meta),
    ...record(origins, 'jurisdictions', expand.jurisdictions, 's04-expand', expand.meta),
  ];
  rows.districts = [
    ...record(origins, 'districts', base.districts, 's01-base', base.meta),
    ...record(origins, 'districts', known.districts ?? [], 's02-known', known.meta),
    ...record(origins, 'districts', coops.districts, 's02-coops', coops.meta),
    ...record(origins, 'districts', expand.districts, 's04-expand', expand.meta),
  ];
  rows.district_fallbacks = [
    ...base.district_fallbacks,
    ...coops.district_fallbacks,
    ...expand.district_fallbacks,
  ];
  rows.offices = [
    ...record(origins, 'offices', known.offices, 's02-known', known.meta),
    ...record(origins, 'offices', coops.offices, 's02-coops', coops.meta),
    ...record(origins, 'offices', expand.offices, 's04-expand', expand.meta),
  ];
  rows.office_pay_years = [...(expand.office_pay_years ?? [])];
  rows.office_powers = [...known.office_powers, ...coops.office_powers, ...expand.office_powers];
  // The body-level record count of each office whose body has records (D-948); never a member's vote.
  if (activity !== null) {
    rows.offices = withRecordActivity(
      rows.offices,
      rows.office_powers,
      input.state,
      activity.records,
      activity.powers,
    );
  }
  // Stage 2's elections of an office stage 4 dates are left out (D-940, `stateElections`).
  const elections = stateElections(known.elections, expand.elections);
  counts.known_elections_superseded = elections.superseded;
  rows.elections = [
    ...record(origins, 'elections', elections.known, 's02-known', known.meta),
    ...record(origins, 'elections', expand.elections, 's04-expand', expand.meta),
  ];
  rows.filing_tracks = [
    ...record(origins, 'filing_tracks', deadlines.filing_tracks, 's05-deadlines', deadlines.meta),
  ];
  // Stage 7's results; the writer keeps those of offices in the bundle (PIPE-bundle-writer).
  // Stamp incoming-winner term-start fields from s10-derive's verified `result_starts` when present.
  const resultStartsByKey = new Map(
    (input.derive?.result_starts ?? []).map((row) => [row.result_key, row]),
  );
  rows.results = (input.results?.results ?? []).map((result) => {
    const start = resultStartsByKey.get(result.source_key);
    if (
      start === undefined ||
      !result.certified ||
      result.party !== null ||
      (result.kind !== 'general' && result.kind !== 'general_runoff') ||
      (start.takes_office_on !== null && start.takes_office_on < result.election_date)
    ) {
      return result;
    }
    return {
      ...result,
      takes_office_on: start.takes_office_on,
      takes_office_basis: start.takes_office_basis,
    };
  });
  // Stage 12's forms of the state, as its newest complete output wrote them (B-forms).
  rows.forms = [...(input.forms?.forms ?? [])];
  // Stage 7's registered voters of the state, sorted by key (B-district_registrations).
  rows.district_registrations = [...(input.registration?.district_registrations ?? [])].sort(
    (a, b) => byteOrder(a.source_key, b.source_key),
  );
  // The state's report deadlines and campaign links, as their stages wrote them, sorted by key.
  rows.finance_report_deadlines = uniqueByKey(input.financeReports?.finance_report_deadlines ?? []);
  rows.campaign_links = uniqueByKey(input.campaignLinks?.campaign_links ?? []);
  rows.contact_points = uniqueByKey(input.contactPoints?.contact_points ?? []);

  // People: stage 2's people, plus every stage 9 person a kept stage 9 holder names (statewide
  // holders and the `roster:` people of stage 6's rosters alike).
  const officeKeys = new Set(rows.offices.map((office) => office.source_key));
  const keptHolders = s09.officeholders.filter((holder) => officeKeys.has(holder.office_key));
  counts.holder_office_missing = s09.officeholders.length - keptHolders.length;
  const stage2People = [...known.people, ...coops.people];
  const knownPeople = new Set(stage2People.map((person) => person.source_key));
  const members = new Set([...knownPeople, ...keptHolders.map((holder) => holder.person_key)]);
  const stage9People = new Map(
    s09.people
      .filter((person) => members.has(person.source_key))
      .map((person) => [person.source_key, person]),
  );
  rows.people = [
    ...stage2People.map((person) => stage9People.get(person.source_key) ?? person),
    ...[...stage9People.values()].filter((person) => !knownPeople.has(person.source_key)),
  ];
  rows.person_aliases = s09.person_aliases.filter((alias) => members.has(alias.person_key));
  rows.officeholders = [...known.officeholders, ...coops.officeholders, ...keptHolders];
  const committeeRows = s09.legislative_committees ?? [];
  const committeeKeys = new Set(committeeRows.map((c) => c.source_key));
  const statePeopleKeys = new Set(rows.people.map((p) => p.source_key));
  rows.legislative_committees = committeeRows.map((c) =>
    c.parent_key !== null && !committeeKeys.has(c.parent_key) ? { ...c, parent_key: null } : c,
  );
  rows.committee_memberships = (s09.committee_memberships ?? []).filter(
    (m) => committeeKeys.has(m.committee_key) && statePeopleKeys.has(m.person_key),
  );

  // Stage 9b's local holders beside stage 9's (PIPE-local-bodies): a holder of an office in the
  // bundle, and the person it names; a person key another stage already wrote keeps that row. A
  // holder key another stage also wrote is stage 9b's, which merged it with its other sources (B4):
  // stage 9 leaves such a holder to stage 9b only when its output is newer than stage 9b's.
  const local = input.local;
  let expired = 0;
  let expiredTexas = 0;
  if (local !== undefined) {
    // A previous term's VT register cannot establish service in the new
    // term, including when a state run still points to an older S09 output.
    const localHolders = local.officeholders.filter((holder) => {
      if (!officeKeys.has(holder.office_key)) return false;
      if (
        input.state === 'TX' &&
        holder.until === null &&
        expiredTxChair(holder.field_meta['person'], today)
      ) {
        expiredTexas++;
        return false;
      }
      if (
        input.state === 'VT' &&
        holder.until === null &&
        holder.field_meta['person']?.source_url === VT_JP_URL
      ) {
        const termEnd = vtJusticeTermEndForQuote(holder.field_meta['person'].quote);
        if (!today || !justicePeriod(today) || today > termEnd) {
          expired++;
          return false;
        }
      }
      return true;
    });
    counts.holder_office_missing +=
      local.officeholders.length - localHolders.length - expired - expiredTexas;
    const localKeys = new Set(localHolders.map((holder) => holder.source_key));
    const before = rows.officeholders.length;
    rows.officeholders = rows.officeholders.filter((holder) => !localKeys.has(holder.source_key));
    counts.holder_left_to_local = before - rows.officeholders.length;
    const written = new Set(rows.people.map((person) => person.source_key));
    const named = new Set(localHolders.map((holder) => holder.person_key));
    const localPeople = local.people.filter(
      (person) => named.has(person.source_key) && !written.has(person.source_key),
    );
    const added = new Set(localPeople.map((person) => person.source_key));
    appendAll(rows.people, record(origins, 'people', localPeople, 's09-local', local.meta));
    appendAll(
      rows.person_aliases,
      local.person_aliases.filter((alias) => added.has(alias.person_key)),
    );
    appendAll(
      rows.officeholders,
      record(origins, 'officeholders', localHolders, 's09-local', local.meta),
    );
  }

  // Derived holders from certified election results: fill open offices, and replace stale
  // sourced holders only when the derived row carries a cited handover date (`since`), handover
  // has arrived, the sourced term ended, and the sourced evidence predates handover.
  const derive = input.derive;
  let derivedSuperseded = 0;
  let derivedOverSeats = 0;
  let derivedReplacedSourced = 0;
  let seatStates: readonly SeatStateRow[] = [];
  if (derive !== undefined) {
    // Remove stale sourced holders superseded by active verified holder changes (appointments,
    // special election winners, and stated vacancies) before comparing derived placements.
    const verifiedSupersededKeys = new Set(
      (derive.superseded_sourced ?? []).map((row) => row.holder_key),
    );
    if (verifiedSupersededKeys.size > 0) {
      const removed: BOfficeholder[] = [];
      rows.officeholders = rows.officeholders.flatMap((holder) => {
        if (holder.until === null && verifiedSupersededKeys.has(holder.source_key)) {
          removed.push(holder);
          return [];
        }
        return [holder];
      });
      derivedReplacedSourced += removed.length;
      for (const holder of removed) origins.delete(`officeholders|${holder.source_key}`);
    }

    const officeByKey = new Map(rows.offices.map((office) => [office.source_key, office]));
    const effectiveToday = today ?? derive.meta?.finished_at.slice(0, 10) ?? null;
    const sourcedPeopleByKey = new Map(rows.people.map((p) => [p.source_key, p]));
    const derivedPeopleByKey = new Map(derive.people.map((p) => [p.source_key, p]));
    const personPartsOf = (person: BPerson | undefined): NameParts | null => {
      if (person === undefined) return null;
      const trimmed = person.name.trim().replace(/\s+/gu, ' ').toLowerCase();
      if (
        person.first_name !== null &&
        person.last_name !== null &&
        trimmed.includes(person.last_name.trim().toLowerCase())
      ) {
        return {
          first: person.first_name,
          middle: person.middle_name,
          last: person.last_name,
          suffix: parseName(`X ${person.suffix ?? ''}`, 'auto').suffix,
          nickname: parseName(person.name, 'auto').nickname,
        };
      }
      return parseName(person.name, 'auto');
    };
    const personNormName = (person: BPerson | undefined): string | null => {
      if (person === undefined) return null;
      const trimmed = person.name.trim().replace(/\s+/gu, ' ').toLowerCase();
      if (
        person.first_name !== null &&
        person.last_name !== null &&
        trimmed.includes(person.last_name.trim().toLowerCase())
      ) {
        return nameKey(person.first_name, person.last_name);
      }
      return trimmed === '' ? null : trimmed;
    };
    const samePerson = (sourced: BOfficeholder, derived: BOfficeholder): boolean => {
      if (sourced.person_key === derived.person_key) return true;
      const sp = sourcedPeopleByKey.get(sourced.person_key);
      const dp = derivedPeopleByKey.get(derived.person_key);
      const a = personNormName(sp);
      const b = personNormName(dp);
      if (a !== null && b !== null && a === b) return true;
      const aParts = personPartsOf(sp);
      const bParts = personPartsOf(dp);
      return aParts !== null && bParts !== null && samePersonByKnownNickname(aParts, bParts);
    };

    const turnoverByTarget = new Map<string, TurnoverEvidenceRow>();
    const baselineNamesByOffice = new Map<string, Set<string>>();
    const baselinePartsByOffice = new Map<string, NameParts[]>();
    const baselineCapturedOnByOffice = new Map<string, string>();
    for (const row of derive.turnover_evidence ?? []) {
      turnoverByTarget.set(row.target_key, row);
      if (row.baseline_captured_on !== null) {
        const existing = baselineCapturedOnByOffice.get(row.office_key);
        if (existing === undefined || row.baseline_captured_on > existing) {
          baselineCapturedOnByOffice.set(row.office_key, row.baseline_captured_on);
        }
      }
      if (row.baseline_holder_names.length > 0) {
        const names = baselineNamesByOffice.get(row.office_key) ?? new Set<string>();
        const parts = baselinePartsByOffice.get(row.office_key) ?? [];
        for (const name of row.baseline_holder_names) {
          if (!names.has(name)) {
            names.add(name);
            parts.push(parseName(name, 'auto'));
          }
        }
        baselineNamesByOffice.set(row.office_key, names);
        baselinePartsByOffice.set(row.office_key, parts);
      }
    }

    seatStates = (derive.seat_states ?? []).filter((row) => officeKeys.has(row.office_key));

    // When an authoritative `empty_since` seat state names a departed holder and its effective
    // day has arrived, remove a stale sourced row for that exact departing person (never for
    // `leaves_on`, `suspended`, or a genuinely different successor).
    if (effectiveToday !== null && seatStates.length > 0) {
      const departedKeys = new Set<string>();
      for (const stateRow of seatStates) {
        if (stateRow.state !== 'empty_since' || stateRow.effective_on === null) continue;
        if (effectiveToday < stateRow.effective_on) continue;
        if (stateRow.person_key === null && stateRow.person_name === null) continue;
        const office = officeByKey.get(stateRow.office_key);
        if (office === undefined) continue;
        const isSingle =
          office.seats === 1 && (office.body_size === null || office.body_size === 1);
        if (!isSingle && stateRow.seat_label === null) continue;
        const targetLabel =
          stateRow.seat_label === null ? null : normalizeSeatLabel(stateRow.seat_label);
        const departedParts =
          stateRow.person_name === null ? null : parseName(stateRow.person_name, 'auto');
        for (const holder of rows.officeholders) {
          if (holder.until !== null || holder.office_key !== stateRow.office_key) continue;
          if (!isSingle && targetLabel !== null) {
            if (
              holder.seat_label === null ||
              normalizeSeatLabel(holder.seat_label) !== targetLabel
            ) {
              continue;
            }
          }
          const hParts = personPartsOf(sourcedPeopleByKey.get(holder.person_key));
          const matchesDeparted =
            (stateRow.person_key !== null && holder.person_key === stateRow.person_key) ||
            (departedParts !== null &&
              hParts !== null &&
              samePersonByKnownNickname(hParts, departedParts));
          if (!matchesDeparted) continue;
          if (holder.since !== null && holder.since >= stateRow.effective_on) continue;
          const checkedOn = holder.field_meta['person']?.checked_at.slice(0, 10) ?? null;
          const ev =
            turnoverByTarget.get(holder.source_key) ?? turnoverByTarget.get(holder.office_key);
          const unchangedBaseline =
            ev !== undefined &&
            ev.baseline_text_hash !== null &&
            ev.current_text_hash !== null &&
            ev.baseline_text_hash === ev.current_text_hash;
          const staleProof =
            checkedOn === null || checkedOn < stateRow.effective_on || unchangedBaseline;
          if (staleProof) {
            departedKeys.add(holder.source_key);
          }
        }
      }
      if (departedKeys.size > 0) {
        rows.officeholders = rows.officeholders.filter((holder) => {
          if (holder.until === null && departedKeys.has(holder.source_key)) {
            origins.delete(`officeholders|${holder.source_key}`);
            return false;
          }
          return true;
        });
      }
    }

    const currentSourcedByOffice = new Map<string, BOfficeholder[]>();
    for (const holder of rows.officeholders) {
      if (holder.until !== null) continue;
      const list = currentSourcedByOffice.get(holder.office_key) ?? [];
      list.push(holder);
      currentSourcedByOffice.set(holder.office_key, list);
    }
    const inBundle = derive.officeholders.filter((holder) => officeKeys.has(holder.office_key));
    counts.holder_office_missing += derive.officeholders.length - inBundle.length;
    const derivedByOffice = new Map<string, BOfficeholder[]>();
    for (const holder of inBundle) {
      const list = derivedByOffice.get(holder.office_key) ?? [];
      list.push(holder);
      derivedByOffice.set(holder.office_key, list);
    }

    const renewedTermEndByHolder = new Map<string, string>();
    for (const fact of derive.facts) {
      if (
        fact.table === 'officeholders' &&
        fact.field === 'term_end' &&
        typeof fact.value === 'string'
      ) {
        const prior = renewedTermEndByHolder.get(fact.key);
        if (prior === undefined || fact.value > prior) {
          renewedTermEndByHolder.set(fact.key, fact.value);
        }
      }
    }

    const isSourcedStale = (
      holder: BOfficeholder,
      office: BOffice,
      claimFrom: string,
      uniqueDerived: number,
      derivedCohort: readonly BOfficeholder[],
    ): boolean => {
      if (effectiveToday === null) return false;
      if (office.placeholder || office.seat_count_known === false) return false;
      const renewedTermEnd = renewedTermEndByHolder.get(holder.source_key);
      if (renewedTermEnd !== undefined && renewedTermEnd > claimFrom) {
        return false;
      }
      const heldEnded = holder.term_ended_on ?? null;
      if (heldEnded !== null && heldEnded <= effectiveToday) {
        return true;
      }
      const activeFutureTerm = isFutureRunningTermEnd(holder.term_end, claimFrom);
      const termEnded =
        isOutgoingTermEnd(holder.term_end, claimFrom) ||
        (!activeFutureTerm &&
          (holder.since === null || holder.since < claimFrom) &&
          (office.seats === 1 || holder.seat_up_next === true || uniqueDerived >= office.seats));
      if (!termEnded) return false;
      if (holder.since !== null && holder.since >= claimFrom) return false;

      const evRow =
        turnoverByTarget.get(holder.source_key) ?? turnoverByTarget.get(holder.office_key);
      const baselineCutoff =
        evRow?.baseline_captured_on ??
        baselineCapturedOnByOffice.get(holder.office_key) ??
        `${String(Number(effectiveToday.slice(0, 4)) - 1).padStart(4, '0')}-12-31`;
      // A year-end baseline snapshot only applies to winners whose term starts strictly after the
      // baseline capture date; never let it resurrect a prior-cycle winner over an appointee.
      const baselineApplies = claimFrom > baselineCutoff;
      const hParts = personPartsOf(sourcedPeopleByKey.get(holder.person_key));
      const baseNames = baselineNamesByOffice.get(holder.office_key);
      const baseParts = baselinePartsByOffice.get(holder.office_key) ?? [];
      const matchesDerived = derivedCohort.some((derived) => samePerson(holder, derived));
      const inBaseline =
        baselineApplies &&
        hParts !== null &&
        ((baseNames !== undefined && nameKeyReadings(hParts).some((k) => baseNames.has(k))) ||
          baseParts.some((p) => samePersonByKnownNickname(hParts, p)));

      if (
        evRow !== undefined &&
        (evRow.printed_date !== null ||
          evRow.text_changed_on !== null ||
          (baselineApplies &&
            (evRow.baseline_text_hash !== null ||
              evRow.current_text_hash !== null ||
              evRow.baseline_captured_on !== null)))
      ) {
        // Do not let a printed date alone protect an incumbent who was present in the pre-turnover
        // baseline copy when a certified winner with a cited statutory start date is on file; a
        // genuinely new post-handover appointee is absent from the baseline copy and stays protected.
        const suppressPrintedDate =
          inBaseline &&
          !matchesDerived &&
          (evRow.text_changed_on === null || evRow.text_changed_on < claimFrom);
        const evidence = effectiveEvidenceDate(
          baselineApplies
            ? {
                printedDate: suppressPrintedDate ? null : evRow.printed_date,
                textChangedOn: evRow.text_changed_on,
                baselineTextHash: evRow.baseline_text_hash,
                currentTextHash: evRow.current_text_hash,
                baselineCapturedOn: evRow.baseline_captured_on,
              }
            : {
                printedDate: suppressPrintedDate ? null : evRow.printed_date,
                textChangedOn: evRow.text_changed_on,
              },
        );
        const decision = evaluateTurnoverFreshness({
          today: effectiveToday,
          termStartedOn: claimFrom,
          evidenceDate: evidence.effectiveDate,
          hasBaselineComparison: evidence.hasBaselineComparison,
          hasCertifiedWinner: true,
        });
        if (decision.status === 'current') return false;
        if (decision.status === 'superseded_by_winner') return true;
      }

      if (baselineApplies && !matchesDerived && inBaseline) {
        return true;
      }

      const checkedAt = holder.field_meta['person']?.checked_at ?? null;
      return checkedAt !== null && checkedAt.slice(0, 10) < claimFrom;
    };

    const replacedSourcedKeys = new Set<string>();
    const retainedReelected = new Map<string, BOfficeholder>();
    const keptContinuingKeys = new Set<string>();
    const appliedDerivedKeys = new Set<string>();
    const partOffices = new Set<string>();
    const partialBoardReplacedOffices = new Set<string>();
    const skippedOlderDerivedKeys = new Set<string>();
    for (const [officeKey, derivedCohort] of derivedByOffice) {
      const sourcedCohort = currentSourcedByOffice.get(officeKey);
      if (sourcedCohort === undefined || sourcedCohort.length === 0) continue;
      const office = officeByKey.get(officeKey);
      if (office === undefined) continue;
      // Never clear a board whose seat count is unknown or whose office is a placeholder.
      if (office.placeholder || office.seat_count_known === false) continue;
      // Only a cohort whose derived holders carry a cited statutory handover date (`since`)
      // may replace stale sourced holders. Always take the start day of the newest member,
      // never the first row alphabetically.
      if (derivedCohort.some((h) => h.since === null)) continue;
      let claimFrom: string | null = null;
      for (const h of derivedCohort) {
        if (h.since !== null && (claimFrom === null || h.since > claimFrom)) {
          claimFrom = h.since;
        }
      }
      if (claimFrom === null) continue;
      if (effectiveToday === null || effectiveToday < claimFrom) continue;
      // When replacing sourced holders on a staggered board, use only the newest cohort taking
      // office on `claimFrom` and never resurrect older cohorts over sitting members.
      const newestDerived = derivedCohort.filter((h) => h.since === claimFrom);
      const uniqueNewestDerived = new Set(newestDerived.map((h) => h.person_key)).size;
      if (uniqueNewestDerived === 0 || uniqueNewestDerived > office.seats) continue;
      // The rows stage 10 compared with the certified result and found to name the officer before
      // it. The day such a page was read proves nothing; a row with another name has another key.
      const comparedByStage10 = new Set(
        newestDerived.flatMap((h) => h.field_meta['since']?.derived?.inputs ?? []),
      );
      // A board elected in part: only the rows that stage 10 names change (plus any sitting
      // member who won re-election in this cohort); the others stay.
      const compared = sourcedCohort.filter((h) => comparedByStage10.has(h.source_key));
      let activeSourced = sourcedCohort;
      if (office.seats > 1 && compared.length > 0 && compared.length < sourcedCohort.length) {
        partOffices.add(officeKey);
        activeSourced = sourcedCohort.filter(
          (h) => comparedByStage10.has(h.source_key) || newestDerived.some((d) => samePerson(h, d)),
        );
      }
      const staleCohort = activeSourced.filter(
        (holder) =>
          comparedByStage10.has(holder.source_key) ||
          isSourcedStale(holder, office, claimFrom, uniqueNewestDerived, newestDerived),
      );
      // The seats of this election stand empty on the list: the winners take them, if they fit.
      if (
        office.seats > 1 &&
        compared.length === 0 &&
        staleCohort.length === 0 &&
        sourcedCohort.length + uniqueNewestDerived <= office.seats &&
        !sourcedCohort.some((s) => newestDerived.some((d) => samePerson(s, d)))
      ) {
        for (const h of derivedCohort) {
          if (h.since !== claimFrom) skippedOlderDerivedKeys.add(h.source_key);
        }
        partOffices.add(officeKey);
        continue;
      }
      const continuingSourced = activeSourced.filter((holder) => !staleCohort.includes(holder));
      const allSourcedStale = staleCohort.length === activeSourced.length;
      const continuingMatches = newestDerived.filter((derived) =>
        continuingSourced.some((sourced) => samePerson(sourced, derived)),
      );
      const netAdded = uniqueNewestDerived - continuingMatches.length;
      const replaceStaleSubset =
        !partOffices.has(officeKey) &&
        !allSourcedStale &&
        office.seats > 1 &&
        staleCohort.length > 0 &&
        staleCohort.length <= uniqueNewestDerived &&
        continuingSourced.length + netAdded <= office.seats;
      if (!allSourcedStale && !replaceStaleSubset) continue;
      for (const h of derivedCohort) {
        if (h.since !== claimFrom) skippedOlderDerivedKeys.add(h.source_key);
      }
      const targetCohort = replaceStaleSubset ? staleCohort : activeSourced;
      const partial =
        !partOffices.has(officeKey) &&
        allSourcedStale &&
        office.seats > 1 &&
        uniqueNewestDerived < activeSourced.length;
      const matchedDerived = new Set<string>();
      for (const sourced of targetCohort) {
        const match = newestDerived.find(
          (derived) => !matchedDerived.has(derived.source_key) && samePerson(sourced, derived),
        );
        if (match !== undefined) {
          matchedDerived.add(match.source_key);
          appliedDerivedKeys.add(match.source_key);
          const nextMeta = { ...sourced.field_meta };
          delete nextMeta['term_ended_on'];
          let nextTermEnd = sourced.term_end;
          if (match.term_end !== null && (nextTermEnd === null || match.term_end > nextTermEnd)) {
            nextTermEnd = match.term_end;
            if (match.field_meta['term_end'] !== undefined) {
              nextMeta['term_end'] = match.field_meta['term_end'];
            }
          }
          const nextSince = sourced.since ?? match.since;
          if (sourced.since === null && match.field_meta['since'] !== undefined) {
            nextMeta['since'] = match.field_meta['since'];
          }
          const nextHolder: BOfficeholder = {
            ...sourced,
            since: nextSince,
            term_end: nextTermEnd,
            field_meta: nextMeta,
          };
          delete nextHolder.term_ended_on;
          retainedReelected.set(sourced.source_key, nextHolder);
        } else if (!partial) {
          replacedSourcedKeys.add(sourced.source_key);
        }
      }
      if (replaceStaleSubset) {
        partialBoardReplacedOffices.add(officeKey);
        for (const sourced of continuingSourced) {
          keptContinuingKeys.add(sourced.source_key);
          const match = newestDerived.find(
            (derived) => !matchedDerived.has(derived.source_key) && samePerson(sourced, derived),
          );
          if (match !== undefined) {
            matchedDerived.add(match.source_key);
            appliedDerivedKeys.add(match.source_key);
          }
        }
      }
    }
    if (replacedSourcedKeys.size > 0 || retainedReelected.size > 0) {
      const removed: BOfficeholder[] = [];
      rows.officeholders = rows.officeholders.flatMap((holder) => {
        if (holder.until === null && replacedSourcedKeys.has(holder.source_key)) {
          removed.push(holder);
          return [];
        }
        const reelected = retainedReelected.get(holder.source_key);
        if (reelected !== undefined) {
          return [reelected];
        }
        return [holder];
      });
      derivedReplacedSourced += removed.length;
      for (const holder of removed) origins.delete(`officeholders|${holder.source_key}`);
    }
    const heldOfficesWithUnreplacedSourced = new Set<string>();
    for (const holder of rows.officeholders) {
      if (holder.until !== null) continue;
      if (
        !retainedReelected.has(holder.source_key) &&
        !keptContinuingKeys.has(holder.source_key) &&
        !partialBoardReplacedOffices.has(holder.office_key)
      ) {
        heldOfficesWithUnreplacedSourced.add(holder.office_key);
      }
    }
    const candidates = inBundle.filter(
      (holder) =>
        !appliedDerivedKeys.has(holder.source_key) &&
        !skippedOlderDerivedKeys.has(holder.source_key) &&
        (partOffices.has(holder.office_key) ||
          !heldOfficesWithUnreplacedSourced.has(holder.office_key)),
    );
    derivedSuperseded = inBundle.length - candidates.length - appliedDerivedKeys.size;
    // A winner stage 10 compared with an older list sits beside the members that list keeps, while
    // the board has seats for all of them.
    for (const [officeKey, derivedCohort] of derivedByOffice) {
      if (partOffices.has(officeKey)) continue;
      const compared = derivedCohort.filter(
        (derived) => listRowOf(derived) !== null && !appliedDerivedKeys.has(derived.source_key),
      );
      if (compared.length === 0 || !heldOfficesWithUnreplacedSourced.has(officeKey)) continue;
      const sitting = currentSourcedByOffice.get(officeKey) ?? [];
      const beside = compared.filter(
        (derived) => !sitting.some((sourced) => samePerson(sourced, derived)),
      );
      if (sitting.length + beside.length > (officeByKey.get(officeKey)?.seats ?? 1)) continue;
      candidates.push(...beside);
      derivedSuperseded -= beside.length;
    }
    // A cached result may describe more winners than the latest office has
    // seats. Keep the election result intact and withhold the entire cohort.
    const byOffice = new Map<string, Set<string>>();
    for (const h of rows.officeholders) {
      if (
        h.until === null &&
        (retainedReelected.has(h.source_key) ||
          keptContinuingKeys.has(h.source_key) ||
          partOffices.has(h.office_key) ||
          partialBoardReplacedOffices.has(h.office_key))
      ) {
        const names = byOffice.get(h.office_key) ?? new Set<string>();
        names.add(h.person_key);
        byOffice.set(h.office_key, names);
      }
    }
    for (const h of candidates) {
      const names = byOffice.get(h.office_key) ?? new Set<string>();
      names.add(h.person_key);
      byOffice.set(h.office_key, names);
    }
    const over = new Set<string>();
    for (const office of rows.offices) {
      if ((byOffice.get(office.source_key)?.size ?? 0) > office.seats) over.add(office.source_key);
    }
    const derivedHolders = candidates.filter((h) => !over.has(h.office_key));
    derivedOverSeats = candidates.length - derivedHolders.length;
    const written = new Set(rows.people.map((person) => person.source_key));
    const named = new Set(derivedHolders.map((holder) => holder.person_key));
    const derivedPeople = derive.people.filter(
      (person) => named.has(person.source_key) && !written.has(person.source_key),
    );
    const added = new Set(derivedPeople.map((person) => person.source_key));
    appendAll(rows.people, record(origins, 'people', derivedPeople, 's10-derive', derive.meta));
    appendAll(
      rows.person_aliases,
      derive.person_aliases.filter((alias) => added.has(alias.person_key)),
    );
    appendAll(
      rows.officeholders,
      record(origins, 'officeholders', derivedHolders, 's10-derive', derive.meta),
    );
  }

  // Facts whose row is in the state's rows; the rest are counted and dropped.
  const keys = new Set<string>();
  for (const table of [
    'jurisdictions',
    'districts',
    'offices',
    'elections',
    'filing_tracks',
  ] as const) {
    for (const row of rows[table]) {
      keys.add(`${table}|${row.source_key}`);
    }
  }
  for (const holder of rows.officeholders) keys.add(`officeholders|${holder.source_key}`);
  for (const power of rows.office_powers) keys.add(`office_powers|${power.source_key}`);
  for (const person of rows.people) keys.add(`people|${person.source_key}`);
  const facts: Fact[] = [];
  // Stage 6's office facts reach the merge as ordinary facts (PIPE-confidence ranks them).
  // Stage 7's cash facts on officeholders and stage 11's lean facts on districts likewise, and
  // stage 8's list facts on offices (D-325), and stage 7's party electorates
  // on party committee offices.
  for (const fact of [
    ...coops.facts,
    ...deadlines.facts,
    ...(input.extractFacts ?? []),
    ...(input.money?.facts ?? []),
    ...(input.registration?.facts ?? []),
    ...(input.lean?.facts ?? []),
    // A list that flags no incumbent is a lead stage 10 has worked out, not a fact of its own.
    ...(input.filings?.facts ?? []).filter((fact) => fact.table !== 'officeholders'),
    ...(input.local?.facts ?? []),
  ]) {
    if (keys.has(`${fact.table}|${fact.key}`)) {
      facts.push(fact);
    } else {
      counts.fact_row_missing += 1;
    }
  }
  // PIPE-derived's facts with origin s10-derive: an office's stated vacancies are merged by
  // PIPE-confidence with every other stage's facts; a holder's `not_running` and `term_limited`
  // are set with their derived proof.
  const holderAt = new Map(rows.officeholders.map((holder, at) => [holder.source_key, at]));
  const personAt = new Map(rows.people.map((person, at) => [person.source_key, at]));
  for (const derived of derive?.facts ?? []) {
    if (!keys.has(`${derived.table}|${derived.key}`)) {
      counts.fact_row_missing += 1;
      continue;
    }
    const { meta, ...fact } = derived;
    if (fact.table === 'people') {
      const at = personAt.get(fact.key);
      const person = at === undefined ? undefined : rows.people[at];
      if (
        at !== undefined &&
        person !== undefined &&
        fact.field === 'party' &&
        typeof fact.value === 'string' &&
        person.party === null
      ) {
        rows.people[at] = {
          ...person,
          party: fact.value,
          field_meta: { ...person.field_meta, party: meta },
        };
      }
      continue;
    }
    if (fact.table !== 'officeholders') {
      facts.push({ ...fact, origin: 's10-derive' });
      continue;
    }
    const at = holderAt.get(fact.key);
    const holder = at === undefined ? undefined : rows.officeholders[at];
    if (at === undefined || holder === undefined) {
      continue;
    }
    if (
      (fact.field === 'not_running' || fact.field === 'term_limited') &&
      typeof fact.value === 'boolean'
    ) {
      rows.officeholders[at] = {
        ...holder,
        [fact.field]: fact.value,
        field_meta: { ...holder.field_meta, [fact.field]: meta },
      };
    } else if (
      fact.field === 'term_end' &&
      typeof fact.value === 'string' &&
      IsoDateSchema.safeParse(fact.value).success &&
      (holder.term_end === null || fact.value > holder.term_end)
    ) {
      const nextMeta: Record<string, BOfficeholder['field_meta'][string]> = {
        ...holder.field_meta,
        term_end: meta,
      };
      const clearsEnded = holder.term_ended_on != null && fact.value > holder.term_ended_on;
      if (clearsEnded) delete nextMeta['term_ended_on'];
      const nextHolder: BOfficeholder = {
        ...holder,
        term_end: fact.value,
        field_meta: nextMeta,
      };
      if (clearsEnded) delete nextHolder.term_ended_on;
      rows.officeholders[at] = nextHolder;
    } else if (
      fact.field === 'until' &&
      typeof fact.value === 'string' &&
      IsoDateSchema.safeParse(fact.value).success &&
      holder.until === null
    ) {
      const nextMeta = { ...holder.field_meta };
      delete nextMeta['term_ended_on'];
      const nextHolder: BOfficeholder = {
        ...holder,
        until: fact.value,
        field_meta: nextMeta,
      };
      delete nextHolder.term_ended_on;
      rows.officeholders[at] = nextHolder;
    } else if (
      fact.field === 'term_ended_on' &&
      typeof fact.value === 'string' &&
      IsoDateSchema.safeParse(fact.value).success &&
      holder.until === null &&
      (holder.term_ended_on ?? null) === null &&
      meta.source_url !== null &&
      !isFutureRunningTermEnd(holder.term_end, fact.value)
    ) {
      rows.officeholders[at] = {
        ...holder,
        term_ended_on: fact.value,
        field_meta: { ...holder.field_meta, term_ended_on: meta },
      };
    }
  }

  // Reconcile the one seat after both holder sources and the derived flags
  // have arrived. The person of the local source becomes the person of Open States, so that one
  // mayor has one page, with the photo; two people of one name stay two.
  const referenced = new Set(facts.filter((f) => f.table === 'officeholders').map((f) => f.key));
  let matchedMayors = 0;
  let withheldMayors = 0;
  const mayorsKept: Record<string, number> = {};
  const mayorCandidates: PersonMergeCandidate[] = [];
  if (today && local) {
    const mayor = mayorAssignments({
      today,
      offices: rows.offices,
      officeholders: rows.officeholders,
      people: rows.people,
      aliases: rows.person_aliases,
      referenced,
      ...(previousMayorKeys !== undefined ? { previousMayorKeys } : {}),
    });
    rows.officeholders = mayor.rows;
    rows.people = mayor.people;
    rows.person_aliases = mayor.aliases;
    matchedMayors = mayor.joined.size;
    withheldMayors = mayor.withheld.length;
    for (const { reason } of mayor.kept)
      mayorsKept[`mayor_two_holders_${reason}`] =
        (mayorsKept[`mayor_two_holders_${reason}`] ?? 0) + 1;
    for (const h of mayor.omitted) origins.delete('officeholders|' + h.source_key);
    for (const [before, after] of mayor.replaced) {
      const origin = origins.get('officeholders|' + before.source_key);
      if (origin === undefined || before.source_key === after.source_key) continue;
      origins.delete('officeholders|' + before.source_key);
      origins.set('officeholders|' + after.source_key, origin);
    }
    for (const [oldKey, newKey] of mayor.joined.entries()) {
      origins.delete('people|' + oldKey);
      mayorCandidates.push({
        old_key: oldKey,
        new_key: newKey,
        proof: null,
        source_url: null,
        quote: null,
        same_office_same_week: true,
      });
    }
  }
  // Suppress unsupported simultaneous assignments only after the sourced
  // merge, so a result-derived link cannot replace a disputed annual roster.
  const annual = annualOnlyConflicts(coops, rows.officeholders, referenced);
  if (annual.size) rows.officeholders = rows.officeholders.filter((h) => !annual.has(h));
  // One person who still stands twice, and one seat with two names: counted, never changed here.
  const doubles = doublePeople(rows);
  const doubleCounts: Record<string, number> = {};
  for (const [name, found] of Object.entries(doubles)) {
    if (found.length > 0) doubleCounts[`double_${name}`] = found.length;
  }
  // Normalize ALL-CAPS and register-formatted person display names once at bundle assembly,
  // keeping source keys, slugs, and raw evidence quotes unchanged.
  rows.people = rows.people.map(normalizeBundlePerson);
  const photos = new Set(
    rows.people.flatMap((person) => (person.photo === null ? [] : [person.photo.asset])),
  );
  const joinedCounts = {
    ...counts,
    ...(expiredTexas ? { tx_precinct_chairs_expired: expiredTexas } : {}),
    ...(expired ? { vt_justice_expired: expired } : {}),
    ...(matchedMayors ? { mayor_assignment_confirmed: matchedMayors } : {}),
    ...(withheldMayors ? { mayor_two_names_withheld: withheldMayors } : {}),
    ...mayorsKept,
    ...doubleCounts,
    ...(annual.size ? { annual_directors_withheld: annual.size } : {}),
  };
  return {
    state: {
      state: input.state,
      rows,
      facts,
      origins,
      ...(seatStates.length > 0 ? { seatStates } : {}),
      ...(mayorCandidates.length > 0 ? { personMergeCandidates: mayorCandidates } : {}),
      counts:
        derive === undefined
          ? joinedCounts
          : {
              ...joinedCounts,
              derived_holder_superseded: derivedSuperseded,
              derived_over_seats: derivedOverSeats,
              ...(derivedReplacedSourced
                ? { derived_replaced_sourced: derivedReplacedSourced }
                : {}),
            },
    },
    geometry: [...base.geometry, ...(known.geometry ?? []), ...coops.geometry, ...expand.geometry],
    refs: [...known.office_refs, ...coops.office_refs, ...expand.office_refs],
    assets: [...s09.assets, ...(input.local?.assets ?? [])].filter((asset) =>
      photos.has(`../../${asset.path}`),
    ),
  };
}

/** Output of assembling one state or nation before finalizing the full `Assembled` bundle. */
export type AssembledScopeOutput = {
  readonly state: AssembledState;
  readonly geometry: readonly BGeometry[];
};

/**
 * Incremental streaming bundle assembler: accepts one state at a time (releasing each raw
 * `StateInputs` immediately afterwards), then optionally the nation (`US`), and produces the exact
 * `Assembled` structure returned by `assemble()`.
 */
export type BundleAssembler = {
  addState(input: StateInputs, activity?: RecordActivityContext): AssembledScopeOutput;
  addNation(nation: NationInputs, activity?: RecordActivityContext): AssembledScopeOutput;
  finish(national: {
    readonly givenNameAliases: readonly BGivenNameAlias[];
    readonly powerPhrases?: readonly PowerPhrasesRow[];
    readonly searchSynonyms?: readonly SearchSynonymRow[];
    readonly zipCentroids: readonly BZipCentroid[];
    readonly personMerges?: readonly PersonMergeCandidate[];
    readonly states?: readonly AssembledState[];
    readonly geometry?: ReadonlyMap<string, readonly BGeometry[]>;
  }): Assembled;
};

/**
 * Creates a streaming bundle assembler. When `retainStates` or `retainGeometry` is `false`, the
 * caller owns storage (e.g., spilling geometry/facts to disk) and passes the retained summaries
 * into `finish()`.
 */
export function createBundleAssembler(
  today?: string,
  opts?: {
    readonly retainStates?: boolean;
    readonly retainGeometry?: boolean;
    readonly previousMayorKeys?: ReadonlySet<string>;
  },
): BundleAssembler {
  const retainStates = opts?.retainStates ?? true;
  const retainGeometry = opts?.retainGeometry ?? true;
  const previousMayorKeys = opts?.previousMayorKeys;
  const states: AssembledState[] = [];
  const geometry = new Map<string, readonly BGeometry[]>();
  const officeRefs = new Map<string, OfficeRefRow>();
  const assets = new Map<string, AssetRow>();
  const statePeople = new Set<string>();
  const mergeCandidateLists: (readonly PersonMergeCandidate[] | undefined)[] = [];
  let electorContests: BElectorContest[] = [];
  const nationPeople = new Map<string, BPerson>();

  return {
    addState(input, activity = null) {
      const built = assembleState(input, activity, today, previousMayorKeys);
      for (const person of built.state.rows.people) {
        statePeople.add(person.source_key);
      }
      if (retainStates) states.push(built.state);
      if (retainGeometry) geometry.set(input.state, built.geometry);
      for (const ref of built.refs) {
        officeRefs.set(ref.slug, ref);
      }
      for (const asset of built.assets) {
        assets.set(asset.path, asset);
      }
      mergeCandidateLists.push(built.state.personMergeCandidates);
      return { state: built.state, geometry: built.geometry };
    },
    addNation(nation, activity = null) {
      const built = assembleState(nation, activity);
      for (const person of built.state.rows.people) {
        if (statePeople.has(person.source_key)) nationPeople.set(person.source_key, person);
      }
      const merged = mergeElectorContests(nation.electorContests, nation.electorResults.rows);
      electorContests = merged.rows;
      const counts: ElectorCounts = {
        nation_offices: built.state.rows.offices.length,
        elector_contests: merged.rows.length,
        elector_results: merged.results,
        elector_conflicts: merged.conflicts,
      };
      const nationState: AssembledState = {
        ...built.state,
        rows: {
          ...built.state.rows,
          people: built.state.rows.people.filter((person) => !statePeople.has(person.source_key)),
        },
        counts: { ...built.state.counts, ...counts },
      };
      if (retainStates) states.push(nationState);
      if (retainGeometry) geometry.set(nation.state, built.geometry);
      for (const asset of built.assets) {
        assets.set(asset.path, asset);
      }
      mergeCandidateLists.push(nationState.personMergeCandidates);
      return { state: nationState, geometry: built.geometry };
    },
    finish(national) {
      const personMergeCandidates = combinePersonMergeCandidates(
        ...mergeCandidateLists,
        national.personMerges,
      );
      return {
        electorContests,
        nationPeople,
        ...(personMergeCandidates.length > 0 ? { personMergeCandidates } : {}),
        states: national.states ? [...national.states] : states,
        givenNameAliases: [...national.givenNameAliases],
        powerPhrases: (national.powerPhrases ?? []).map((row) => ({
          source_key: row.power_id,
          power_id: row.power_id,
          phrases: [...row.phrases],
        })),
        searchSynonyms: (national.searchSynonyms ?? []).map((row) => ({
          source_key: row.term,
          term: row.term,
          expands_to: [...row.expands_to],
        })),
        geometry: national.geometry ?? geometry,
        zipCentroids: [...national.zipCentroids],
        officeRefs,
        assets: [...assets.keys()].sort(byteOrder).flatMap((path) => {
          const asset = assets.get(path);
          return asset === undefined ? [] : [asset];
        }),
      };
    },
  };
}

/** Builds every state's rows from its stage outputs; duplicate keys are kept for the integrity check. */
export function assemble(
  inputs: BundleInputs,
  today?: string,
  opts?: {
    /** Called immediately after `inputs.states[index]` has been assembled so callers can release its raw inputs. */
    readonly onStateAssembled?: (index: number) => void;
    /** Called immediately after `inputs.nation` has been assembled so callers can release its raw inputs. */
    readonly onNationAssembled?: () => void;
    /** Active `office_key|person_key` local mayor pairs from the previous accepted edition. */
    readonly previousMayorKeys?: ReadonlySet<string>;
  },
): Assembled {
  const assembler = createBundleAssembler(
    today,
    opts?.previousMayorKeys !== undefined
      ? { previousMayorKeys: opts.previousMayorKeys }
      : undefined,
  );
  const records = inputs.records ?? null;
  const activity: RecordActivityContext =
    RECORD_ACTIVITY_ON && records !== null ? { records, powers: inputs.powers ?? [] } : null;
  for (let i = 0; i < inputs.states.length; i += 1) {
    const input = inputs.states[i];
    if (input === undefined) continue;
    assembler.addState(input, activity);
    opts?.onStateAssembled?.(i);
  }
  // The nation (D-943) after the states, under `US`: its geometry is a file of its own, and a
  // person a state already carries (a holder who also sits in Congress) keeps that state's row.
  const nation = inputs.nation ?? null;
  if (nation !== null) {
    assembler.addNation(nation, activity);
    opts?.onNationAssembled?.();
  }
  return assembler.finish({
    givenNameAliases: inputs.givenNameAliases,
    ...(inputs.powerPhrases !== undefined ? { powerPhrases: inputs.powerPhrases } : {}),
    ...(inputs.searchSynonyms !== undefined ? { searchSynonyms: inputs.searchSynonyms } : {}),
    zipCentroids: inputs.zipCentroids,
    ...(inputs.personMerges !== undefined ? { personMerges: inputs.personMerges } : {}),
  });
}

/** A printed party label with the time its source was read: a parties row's `checked_at`. */
export type DatedPartyLabel = PrintedPartyLabel & { readonly checked_at: string };

/**
 * The party labels a state's sources printed, each dated: stage 9's `party_labels` (dated by that
 * output's run), and each carried filing source's snapshot labels, normalised by `normaliseParty`
 * and ranked as filings (dated by the snapshot's fetch).
 */
export function statePartyLabels(input: StateInputs, aliases: PartyAliases): DatedPartyLabel[] {
  const out: DatedPartyLabel[] = [];
  const finished = input.people.meta?.finished_at;
  if (finished !== undefined) {
    for (const label of input.people.party_labels ?? []) {
      out.push({ ...label, checked_at: finished });
    }
  }
  for (const source of input.filings?.sources ?? []) {
    for (const label of source.snapshot.party_labels) {
      const key = normaliseParty(label, aliases);
      if (key === null) continue;
      out.push({
        key,
        label,
        source_url: source.snapshot.url,
        rank: PARTY_LABEL_RANK.filings,
        checked_at: source.snapshot.fetched_at,
      });
    }
  }
  return out;
}

/** The key that is a label kind and never a party, so it has no parties row (D-944). */
const NOT_A_PARTY = 'independent';

/** Every party key the people, the results (each row and each candidate) and the filings name, apart from `independent`. */
export function partyKeys(
  rows: Pick<AssembledRows, 'people' | 'results'>,
  filings: readonly BFiling[],
): Set<string> {
  const keys = new Set<string>();
  const add = (key: string | null): void => {
    if (key !== null && key !== NOT_A_PARTY) keys.add(key);
  };
  for (const person of rows.people) add(person.party);
  for (const result of rows.results) {
    add(result.party);
    for (const candidate of result.candidates ?? []) add(candidate.party);
  }
  for (const filing of filings) add(filing.raw.party);
  return keys;
}

/** The register entry's date as an instant: the start of the day it was read. */
function dayStart(date: string): string {
  return `${date}T00:00:00.000Z`;
}

/**
 * One parties row per key (B-parties): the register's official name, else the label the most
 * official source printed (`partyName`), with the source's URL and when it was read. A label is
 * used only when it makes a valid row (an https source and a name of at most 120 characters), so
 * no row is written without a source or a name (rule 2); a key with neither a register name nor
 * such a label is left out and listed in `missing`.
 */
export function partyRows(
  keys: ReadonlySet<string>,
  register: Pick<PartiesFile, 'names'>,
  labels: readonly DatedPartyLabel[],
): { parties: BParty[]; missing: string[] } {
  const usable = new Map<string, DatedPartyLabel[]>();
  for (const label of labels) {
    if (!keys.has(label.key)) continue;
    const row = BPartySchema.safeParse({
      source_key: label.key,
      key: label.key,
      name: label.label.trim(),
      source_url: label.source_url,
      checked_at: label.checked_at,
    });
    if (!row.success) continue;
    const list = usable.get(label.key) ?? [];
    list.push(label);
    usable.set(label.key, list);
  }
  const parties: BParty[] = [];
  const missing: string[] = [];
  for (const key of [...keys].sort(byteOrder)) {
    const printed = usable.get(key) ?? [];
    const named = partyName(key, register, printed);
    const entry = Object.hasOwn(register.names, key) ? register.names[key] : undefined;
    let checkedAt: string | null = null;
    if (entry !== undefined) {
      checkedAt = dayStart(entry.retrieved_on);
    } else if (named !== null) {
      // The newest read of the winning label at the winning source.
      for (const label of printed) {
        if (label.label.trim() !== named.name || label.source_url !== named.source_url) continue;
        if (checkedAt === null || label.checked_at > checkedAt) checkedAt = label.checked_at;
      }
    }
    if (named === null || named.source_url === null || checkedAt === null) {
      missing.push(key);
      continue;
    }
    parties.push({
      source_key: key,
      key,
      name: named.name,
      source_url: named.source_url,
      checked_at: checkedAt,
    });
  }
  return { parties, missing };
}
