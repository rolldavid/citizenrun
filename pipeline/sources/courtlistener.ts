// State judges from CourtListener's quarterly bulk files of its judges database (Free Law Project,
// marked public domain), read without a key (D-981), and the placing of a judge on a court office
// by court and seat. Parsing, selection and placing are pure; only `loadCourtListener` makes
// requests, through the fetcher.
import { spawn } from 'node:child_process';
import {
  BOfficeholderSchema,
  BPersonAliasSchema,
  BPersonSchema,
  nameKey,
  parseName,
  personSlug,
} from '@citizenrun/shared';
import type { BOfficeholder, BPerson, BPersonAlias, FieldMetaRow } from '@citizenrun/shared';
import { parse as parseCsv } from 'csv-parse/sync';
import type { RunContext } from '../lib/runner.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import { DatasetUnavailableError, openDatasetFile, requireDatasetFile } from './dataset.ts';

export { DatasetUnavailableError };

export const SOURCE_IDS = ['courtlistener'] as const;

/** The dataset id the bulk files are stored under, `datasets/courtlistener-judges/<date>/`. */
export const COURTLISTENER_DATASET = 'courtlistener-judges';
/** The public bucket that serves CourtListener's bulk files; its listing needs no key. */
export const COURTLISTENER_BULK_ORIGIN =
  'https://com-courtlistener-storage.s3-us-west-2.amazonaws.com';
/** The three tables read: courts, the people of the judges database and their positions. */
export const COURTLISTENER_TABLES = ['courts', 'people-db-people', 'people-db-positions'] as const;
export type CourtListenerTable = (typeof COURTLISTENER_TABLES)[number];

/** The office types a state judge holds. */
export type JudgeOfficeType = 'state-appellate-judge' | 'trial-judge';
/** How a judge came to the seat, as the source states it. */
export type SeatedBy = 'election' | 'retention' | 'appointment';

/** One judge of one state court, from either source; it never carries a contact detail (D-084). */
export type JudgeRecord = {
  readonly source: 'courtlistener' | 'aoc';
  /** The CourtListener court id, or the directory key. */
  readonly courtRef: string;
  /** The CourtListener person id, or the member page's path. */
  readonly personRef: string;
  readonly state: string;
  /** The court's name as the source writes it. */
  readonly court: string;
  readonly officeTypeId: JudgeOfficeType;
  /** The name as the source writes it, and its parts. */
  readonly name: string;
  readonly first: string | null;
  readonly middle: string | null;
  readonly last: string | null;
  readonly suffix: string | null;
  /** The judge's title as written (`Associate Justice`, `Presiding Judge`); null when none is given. */
  readonly role: string | null;
  /** The seat, division or position label the source gives; null when none. */
  readonly seatLabel: string | null;
  /** The day the judge took the seat, when the source states it to the day. */
  readonly since: string | null;
  /** The year the judge took the seat, when the source states only the year or month. */
  readonly sinceYear: number | null;
  /** The day the current term ends, when the source states it to the day. */
  readonly termEnd: string | null;
  readonly seatedBy: SeatedBy | null;
  /** The judge's own page on the court's site; null for CourtListener. */
  readonly memberUrl: string | null;
  readonly sourceUrl: string;
  readonly quote: string;
};

// --- the bulk files ---

/** A table's header lacks a column the reader needs; the file is not read. */
export class CourtListenerFormatError extends Error {
  override readonly name = 'CourtListenerFormatError';
  readonly table: CourtListenerTable;
  readonly missing: readonly string[];

  constructor(table: CourtListenerTable, missing: readonly string[]) {
    super(`${table}: missing columns ${missing.join(', ')}`);
    this.table = table;
    this.missing = missing;
  }
}

/** The listing request of one table's files: a bucket listing by key prefix. */
export function bulkListingUrl(table: CourtListenerTable): string {
  return `${COURTLISTENER_BULK_ORIGIN}/?list-type=2&prefix=bulk-data/${table}-`;
}

/** One table's file of one quarterly edition. */
export function bulkFileUrl(table: CourtListenerTable, date: string): string {
  return `${COURTLISTENER_BULK_ORIGIN}/bulk-data/${table}-${date}.csv.bz2`;
}

const LISTED_KEY = /<Key>([^<]+)<\/Key>/g;

/** The editions (`YYYY-MM-DD`) a listing names for `table`, oldest first. */
export function listedDates(xml: string, table: CourtListenerTable): readonly string[] {
  const own = new RegExp(`^bulk-data/${table}-(\\d{4}-\\d{2}-\\d{2})\\.csv\\.bz2$`);
  const dates = new Set<string>();
  for (const found of xml.matchAll(LISTED_KEY)) {
    const date = own.exec(found[1] ?? '')?.[1];
    if (date !== undefined) {
      dates.add(date);
    }
  }
  return [...dates].sort();
}

/** The newest edition every table has, or null when they share none. */
export function latestCommonDate(
  listed: Readonly<Record<CourtListenerTable, readonly string[]>>,
): string | null {
  const [first, ...rest] = COURTLISTENER_TABLES.map((table) => new Set(listed[table]));
  if (first === undefined) {
    return null;
  }
  const common = [...first].filter((date) => rest.every((dates) => dates.has(date))).sort();
  return common.at(-1) ?? null;
}

/** Decompresses a bzip2 body; the default runs the system `bzip2`, which has no Node binding. */
export type Bunzip2 = (packed: Uint8Array) => Promise<Buffer>;

/** Unpacked bodies larger than this stop the read (the positions table unpacks to about 10 MB). */
export const BUNZIP2_MAX_BYTES = 200 * 1024 * 1024;
const BUNZIP2_TIMEOUT_MS = 120_000;

/** `bzip2 -dc` with the body on standard input, no shell, a byte limit and a time limit. */
export const systemBunzip2: Bunzip2 = (packed) =>
  new Promise((resolvePromise, reject) => {
    const child = spawn('bzip2', ['-dc'], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    const chunks: Buffer[] = [];
    let size = 0;
    let failed = false;
    const fail = (error: Error): void => {
      if (!failed) {
        failed = true;
        child.kill('SIGKILL');
        reject(error);
      }
    };
    const timer = setTimeout(() => {
      fail(new Error('bzip2 timed out'));
    }, BUNZIP2_TIMEOUT_MS);
    child.on('error', (error) => {
      clearTimeout(timer);
      fail(error);
    });
    child.stdout.on('data', (chunk: Buffer) => {
      size += chunk.byteLength;
      if (size > BUNZIP2_MAX_BYTES) {
        fail(new Error('bzip2 output too large'));
        return;
      }
      chunks.push(chunk);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (failed) {
        return;
      }
      if (code !== 0) {
        fail(new Error(`bzip2 exited with ${String(code)}`));
        return;
      }
      resolvePromise(Buffer.concat(chunks));
    });
    child.stdin.on('error', (error) => {
      fail(error);
    });
    child.stdin.end(Buffer.from(packed));
  });

// --- the tables ---

/** A state court: `S` supreme, `SA` appellate, `ST` trial, `SS` special (CourtListener's codes). */
export type ClCourt = {
  readonly id: string;
  readonly name: string;
  readonly jurisdiction: 'S' | 'SA' | 'ST' | 'SS';
  /** The state its name names; null when it names none. */
  readonly state: string | null;
};

/** A person of the judges database; only the name, the alias link and whether a death is recorded. */
export type ClPerson = {
  readonly id: string;
  readonly first: string | null;
  readonly middle: string | null;
  readonly last: string | null;
  readonly suffix: string | null;
  readonly aliasOf: string | null;
  readonly deceased: boolean;
};

export type ClPosition = {
  readonly id: string;
  readonly personId: string;
  readonly courtId: string;
  readonly positionType: string | null;
  readonly jobTitle?: string | null;
  readonly howSelected: string | null;
  readonly start: string | null;
  readonly startGranularity: string | null;
  readonly termination: string | null;
  readonly terminationGranularity: string | null;
  readonly terminationReason: string | null;
  readonly retirement: string | null;
  readonly elected: string | null;
};

export type CourtListenerTables = {
  readonly courts: ReadonlyMap<string, ClCourt>;
  readonly people: ReadonlyMap<string, ClPerson>;
  readonly positions: readonly ClPosition[];
};

/**
 * The columns each table is read for; every other column (birth and death places, gender,
 * religion, fundraising ids and the like) is dropped as the file is parsed. `date_dod` is read
 * only to leave out a judge whose death is recorded, and is never kept.
 */
export const READ_COLUMNS: Readonly<Record<CourtListenerTable, readonly string[]>> = {
  courts: ['id', 'full_name', 'jurisdiction'],
  'people-db-people': [
    'id',
    'name_first',
    'name_middle',
    'name_last',
    'name_suffix',
    'date_dod',
    'is_alias_of_id',
  ],
  'people-db-positions': [
    'id',
    'position_type',
    'job_title',
    'date_elected',
    'date_start',
    'date_granularity_start',
    'date_termination',
    'termination_reason',
    'date_granularity_termination',
    'date_retirement',
    'how_selected',
    'court_id',
    'person_id',
  ],
};

type Row = Readonly<Record<string, string>>;

function readTable(table: CourtListenerTable, text: string | Buffer): Row[] {
  const wanted = new Set(READ_COLUMNS[table]);
  return parseCsv(text, {
    // PostgreSQL's COPY form: double quotes, a backslash escape, a header row.
    escape: '\\',
    skip_empty_lines: true,
    columns: (header: string[]) => {
      const missing = [...wanted].filter((name) => !header.includes(name));
      if (missing.length > 0) {
        throw new CourtListenerFormatError(table, missing);
      }
      return header.map((name) => (wanted.has(name) ? name : false));
    },
  });
}

function value(row: Row, column: string): string | null {
  const found = row[column]?.trim() ?? '';
  return found === '' ? null : found;
}

const STATE_JURISDICTIONS: ReadonlySet<string> = new Set(['S', 'SA', 'ST', 'SS']);

function foldText(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const STATES_BY_NAME_LENGTH = [...PIPELINE_STATES].sort((a, b) => b.name.length - a.name.length);

/** The state a court's name names (`West Virginia` before `Virginia`); null when it names none. */
export function courtState(name: string): string | null {
  const folded = ` ${foldText(name)} `;
  for (const state of STATES_BY_NAME_LENGTH) {
    if (folded.includes(` ${foldText(state.name)} `)) {
      return state.code;
    }
  }
  return null;
}

/** The state courts of the courts table. */
export function parseCourts(text: string | Buffer): ReadonlyMap<string, ClCourt> {
  const courts = new Map<string, ClCourt>();
  for (const row of readTable('courts', text)) {
    const id = value(row, 'id');
    const name = value(row, 'full_name');
    const jurisdiction = value(row, 'jurisdiction');
    if (id === null || name === null || jurisdiction === null) {
      continue;
    }
    if (!STATE_JURISDICTIONS.has(jurisdiction)) {
      continue;
    }
    courts.set(id, {
      id,
      name,
      jurisdiction: jurisdiction as ClCourt['jurisdiction'],
      state: courtState(name),
    });
  }
  return courts;
}

/** CourtListener's suffix codes, in the shared name parser's form; `1` (I) has none. */
const SUFFIXES: Readonly<Record<string, string>> = {
  jr: 'jr',
  sr: 'sr',
  '2': 'ii',
  '3': 'iii',
  '4': 'iv',
};

export function parsePeople(text: string | Buffer): ReadonlyMap<string, ClPerson> {
  const people = new Map<string, ClPerson>();
  for (const row of readTable('people-db-people', text)) {
    const id = value(row, 'id');
    if (id === null) {
      continue;
    }
    const suffix = value(row, 'name_suffix');
    people.set(id, {
      id,
      first: value(row, 'name_first'),
      middle: value(row, 'name_middle'),
      last: value(row, 'name_last'),
      suffix: suffix === null ? null : (SUFFIXES[suffix.toLowerCase()] ?? null),
      aliasOf: value(row, 'is_alias_of_id'),
      deceased: value(row, 'date_dod') !== null,
    });
  }
  return people;
}

/** The positions held on a court (a position with no court is a career entry, not a seat). */
export function parsePositions(text: string | Buffer): readonly ClPosition[] {
  const positions: ClPosition[] = [];
  for (const row of readTable('people-db-positions', text)) {
    const id = value(row, 'id');
    const personId = value(row, 'person_id');
    const courtId = value(row, 'court_id');
    if (id === null || personId === null || courtId === null) {
      continue;
    }
    positions.push({
      id,
      personId,
      courtId,
      positionType: value(row, 'position_type'),
      jobTitle: value(row, 'job_title'),
      howSelected: value(row, 'how_selected'),
      start: value(row, 'date_start'),
      startGranularity: value(row, 'date_granularity_start'),
      termination: value(row, 'date_termination'),
      terminationGranularity: value(row, 'date_granularity_termination'),
      terminationReason: value(row, 'termination_reason'),
      retirement: value(row, 'date_retirement'),
      elected: value(row, 'date_elected'),
    });
  }
  return positions;
}

// --- current judges ---

/**
 * The position types of a judge in a seat, with the title each stands for. Acting, part-time,
 * retired, administrative-law, referee, magistrate, clerk and prosecutor positions are not seats.
 */
export const SEAT_POSITION_TYPES: Readonly<Record<string, string>> = {
  jud: 'Judge',
  jus: 'Justice',
  'c-jud': 'Chief Judge',
  'c-jus': 'Chief Justice',
  'ass-jud': 'Associate Judge',
  'ass-jus': 'Associate Justice',
  'pres-jud': 'Presiding Judge',
  'pres-jus': 'Presiding Justice',
  'ad-pres-jus': 'Administrative Presiding Justice',
  'asst-pres-jud': 'Assistant Presiding Judge',
  'sup-jud': 'Supervising Judge',
  'trial-jud': 'Trial Judge',
};

const DAY = '%Y-%m-%d';
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** CourtListener's selection codes: partisan or nonpartisan election, or an appointment by anyone. */
export function seatedByOf(howSelected: string | null, elected: string | null): SeatedBy | null {
  if (howSelected === 'e_part' || howSelected === 'e_non_part') {
    return 'election';
  }
  if (howSelected !== null && howSelected.startsWith('a_')) {
    return 'appointment';
  }
  return howSelected === null && elected !== null ? 'election' : null;
}

export const CURRENT_JUDGE_COUNTS = [
  'positions_read',
  'not_state_court',
  'court_without_state',
  'out_of_scope',
  'not_a_seat',
  'not_started',
  'ended',
  'termination_reason',
  'retired',
  'no_person',
  'alias',
  'deceased',
  'superseded',
  'judges',
] as const;

export type CurrentJudgesInput = {
  readonly tables: CourtListenerTables;
  /** The states read; `all` for every state. */
  readonly states: ReadonlySet<string> | 'all';
  readonly today: string;
  /** The positions file the records were read from. */
  readonly sourceUrl: string;
};

const SUFFIX_DISPLAY: Readonly<Record<string, string>> = {
  jr: 'Jr.',
  sr: 'Sr.',
  ii: 'II',
  iii: 'III',
  iv: 'IV',
};

function fullName(person: ClPerson): string {
  const suffix = person.suffix === null ? null : (SUFFIX_DISPLAY[person.suffix] ?? null);
  return [person.first, person.middle, person.last, suffix]
    .filter((part): part is string => part !== null)
    .join(' ');
}

const SEAT_JOB_TITLE_MAX = 120;
const SEAT_JOB_PARTS = [
  /\b(eastern|western|southern|northern|central|middle)\s+(district|division)\b/giu,
  /\b(division|div\.?|department|dept\.?|district|dist\.?|position|pos\.?|place|seat|office|subcircuit|branch|part|group)\s*(?:no\.?|number|#)?\s*([1-9]\d{0,2}[a-z]?|xii|xi|x|ix|viii|vii|vi|v|iv|iii|ii|i|[a-z]|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/giu,
  /\b([1-9]\d?(?:st|nd|rd|th)|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth)\s+(?:appellate\s+|supreme\s+court\s+|judicial\s+)?(district|division|circuit|department|subcircuit)\b/giu,
  /\b(at[- ]large)\b/giu,
] as const;

const SEAT_UNIT_CANON: Readonly<Record<string, string>> = {
  div: 'Division',
  division: 'Division',
  dept: 'Department',
  department: 'Department',
  dist: 'District',
  district: 'District',
  pos: 'Position',
  position: 'Position',
  place: 'Place',
  seat: 'Seat',
  office: 'Office',
  circuit: 'Circuit',
  subcircuit: 'Subcircuit',
  branch: 'Branch',
  part: 'Part',
  group: 'Group',
};

/**
 * Extracts an explicit judicial seat, division, district, department, position, place or office
 * label from CourtListener's `job_title` column; returns null when none is stated unambiguously.
 */
export function seatLabelFromJobTitle(jobTitle: string | null): string | null {
  if (jobTitle === null) return null;
  const trimmed = jobTitle.replace(/\s+/gu, ' ').trim();
  if (
    trimmed === '' ||
    trimmed.length > SEAT_JOB_TITLE_MAX ||
    /@|\(\d{3}\)|\d{3}-\d{4}/.test(trimmed)
  ) {
    return null;
  }
  const byKind = new Map<string, string>();
  const recordPart = (kindKey: string, label: string): boolean => {
    const existing = byKind.get(kindKey);
    if (existing !== undefined && existing.toLowerCase() !== label.toLowerCase()) {
      return false;
    }
    byKind.set(kindKey, label);
    return true;
  };
  for (const match of trimmed.matchAll(SEAT_JOB_PARTS[0])) {
    const dir = match[1] ?? '';
    const unit = match[2] ?? '';
    const canonUnit = SEAT_UNIT_CANON[unit.toLowerCase()] ?? unit;
    const label = `${dir.charAt(0).toUpperCase()}${dir.slice(1).toLowerCase()} ${canonUnit}`;
    if (!recordPart(canonUnit.toLowerCase(), label)) return null;
  }
  for (const match of trimmed.matchAll(SEAT_JOB_PARTS[1])) {
    const rawUnit = (match[1] ?? '').toLowerCase().replace(/\.$/, '');
    const canonUnit = SEAT_UNIT_CANON[rawUnit];
    const id = match[2] ?? '';
    if (canonUnit === undefined || id === '') continue;
    // Require uppercase for single-letter seat identifiers (`Seat A`, `District B`, `District I`)
    // so lowercase prose articles (`district a ...`) are never read as a seat.
    if (/^[a-z]$/u.test(id)) continue;
    const formattedId =
      /^[a-z]$/i.test(id) || /^(?:i|ii|iii|iv|v|vi|vii|viii|ix|x|xi|xii)$/i.test(id)
        ? id.toUpperCase()
        : `${id.charAt(0).toUpperCase()}${id.slice(1).toLowerCase()}`;
    if (!recordPart(canonUnit.toLowerCase(), `${canonUnit} ${formattedId}`)) return null;
  }
  for (const match of trimmed.matchAll(SEAT_JOB_PARTS[2])) {
    const ord = match[1] ?? '';
    const rawUnit = (match[2] ?? '').toLowerCase();
    const canonUnit = SEAT_UNIT_CANON[rawUnit];
    if (canonUnit === undefined || ord === '') continue;
    const formattedOrd = `${ord.charAt(0).toUpperCase()}${ord.slice(1).toLowerCase()}`;
    if (!recordPart(canonUnit.toLowerCase(), `${formattedOrd} ${canonUnit}`)) return null;
  }
  if (byKind.size === 0 && SEAT_JOB_PARTS[3].test(trimmed)) {
    return 'At Large';
  }
  if (byKind.size === 0) return null;
  return [...byKind.values()].join(', ');
}

/**
 * The judges CourtListener records in a seat of a state court today: a seat position type, a
 * start on or before today, no end before today, no termination reason, no retirement on or
 * before today, and a person who is no alias and has no recorded death. A person with several
 * such positions keeps the one that started last (the others are counted `superseded`). An end
 * after today is the term's end when it is given to the day.
 */
export function currentJudges(input: CurrentJudgesInput): {
  readonly judges: readonly JudgeRecord[];
  readonly counts: Readonly<Record<string, number>>;
} {
  const counts: Record<string, number> = Object.fromEntries(
    CURRENT_JUDGE_COUNTS.map((name) => [name, 0]),
  );
  const bump = (name: (typeof CURRENT_JUDGE_COUNTS)[number]): void => {
    counts[name] = (counts[name] ?? 0) + 1;
  };
  const { courts, people, positions } = input.tables;
  const latest = new Map<string, { position: ClPosition; court: ClCourt; person: ClPerson }>();
  for (const position of positions) {
    bump('positions_read');
    const court = courts.get(position.courtId);
    if (court === undefined) {
      bump('not_state_court');
      continue;
    }
    if (court.state === null) {
      bump('court_without_state');
      continue;
    }
    if (input.states !== 'all' && !input.states.has(court.state)) {
      bump('out_of_scope');
      continue;
    }
    if (
      position.positionType === null ||
      SEAT_POSITION_TYPES[position.positionType] === undefined
    ) {
      bump('not_a_seat');
      continue;
    }
    if (position.start === null || position.start > input.today) {
      bump('not_started');
      continue;
    }
    if (position.termination !== null && position.termination < input.today) {
      bump('ended');
      continue;
    }
    if (position.terminationReason !== null) {
      bump('termination_reason');
      continue;
    }
    if (position.retirement !== null && position.retirement <= input.today) {
      bump('retired');
      continue;
    }
    const person = people.get(position.personId);
    if (person === undefined || person.last === null) {
      bump('no_person');
      continue;
    }
    if (person.aliasOf !== null) {
      bump('alias');
      continue;
    }
    if (person.deceased) {
      bump('deceased');
      continue;
    }
    const known = latest.get(person.id);
    if (known !== undefined) {
      bump('superseded');
      if ((known.position.start ?? '') >= position.start) {
        continue;
      }
    }
    latest.set(person.id, { position, court, person });
  }
  const judges: JudgeRecord[] = [];
  for (const { position, court, person } of latest.values()) {
    const state = court.state;
    if (state === null) {
      continue;
    }
    const role = SEAT_POSITION_TYPES[position.positionType ?? ''] ?? null;
    const name = fullName(person);
    const start = position.start ?? '';
    const sinceDay = position.startGranularity === DAY && ISO_DAY.test(start) ? start : null;
    const year = Number(start.slice(0, 4));
    const termEnd =
      position.termination !== null &&
      position.terminationGranularity === DAY &&
      ISO_DAY.test(position.termination)
        ? position.termination
        : null;
    judges.push({
      source: 'courtlistener',
      courtRef: court.id,
      personRef: person.id,
      state,
      court: court.name,
      officeTypeId:
        court.jurisdiction === 'S' || court.jurisdiction === 'SA'
          ? 'state-appellate-judge'
          : 'trial-judge',
      name,
      first: person.first,
      middle: person.middle,
      last: person.last,
      suffix: person.suffix,
      role,
      seatLabel: seatLabelFromJobTitle(position.jobTitle ?? null),
      since: sinceDay,
      sinceYear: sinceDay === null && Number.isInteger(year) && year > 0 ? year : null,
      termEnd,
      seatedBy: seatedByOf(position.howSelected, position.elected),
      memberUrl: null,
      sourceUrl: input.sourceUrl,
      quote: `${name}, ${role ?? ''}, ${court.name}, ${start} to ${position.termination ?? ''}`,
    });
  }
  counts['judges'] = judges.length;
  judges.sort((a, b) =>
    byteOrder(`${a.state}|${a.courtRef}|${a.personRef}`, `${b.state}|${b.courtRef}|${b.personRef}`),
  );
  return { judges, counts };
}

// --- placing a judge on an office ---

/** One judicial office of a state, as placing reads it: its expanded title and seat label. */
export type JudicialOffice = {
  readonly slug: string;
  readonly officeTypeId: string;
  readonly title: string;
  readonly label: string | null;
  /** Optional seat count; when provided, over-capacity placements on this office are withheld. */
  readonly seats?: number;
};

export type JudgeSkipReason =
  'no_office' | 'court_ambiguous' | 'seat_unknown' | 'seat_ambiguous' | 'over_seats';

export type JudgeMatch =
  | { readonly slug: string; readonly seatLabel: string | null }
  | { readonly unmatched: JudgeSkipReason; readonly candidates: readonly string[] };

/** Words that name no court: articles, the judge's own title words and connectives. */
const COURT_STOPWORDS: ReadonlySet<string> = new Set([
  'a',
  'an',
  'and',
  'at',
  'for',
  'in',
  'of',
  'the',
  'judge',
  'justice',
  'associate',
  'chief',
  'presiding',
  'administrative',
  'honorable',
  'judicial',
  'no',
  'number',
]);

const UNITS: Readonly<Record<string, number>> = {
  one: 1,
  first: 1,
  two: 2,
  second: 2,
  three: 3,
  third: 3,
  four: 4,
  fourth: 4,
  five: 5,
  fifth: 5,
  six: 6,
  sixth: 6,
  seven: 7,
  seventh: 7,
  eight: 8,
  eighth: 8,
  nine: 9,
  ninth: 9,
};
const TEENS: Readonly<Record<string, number>> = {
  ten: 10,
  tenth: 10,
  eleven: 11,
  eleventh: 11,
  twelve: 12,
  twelfth: 12,
  thirteen: 13,
  thirteenth: 13,
  fourteen: 14,
  fourteenth: 14,
  fifteen: 15,
  fifteenth: 15,
  sixteen: 16,
  sixteenth: 16,
  seventeen: 17,
  seventeenth: 17,
  eighteen: 18,
  eighteenth: 18,
  nineteen: 19,
  nineteenth: 19,
};
const TENS: Readonly<Record<string, number>> = {
  twenty: 20,
  twentieth: 20,
  thirty: 30,
  thirtieth: 30,
  forty: 40,
  fortieth: 40,
  fifty: 50,
  fiftieth: 50,
  sixty: 60,
  sixtieth: 60,
  seventy: 70,
  seventieth: 70,
  eighty: 80,
  eightieth: 80,
  ninety: 90,
  ninetieth: 90,
};
const DIGITS = /^(\d+)(?:st|nd|rd|th)?$/;
const COURT_ABBREVIATIONS: Readonly<Record<string, string>> = {
  div: 'division',
  dept: 'department',
  dist: 'district',
  pos: 'position',
  cir: 'circuit',
  ct: 'court',
};
const ROMAN_NUMERALS: Readonly<Record<string, number>> = {
  i: 1,
  ii: 2,
  iii: 3,
  iv: 4,
  v: 5,
  vi: 6,
  vii: 7,
  viii: 8,
  ix: 9,
  x: 10,
  xi: 11,
  xii: 12,
};
const ROMAN_PRECEDING_UNITS: ReadonlySet<string> = new Set([
  'district',
  'division',
  'circuit',
  'department',
  'branch',
  'part',
  'place',
  'position',
  'office',
  'group',
  'section',
  'subcircuit',
]);

/** Words to number tokens: `Twenty-Third`, `23rd`, `23` and `District II` read `#23`, `#2`. */
function numberTokens(words: readonly string[]): string[] {
  const expanded = words.map((word) => COURT_ABBREVIATIONS[word] ?? word);
  const out: string[] = [];
  for (let i = 0; i < expanded.length; i += 1) {
    const word = expanded[i] ?? '';
    const digits = DIGITS.exec(word);
    if (digits?.[1] !== undefined) {
      out.push(`#${String(Number(digits[1]))}`);
      continue;
    }
    const prev = out.at(-1) ?? '';
    const roman = ROMAN_NUMERALS[word];
    if (roman !== undefined && ROMAN_PRECEDING_UNITS.has(prev)) {
      out.push(`#${String(roman)}`);
      continue;
    }
    const ten = TENS[word];
    if (ten !== undefined) {
      const unit = UNITS[expanded[i + 1] ?? ''];
      if (unit !== undefined) {
        i += 1;
      }
      out.push(`#${String(ten + (unit ?? 0))}`);
      continue;
    }
    const small = TEENS[word] ?? UNITS[word];
    out.push(small === undefined ? word : `#${String(small)}`);
  }
  return out;
}

/** A plural's singular, so `Appeals` and `Appeal` read alike (applied to both sides). */
function singular(word: string): string {
  return word.length > 3 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word;
}

/**
 * Statutory partition of New York's 62 counties into its 13 Supreme Court Judicial Districts
 * (N.Y. Judiciary Law § 140), so CourtListener's county-level NY Supreme Court entries
 * (`New York Supreme Court, Erie County`) resolve to the statutory Judicial District office.
 */
const NY_SUPREME_JUDICIAL_DISTRICT: Readonly<Record<string, string>> = Object.freeze({
  'new york': '1',
  kings: '2',
  albany: '3',
  columbia: '3',
  greene: '3',
  rensselaer: '3',
  schoharie: '3',
  sullivan: '3',
  ulster: '3',
  clinton: '4',
  essex: '4',
  franklin: '4',
  fulton: '4',
  hamilton: '4',
  montgomery: '4',
  saratoga: '4',
  schenectady: '4',
  'st lawrence': '4',
  'saint lawrence': '4',
  warren: '4',
  washington: '4',
  herkimer: '5',
  jefferson: '5',
  lewis: '5',
  oneida: '5',
  onondaga: '5',
  oswego: '5',
  broome: '6',
  chemung: '6',
  chenango: '6',
  cortland: '6',
  delaware: '6',
  madison: '6',
  otsego: '6',
  schuyler: '6',
  tioga: '6',
  tompkins: '6',
  cayuga: '7',
  livingston: '7',
  monroe: '7',
  ontario: '7',
  seneca: '7',
  steuben: '7',
  wayne: '7',
  yates: '7',
  allegany: '8',
  cattaraugus: '8',
  chautauqua: '8',
  erie: '8',
  genesee: '8',
  niagara: '8',
  orleans: '8',
  wyoming: '8',
  dutchess: '9',
  orange: '9',
  putnam: '9',
  rockland: '9',
  westchester: '9',
  nassau: '10',
  suffolk: '10',
  queens: '11',
  bronx: '12',
  richmond: '13',
});

/**
 * The words that name a court in a court's name or an office's title: folded, possessive `'s`
 * dropped, numbers made tokens, plurals made singular, the state's own name (except when it names
 * a county, parish or city such as `New York County`) and title words dropped, and `appellate`
 * dropped beside `appeal` (`Court of Appeal, First Appellate District`). Sorted and unique.
 */
export function courtTokens(text: string, stateName: string): readonly string[] {
  const foldedState = foldText(stateName);
  // The state's name goes as a whole phrase, so `West Georgia Judicial Circuit` keeps `west`,
  // and county/parish/city names matching the state (`New York County`) are preserved.
  const withoutState = foldText(text.replace(/['’]s\b/gu, ''))
    .replace(new RegExp(`\\bstate of ${foldedState}\\b`, 'g'), ' ')
    .replace(new RegExp(`(?<!\\b(?:county|parish|city))\\s+of\\s+${foldedState}\\b`, 'g'), ' ')
    .replace(
      new RegExp(
        `(?<!\\b(?:county|parish|city)\\s+of\\s+)\\b${foldedState}\\b(?!\\s+(?:county|parish|city)\\b(?!\\s+of\\b))`,
        'g',
      ),
      ' ',
    );
  const words = numberTokens(withoutState.split(' ').filter((word) => word !== ''))
    .map(singular)
    .filter((word) => !COURT_STOPWORDS.has(word));
  const set = new Set(words);
  if (set.has('appeal')) {
    set.delete('appellate');
  }
  return [...set].sort();
}

function nySupremeDistrictTokens(court: string): readonly string[] | null {
  const folded = foldText(court.replace(/['’]s\b/gu, ''));
  if (!folded.includes('supreme') || folded.includes('appellate') || folded.includes('division')) {
    return null;
  }
  const candidates: string[] = [];
  const beforeCounty = /\b(?:([a-z]+)\s+)?([a-z]+)\s+county\b/.exec(folded);
  if (beforeCounty?.[2] !== undefined) {
    if (beforeCounty[1] !== undefined) candidates.push(`${beforeCounty[1]} ${beforeCounty[2]}`);
    candidates.push(beforeCounty[2]);
  }
  const afterCountyOf = /\bcounty of\s+([a-z]+(?:\s+[a-z]+)?)$/.exec(folded);
  if (afterCountyOf?.[1] !== undefined) {
    candidates.push(afterCountyOf[1]);
  }
  for (const county of candidates) {
    const jd = NY_SUPREME_JUDICIAL_DISTRICT[county];
    if (jd !== undefined) return [`#${jd}`, 'court', 'district', 'supreme'];
  }
  return null;
}

function sameTokens(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((word, i) => word === b[i]);
}

function kebabLabel(text: string): string {
  return foldText(text).replace(/ /g, '-');
}

function stateName(code: string): string {
  return PIPELINE_STATES.find((state) => state.code === code)?.name ?? code;
}

// Court-name normalization removes title words. A separately modeled
// leadership position still needs the corresponding explicit role.
function leadership(office: JudicialOffice) {
  if (office.officeTypeId !== 'state-appellate-judge') return null;
  return /^(?:chief|presiding) (?:justice|judge)\b/.exec(foldText(office.title))?.[0] ?? null;
}

const COURT_OPTIONAL_KINDS: ReadonlySet<string> = new Set([
  'surrogate',
  'circuit',
  'district',
  'probate',
  'chancery',
  'superior',
  'family',
  'juvenile',
  'county',
  'municipal',
  'magistrate',
]);

const NON_LEADER_ROLES: ReadonlySet<string> = new Set([
  'associate justice',
  'associate judge',
  'justice',
  'judge',
  'trial judge',
]);

/**
 * The office a judge holds among the state's `offices`, by court and seat only (never by name):
 * an office of the judge's type whose title names the judge's court and nothing more; else, when
 * the judge's seat label is known, the one office whose title names the court and that seat or
 * whose label is that seat. Two such offices, or a court split into seats the judge's record
 * does not name, give no office: the judge is listed, not placed.
 */
export function matchJudge(
  judge: Pick<JudgeRecord, 'state' | 'court' | 'officeTypeId' | 'seatLabel' | 'role'>,
  offices: readonly JudicialOffice[],
): JudgeMatch {
  const name = stateName(judge.state);
  const baseWanted = courtTokens(judge.court, name);
  const nyJd =
    judge.state === 'NY' && judge.officeTypeId === 'trial-judge'
      ? nySupremeDistrictTokens(judge.court)
      : null;
  const wanted = nyJd ?? baseWanted;
  const own = offices
    .filter((office) => office.officeTypeId === judge.officeTypeId)
    .map((office) => ({ office, tokens: courtTokens(office.title, name) }));
  let effectiveWanted = wanted;
  let named = own.filter(({ tokens }) => sameTokens(tokens, effectiveWanted));
  // Trial-court titles often omit "Court" (`Kings County Surrogate`, `Circuit Judge, Circuit 1`,
  // `District Judge, 1st Judicial District`, `Probate Judge`).
  const canOmitCourt =
    wanted.includes('court') && wanted.some((word) => COURT_OPTIONAL_KINDS.has(word));
  const withoutCourt = canOmitCourt ? wanted.filter((word) => word !== 'court') : null;
  if (named.length === 0 && withoutCourt !== null) {
    const matchedWithoutCourt = own.filter(({ tokens }) => sameTokens(tokens, withoutCourt));
    if (matchedWithoutCourt.length > 0) {
      effectiveWanted = withoutCourt;
      named = matchedWithoutCourt;
    }
  }
  const leaders = named.filter(({ office }) => leadership(office) !== null);
  const exact = named.filter(({ office }) => leadership(office) === null);
  if (leaders.length) {
    const role = foldText(judge.role ?? '');
    const matching = leaders.filter(({ office }) => leadership(office) === role);
    if (
      matching.length === 1 &&
      matching[0] &&
      (judge.seatLabel === null || foldText(judge.seatLabel) === role)
    ) {
      return { slug: matching[0].office.slug, seatLabel: judge.seatLabel };
    }
    // Preserve any ambiguity with a second unnumbered office, unless a non-leader role
    // cleanly identifies the single non-leadership associate bench alongside a chief seat.
    if (
      matching.length > 0 ||
      (named.length > 1 &&
        !(exact.length === 1 && judge.seatLabel === null && NON_LEADER_ROLES.has(role)))
    ) {
      return {
        unmatched: 'court_ambiguous',
        candidates: named.map(({ office }) => office.slug).sort(),
      };
    }
  }
  if (exact.length === 1 && exact[0] !== undefined) {
    return { slug: exact[0].office.slug, seatLabel: judge.seatLabel };
  }
  if (exact.length > 1) {
    return {
      unmatched: 'court_ambiguous',
      candidates: exact.map(({ office }) => office.slug).sort(),
    };
  }
  let wider = own.filter(
    ({ office, tokens }) =>
      leadership(office) === null && effectiveWanted.every((word) => tokens.includes(word)),
  );
  if (wider.length === 0 && withoutCourt !== null) {
    const widerWithoutCourt = own.filter(
      ({ office, tokens }) =>
        leadership(office) === null && withoutCourt.every((word) => tokens.includes(word)),
    );
    if (widerWithoutCourt.length > 0) {
      effectiveWanted = withoutCourt;
      wider = widerWithoutCourt;
    }
  }
  if (wider.length === 0) {
    if (leaders.length)
      return {
        unmatched: 'seat_unknown',
        candidates: leaders.map(({ office }) => office.slug).sort(),
      };
    return { unmatched: 'no_office', candidates: [] };
  }
  const candidates = wider.map(({ office }) => office.slug).sort();
  if (judge.seatLabel === null) {
    // A single retention-labeled office (`First District (retention)`) with no non-retention twin.
    if (wider.length === 1 && wider[0] !== undefined) {
      const only = wider[0];
      if (
        only.tokens.includes('retention') &&
        sameTokens(
          only.tokens.filter((t) => t !== 'retention'),
          effectiveWanted,
        )
      ) {
        return { slug: only.office.slug, seatLabel: null };
      }
    }
    return { unmatched: 'seat_unknown', candidates };
  }
  const seatWords = courtTokens(judge.seatLabel, name);
  const withSeat = [...new Set([...effectiveWanted, ...seatWords])].sort();
  const seatKey = kebabLabel(judge.seatLabel);
  let seats = wider.filter(
    ({ office, tokens }) =>
      sameTokens(tokens, withSeat) ||
      (office.label !== null &&
        (kebabLabel(office.label) === seatKey ||
          (seatWords.length > 0 && sameTokens(courtTokens(office.label, name), seatWords)))),
  );
  if (seats.length === 0) {
    seats = wider.filter(
      ({ tokens }) =>
        tokens.includes('retention') &&
        sameTokens(
          tokens.filter((t) => t !== 'retention'),
          withSeat,
        ),
    );
  }
  if (seats.length === 0 && effectiveWanted.includes('supreme')) {
    seats = wider.filter(
      ({ tokens }) =>
        tokens.includes('appellate') &&
        sameTokens(
          tokens.filter((t) => t !== 'appellate'),
          withSeat,
        ),
    );
  }
  if (seats.length === 1 && seats[0] !== undefined) {
    return { slug: seats[0].office.slug, seatLabel: judge.seatLabel };
  }
  return {
    unmatched: seats.length === 0 ? 'seat_unknown' : 'seat_ambiguous',
    candidates,
  };
}

/** A judge from one source, with the same judge from a second source when one names them. */
export type JudgeEntry = { readonly judge: JudgeRecord; readonly second: JudgeRecord | null };

export type JudgePlacement = JudgeEntry & {
  readonly officeKey: string;
  readonly seatLabel: string | null;
};

export type JudgeSkip = JudgeEntry & {
  readonly reason: JudgeSkipReason;
  readonly candidates: readonly string[];
};

/** Places every judge whose state has offices; a state with none is counted, not listed. */
export function placeJudges(
  entries: readonly JudgeEntry[],
  officesByState: ReadonlyMap<string, readonly JudicialOffice[]>,
): {
  readonly placed: readonly JudgePlacement[];
  readonly skipped: readonly JudgeSkip[];
  readonly counts: Readonly<Record<string, number>>;
} {
  const counts: Record<string, number> = {
    placed: 0,
    state_without_offices: 0,
    no_office: 0,
    court_ambiguous: 0,
    seat_unknown: 0,
    seat_ambiguous: 0,
    over_seats: 0,
  };
  const placed: JudgePlacement[] = [];
  const skipped: JudgeSkip[] = [];
  const leaders = new Set<string>();
  const seatsByOffice = new Map<string, number>();
  for (const offices of officesByState.values()) {
    for (const office of offices) {
      if (leadership(office)) leaders.add(office.slug);
      if (office.seats !== undefined) seatsByOffice.set(office.slug, office.seats);
    }
  }
  const claims = new Map<string, JudgeEntry[]>();
  for (const entry of entries) {
    const offices = officesByState.get(entry.judge.state);
    if (offices === undefined || offices.length === 0) {
      counts['state_without_offices'] = (counts['state_without_offices'] ?? 0) + 1;
      continue;
    }
    const match = matchJudge(entry.judge, offices);
    if ('unmatched' in match) {
      counts[match.unmatched] = (counts[match.unmatched] ?? 0) + 1;
      skipped.push({ ...entry, reason: match.unmatched, candidates: match.candidates });
      continue;
    }
    if (leaders.has(match.slug)) {
      const group = claims.get(match.slug) ?? [];
      group.push(entry);
      claims.set(match.slug, group);
      continue;
    }
    placed.push({ ...entry, officeKey: match.slug, seatLabel: match.seatLabel });
  }
  for (const [officeKey, group] of claims) {
    const first = group[0];
    if (
      group.length === 1 &&
      first &&
      (!first.second ||
        [first.second.role, first.second.seatLabel].every(
          (value) => value === null || foldText(value) === foldText(first.judge.role ?? ''),
        ))
    )
      placed.push({ ...first, officeKey, seatLabel: first.judge.seatLabel });
    else
      for (const entry of group) {
        counts['seat_ambiguous'] = (counts['seat_ambiguous'] ?? 0) + 1;
        skipped.push({ ...entry, reason: 'seat_ambiguous', candidates: [officeKey] });
      }
  }
  // Withhold stale CourtListener cohorts when distinct placed judges exceed office capacity.
  const peopleByOffice = new Map<string, Set<string>>();
  for (const entry of placed) {
    const set = peopleByOffice.get(entry.officeKey) ?? new Set<string>();
    set.add(judgePersonKey(entry.judge, entry.officeKey));
    peopleByOffice.set(entry.officeKey, set);
  }
  const overCapacity = new Set<string>();
  for (const [officeKey, people] of peopleByOffice) {
    const seats = seatsByOffice.get(officeKey);
    if (seats !== undefined && people.size > seats) {
      overCapacity.add(officeKey);
    }
  }
  const kept: JudgePlacement[] = [];
  for (const entry of placed) {
    if (overCapacity.has(entry.officeKey)) {
      counts['over_seats'] = (counts['over_seats'] ?? 0) + 1;
      skipped.push({
        judge: entry.judge,
        second: entry.second,
        reason: 'over_seats',
        candidates: [entry.officeKey],
      });
    } else {
      kept.push(entry);
    }
  }
  counts['placed'] = kept.length;
  return { placed: kept, skipped, counts };
}

// --- holder rows ---

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** The person key of a judge: `courtlistener:<id>`, or `roster:<office slug>:<nameKey>` (PIPE-people-photos). */
export function judgePersonKey(judge: JudgeRecord, officeKey: string): string {
  if (judge.source === 'courtlistener') {
    return `courtlistener:${judge.personRef}`;
  }
  const parts = parseName(judge.name, 'first_last');
  return `roster:${officeKey}:${nameKey(parts.first, parts.last) ?? foldText(judge.name)}`;
}

function proof(judge: JudgeRecord, checkedAt: string, second: JudgeRecord | null): FieldMetaRow {
  return second === null
    ? {
        source_url: judge.sourceUrl,
        quote: judge.quote,
        confidence: 'medium',
        checked_at: checkedAt,
      }
    : {
        source_url: judge.sourceUrl,
        quote: judge.quote,
        confidence: 'high',
        checked_at: checkedAt,
        second_source_url: second.sourceUrl,
      };
}

/**
 * People, aliases and officeholder rows for placed judges. The person is named by the first
 * source; a second source that names the same judge raises the holder to high (PIPE-confidence).
 * `since` and `term_end` come from whichever source states them to the day, the first source
 * first, each with that source's proof at medium. Seat, start and term are never guessed.
 */
export function judgeHolderRows(
  placements: readonly JudgePlacement[],
  checkedAt: string,
): {
  readonly people: readonly BPerson[];
  readonly aliases: readonly BPersonAlias[];
  readonly officeholders: readonly BOfficeholder[];
} {
  const people = new Map<string, BPerson>();
  const holders = new Map<string, BOfficeholder>();
  for (const { judge, second, officeKey, seatLabel } of placements) {
    const personKey = judgePersonKey(judge, officeKey);
    if (!people.has(personKey)) {
      const parts =
        judge.source === 'courtlistener'
          ? { first: judge.first, middle: judge.middle, last: judge.last, suffix: judge.suffix }
          : parseName(judge.name, 'first_last');
      people.set(
        personKey,
        BPersonSchema.parse({
          source_key: personKey,
          slug: personSlug(judge.name, personKey),
          name: judge.name,
          first_name: parts.first,
          middle_name: parts.middle,
          last_name: parts.last,
          suffix: parts.suffix,
          party: null,
          photo: null,
          website: judge.memberUrl ?? second?.memberUrl ?? null,
          roster_only: false,
          origin: {
            created_by: 'bundle',
            key: personKey,
            datasets: [judge.source === 'courtlistener' ? 'courtlistener' : 'crawl'],
          },
        }),
      );
    }
    const sinceFrom =
      judge.since !== null ? judge : second !== null && second.since !== null ? second : null;
    const endFrom =
      judge.termEnd !== null ? judge : second !== null && second.termEnd !== null ? second : null;
    const meta: Record<string, FieldMetaRow> = { person: proof(judge, checkedAt, second) };
    if (sinceFrom !== null) {
      meta['since'] = proof(sinceFrom, checkedAt, null);
    }
    if (endFrom !== null) {
      meta['term_end'] = proof(endFrom, checkedAt, null);
    }
    const since = sinceFrom?.since ?? null;
    const key = `${officeKey}|${personKey}|${since ?? ''}`;
    holders.set(
      key,
      BOfficeholderSchema.parse({
        source_key: key,
        office_key: officeKey,
        person_key: personKey,
        seat_label: seatLabel ?? second?.seatLabel ?? null,
        since,
        until: null,
        term_end: endFrom?.termEnd ?? null,
        seat_up_next: null,
        term_limited: null,
        not_running: null,
        cash_on_hand_cents: null,
        cash_as_of: null,
        cash_source_url: null,
        field_meta: meta,
      }),
    );
  }
  const kept = [...people.values()].sort((a, b) => byteOrder(a.source_key, b.source_key));
  const aliases = new Map<string, BPersonAlias>();
  for (const person of kept) {
    const first = person.first_name ?? null;
    const last = person.last_name ?? null;
    for (const raw of [person.name, first !== null && last !== null ? `${first} ${last}` : null]) {
      const alias = raw?.replace(/\s+/g, ' ').trim();
      if (alias === undefined || alias === '') {
        continue;
      }
      const sourceKey = `${person.source_key}|${alias}`;
      aliases.set(
        sourceKey,
        BPersonAliasSchema.parse({ source_key: sourceKey, person_key: person.source_key, alias }),
      );
    }
  }
  return {
    people: kept,
    aliases: [...aliases.values()].sort((a, b) => byteOrder(a.source_key, b.source_key)),
    officeholders: [...holders.values()].sort((a, b) => byteOrder(a.source_key, b.source_key)),
  };
}

// --- reading ---

/** The three tables of the newest edition, and where the positions were read. */
export type CourtListenerEdition = CourtListenerTables & {
  readonly edition: string;
  readonly positionsUrl: string;
};

async function listing(ctx: RunContext, table: CourtListenerTable): Promise<readonly string[]> {
  const result = await ctx.fetcher.fetch({ url: bulkListingUrl(table), class: 'dataset' });
  if (result.kind !== 'ok') {
    throw new DatasetUnavailableError(
      COURTLISTENER_DATASET,
      result.kind === 'disallowed' || result.kind === 'error' ? result.reason : result.kind,
    );
  }
  const bytes = await ctx.bucket.getBytes(result.cacheKey);
  if (bytes === null) {
    throw new DatasetUnavailableError(COURTLISTENER_DATASET, 'listing_not_cached');
  }
  return listedDates(Buffer.from(bytes).toString('utf8'), table);
}

async function readStored(ctx: RunContext, key: string): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of await openDatasetFile(ctx, key)) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
  }
  return Buffer.concat(chunks);
}

// Per bucket, so two test contexts with one run id never share a result.
const memo = new WeakMap<object, Map<string, Promise<CourtListenerEdition>>>();

async function load(ctx: RunContext, bunzip2: Bunzip2): Promise<CourtListenerEdition> {
  const listed = {} as Record<CourtListenerTable, readonly string[]>;
  for (const table of COURTLISTENER_TABLES) {
    listed[table] = await listing(ctx, table);
  }
  const edition = latestCommonDate(listed);
  if (edition === null) {
    throw new DatasetUnavailableError(COURTLISTENER_DATASET, 'no_common_edition');
  }
  const texts = {} as Record<CourtListenerTable, Buffer>;
  for (const table of COURTLISTENER_TABLES) {
    const key = await requireDatasetFile(ctx, {
      dataset: COURTLISTENER_DATASET,
      edition,
      url: bulkFileUrl(table, edition),
      file: `${table}.csv.bz2`,
    });
    texts[table] = await bunzip2(await readStored(ctx, key));
  }
  return {
    edition,
    positionsUrl: bulkFileUrl('people-db-positions', edition),
    courts: parseCourts(texts.courts),
    people: parsePeople(texts['people-db-people']),
    positions: parsePositions(texts['people-db-positions']),
  };
}

/**
 * The newest quarterly edition of the three tables, read once per run id: three listings and
 * three files through the fetcher (`dataset` class). Throws DatasetUnavailableError when a listing
 * or a file cannot be had and no earlier copy of that edition's file is stored.
 */
export function loadCourtListener(
  ctx: RunContext,
  bunzip2: Bunzip2 = systemBunzip2,
): Promise<CourtListenerEdition> {
  let runs = memo.get(ctx.bucket);
  if (runs === undefined) {
    runs = new Map();
    memo.set(ctx.bucket, runs);
  }
  let pending = runs.get(ctx.runId);
  if (pending === undefined) {
    const started = load(ctx, bunzip2);
    runs.set(ctx.runId, started);
    started.catch(() => runs.delete(ctx.runId));
    pending = started;
  }
  return pending;
}

/** The current judges of the states in scope, from the newest edition. */
export async function courtListenerJudges(
  ctx: RunContext,
  states: ReadonlySet<string> | 'all',
  bunzip2: Bunzip2 = systemBunzip2,
): Promise<ReturnType<typeof currentJudges> & { readonly edition: string }> {
  const tables = await loadCourtListener(ctx, bunzip2);
  return {
    edition: tables.edition,
    ...currentJudges({ tables, states, today: ctx.today, sourceUrl: tables.positionsUrl }),
  };
}
