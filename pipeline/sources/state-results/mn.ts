// Minnesota Secretary of State official election results parser (`mn-sos-results`):
// parses the official 16-column semicolon-delimited static media files (`allracesbycounty.txt`,
// `local.txt`, `cntyRaces.txt`, and `SDRace.txt`) into `ContestTally` rows, plus the 12-column
// precinct turnout file (`PctStats.txt`) and 7-column `BallotQuestions.txt`, mapping all 87 county
// codes (`01`..`87`) to official county names, extracting `(Elect N)` seat counts, keeping 4- and
// 5-digit school/place codes off `districtText`, dropping township clerk/treasurer elections
// nullified by same-day Option B/D votes (Minn. Stat. 367.34 / 367.36), and splitting partisan
// contests by party on August primary dates.
// Official public government election results export source.
import { parse as parseCsv } from 'csv-parse/sync';
import type { RunContext } from '../../lib/runner.ts';
import {
  MN_VERIFIED_VOID_TOWNSHIP_CONTESTS,
  classifyMnTownOptionQuestion,
  extractMnTownOfficerRole,
  filterVoidMnTownshipTallies,
  isVoidMnTownshipElectionByCensusKey,
  parseMnBallotQuestions,
  resolveMnVoidedTownshipOffices,
  verifiedVoidMnTownshipRolesByDate,
} from './mn-void-elections.ts';
import type {
  MnBallotQuestionRow,
  MnTownOfficerRole,
  MnTownOptionSpec,
  MnTownQuestionVote,
  VerifiedVoidMnTownshipContest,
} from './mn-void-elections.ts';
import {
  ContestAccumulator,
  cleanCell,
  countCell,
  decodeText,
  parseSeatCountFromTitle,
  sortTallies,
} from './read.ts';
import {
  computeBallotContested,
  effectiveContestSeatLimit,
} from '../../stages/derive/unopposed-no-vote.ts';
import { downloadExport } from './store.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export {
  MN_VERIFIED_VOID_TOWNSHIP_CONTESTS,
  classifyMnTownOptionQuestion,
  extractMnTownOfficerRole,
  filterVoidMnTownshipTallies,
  isVoidMnTownshipElectionByCensusKey,
  parseMnBallotQuestions,
  resolveMnVoidedTownshipOffices,
  verifiedVoidMnTownshipRolesByDate,
};
export type {
  MnBallotQuestionRow,
  MnTownOfficerRole,
  MnTownOptionSpec,
  MnTownQuestionVote,
  VerifiedVoidMnTownshipContest,
};

export const SOURCE_IDS = ['mn-sos-results'] as const;

const SOURCE_ID = 'mn-sos-results';

/** Official static media files published in each Minnesota election date folder (`YYYYMMDD/`). */
export const MN_MEDIA_FILES = [
  'local.txt',
  'cntyRaces.txt',
  'SDRace.txt',
  'PctStats.txt',
  'BallotQuestions.txt',
] as const;

/** Base host for Minnesota Secretary of State static election results folders. */
export const MN_FILES_BASE_URL = 'https://electionresultsfiles.sos.mn.gov';

/** Which Minnesota static media file a payload comes from. */
export type MnResultsFileKind =
  'allracesbycounty' | 'local' | 'cntyRaces' | 'SDRace' | 'BallotQuestions';

/** Options for parsing one Minnesota semicolon-delimited media results file. */
export type MnMediaParseOptions = {
  readonly date?: string;
  readonly fileKind?: MnResultsFileKind;
  /**
   * Optional unit-code lookup for placing local/school contests: keyed by `<countyId>:<unitCode>`,
   * `<unitCode>` (5-digit city/town MCD code or 4-digit school district number), to official name.
   */
  readonly unitNames?: ReadonlyMap<string, string>;
};

/** One precinct row from Minnesota's `PctStats.txt` turnout file. */
export type MnPrecinctTurnout = {
  readonly countyCode: string;
  readonly countyName: string;
  readonly precinctCode: string;
  readonly precinctName: string;
  readonly registered7am: number;
  readonly electionDayRegistrations: number;
  readonly totalRegistered: number;
  readonly pollingPlaceSignatures: number;
  readonly acceptedAbsentee: number;
  readonly federalOnlyAbsentee: number;
  readonly presidentialOnlyAbsentee: number;
  readonly totalBallotsCast: number;
  readonly turnoutPercent: number | null;
};

/** Aggregated turnout summary for a county or statewide across `PctStats.txt` rows. */
export type MnTurnoutSummary = {
  readonly precincts: number;
  readonly registered7am: number;
  readonly electionDayRegistrations: number;
  readonly totalRegistered: number;
  readonly pollingPlaceSignatures: number;
  readonly acceptedAbsentee: number;
  readonly totalBallotsCast: number;
  readonly turnoutPercent: number | null;
};

/** Resolved winners for one Minnesota contest tally, guarding against write-in-led seats and ties. */
export type MnContestWinners = {
  readonly winners: readonly {
    readonly name: string;
    readonly partyText: string | null;
    readonly votes: number;
    readonly writeIn: boolean;
  }[];
  readonly openWriteInSeats: number;
  readonly tieAtCutoff: boolean;
  readonly writeInLead: boolean;
};

/** Full Minnesota contest resolution including primary advancement limit and unopposed classification. */
export type MnContestClassification = MnContestWinners & {
  /** Effective seat or primary-advancement threshold (2 * seats for MN nonpartisan primaries). */
  readonly advancementLimit: number;
  /** Whether the contest was contested (`true`), unopposed (`false`), or indeterminate (`null`). */
  readonly contested: boolean | null;
  /** True only when strictly proven unopposed (`contested === false`). */
  readonly unopposed: boolean;
};

/** Builds the official Minnesota media file URLs for an ISO election date (`YYYY-MM-DD`). */
export function mnDateFolderUrls(date: string): {
  readonly local: string;
  readonly cntyRaces: string;
  readonly sdRace: string;
  readonly pctStats: string;
  readonly ballotQuestions: string;
} {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(date)) {
    throw new ResultsFormatError(SOURCE_ID, 'election date must be YYYY-MM-DD');
  }
  const folder = date.replaceAll('-', '');
  return {
    local: `${MN_FILES_BASE_URL}/${folder}/local.txt`,
    cntyRaces: `${MN_FILES_BASE_URL}/${folder}/cntyRaces.txt`,
    sdRace: `${MN_FILES_BASE_URL}/${folder}/SDRace.txt`,
    pctStats: `${MN_FILES_BASE_URL}/${folder}/PctStats.txt`,
    ballotQuestions: `${MN_FILES_BASE_URL}/${folder}/BallotQuestions.txt`,
  };
}

/** Official Minnesota 2-digit county codes (`01`..`87`) in alphabetical order. */
const MN_COUNTIES: readonly string[] = Object.freeze([
  'Aitkin',
  'Anoka',
  'Becker',
  'Beltrami',
  'Benton',
  'Big Stone',
  'Blue Earth',
  'Brown',
  'Carlton',
  'Carver',
  'Cass',
  'Chippewa',
  'Chisago',
  'Clay',
  'Clearwater',
  'Cook',
  'Cottonwood',
  'Crow Wing',
  'Dakota',
  'Dodge',
  'Douglas',
  'Faribault',
  'Fillmore',
  'Freeborn',
  'Goodhue',
  'Grant',
  'Hennepin',
  'Houston',
  'Hubbard',
  'Isanti',
  'Itasca',
  'Jackson',
  'Kanabec',
  'Kandiyohi',
  'Kittson',
  'Koochiching',
  'Lac qui Parle',
  'Lake',
  'Lake of the Woods',
  'Le Sueur',
  'Lincoln',
  'Lyon',
  'McLeod',
  'Mahnomen',
  'Marshall',
  'Martin',
  'Meeker',
  'Mille Lacs',
  'Morrison',
  'Mower',
  'Murray',
  'Nicollet',
  'Nobles',
  'Norman',
  'Olmsted',
  'Otter Tail',
  'Pennington',
  'Pine',
  'Pipestone',
  'Polk',
  'Pope',
  'Ramsey',
  'Red Lake',
  'Redwood',
  'Renville',
  'Rice',
  'Rock',
  'Roseau',
  'St. Louis',
  'Scott',
  'Sherburne',
  'Sibley',
  'Stearns',
  'Steele',
  'Stevens',
  'Swift',
  'Todd',
  'Traverse',
  'Wabasha',
  'Wadena',
  'Waseca',
  'Washington',
  'Watonwan',
  'Wilkin',
  'Winona',
  'Wright',
  'Yellow Medicine',
]);

/** Resolves a Minnesota 2-digit county code (`01`..`87`) to its official `<Name> County` label. */
export function mnCountyName(code: string): string | null {
  const trimmed = code.trim();
  if (!/^\d{1,2}$/u.test(trimmed)) return null;
  const index = Number(trimmed) - 1;
  const base = MN_COUNTIES[index];
  return base === undefined ? null : `${base} County`;
}

/** One field layout of a delimited results file: its header as written and the columns read from it. */
export type MnResultsLayout = {
  readonly delimiter: ',' | ';' | '\t' | '|';
  readonly header: readonly string[];
  readonly contest: string;
  /** The county of a row; a contest whose rows all name one county carries it when it has no unit. */
  readonly county: string | null;
  /** The municipality or school district field: one contest name in two units is two contests. */
  readonly unit: string | null;
  readonly district: string | null;
  readonly candidate: string;
  readonly party: string | null;
  readonly votes: string;
  /** The "number to elect" field. */
  readonly numberToElect: string | null;
  /** The column and value that mark a named write-in candidate; null when the layout has none. */
  readonly namedWriteIn: { readonly column: string; readonly value: string } | null;
};

/**
 * Header-based delimited layouts, if any. Minnesota's official media files are headerless
 * 16-column semicolon-delimited files parsed directly by `parseMnText`.
 */
export const MN_RESULTS_LAYOUTS: readonly MnResultsLayout[] = [];

/** Contest tally media files downloaded per Minnesota election date folder (`YYYYMMDD/`). */
export const MN_RESULT_FILES: readonly {
  readonly fileName: string;
  readonly fileKind: MnResultsFileKind;
}[] = [
  { fileName: 'allracesbycounty.txt', fileKind: 'allracesbycounty' },
  { fileName: 'local.txt', fileKind: 'local' },
  { fileName: 'cntyRaces.txt', fileKind: 'cntyRaces' },
  { fileName: 'SDRace.txt', fileKind: 'SDRace' },
];

const MN_MEDIA_COLUMNS = 16;
const MN_PCT_STATS_COLUMNS = 12;
const MN_UNIT_CODE_RE = /^\d{4,5}(?:-\d+)?$/u;
const MN_TOWNSHIP_QUESTION_NAME = /^town(?:ship)?\s+question\b/iu;
const MN_OPTION_SPEC_MARKER = '__mn_town_option_spec__';
const MN_QUESTION_VOTE_MARKER = '__mn_town_question_vote__';
const ELECT_COUNT = /\(Elect\s+(?:up\s+to\s+)?([1-9]\d*)\)/iu;
const LOCALITY_PAREN = /\(((?:City|Town|Village)\s+of\s+[^()]+|[^()]+\s+(?:Twp\.?|Township))\)/iu;
const SPECIAL_ELECTION_OFFICE = /\bspecial\s+election\b/iu;
const MN_AGGREGATE_WRITEIN = /^write[- ]?ins?\**$/iu;
const MN_QUESTION_CHOICES: ReadonlySet<string> = new Set(['YES', 'NO']);

/**
 * True when Minnesota media column 5 holds a 4-digit school/SWCD code or 5-digit city/town MCD
 * code (e.g. `0319`, `0001`, `00172`, `17000`, `43000-01`) rather than a seat, ward, or
 * legislative/commissioner district number.
 */
export function isMnUnitCode(value: string | null | undefined): boolean {
  return value !== null && value !== undefined && MN_UNIT_CODE_RE.test(value.trim());
}

/**
 * Extracts a positive seat count from a Minnesota contest title: `(Elect N)`, `(Elect up to N)`,
 * or standard vote-for/seat-count wording via `parseSeatCountFromTitle`. Minnesota SOS media
 * files mark multi-seat contests with `(Elect N)` and omit the suffix on single-seat contests,
 * so a contest title with no explicit count returns `1` (never mistaking district or ward numbers).
 */
export function extractMnMagnitude(officeName: string): number {
  const direct = ELECT_COUNT.exec(officeName);
  if (direct?.[1] !== undefined) {
    const count = Number(direct[1]);
    if (Number.isInteger(count) && count >= 1) return count;
  }
  return parseSeatCountFromTitle(officeName) ?? 1;
}

/**
 * Extracts an explicit city or town locality name from a Minnesota local office title such as
 * `Mayor (City of Duluth)` or `Town Supervisor Seat A (Oak Grove Twp)`. Returns null when absent.
 */
export function extractMnLocalityFromTitle(officeName: string): string | null {
  const match = LOCALITY_PAREN.exec(officeName);
  if (match?.[1] === undefined) return null;
  const cleaned = cleanCell(match[1]).replace(/\s+/gu, ' ');
  return cleaned === '' ? null : cleaned;
}

function isMnMediaRow(cells: readonly string[]): boolean {
  if (cells.length !== MN_MEDIA_COLUMNS) return false;
  return (
    cleanCell(cells[0]) === 'MN' &&
    /^\d+$/u.test(cleanCell(cells[3])) &&
    /^\d+$/u.test(cleanCell(cells[13]))
  );
}

function isMnSchoolTitle(officeName: string): boolean {
  return /\bschool\s+board\b/iu.test(officeName);
}

function isMnLocalOfficeId(officeId: string, officeName: string): boolean {
  if (/^[14]\d{3}$/u.test(officeId)) return true;
  return /^5\d{3}$/u.test(officeId) && !isMnSchoolTitle(officeName);
}

function isMnSchoolOfficeId(officeId: string, officeName: string): boolean {
  if (/^5\d{3}$/u.test(officeId) && isMnSchoolTitle(officeName)) return true;
  return /^6\d{3}$/u.test(officeId) && !/\bhospital\s+district\b/iu.test(officeName);
}

function isCountyOnlyRace(officeId: string, officeName: string): boolean {
  return (
    /^039\d$/u.test(officeId) ||
    /^04\d\d$/u.test(officeId) ||
    /^05\d\d$/u.test(officeId) ||
    /\bcounty\b/iu.test(officeName) ||
    /\bsoil and water\b/iu.test(officeName)
  );
}

function isPrimaryDate(date: string | undefined): boolean {
  return date !== undefined && /^\d{4}-08-\d{2}$/u.test(date);
}

/** Normalizes a Minnesota unit code from column 5 (e.g. `43000-01` -> `43000`, `0625` -> `0625`). */
function baseUnitCode(district: string | null): string | null {
  if (district === null || district === '') return null;
  const head = district.split('-')[0]?.trim() ?? '';
  return /^\d{4,5}$/u.test(head) ? head : null;
}

function lookupUnitName(
  unitNames: ReadonlyMap<string, string> | undefined,
  countyId: string,
  district: string | null,
): string | null {
  if (unitNames === undefined || district === null) return null;
  const code = baseUnitCode(district) ?? district;
  const scoped =
    countyId !== '' ? unitNames.get(`${countyId.padStart(2, '0')}:${code}`) : undefined;
  if (scoped !== undefined && scoped.trim() !== '') return scoped.trim();
  const direct = unitNames.get(code) ?? unitNames.get(district);
  return direct !== undefined && direct.trim() !== '' ? direct.trim() : null;
}

function parseMnMediaLines(
  lines: readonly string[],
  options: MnMediaParseOptions = {},
): readonly ContestTally[] {
  const { date, fileKind, unitNames } = options;
  const primary = isPrimaryDate(date);
  const defaultElectionLabel =
    date === undefined ? null : primary ? 'State Primary' : 'General Election';
  const contests = new Map<
    string,
    { contest: ContestAccumulator; unit: string | null; choices: Set<string> }
  >();
  for (const line of lines) {
    const cells = line.split(';');
    if (cells.length !== MN_MEDIA_COLUMNS) {
      throw new ResultsFormatError(SOURCE_ID, 'a media row does not have 16 semicolon fields');
    }
    const state = cleanCell(cells[0]);
    if (state !== 'MN') {
      throw new ResultsFormatError(SOURCE_ID, 'a media row does not belong to MN');
    }
    const countyId = cleanCell(cells[1]);
    const countyName = countyId !== '' ? (mnCountyName(countyId) ?? countyId) : null;
    const officeId = cleanCell(cells[3]);
    const officeName = cleanCell(cells[4]);
    const rawDistrict = cleanCell(cells[5]) || null;
    const unitCode = rawDistrict !== null && isMnUnitCode(rawDistrict) ? rawDistrict : null;
    const districtText = unitCode !== null ? null : rawDistrict;
    const rawCandidate = cleanCell(cells[7]);
    const suffix = cleanCell(cells[8]);
    const party = cleanCell(cells[10]);
    const votes = countCell(SOURCE_ID, cells[13]);

    if (!/^\d+$/u.test(officeId)) {
      throw new ResultsFormatError(SOURCE_ID, 'a media row has an invalid office id');
    }
    if (officeName === '') {
      throw new ResultsFormatError(SOURCE_ID, 'a row names no contest');
    }
    if (votes === null || votes < 0) {
      throw new ResultsFormatError(SOURCE_ID, 'a vote cell is missing or negative');
    }

    const isAggregateWriteIn = MN_AGGREGATE_WRITEIN.test(rawCandidate);
    const isWriteInParty = party.toUpperCase() === 'WI';
    const partyText = party === '' || party.toUpperCase() === 'NP' || isWriteInParty ? null : party;
    const contestParty = primary ? partyText : null;

    const isSchoolRow =
      fileKind === 'SDRace' ||
      (fileKind !== 'cntyRaces' && isMnSchoolOfficeId(officeId, officeName));
    const isLocalRow =
      !isSchoolRow && (fileKind === 'local' || isMnLocalOfficeId(officeId, officeName));
    const isCountyRow =
      fileKind === 'cntyRaces' ||
      (!isLocalRow && !isSchoolRow && isCountyOnlyRace(officeId, officeName));

    let explicitUnit: string | null = null;
    if (isLocalRow) {
      const fromMap = lookupUnitName(unitNames, countyId, rawDistrict);
      if (fromMap !== null) {
        explicitUnit = fromMap;
      } else {
        const fromTitle = extractMnLocalityFromTitle(officeName);
        explicitUnit =
          fromTitle !== null &&
          countyName !== null &&
          /\b(?:twp\.?|township)\b/iu.test(fromTitle) &&
          !fromTitle.toLowerCase().includes(countyName.toLowerCase())
            ? `${fromTitle}, ${countyName}`
            : fromTitle;
      }
    } else if (isSchoolRow) {
      explicitUnit = lookupUnitName(unitNames, countyId, rawDistrict);
    } else if (isCountyRow) {
      explicitUnit = countyName;
    }

    const scopeKey =
      explicitUnit !== null
        ? explicitUnit
        : isLocalRow && rawDistrict === null
          ? (countyName ?? '')
          : '';
    const key = `${officeId}\u0000${officeName}\u0000${rawDistrict ?? ''}\u0000${scopeKey}\u0000${contestParty ?? ''}`;
    let entry = contests.get(key);
    if (entry === undefined) {
      const electionLabel = SPECIAL_ELECTION_OFFICE.test(officeName)
        ? primary
          ? 'Special Primary'
          : 'Special Election'
        : defaultElectionLabel;
      entry = {
        contest: new ContestAccumulator(officeName, {
          districtText,
          partyText: contestParty,
          electionLabel,
          ...(unitCode !== null ? { unitCode } : {}),
        }),
        unit: explicitUnit,
        choices: new Set<string>(),
      };
      contests.set(key, entry);
    } else if (entry.unit === null && explicitUnit !== null) {
      entry.unit = explicitUnit;
    }

    const magnitude = extractMnMagnitude(officeName);
    const fullName =
      suffix !== '' && !rawCandidate.toLowerCase().endsWith(suffix.toLowerCase())
        ? `${rawCandidate} ${suffix}`
        : rawCandidate;

    if (fullName !== '') {
      entry.choices.add(fullName.toUpperCase());
    }
    entry.contest.add({
      choice: isAggregateWriteIn ? 'WRITE-IN' : fullName,
      namedWriteIn: !isAggregateWriteIn && isWriteInParty && fullName !== '' ? fullName : null,
      partyText,
      votes,
      place: countyName,
      magnitude,
    });
  }

  const tallies: ContestTally[] = [];
  for (const { contest, unit, choices } of contests.values()) {
    if (choices.size > 0 && [...choices].every((choice) => MN_QUESTION_CHOICES.has(choice))) {
      continue;
    }
    tallies.push(contest.tally(SOURCE_ID, unit ?? undefined));
  }
  return sortTallies(tallies);
}

/**
 * Parses one Minnesota 16-column semicolon-delimited static media file (`local.txt`,
 * `cntyRaces.txt`, `SDRace.txt`, or `allracesbycounty.txt`) with optional file-kind scoping and
 * city/town/school unit-code placement.
 */
export function parseMnMediaFile(
  text: string,
  options: MnMediaParseOptions = {},
): readonly ContestTally[] {
  const stripped = text.startsWith('\uFEFF') ? text.slice(1) : text;
  const trimmed = stripped.trimStart();
  if (trimmed === '' || trimmed.startsWith('<')) {
    throw new ResultsFormatError(SOURCE_ID, 'the media file is empty or HTML');
  }
  const lines = stripped.split(/\r?\n/u).filter((line) => line.trim() !== '');
  const first = lines[0];
  if (first === undefined || !isMnMediaRow(first.split(';'))) {
    throw new ResultsFormatError(SOURCE_ID, 'the file does not match Minnesota media row format');
  }
  return parseMnMediaLines(lines, options);
}

/**
 * Extracts YES/NO vote totals for township ballot questions from a Minnesota `local.txt` media
 * file, keyed by `(officeId, 5-digit MCD code)`.
 */
export function extractMnLocalQuestionVotes(text: string): readonly MnTownQuestionVote[] {
  const stripped = text.startsWith('\uFEFF') ? text.slice(1) : text;
  const trimmed = stripped.trimStart();
  if (trimmed === '' || trimmed.startsWith('<')) return [];
  const lines = stripped.split(/\r?\n/u).filter((line) => line.trim() !== '');
  const buckets = new Map<
    string,
    { officeId: string; mcdCode: string; yesVotes: number; noVotes: number }
  >();
  for (const line of lines) {
    const cells = line.split(';');
    if (cells.length !== MN_MEDIA_COLUMNS || cleanCell(cells[0]) !== 'MN') continue;
    const officeId = cleanCell(cells[3]);
    const officeName = cleanCell(cells[4]);
    const mcdCode = cleanCell(cells[5]);
    const choice = cleanCell(cells[7]).toUpperCase();
    if (
      !MN_QUESTION_CHOICES.has(choice) ||
      !MN_TOWNSHIP_QUESTION_NAME.test(officeName) ||
      !/^\d{5}$/u.test(mcdCode) ||
      !/^\d+$/u.test(officeId)
    ) {
      continue;
    }
    const votes = countCell(SOURCE_ID, cells[13]);
    if (votes === null || votes < 0) continue;
    const key = `${mcdCode}:${officeId}`;
    let entry = buckets.get(key);
    if (entry === undefined) {
      entry = { officeId, mcdCode, yesVotes: 0, noVotes: 0 };
      buckets.set(key, entry);
    }
    if (choice === 'YES') entry.yesVotes += votes;
    else entry.noVotes += votes;
  }
  return [...buckets.values()].map((entry) => ({
    ...entry,
    passed: entry.yesVotes > entry.noVotes,
  }));
}

/**
 * Computes the township officer roles voided on an election day by joining Minnesota's `local.txt`
 * YES/NO ballot-question tallies against `BallotQuestions.txt` texts (Minn. Stat. 367.34 / 367.36).
 */
export function findMnVoidedTownshipOffices(
  localText: string,
  ballotQuestionsText: string,
): ReadonlyMap<string, ReadonlySet<MnTownOfficerRole>> {
  const specs: {
    readonly officeId: string;
    readonly mcdCode: string;
    readonly spec: MnTownOptionSpec;
  }[] = [];
  for (const row of parseMnBallotQuestions(ballotQuestionsText)) {
    if (row.mcdCode === null || !/^\d{5}$/u.test(row.mcdCode)) continue;
    const spec = classifyMnTownOptionQuestion({
      questionName: row.questionName,
      title: row.questionTitle,
      body: row.questionBody,
    });
    if (spec !== null) {
      specs.push({ officeId: row.officeId, mcdCode: row.mcdCode, spec });
    }
  }
  return resolveMnVoidedTownshipOffices(specs, extractMnLocalQuestionVotes(localText));
}

function encodeMnOptionSpecMarkers(text: string): readonly ContestTally[] {
  const markers: ContestTally[] = [];
  for (const row of parseMnBallotQuestions(text)) {
    if (row.mcdCode === null || !/^\d{5}$/u.test(row.mcdCode)) continue;
    const spec = classifyMnTownOptionQuestion({
      questionName: row.questionName,
      title: row.questionTitle,
      body: row.questionBody,
    });
    if (spec === null) continue;
    markers.push({
      contestName: MN_OPTION_SPEC_MARKER,
      jurisdictionText: null,
      districtText: null,
      partyText: row.officeId,
      electionLabel: `${spec.kind}|${[...spec.roles].sort().join(',')}|${spec.contingentOnQ1 ? 'q1' : ''}`,
      magnitude: null,
      candidates: [],
      writeInTotal: 0,
      unitCode: row.mcdCode,
    });
  }
  return markers;
}

function encodeMnQuestionVoteMarkers(text: string): readonly ContestTally[] {
  return extractMnLocalQuestionVotes(text).map((vote) => ({
    contestName: MN_QUESTION_VOTE_MARKER,
    jurisdictionText: null,
    districtText: null,
    partyText: vote.officeId,
    electionLabel: vote.passed ? 'passed' : 'failed',
    magnitude: null,
    candidates: [],
    writeInTotal: 0,
    unitCode: vote.mcdCode,
  }));
}

function decodeMnOptionSpec(tally: ContestTally): {
  readonly officeId: string;
  readonly mcdCode: string;
  readonly spec: MnTownOptionSpec;
} | null {
  if (tally.contestName !== MN_OPTION_SPEC_MARKER) return null;
  const officeId = tally.partyText;
  const mcdCode = tally.unitCode ?? null;
  const encoded = tally.electionLabel;
  if (officeId === null || mcdCode === null || encoded === null) return null;
  const [kindRaw, rolesRaw, contRaw] = encoded.split('|');
  if (kindRaw !== 'option_b' && kindRaw !== 'option_d') return null;
  const roles = (rolesRaw ?? '')
    .split(',')
    .filter(
      (role): role is MnTownOfficerRole =>
        role === 'clerk' || role === 'treasurer' || role === 'clerk-treasurer',
    );
  if (roles.length === 0) return null;
  return {
    officeId,
    mcdCode,
    spec: { kind: kindRaw, roles, contingentOnQ1: contRaw === 'q1' },
  };
}

function decodeMnQuestionVote(tally: ContestTally): MnTownQuestionVote | null {
  if (tally.contestName !== MN_QUESTION_VOTE_MARKER) return null;
  const officeId = tally.partyText;
  const mcdCode = tally.unitCode ?? null;
  if (officeId === null || mcdCode === null) return null;
  const passed = tally.electionLabel === 'passed';
  return { officeId, mcdCode, yesVotes: passed ? 1 : 0, noVotes: passed ? 0 : 1, passed };
}

function isMnInternalQuestionMarker(tally: ContestTally): boolean {
  return (
    tally.contestName === MN_OPTION_SPEC_MARKER || tally.contestName === MN_QUESTION_VOTE_MARKER
  );
}

/**
 * Parses Minnesota's semicolon-delimited `PctStats.txt` precinct statistics file into structured
 * per-precinct registration and ballot turnout rows.
 */
export function parseMnPrecinctStats(text: string): readonly MnPrecinctTurnout[] {
  const stripped = text.startsWith('\uFEFF') ? text.slice(1) : text;
  const trimmed = stripped.trimStart();
  if (trimmed === '' || trimmed.startsWith('<')) {
    throw new ResultsFormatError(SOURCE_ID, 'the precinct stats file is empty or HTML');
  }
  const lines = stripped.split(/\r?\n/u).filter((line) => line.trim() !== '');
  const rows: MnPrecinctTurnout[] = [];
  for (const line of lines) {
    const rawCells = line.split(';');
    const cells =
      rawCells.length === MN_PCT_STATS_COLUMNS + 1 && cleanCell(rawCells.at(-1)) === ''
        ? rawCells.slice(0, -1)
        : rawCells;
    if (cells.length !== MN_PCT_STATS_COLUMNS) {
      throw new ResultsFormatError(
        SOURCE_ID,
        'a precinct stats row does not have the expected 12 semicolon columns',
      );
    }
    const state = cleanCell(cells[0]);
    if (state !== 'MN') {
      throw new ResultsFormatError(SOURCE_ID, 'a precinct stats row does not belong to MN');
    }
    const countyCode = cleanCell(cells[1]).padStart(2, '0');
    const countyName = mnCountyName(countyCode);
    if (countyName === null) {
      throw new ResultsFormatError(SOURCE_ID, 'a precinct stats row has an invalid county code');
    }
    const precinctCode = cleanCell(cells[2]);
    const precinctName = cleanCell(cells[3]);
    if (precinctCode === '' || precinctName === '') {
      throw new ResultsFormatError(SOURCE_ID, 'a precinct stats row is missing precinct identity');
    }
    const readNonNeg = (cellValue: string | undefined): number => {
      const value = countCell(SOURCE_ID, cellValue);
      if (value === null || value < 0) {
        throw new ResultsFormatError(
          SOURCE_ID,
          'a precinct stats count cell is missing or negative',
        );
      }
      return value;
    };
    // Column 5 (index 4) is the precinct reporting count/indicator (1); voter and ballot counts follow in columns 6..12.
    readNonNeg(cells[4]);
    const registered7am = readNonNeg(cells[5]);
    const electionDayRegistrations = readNonNeg(cells[6]);
    const pollingPlaceSignatures = readNonNeg(cells[7]);
    const acceptedAbsentee = readNonNeg(cells[8]);
    const federalOnlyAbsentee = readNonNeg(cells[9]);
    const presidentialOnlyAbsentee = readNonNeg(cells[10]);
    const totalBallotsCast = readNonNeg(cells[11]);
    const totalRegistered = registered7am + electionDayRegistrations;
    const turnoutPercent =
      totalRegistered > 0 ? Math.round((totalBallotsCast / totalRegistered) * 10_000) / 100 : null;
    rows.push({
      countyCode,
      countyName,
      precinctCode,
      precinctName,
      registered7am,
      electionDayRegistrations,
      totalRegistered,
      pollingPlaceSignatures,
      acceptedAbsentee,
      federalOnlyAbsentee,
      presidentialOnlyAbsentee,
      totalBallotsCast,
      turnoutPercent,
    });
  }
  return rows;
}

/** Summarizes parsed `PctStats.txt` rows by official county name and statewide. */
export function summarizeMnTurnout(rows: readonly MnPrecinctTurnout[]): {
  readonly byCounty: ReadonlyMap<string, MnTurnoutSummary>;
  readonly statewide: MnTurnoutSummary;
} {
  type MutableSummary = {
    precincts: number;
    registered7am: number;
    electionDayRegistrations: number;
    totalRegistered: number;
    pollingPlaceSignatures: number;
    acceptedAbsentee: number;
    totalBallotsCast: number;
  };
  const empty = (): MutableSummary => ({
    precincts: 0,
    registered7am: 0,
    electionDayRegistrations: 0,
    totalRegistered: 0,
    pollingPlaceSignatures: 0,
    acceptedAbsentee: 0,
    totalBallotsCast: 0,
  });
  const add = (target: MutableSummary, row: MnPrecinctTurnout): void => {
    target.precincts += 1;
    target.registered7am += row.registered7am;
    target.electionDayRegistrations += row.electionDayRegistrations;
    target.totalRegistered += row.totalRegistered;
    target.pollingPlaceSignatures += row.pollingPlaceSignatures;
    target.acceptedAbsentee += row.acceptedAbsentee;
    target.totalBallotsCast += row.totalBallotsCast;
  };
  const finalize = (target: MutableSummary): MnTurnoutSummary => ({
    ...target,
    turnoutPercent:
      target.totalRegistered > 0
        ? Math.round((target.totalBallotsCast / target.totalRegistered) * 10_000) / 100
        : null,
  });

  const countyBuckets = new Map<string, MutableSummary>();
  const statewideAcc = empty();
  for (const row of rows) {
    let bucket = countyBuckets.get(row.countyName);
    if (bucket === undefined) {
      bucket = empty();
      countyBuckets.set(row.countyName, bucket);
    }
    add(bucket, row);
    add(statewideAcc, row);
  }
  const byCounty = new Map<string, MnTurnoutSummary>();
  for (const [county, bucket] of [...countyBuckets.entries()].sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  )) {
    byCounty.set(county, finalize(bucket));
  }
  return { byCounty, statewide: finalize(statewideAcc) };
}

/**
 * Resolves winners and contested/unopposed classification for a Minnesota contest tally while
 * respecting unnamed write-in leaders, ties at the last seat, and Minnesota's nonpartisan primary
 * advancement rule (twice the seat count advance under Minn. Stat. §§ 205.065 subd. 5, 205A.03
 * subd. 4, 204D.10 subd. 3).
 */
export function classifyMnContest(
  tally: ContestTally,
  magnitudeOverride?: number | null,
  options?: { readonly isPrimary?: boolean },
): MnContestClassification {
  const seats = magnitudeOverride ?? tally.magnitude ?? 1;
  if (!Number.isInteger(seats) || seats < 1) {
    return {
      winners: [],
      openWriteInSeats: 0,
      tieAtCutoff: false,
      writeInLead: false,
      advancementLimit: 0,
      contested: null,
      unopposed: false,
    };
  }
  const isPrimary =
    options?.isPrimary ??
    (tally.electionLabel !== null && /\bprimary\b/iu.test(tally.electionLabel));
  const advancementLimit = effectiveContestSeatLimit({
    state: 'MN',
    kind: isPrimary ? 'primary' : 'general',
    party: tally.partyText,
    magnitude: seats,
  });

  type RankedEntry =
    | {
        readonly kind: 'candidate';
        readonly votes: number;
        readonly candidate: ContestTally['candidates'][number];
      }
    | { readonly kind: 'aggregate_writein'; readonly votes: number };

  const ranked: RankedEntry[] = tally.candidates
    .filter((candidate) => candidate.votes > 0)
    .map((candidate) => ({ kind: 'candidate', votes: candidate.votes, candidate }));
  if (tally.writeInTotal > 0) {
    ranked.push({ kind: 'aggregate_writein', votes: tally.writeInTotal });
  }
  ranked.sort((a, b) => {
    if (b.votes !== a.votes) return b.votes - a.votes;
    if (a.kind === 'aggregate_writein' && b.kind !== 'aggregate_writein') return -1;
    if (b.kind === 'aggregate_writein' && a.kind !== 'aggregate_writein') return 1;
    if (a.kind === 'candidate' && b.kind === 'candidate') {
      return a.candidate.name < b.candidate.name ? -1 : a.candidate.name > b.candidate.name ? 1 : 0;
    }
    return 0;
  });

  const cutoffEntry = ranked[advancementLimit - 1];
  const nextEntry = ranked[advancementLimit];
  const tieAtCutoff =
    cutoffEntry !== undefined && nextEntry !== undefined && cutoffEntry.votes === nextEntry.votes;
  const eligible = tieAtCutoff
    ? ranked.filter((entry) => entry.votes > cutoffEntry.votes)
    : ranked.slice(0, advancementLimit);

  const winners: ContestTally['candidates'][number][] = [];
  let openWriteInSeats = 0;
  for (const entry of eligible) {
    if (entry.kind === 'aggregate_writein') {
      openWriteInSeats += 1;
    } else {
      winners.push(entry.candidate);
    }
  }
  const top = ranked[0];
  const writeInLead = top?.kind === 'aggregate_writein';
  const namedBallotCandidateCount = tally.candidates.filter((c) => !c.writeIn).length;
  const namedWriteInVotes = tally.candidates
    .filter((c) => c.writeIn)
    .reduce((sum, c) => sum + c.votes, 0);
  const totalVotes = tally.candidates.reduce((sum, c) => sum + c.votes, 0) + tally.writeInTotal;
  const writeInWonOrHeldSeat =
    openWriteInSeats > 0 || winners.some((candidate) => candidate.writeIn);
  const contested = computeBallotContested({
    namedBallotCandidateCount,
    seatLimit: advancementLimit,
    totalVotes,
    totalWriteInVotes: namedWriteInVotes + tally.writeInTotal,
    writeInWonOrHeldSeat,
    hasCutoffTie: tieAtCutoff,
  });

  return {
    winners,
    openWriteInSeats,
    tieAtCutoff,
    writeInLead,
    advancementLimit,
    contested,
    unopposed: contested === false,
  };
}

/**
 * Resolves winners for a Minnesota contest tally while respecting unnamed write-in leaders,
 * ties at the last seat, and Minnesota's nonpartisan primary advancement rule.
 */
export function mnContestWinners(
  tally: ContestTally,
  magnitudeOverride?: number | null,
  options?: { readonly isPrimary?: boolean },
): MnContestWinners {
  const { winners, openWriteInSeats, tieAtCutoff, writeInLead } = classifyMnContest(
    tally,
    magnitudeOverride,
    options,
  );
  return { winners, openWriteInSeats, tieAtCutoff, writeInLead };
}

/**
 * Parses files of a Minnesota election date folder (`allracesbycounty.txt` OR `cntyRaces.txt` —
 * never both — alongside `local.txt`, `SDRace.txt`, `PctStats.txt`, and `BallotQuestions.txt`),
 * returning deduplicated contest tallies (with township clerk/treasurer elections voided by
 * same-day Option B/D votes removed) and turnout summaries.
 */
export function parseMnElectionFolder(input: {
  readonly date?: string;
  readonly allRacesByCounty?: string;
  readonly local?: string;
  readonly cntyRaces?: string;
  readonly sdRace?: string;
  readonly pctStats?: string;
  readonly ballotQuestions?: string;
  readonly unitNames?: ReadonlyMap<string, string>;
}): {
  readonly tallies: readonly ContestTally[];
  readonly precinctStats: readonly MnPrecinctTurnout[];
  readonly countyTurnout: ReadonlyMap<string, MnTurnoutSummary>;
  readonly statewideTurnout: MnTurnoutSummary;
} {
  if (input.allRacesByCounty !== undefined && input.cntyRaces !== undefined) {
    throw new ResultsFormatError(
      SOURCE_ID,
      'never read both allracesbycounty.txt and cntyRaces.txt for the same election date',
    );
  }
  const voidedByUnitCode =
    input.local !== undefined && input.ballotQuestions !== undefined
      ? findMnVoidedTownshipOffices(input.local, input.ballotQuestions)
      : input.date !== undefined
        ? verifiedVoidMnTownshipRolesByDate(input.date)
        : new Map<string, ReadonlySet<MnTownOfficerRole>>();
  const byKey = new Map<string, ContestTally>();
  const ingest = (fileKind: MnResultsFileKind, content: string | undefined): void => {
    if (content === undefined) return;
    const parsed = parseMnMediaFile(content, {
      ...(input.date === undefined ? {} : { date: input.date }),
      fileKind,
      ...(input.unitNames === undefined ? {} : { unitNames: input.unitNames }),
    });
    const tallies =
      fileKind === 'local' ? filterVoidMnTownshipTallies(parsed, voidedByUnitCode) : parsed;
    for (const tally of tallies) {
      const key = `${tally.contestName}\u0000${tally.jurisdictionText ?? ''}\u0000${tally.districtText ?? ''}\u0000${tally.unitCode ?? ''}\u0000${tally.partyText ?? ''}`;
      if (!byKey.has(key)) {
        byKey.set(key, tally);
      }
    }
  };
  ingest('allracesbycounty', input.allRacesByCounty);
  ingest('local', input.local);
  ingest('cntyRaces', input.cntyRaces);
  ingest('SDRace', input.sdRace);

  const precinctStats = input.pctStats === undefined ? [] : parseMnPrecinctStats(input.pctStats);
  const { byCounty, statewide } = summarizeMnTurnout(precinctStats);
  return {
    tallies: sortTallies([...byKey.values()]),
    precinctStats,
    countyTurnout: byCounty,
    statewideTurnout: statewide,
  };
}

function records(text: string, delimiter: string): string[][] {
  try {
    const rows: string[][] = parseCsv(text, {
      delimiter,
      relax_column_count: false,
      skip_empty_lines: true,
      record_delimiter: ['\r\n', '\n'],
    });
    return rows;
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the data file is not a delimited file of its layout');
  }
}

function firstLine(text: string): string {
  const end = text.search(/\r?\n/u);
  return end === -1 ? text : text.slice(0, end);
}

function tryLayoutOf(text: string, layouts: readonly MnResultsLayout[]): MnResultsLayout | null {
  const line = firstLine(text);
  for (const layout of layouts) {
    let header: readonly string[] | undefined;
    try {
      header = records(line, layout.delimiter)[0];
    } catch {
      continue;
    }
    if (
      header !== undefined &&
      header.length === layout.header.length &&
      header.every((cell, i) => cell === layout.header[i])
    ) {
      return layout;
    }
  }
  return null;
}

/** The index of a layout's column; a layout naming a column its header lacks is a programming error. */
function columnOf(layout: MnResultsLayout, name: string | null): number {
  if (name === null) return -1;
  const index = layout.header.indexOf(name);
  if (index === -1) throw new Error(`the layout names the column ${name} its header lacks`);
  return index;
}

/**
 * The tallies of one data file's text: every row summed by contest, district and unit, the unit (or
 * the one county the rows name) as the contest's place.
 */
export function parseMnText(
  text: string,
  layouts: readonly MnResultsLayout[] = MN_RESULTS_LAYOUTS,
  date?: string,
): readonly ContestTally[] {
  const layout = tryLayoutOf(text, layouts);
  if (layout === null) {
    const stripped = text.startsWith('\uFEFF') ? text.slice(1) : text;
    const lines = stripped.split(/\r?\n/u).filter((line) => line.trim() !== '');
    const first = lines[0];
    if (first !== undefined && isMnMediaRow(first.split(';'))) {
      return parseMnMediaLines(lines, date === undefined ? {} : { date });
    }
    throw new ResultsFormatError(SOURCE_ID, 'the data file has a header no known layout has');
  }
  const cols = {
    contest: columnOf(layout, layout.contest),
    county: columnOf(layout, layout.county),
    unit: columnOf(layout, layout.unit),
    district: columnOf(layout, layout.district),
    candidate: columnOf(layout, layout.candidate),
    party: columnOf(layout, layout.party),
    votes: columnOf(layout, layout.votes),
    numberToElect: columnOf(layout, layout.numberToElect),
    writeIn: columnOf(layout, layout.namedWriteIn?.column ?? null),
  };
  const contests = new Map<string, { contest: ContestAccumulator; unit: string | null }>();
  for (const record of records(text, layout.delimiter).slice(1)) {
    const cell = (index: number): string | null =>
      index === -1 ? null : cleanCell(record[index]) || null;
    const contestName = cell(cols.contest);
    if (contestName === null) {
      throw new ResultsFormatError(SOURCE_ID, 'a row names no contest');
    }
    const district = cell(cols.district);
    const unit = cell(cols.unit);
    const key = `${contestName}\u0000${district ?? ''}\u0000${unit ?? ''}`;
    let entry = contests.get(key);
    if (entry === undefined) {
      entry = {
        contest: new ContestAccumulator(contestName, {
          districtText: district,
          partyText: null,
          electionLabel: null,
        }),
        unit,
      };
      contests.set(key, entry);
    }
    const choice = record[cols.candidate] ?? '';
    const named = layout.namedWriteIn !== null && cell(cols.writeIn) === layout.namedWriteIn.value;
    entry.contest.add({
      choice,
      namedWriteIn: named ? cleanCell(choice) : null,
      partyText: cell(cols.party),
      votes: countCell(SOURCE_ID, record[cols.votes]) ?? 0,
      place: cell(cols.county),
      magnitude:
        cols.numberToElect === -1 ? null : countCell(SOURCE_ID, record[cols.numberToElect]),
    });
  }
  return sortTallies(
    [...contests.values()].map(({ contest, unit }) => contest.tally(SOURCE_ID, unit ?? undefined)),
  );
}

const MN_RESULTS_FIRST_YEAR = 2022;
const MN_UNIFORM_DATES_START_YEAR = 2025;
const MN_LISTED_DATES_END_YEAR = 2027;

/**
 * Verified non-uniform Minnesota special election dates published by the Secretary of State under
 * `electionresultsfiles.sos.mn.gov/<YYYYMMDD>/allracesbycounty.txt` (state legislative special
 * primaries and special generals held outside the five Minn. Stat. 205.10, subd. 3a uniform dates).
 */
export const MN_SPECIAL_ELECTION_DATES: readonly string[] = Object.freeze([
  '2025-04-15',
  '2025-04-29',
  '2025-08-26',
  '2025-09-16',
  '2026-01-27',
]);

const MN_SPECIAL_ELECTION_DATE_SET: ReadonlySet<string> = new Set(MN_SPECIAL_ELECTION_DATES);

function isoDateUtc(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** The `n`th occurrence of `weekday` (0 = Sunday .. 6 = Saturday) in 1-based `month` of `year`. */
function nthWeekdayIso(year: number, month: number, weekday: number, n: number): string {
  const firstDow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const offset = (weekday - firstDow + 7) % 7;
  return isoDateUtc(year, month, 1 + offset + (n - 1) * 7);
}

/** First Tuesday after the first Monday in November (general election day). */
function novemberElectionIso(year: number): string {
  const firstDow = new Date(Date.UTC(year, 10, 1)).getUTCDay();
  const firstMonday = 1 + ((1 - firstDow + 7) % 7);
  return isoDateUtc(year, 11, firstMonday + 1);
}

/**
 * Official Minnesota uniform election dates for one year (Minn. Stat. 205.10, subd. 3a):
 * - 2022–2024: the regular August primary and November general folders published by MN SOS.
 * - 2025+: all five statutory uniform election dates (second Tuesday in February, April, May,
 *   and August, plus the first Tuesday after the first Monday in November). Spring dates with no
 *   special election return HTTP 404, which `fetchDate` treats as unpublished.
 */
export function mnUniformElectionDatesForYear(year: number): readonly string[] {
  if (!Number.isInteger(year) || year < MN_RESULTS_FIRST_YEAR) {
    return [];
  }
  const august = nthWeekdayIso(year, 8, 2, 2);
  const november = novemberElectionIso(year);
  if (year < MN_UNIFORM_DATES_START_YEAR) {
    return [august, november];
  }
  return [
    nthWeekdayIso(year, 2, 2, 2),
    nthWeekdayIso(year, 4, 2, 2),
    nthWeekdayIso(year, 5, 2, 2),
    august,
    november,
  ];
}

/**
 * Computes every Minnesota results date from 2022 through `today` using the Minn. Stat. 205.10,
 * subd. 3a calendar rule plus verified non-uniform special election dates so 2025–2026 special
 * elections and 2027+ uniform dates are all read without manual list churn.
 */
export function mnElectionDatesUpTo(today: string): readonly string[] {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(today)) {
    return [];
  }
  const endYear = Number(today.slice(0, 4));
  const dates = new Set<string>();
  for (let year = MN_RESULTS_FIRST_YEAR; year <= endYear; year += 1) {
    for (const date of mnUniformElectionDatesForYear(year)) {
      if (date <= today) dates.add(date);
    }
  }
  for (const date of MN_SPECIAL_ELECTION_DATES) {
    if (date <= today) dates.add(date);
  }
  return [...dates].sort();
}

/** Official Minnesota election dates (2022–2027), computed from Minn. Stat. 205.10, subd. 3a plus verified 2025–2026 special elections. */
export const MN_ELECTION_DATES: readonly string[] = Object.freeze(
  mnElectionDatesUpTo(`${String(MN_LISTED_DATES_END_YEAR)}-12-31`),
);

/**
 * Static media files to download for one Minnesota election date.
 * Regular even-year August and November folders and non-uniform special election dates publish
 * `allracesbycounty.txt` (which includes county races); odd-year uniform elections and spring
 * county/local special election dates publish `cntyRaces.txt` (with `fetchDate` also falling back
 * to `allracesbycounty.txt` when `cntyRaces.txt` is unpublished). `BallotQuestions.txt` is always
 * fetched so passed township Option B and Option D questions nullify same-day clerk/treasurer
 * contests (Minn. Stat. 367.34 / 367.36).
 */
export function mnExportFilesForDate(date: string): readonly string[] {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(date)) {
    throw new ResultsFormatError(SOURCE_ID, 'election date must be YYYY-MM-DD');
  }
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  if (MN_SPECIAL_ELECTION_DATE_SET.has(date)) {
    return [
      'allracesbycounty.txt',
      'local.txt',
      'cntyRaces.txt',
      'SDRace.txt',
      'BallotQuestions.txt',
    ];
  }
  return year % 2 === 0 && (month === 8 || month === 11)
    ? ['allracesbycounty.txt', 'local.txt', 'SDRace.txt', 'BallotQuestions.txt']
    : ['local.txt', 'cntyRaces.txt', 'SDRace.txt', 'BallotQuestions.txt'];
}

function fileKindFromStored(stored: StoredExport): MnResultsFileKind | undefined {
  const candidates = [
    (stored.objectKey.split('/').at(-1) ?? '').toLowerCase(),
    (stored.url.split('/').at(-1) ?? '').toLowerCase(),
  ];
  for (const name of candidates) {
    if (name.endsWith('local.txt') || name.endsWith('localprct.txt')) return 'local';
    if (name.endsWith('cntyraces.txt')) return 'cntyRaces';
    if (name.endsWith('sdrace.txt')) return 'SDRace';
    if (name.endsWith('allracesbycounty.txt')) return 'allracesbycounty';
    if (name.endsWith('ballotquestions.txt')) return 'BallotQuestions';
  }
  return undefined;
}

function isLocalPrecinctExport(stored: StoredExport): boolean {
  const keyName = (stored.objectKey.split('/').at(-1) ?? '').toLowerCase();
  const urlName = (stored.url.split('/').at(-1) ?? '').toLowerCase();
  return keyName.endsWith('localprct.txt') || urlName.endsWith('localprct.txt');
}

function mnTallyIdentity(tally: ContestTally): string {
  return `${tally.contestName}\u0000${tally.districtText ?? ''}\u0000${tally.unitCode ?? ''}\u0000${tally.partyText ?? ''}`;
}

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'MN',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: null,
  severalPerDate: true,
  backfillListedDates: true,
  parserVersion: 7,

  listDates(ctx: RunContext): Promise<readonly string[] | null> {
    return Promise.resolve(mnElectionDatesUpTo(ctx.today));
  },

  expectedExportUrls(date: string): readonly string[] {
    if (!/^\d{4}-\d{2}-\d{2}$/u.test(date)) return [];
    const folder = date.replaceAll('-', '');
    return mnExportFilesForDate(date).map((file) => `${MN_FILES_BASE_URL}/${folder}/${file}`);
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    if (!/^\d{4}-\d{2}-\d{2}$/u.test(date)) return null;
    const folder = date.replaceAll('-', '');
    let first: StoredExport | null = null;
    const files = mnExportFilesForDate(date);
    let gotCountyOrAllRaces = false;
    for (const fileName of files) {
      const url = `${MN_FILES_BASE_URL}/${folder}/${fileName}`;
      const stored = await downloadExport(ctx, SOURCE, {
        date,
        url,
        fileName,
        previous: previous?.url === url ? previous : null,
        notPublished: [403, 404],
      });
      if (
        stored !== null &&
        (fileName === 'allracesbycounty.txt' || fileName === 'cntyRaces.txt')
      ) {
        gotCountyOrAllRaces = true;
      }
      first ??= stored;
    }
    // Some odd-year uniform dates (such as August special primaries) publish county and legislative
    // special races in `allracesbycounty.txt` while `cntyRaces.txt` returns 404.
    if (!gotCountyOrAllRaces && !files.includes('allracesbycounty.txt')) {
      const url = `${MN_FILES_BASE_URL}/${folder}/allracesbycounty.txt`;
      const stored = await downloadExport(ctx, SOURCE, {
        date,
        url,
        fileName: 'allracesbycounty.txt',
        previous: previous?.url === url ? previous : null,
        notPublished: [403, 404],
      });
      first ??= stored;
    }
    return first;
  },

  parseStored(stored: StoredExport, raw: Uint8Array): Promise<readonly ContestTally[]> {
    const fileKind = fileKindFromStored(stored);
    return Promise.resolve().then(() => {
      const text = decodeText(raw);
      if (fileKind === 'BallotQuestions') {
        return encodeMnOptionSpecMarkers(text);
      }
      const stripped = text.startsWith('\uFEFF') ? text.slice(1) : text;
      const firstLine = stripped.split(/\r?\n/u).find((line) => line.trim() !== '');
      if (fileKind === 'local') {
        const tallies = parseMnMediaFile(text, { date: stored.date, fileKind: 'local' });
        const markers = encodeMnQuestionVoteMarkers(text);
        return markers.length === 0 ? tallies : [...tallies, ...markers];
      }
      if (fileKind !== undefined && firstLine !== undefined && isMnMediaRow(firstLine.split(';'))) {
        return parseMnMediaFile(text, { date: stored.date, fileKind });
      }
      return fileKind === undefined
        ? parseMnText(text, MN_RESULTS_LAYOUTS, stored.date)
        : parseMnMediaFile(text, { date: stored.date, fileKind });
    });
  },

  aggregateDateExports(exports) {
    const specs: {
      readonly officeId: string;
      readonly mcdCode: string;
      readonly spec: MnTownOptionSpec;
    }[] = [];
    const votes: MnTownQuestionVote[] = [];
    let hasBallotQuestionsFile = false;
    let electionDate: string | null = null;

    for (const item of exports) {
      electionDate ??= item.stored.date;
      if (fileKindFromStored(item.stored) === 'BallotQuestions') {
        hasBallotQuestionsFile = true;
      }
      for (const tally of item.tallies) {
        const spec = decodeMnOptionSpec(tally);
        if (spec !== null) {
          specs.push(spec);
          continue;
        }
        const vote = decodeMnQuestionVote(tally);
        if (vote !== null) {
          votes.push(vote);
        }
      }
    }

    const voidedByUnitCode = hasBallotQuestionsFile
      ? resolveMnVoidedTownshipOffices(specs, votes)
      : electionDate !== null
        ? verifiedVoidMnTownshipRolesByDate(electionDate)
        : new Map<string, ReadonlySet<MnTownOfficerRole>>();

    // When a date folder holds both `localprct.txt` and summary files (`local.txt` or `SDRace.txt`),
    // deduplicate overlapping contests out of `localprct.txt` so no contest is emitted twice.
    // Likewise, when both `allracesbycounty.txt` and `cntyRaces.txt` are stored for the same date,
    // deduplicate overlapping county contests out of `cntyRaces.txt`.
    const coveredBySummary = new Set<string>();
    const coveredByAllRaces = new Set<string>();
    for (const item of exports) {
      const kind = fileKindFromStored(item.stored);
      if (kind === 'allracesbycounty') {
        for (const tally of item.tallies) {
          if (!isMnInternalQuestionMarker(tally)) {
            coveredByAllRaces.add(mnTallyIdentity(tally));
          }
        }
      }
      if (isLocalPrecinctExport(item.stored)) continue;
      for (const tally of item.tallies) {
        if (!isMnInternalQuestionMarker(tally)) {
          coveredBySummary.add(mnTallyIdentity(tally));
        }
      }
    }

    return exports.map((item) => {
      const dropLocalOverlap = isLocalPrecinctExport(item.stored) && coveredBySummary.size > 0;
      const dropCountyOverlap =
        fileKindFromStored(item.stored) === 'cntyRaces' && coveredByAllRaces.size > 0;
      const cleaned = item.tallies.filter(
        (tally) =>
          !isMnInternalQuestionMarker(tally) &&
          (!dropLocalOverlap || !coveredBySummary.has(mnTallyIdentity(tally))) &&
          (!dropCountyOverlap || !coveredByAllRaces.has(mnTallyIdentity(tally))),
      );
      return {
        ...item,
        tallies: filterVoidMnTownshipTallies(cleaned, voidedByUnitCode),
      };
    });
  },

  parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    return Promise.resolve().then(() => parseMnText(decodeText(raw), MN_RESULTS_LAYOUTS, date));
  },
};
