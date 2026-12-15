// OpenElections' state repositories (D-1024 ruling 6a, OI-openelections-terms): the primaries,
// runoffs and specials of 2018 and after that no official certified archive and no MEDSL file
// covers. Each state's `openelections-data-<st>` repository is listed at the head commit of the
// run day, and the commit is recorded; every file is read through raw.githubusercontent.com at
// that commit, through the fetcher. A statewide file `YYYYMMDD__<st>__<type>__precinct.csv` is
// read, else the election's `__county.csv`. Its rows are reported results: credited
// "OpenElections", never certified, and never used for a derived holder or votes to win. Offices
// are mapped through data/medsl-office-map.yaml's rules where they apply, and every other office
// string is reported.
import { Readable } from 'node:stream';
import { parse } from 'csv-parse';
import type { CsvError } from 'csv-parse';
import type { BResult, ElectionKind } from '@citizenrun/shared';
import { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import { loadMedslOfficeMap, loadParties } from '../lib/data-files.ts';
import { normaliseParty } from '../lib/party.ts';
import type { PartyAliases } from '../lib/party.ts';
import type { RunContext } from '../lib/runner.ts';
import { ensureDatasetFile, openDatasetFile } from './dataset.ts';
import type { MedslRow } from './medsl.ts';
import type { ContestTally } from './state-results/types.ts';

export const SOURCE_IDS = ['openelections'] as const;
export const OPENELECTIONS_SOURCE_ID = 'openelections';
/** The credit every OpenElections result carries. */
export const OPENELECTIONS_CREDIT = 'OpenElections';
/** The first year read (D-1024). */
export const OPENELECTIONS_FROM_YEAR = 2018;

const ORG = 'openelections';
const API = 'https://api.github.com';
const RAW = 'https://raw.githubusercontent.com';
const WEB = 'https://github.com';
const COMMIT = /^[0-9a-f]{40}$/;
const STATE_CODE = /^[A-Z]{2}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
/** `20180515__pa__primary__precinct.csv`, `20180626__sc__primary__runoff__county.csv`. */
const FILE_NAME =
  /^(\d{4})(\d{2})(\d{2})__([a-z]{2})__((?:[a-z]+__)*[a-z]+)__(precinct|county)\.csv$/;
/**
 * The words a statewide file's type is made of. A file whose name holds any other word (a county's
 * own file, `20180515__pa__primary__adams__precinct.csv`) is not read.
 */
const TYPE_WORDS: ReadonlySet<string> = new Set(['primary', 'general', 'runoff', 'special']);
/** A path in a listing is at most this long; longer paths are not file names this reader reads. */
const PATH_MAX = 400;

/**
 * The columns that split a row's votes by how they were cast. A row's votes are its `votes`
 * column; a row without one has the sum of these.
 */
export const VOTE_MODE_COLUMNS = [
  'election_day',
  'early_voting',
  'absentee',
  'provisional',
  'mail',
] as const;

/** Office strings of lines that count ballots or voters, not a contest (MEDSL spelling). */
const NOT_CONTESTS: ReadonlySet<string> = new Set([
  'BALLOTS CAST',
  'BALLOTS CAST BLANK',
  'REGISTERED VOTERS',
  'STRAIGHT PARTY',
  'STRAIGHT TICKET',
  'TOTAL BALLOTS CAST',
  'TURNOUT',
]);

/** Candidate strings of lines that count something other than a candidate's votes. */
const NOT_CANDIDATES: ReadonlySet<string> = new Set([
  'BALLOTS CAST',
  'BLANK',
  'BLANK VOTES',
  'OVER VOTES',
  'OVERVOTES',
  'OVER VOTE',
  'OVERVOTE',
  'REGISTERED VOTERS',
  'TOTAL',
  'TOTAL VOTES',
  'UNDER VOTES',
  'UNDERVOTES',
  'UNDER VOTE',
  'UNDERVOTE',
]);

/** Candidate strings of a contest's aggregated write-in lines: never a candidate. */
const WRITE_IN_TOTALS: ReadonlySet<string> = new Set([
  'SCATTERED',
  'SCATTERING',
  'WRITE IN',
  'WRITE INS',
  'WRITE-IN',
  'WRITE-INS',
  'WRITEIN',
  'WRITEINS',
]);

/** A named write-in candidate: `Jane Doe (Write-In)`. */
const NAMED_WRITE_IN = /\s*\(\s*write[- ]?in\s*\)\s*$/i;

/** The federal offices, by their MEDSL spelling: the dataverse MEDSL files them under and the office type. */
const FEDERAL: Readonly<Record<string, { dataverse: OfficeDataverse; officeTypeId: string }>> =
  Object.freeze({
    'US PRESIDENT': { dataverse: 'PRESIDENT', officeTypeId: 'us-president' },
    'US SENATE': { dataverse: 'SENATE', officeTypeId: 'us-senate' },
    'US HOUSE': { dataverse: 'HOUSE', officeTypeId: 'us-house' },
  });

export type OfficeDataverse = 'PRESIDENT' | 'SENATE' | 'HOUSE' | 'STATE';

// --- the repository and its files ---

/** The repository of a state: `openelections-data-pa`. */
export function repositoryName(state: string): string {
  return `openelections-data-${state.toLowerCase()}`;
}

/** The GitHub API's answer naming the head commit of the repository's default branch. */
export function headCommitUrl(state: string): string {
  return `${API}/repos/${ORG}/${repositoryName(state)}/commits/HEAD`;
}

/** The GitHub API's listing of every path of the repository at a commit. */
export function treeUrl(state: string, commit: string): string {
  return `${API}/repos/${ORG}/${repositoryName(state)}/git/trees/${commit}?recursive=1`;
}

/** A file's raw URL at the pinned commit. */
export function rawFileUrl(state: string, commit: string, path: string): string {
  const encoded = path.split('/').map(encodeURIComponent).join('/');
  return `${RAW}/${ORG}/${repositoryName(state)}/${commit}/${encoded}`;
}

/** The repository's page at the pinned commit: the source every result of the run names. */
export function repositoryUrl(state: string, commit: string): string {
  return `${WEB}/${ORG}/${repositoryName(state)}/tree/${commit}`;
}

/** The kind of election a file's type words name; null for none. */
export function kindOfType(type: readonly string[]): ElectionKind | null {
  if (type.includes('runoff')) {
    return type.includes('primary') ? 'primary_runoff' : 'general_runoff';
  }
  if (type.includes('special')) return 'special';
  if (type.includes('primary')) return 'primary';
  if (type.includes('general')) return 'general';
  return null;
}

export type OpenElectionsFile = {
  readonly path: string;
  /** The base name, which is the name the file is stored under. */
  readonly name: string;
  readonly date: string;
  /** The postal code the name holds, upper case. */
  readonly state: string;
  /** The type words, in the name's order: `['primary', 'runoff']`. */
  readonly type: readonly string[];
  readonly kind: ElectionKind;
  readonly level: 'precinct' | 'county';
  readonly size: number | null;
};

/** A path whose base name is a statewide results file of the name rule; null for any other path. */
export function parseFileName(path: string, size: number | null = null): OpenElectionsFile | null {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const match = FILE_NAME.exec(name);
  if (match === null) {
    return null;
  }
  const [, year = '', month = '', day = '', st = '', typeText = '', level = ''] = match;
  const date = `${year}-${month}-${day}`;
  const parsed = new Date(`${date}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    return null;
  }
  const type = typeText.split('__');
  if (!type.every((word) => TYPE_WORDS.has(word))) {
    return null;
  }
  const kind = kindOfType(type);
  if (kind === null) {
    return null;
  }
  return {
    path,
    name,
    date,
    state: st.toUpperCase(),
    type,
    kind,
    level: level === 'precinct' ? 'precinct' : 'county',
    size,
  };
}

/** A blob of a listing: its path and size. */
export type ListedFile = { readonly path: string; readonly size: number | null };

/**
 * The files read for a state: every statewide file of a primary, runoff or special from `fromYear`
 * to `today`, one per election (its date and type words): the precinct file, else the county file.
 * A plain general is left to MEDSL. Two copies of one name keep the first path in byte order.
 */
export function selectFiles(
  listed: readonly ListedFile[],
  state: string,
  opts: { readonly fromYear: number; readonly today: string },
): { files: OpenElectionsFile[]; counts: Map<string, number> } {
  const counts = new Map<string, number>();
  const chosen = new Map<string, OpenElectionsFile>();
  const sorted = [...listed].sort((a, b) => byteOrder(a.path, b.path));
  for (const entry of sorted) {
    if (!entry.path.endsWith('.csv')) {
      continue;
    }
    const file = parseFileName(entry.path, entry.size);
    if (file === null) {
      bump(counts, 'name_other');
      continue;
    }
    if (file.state !== state) {
      bump(counts, 'name_other_state');
      continue;
    }
    if (Number(file.date.slice(0, 4)) < opts.fromYear || file.date > opts.today) {
      bump(counts, 'name_out_of_range');
      continue;
    }
    if (file.type.length === 1 && file.type[0] === 'general') {
      bump(counts, 'general_left_to_medsl');
      continue;
    }
    const election = `${file.date}|${file.type.join('__')}`;
    const held = chosen.get(election);
    if (held === undefined) {
      chosen.set(election, file);
    } else if (held.level === file.level) {
      bump(counts, 'name_duplicate');
    } else if (file.level === 'precinct') {
      chosen.set(election, file);
      bump(counts, 'county_file_unread');
    } else {
      bump(counts, 'county_file_unread');
    }
  }
  const files = [...chosen.values()].sort(
    (a, b) => byteOrder(a.date, b.date) || byteOrder(a.name, b.name),
  );
  return { files, counts };
}

// --- the pin: the head commit of the run day ---

const PinSchema = z.strictObject({
  state: z.string().regex(STATE_CODE),
  repository: z.string().min(1).max(100),
  commit: z.string().regex(COMMIT),
  /** The first day this commit was read as the head. */
  pinned_on: z.string().regex(ISO_DATE),
  /** The last day the head was asked for and was this commit. */
  checked_on: z.string().regex(ISO_DATE),
  /** True when GitHub cut the listing short. */
  truncated: z.boolean(),
  /** Every path of the listing whose base name follows the name rule, any year or type. */
  files: z
    .array(
      z.strictObject({
        path: z.string().min(1).max(PATH_MAX),
        size: z.int().min(0).nullable(),
      }),
    )
    .max(50_000),
});
export type OpenElectionsPin = z.infer<typeof PinSchema>;

const CommitSchema = z.looseObject({ sha: z.string().regex(COMMIT) });
const TreeSchema = z.looseObject({
  truncated: z.boolean(),
  tree: z.array(
    z.looseObject({
      path: z.string(),
      type: z.string(),
      size: z.number().optional(),
    }),
  ),
});

/**
 * The dataset id a state's pin and files are stored under, `<st>-openelections` (D-1030): each
 * state lists, reads and prunes only its own, so housekeeping's two newest editions are counted
 * per state.
 */
export function storeIdOf(state: string): string {
  if (!STATE_CODE.test(state)) {
    throw new Error('a state is two upper-case letters');
  }
  return `${state.toLowerCase()}-${OPENELECTIONS_SOURCE_ID}`;
}

/** The bucket key of a state's pin. */
export function pinKey(state: string): string {
  return bucketKeys.dataset(storeIdOf(state), 'pins', `${state.toLowerCase()}.json`);
}

/**
 * The edition a pin's files are stored under: the day the commit was pinned, then the commit, so
 * the newest pin's edition sorts after every earlier one. `pins` sorts after them all, and is kept.
 */
export function editionOf(pin: Pick<OpenElectionsPin, 'pinned_on' | 'commit'>): string {
  return `${pin.pinned_on}-${pin.commit}`;
}

type JsonAnswer<T> = { ok: true; value: T } | { ok: false; notFound: boolean; detail: string };

async function fetchJson<T>(
  ctx: RunContext,
  url: string,
  schema: z.ZodType<T>,
): Promise<JsonAnswer<T>> {
  const result = await ctx.fetcher.fetch({
    url,
    class: 'api',
    headers: { accept: 'application/vnd.github+json' },
  });
  if (result.kind !== 'ok') {
    const detail =
      result.kind === 'disallowed' || result.kind === 'error' ? result.reason : result.kind;
    return {
      ok: false,
      notFound: result.kind === 'error' && result.status === 404,
      detail,
    };
  }
  const bytes = await ctx.bucket.getBytes(result.cacheKey);
  if (bytes === null) {
    return { ok: false, notFound: false, detail: 'not_cached' };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(Buffer.from(bytes).toString('utf8'));
  } catch {
    return { ok: false, notFound: false, detail: 'not_json' };
  }
  const parsed = schema.safeParse(raw);
  return parsed.success
    ? { ok: true, value: parsed.data }
    : { ok: false, notFound: false, detail: 'unexpected_json' };
}

export type PinResult =
  | {
      readonly status: 'ok';
      readonly pin: OpenElectionsPin;
      /** True when the head could not be asked for today and an earlier day's pin is read. */
      readonly stale: boolean;
      /** True when this call asked GitHub for nothing: today's pin was already recorded. */
      readonly recorded: boolean;
    }
  | { readonly status: 'not_found' | 'failed'; readonly detail: string };

/**
 * The state's repository pinned to the head commit of the run day. The first call of a day asks
 * for the head commit and, when it moved, for the commit's listing; the pin is recorded, so a
 * later run of the same day asks for nothing. When the head cannot be had, an earlier pin is read
 * (`stale`); with none, the state is `not_found` (no repository) or `failed`.
 */
export async function pinRepository(ctx: RunContext, state: string): Promise<PinResult> {
  const key = pinKey(state);
  const previous = await ctx.bucket.getJson(key, PinSchema);
  if (previous !== null && previous.checked_on === ctx.today) {
    return { status: 'ok', pin: previous, stale: false, recorded: true };
  }
  const fallback = (notFound: boolean, detail: string): PinResult => {
    if (previous !== null) {
      ctx.log.warn('openelections.pin_stale', { state, reason: detail });
      return { status: 'ok', pin: previous, stale: true, recorded: false };
    }
    return { status: notFound ? 'not_found' : 'failed', detail };
  };
  const head = await fetchJson(ctx, headCommitUrl(state), CommitSchema);
  if (!head.ok) {
    return fallback(head.notFound, head.detail);
  }
  let pin: OpenElectionsPin;
  if (previous !== null && previous.commit === head.value.sha) {
    pin = { ...previous, checked_on: ctx.today };
  } else {
    const tree = await fetchJson(ctx, treeUrl(state, head.value.sha), TreeSchema);
    if (!tree.ok) {
      return fallback(false, tree.detail);
    }
    const files = tree.value.tree
      .filter(
        (entry) =>
          entry.type === 'blob' &&
          entry.path.length <= PATH_MAX &&
          parseFileName(entry.path) !== null,
      )
      .map((entry) => ({
        path: entry.path,
        size:
          entry.size !== undefined && Number.isInteger(entry.size) && entry.size >= 0
            ? entry.size
            : null,
      }))
      .sort((a, b) => byteOrder(a.path, b.path));
    pin = {
      state,
      repository: `${ORG}/${repositoryName(state)}`,
      commit: head.value.sha,
      pinned_on: ctx.today,
      checked_on: ctx.today,
      truncated: tree.value.truncated,
      files,
    };
  }
  await ctx.bucket.putJson(key, pin, PinSchema);
  return { status: 'ok', pin, stale: false, recorded: false };
}

// --- reading a file into contests ---

export type OpenElectionsContest = {
  readonly state: string;
  readonly date: string;
  readonly kind: ElectionKind;
  /** The file's type words, joined by spaces: `primary runoff`. */
  readonly electionType: string;
  readonly fileName: string;
  readonly level: 'precinct' | 'county';
  /** The office in MEDSL's spelling: upper case, periods dropped, `US PRESIDENT` for President. */
  readonly office: string;
  readonly dataverse: OfficeDataverse;
  /** The office type the office map (or the federal office) gives; null when unmapped. */
  readonly officeTypeId: string | null;
  /** The district as written, trimmed; empty for none. */
  readonly district: string;
  /** The party key of a party primary's contest; null otherwise. */
  readonly partyKey: string | null;
  /** The contest summed over precincts, counties and vote modes. */
  readonly tally: ContestTally;
  /** Always false: OpenElections' files are not the certified canvass (D-1024 ruling 6a). */
  readonly certified: false;
  /** Never used for a derived holder or votes to win: a reported result only. */
  readonly derivable: false;
  readonly credit: typeof OPENELECTIONS_CREDIT;
  /** The file's raw URL at the pinned commit. */
  readonly sourceUrl: string;
  readonly commit: string;
};

export type UnmappedOffice = {
  /** The office string as the files write it. */
  readonly office: string;
  readonly rows: number;
  readonly contests: number;
};

/** A file without the columns read: names the ones it lacks. */
export class OpenElectionsHeaderError extends Error {
  override readonly name = 'OpenElectionsHeaderError';
  readonly missing: readonly string[];

  constructor(missing: readonly string[]) {
    super(`the OpenElections header lacks ${missing.join(', ')}`);
    this.missing = missing;
  }
}

/** A line the CSV parser cannot read; names the line number and never its text. */
export class OpenElectionsFormatError extends Error {
  override readonly name = 'OpenElectionsFormatError';
  readonly line: number | null;

  constructor(line: number | null) {
    super(`malformed OpenElections file${line === null ? '' : ` at line ${String(line)}`}`);
    this.line = line;
  }
}

/** The office map's entries by `<ST>|<office>`. */
export function officeMapIndex(
  rows: readonly {
    readonly state: string;
    readonly office: string;
    readonly office_type_id: string;
  }[],
): ReadonlyMap<string, string> {
  return new Map(rows.map((row) => [`${row.state}|${row.office}`, row.office_type_id]));
}

/** Spaces collapsed and trimmed. */
function clean(value: string | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

/**
 * An office string in MEDSL's spelling: upper case, periods dropped, spaces collapsed;
 * `U.S. House` is `US HOUSE`, and `President` is `US PRESIDENT`.
 */
export function medslOffice(office: string): string {
  const key = clean(office.toUpperCase().replace(/\./g, ''));
  return key === 'PRESIDENT' ? 'US PRESIDENT' : key;
}

/** A district for comparing sources: digits without leading zeros; empty for none, statewide or at large. */
export function districtKey(district: string): string {
  const text = clean(district.toUpperCase());
  if (text === '' || text === 'STATEWIDE' || text === 'AT-LARGE' || text === 'AT LARGE') {
    return '';
  }
  const digits = /^0*(\d+)$/.exec(text)?.[1];
  if (digits !== undefined) {
    return digits === '0' ? '' : digits;
  }
  return text;
}

/** A vote count as a file writes it (`1234`, `1,234`, `12.0`); null for anything else. */
function voteCount(text: string): number | null {
  const value = text.trim();
  if (/^\d{1,3}(,\d{3})+$/.test(value) || /^\d+$/.test(value)) {
    return Number(value.replace(/,/g, ''));
  }
  const whole = /^(\d+)\.0+$/.exec(value)?.[1];
  return whole === undefined ? null : Number(whole);
}

/** A row's votes: its `votes` cell, else the sum of its vote-mode cells; null when neither reads. */
function rowVotes(
  record: Readonly<Record<string, string>>,
  modes: readonly string[],
): number | null {
  const total = record.votes;
  if (total !== undefined && total.trim() !== '') {
    return voteCount(total);
  }
  let sum = 0;
  let seen = false;
  for (const column of modes) {
    const cell = record[column];
    if (cell === undefined || cell.trim() === '') {
      continue;
    }
    const value = voteCount(cell);
    if (value === null) {
      return null;
    }
    sum += value;
    seen = true;
  }
  return seen ? sum : null;
}

type CandidateTotal = { name: string; partyText: string | null; votes: number; writeIn: boolean };

type Accumulator = {
  officeWritten: string;
  office: string;
  district: string;
  partyText: string | null;
  partyKey: string | null;
  counties: Set<string>;
  candidates: Map<string, CandidateTotal>;
  writeInTotal: number;
};

export type FileContests = {
  readonly contests: OpenElectionsContest[];
  /** Rows by what became of them: `rows`, `not_contest`, `not_candidate`, `bad_votes`, `no_office`. */
  readonly counts: Map<string, number>;
  /** Office strings no rule maps, by their MEDSL spelling. */
  readonly unmapped: Map<string, { office: string; rows: number; contests: number }>;
  /** Header columns this reader does not read, by name. */
  readonly otherColumns: readonly string[];
};

export type ReadContext = {
  readonly state: string;
  readonly commit: string;
  readonly sourceUrl: string;
  /** officeMapIndex of data/medsl-office-map.yaml. */
  readonly officeMap: ReadonlyMap<string, string>;
  readonly parties: PartyAliases;
};

const READ_COLUMNS: ReadonlySet<string> = new Set([
  'county',
  'precinct',
  'office',
  'district',
  'party',
  'candidate',
  'votes',
  ...VOTE_MODE_COLUMNS,
]);

function officeOf(
  office: string,
  state: string,
  officeMap: ReadonlyMap<string, string>,
): { dataverse: OfficeDataverse; officeTypeId: string | null } {
  const federal = FEDERAL[office];
  if (federal !== undefined) {
    return federal;
  }
  return { dataverse: 'STATE', officeTypeId: officeMap.get(`${state}|${office}`) ?? null };
}

/**
 * One file's rows to contests: a contest is an office, a district and, in a party primary, the
 * party. Each candidate's votes are summed over the file's precincts, counties and vote modes;
 * aggregated write-in lines go to `writeInTotal`; ballot and voter count lines are no contest.
 * Rejects with OpenElectionsHeaderError or OpenElectionsFormatError on a file it cannot read.
 */
export async function readFileContests(
  body: Readable | Iterable<string | Uint8Array> | AsyncIterable<string | Uint8Array>,
  file: OpenElectionsFile,
  rc: ReadContext,
): Promise<FileContests> {
  const counts = new Map<string, number>();
  const contests = new Map<string, Accumulator>();
  const unmappedRows = new Map<string, { office: string; rows: number }>();
  const seen: { header: string[] | null; checked: boolean } = { header: null, checked: false };
  const parser = parse({
    columns: (names: string[]) => {
      seen.header = names.map((name) => name.trim().toLowerCase());
      return seen.header;
    },
    bom: true,
    skip_empty_lines: true,
    relax_column_count: true,
  });
  const primary = file.type.includes('primary');
  let modes: readonly string[] = [];
  const check = (): void => {
    const names: readonly string[] = seen.header ?? [];
    const missing = ['office', 'candidate'].filter((name) => !names.includes(name));
    modes = VOTE_MODE_COLUMNS.filter((name) => names.includes(name));
    if (!names.includes('votes') && modes.length === 0) {
      missing.push('votes');
    }
    if (missing.length > 0) {
      throw new OpenElectionsHeaderError(missing);
    }
    seen.checked = true;
  };
  const input = body instanceof Readable ? body : Readable.from(body);
  input.on('error', (error) => parser.destroy(error));
  input.pipe(parser);
  try {
    for await (const record of parser as AsyncIterable<Record<string, string>>) {
      if (!seen.checked) {
        check();
      }
      bump(counts, 'rows');
      const officeWritten = clean(record.office);
      if (officeWritten === '') {
        bump(counts, 'no_office');
        continue;
      }
      const office = medslOffice(officeWritten);
      if (NOT_CONTESTS.has(office)) {
        bump(counts, 'not_contest');
        continue;
      }
      const votes = rowVotes(record, modes);
      if (votes === null) {
        bump(counts, 'bad_votes');
        continue;
      }
      const candidateWritten = clean(record.candidate);
      const upper = candidateWritten.toUpperCase();
      if (candidateWritten === '' || NOT_CANDIDATES.has(upper)) {
        bump(counts, 'not_candidate');
        continue;
      }
      const district = clean(record.district);
      const partyText = clean(record.party);
      const contestParty = primary && partyText !== '' ? partyText : null;
      const partyKey = contestParty === null ? null : normaliseParty(contestParty, rc.parties);
      const key = `${office}|${districtKey(district)}|${partyKey ?? ''}`;
      let acc = contests.get(key);
      if (acc === undefined) {
        acc = {
          officeWritten,
          office,
          district,
          partyText: contestParty,
          partyKey,
          counties: new Set(),
          candidates: new Map(),
          writeInTotal: 0,
        };
        contests.set(key, acc);
      }
      const county = clean(record.county);
      if (county !== '') {
        acc.counties.add(county);
      }
      if (officeOf(office, rc.state, rc.officeMap).officeTypeId === null) {
        const known = unmappedRows.get(office) ?? { office: officeWritten, rows: 0 };
        known.rows += 1;
        unmappedRows.set(office, known);
      }
      if (WRITE_IN_TOTALS.has(upper)) {
        acc.writeInTotal += votes;
        continue;
      }
      const writeIn = NAMED_WRITE_IN.test(candidateWritten);
      const name = writeIn ? candidateWritten.replace(NAMED_WRITE_IN, '') : candidateWritten;
      const candidateParty = partyText === '' ? null : partyText;
      const candidateKey = `${name.toUpperCase()}|${candidateParty ?? ''}`;
      const total = acc.candidates.get(candidateKey);
      if (total === undefined) {
        acc.candidates.set(candidateKey, { name, partyText: candidateParty, votes, writeIn });
      } else {
        total.votes += votes;
      }
    }
    if (!seen.checked) {
      check();
    }
  } catch (error) {
    const code = (error as Partial<CsvError> | null)?.code;
    if (typeof code === 'string' && code.startsWith('CSV_')) {
      const line = (error as Partial<CsvError>).lines;
      throw new OpenElectionsFormatError(typeof line === 'number' ? line + 1 : null);
    }
    throw error;
  } finally {
    input.unpipe(parser);
    parser.destroy();
    input.destroy();
  }
  const out: OpenElectionsContest[] = [];
  const unmapped = new Map<string, { office: string; rows: number; contests: number }>();
  for (const [office, known] of unmappedRows) {
    unmapped.set(office, { ...known, contests: 0 });
  }
  for (const acc of contests.values()) {
    if (acc.candidates.size === 0) {
      bump(counts, 'contest_without_candidates');
      continue;
    }
    const mapped = officeOf(acc.office, rc.state, rc.officeMap);
    const missing = unmapped.get(acc.office);
    if (missing !== undefined) {
      missing.contests += 1;
    }
    const candidates = [...acc.candidates.values()].sort(
      (a, b) => b.votes - a.votes || byteOrder(a.name, b.name),
    );
    const [onlyCounty] = acc.counties;
    out.push({
      state: rc.state,
      date: file.date,
      kind: file.kind,
      electionType: file.type.join(' '),
      fileName: file.name,
      level: file.level,
      office: acc.office,
      dataverse: mapped.dataverse,
      officeTypeId: mapped.officeTypeId,
      district: acc.district,
      partyKey: acc.partyKey,
      tally: {
        contestName: acc.officeWritten,
        jurisdictionText: acc.counties.size === 1 && onlyCounty !== undefined ? onlyCounty : null,
        districtText: acc.district === '' ? null : acc.district,
        partyText: acc.partyText,
        electionLabel: file.type.join(' '),
        magnitude: null,
        candidates: candidates.map((candidate) => ({
          name: candidate.name,
          partyText: candidate.partyText,
          votes: candidate.votes,
          writeIn: candidate.writeIn,
        })),
        writeInTotal: acc.writeInTotal,
      },
      certified: false,
      derivable: false,
      credit: OPENELECTIONS_CREDIT,
      sourceUrl: rc.sourceUrl,
      commit: rc.commit,
    });
  }
  out.sort(
    (a, b) =>
      byteOrder(a.office, b.office) ||
      byteOrder(districtKey(a.district), districtKey(b.district)) ||
      byteOrder(a.partyKey ?? '', b.partyKey ?? ''),
  );
  const otherColumns = (seen.header ?? []).filter((name) => !READ_COLUMNS.has(name));
  return { contests: out, counts, unmapped, otherColumns };
}

// --- a state ---

export type FileStatus = {
  readonly name: string;
  readonly status: 'read' | 'failed';
  /** For a failed file: the fetcher's reason, `needs_seed`, `header` or `format`. */
  readonly detail: string | null;
};

export type OpenElectionsStateRead =
  | {
      readonly status: 'ok';
      readonly state: string;
      /** The commit read, recorded in the state's pin. */
      readonly commit: string;
      readonly pinnedOn: string;
      readonly stale: boolean;
      readonly truncated: boolean;
      /** The repository's page at the commit. */
      readonly sourceUrl: string;
      readonly contests: readonly OpenElectionsContest[];
      readonly unmapped: readonly UnmappedOffice[];
      readonly counts: ReadonlyMap<string, number>;
      readonly files: readonly FileStatus[];
    }
  | { readonly status: 'not_found' | 'failed'; readonly state: string; readonly detail: string };

export type OpenElectionsOptions = {
  readonly fromYear?: number;
  /** data/medsl-office-map.yaml; read from the data folder when absent. */
  readonly officeMap?: ReadonlyMap<string, string>;
  /** data/parties.yaml's aliases; read from the data folder when absent. */
  readonly parties?: PartyAliases;
};

/**
 * Every primary, runoff and special file of the state from 2018, at the run day's pinned commit, to
 * contests. A file that cannot be had or read is listed with its reason and the others are read.
 */
export async function loadOpenElectionsState(
  ctx: RunContext,
  state: string,
  opts: OpenElectionsOptions = {},
): Promise<OpenElectionsStateRead> {
  if (!STATE_CODE.test(state)) {
    throw new Error('a state is two upper-case letters');
  }
  const pinned = await pinRepository(ctx, state);
  if (pinned.status !== 'ok') {
    return { status: pinned.status, state, detail: pinned.detail };
  }
  const { pin } = pinned;
  const officeMap = opts.officeMap ?? officeMapIndex(await loadMedslOfficeMap());
  const parties = opts.parties ?? (await loadParties());
  const { files, counts } = selectFiles(pin.files, state, {
    fromYear: opts.fromYear ?? OPENELECTIONS_FROM_YEAR,
    today: ctx.today,
  });
  const contests: OpenElectionsContest[] = [];
  const unmapped = new Map<string, { office: string; rows: number; contests: number }>();
  const statuses: FileStatus[] = [];
  const edition = editionOf(pin);
  const pageUrl = repositoryUrl(state, pin.commit);
  for (const file of files) {
    const url = rawFileUrl(state, pin.commit, file.path);
    const stored = await ensureDatasetFile(ctx, {
      dataset: storeIdOf(state),
      edition,
      url,
      file: file.name,
      sourceUrl: pageUrl,
    });
    if (!('key' in stored)) {
      const detail = 'needsSeed' in stored ? 'needs_seed' : stored.failed;
      statuses.push({ name: file.name, status: 'failed', detail });
      bump(counts, 'file_failed');
      continue;
    }
    let read: FileContests;
    try {
      read = await readFileContests(await openDatasetFile(ctx, stored.key), file, {
        state,
        commit: pin.commit,
        sourceUrl: url,
        officeMap,
        parties,
      });
    } catch (error) {
      if (error instanceof OpenElectionsHeaderError || error instanceof OpenElectionsFormatError) {
        const detail = error instanceof OpenElectionsHeaderError ? 'header' : 'format';
        ctx.log.warn('openelections.file_unread', { state, file: file.name, reason: detail });
        statuses.push({ name: file.name, status: 'failed', detail });
        bump(counts, 'file_failed');
        continue;
      }
      throw error;
    }
    statuses.push({ name: file.name, status: 'read', detail: null });
    bump(counts, 'file_read');
    contests.push(...read.contests);
    for (const [name, value] of read.counts) {
      bump(counts, name, value);
    }
    for (const [office, found] of read.unmapped) {
      const known = unmapped.get(office) ?? { office: found.office, rows: 0, contests: 0 };
      known.rows += found.rows;
      known.contests += found.contests;
      unmapped.set(office, known);
    }
  }
  bump(counts, 'contests', contests.length);
  return {
    status: 'ok',
    state,
    commit: pin.commit,
    pinnedOn: pin.pinned_on,
    stale: pinned.stale,
    truncated: pin.truncated,
    sourceUrl: pageUrl,
    contests,
    unmapped: [...unmapped.values()].sort(
      (a, b) => b.rows - a.rows || byteOrder(a.office, b.office),
    ),
    counts,
    files: statuses,
  };
}

// --- precedence: an official archive or MEDSL wins ---

/** The key a MEDSL row and an OpenElections contest share: date, MEDSL office string and district. */
export function coverKey(c: {
  readonly date: string;
  readonly office: string;
  readonly district: string;
}): string {
  return `${c.date}|${medslOffice(c.office)}|${districtKey(c.district)}`;
}

/** The contests MEDSL rows hold (any stage, any party), by coverKey. */
export function medslCoverKeys(
  rows: Iterable<Pick<MedslRow, 'date' | 'office' | 'district'>>,
): Set<string> {
  const keys = new Set<string>();
  for (const row of rows) {
    keys.add(coverKey(row));
  }
  return keys;
}

/** The offices and dates the results of the official archives (and MEDSL) hold: `<office_key>|<date>`. */
export function resultCoverKeys(
  results: Iterable<Pick<BResult, 'office_key' | 'election_date'>>,
): Set<string> {
  const keys = new Set<string>();
  for (const row of results) {
    keys.add(`${row.office_key}|${row.election_date}`);
  }
  return keys;
}

/**
 * The contests no other source covers. A contest is skipped when MEDSL holds a row of its date,
 * office and district, or when an official archive (or MEDSL) holds a result of the office it
 * resolves to on its date, whatever the party. `officeKeyOf` resolves a contest to its office's
 * slug, or null when it reaches none.
 */
export function selectUncovered(
  contests: readonly OpenElectionsContest[],
  covered: {
    readonly medsl: ReadonlySet<string>;
    readonly results: ReadonlySet<string>;
    readonly officeKeyOf: (contest: OpenElectionsContest) => string | null;
  },
): { kept: OpenElectionsContest[]; skipped: { medsl: number; official: number } } {
  const kept: OpenElectionsContest[] = [];
  const skipped = { medsl: 0, official: 0 };
  for (const contest of contests) {
    if (covered.medsl.has(coverKey(contest))) {
      skipped.medsl += 1;
      continue;
    }
    const officeKey = covered.officeKeyOf(contest);
    if (officeKey !== null && covered.results.has(`${officeKey}|${contest.date}`)) {
      skipped.official += 1;
      continue;
    }
    kept.push(contest);
  }
  return { kept, skipped };
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function bump(counts: Map<string, number>, name: string, by = 1): void {
  counts.set(name, (counts.get(name) ?? 0) + by);
}
