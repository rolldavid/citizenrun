// MEDSL's 2018 primary precinct returns and its national 2018 local general file, read as sources
// of the results history (D-1024, D-1016, D-1017 A1).
//
// The primaries come from the lab's `primary-precinct-returns` repository, read at a pinned commit:
// the national 2018 file, only for the states its README lists as complete for 2018, and only on
// the dates the file holds for them. The lab publishes no Dataverse release of these returns, so
// the file is checked against the MD5 of its CSV as read at that commit. Rows are written out in
// the by-state MEDSL layout with the stage `PRI` (a primary) or `PRI RUNOFF` (a primary runoff), so
// the results stage reads them as it reads every MEDSL year.
//
// The local general file is MEDSL's "Local Precinct-Level Returns 2018" (doi:10.7910/DVN/CHYXUP),
// behind the Dataverse guestbook, so it is read only once the owner has seeded it
// (OI-medsl-guestbook) and only when the seeded file is the pinned one. Nothing here requests it.
//
// Precedence: an official certified archive wins on a contest both cover (officialFirst).
import { createHash } from 'node:crypto';
import { createInterface } from 'node:readline';
import type { BResult } from '@citizenrun/shared';
import { parse as parseSync } from 'csv-parse/sync';
import { bucketKeys } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import { listZip, openZipEntry } from '../lib/zip.ts';
import { datasetTempFile, ensureDatasetFile, readEditionRecord } from './dataset.ts';
import { MedslFormatError, MedslHeaderError } from './medsl.ts';
import type { MedslYearSource } from './medsl.ts';

export const SOURCE_IDS = ['medsl-primary-precinct-2018', 'medsl-local-precinct-2018'] as const;

/** The release of the 2018 primary returns read: the repository's one national file of the year. */
export type MedslPrimaryRelease = {
  readonly datasetId: string;
  readonly repository: string;
  /** Pinned: the head of `master`, last pushed on 2021-04-26. */
  readonly commit: string;
  /** The zipped file's path in the repository. */
  readonly path: string;
  /** The archive's one member. */
  readonly member: string;
  /** The MD5 of the member's CSV at the pinned commit. */
  readonly md5: string;
  /** The day of the pinned commit, the edition the file is stored under. */
  readonly edition: string;
};

export const MEDSL_PRIMARY_2018: MedslPrimaryRelease = Object.freeze({
  datasetId: 'medsl-primary-precinct-2018',
  repository: 'MEDSL/primary-precinct-returns',
  commit: 'ad791b6359cfbabd9ee15f2c2e5e96fb47653aa2',
  path: '2018/2018_precinct_primary.csv.zip',
  member: '2018_precinct_primary.csv',
  md5: '742775ac1a9670a0577c9efee2951a98',
  edition: '2021-04-26',
});

/** One state the README lists as complete for 2018. */
export type MedslPrimaryState = {
  /** The day the README says the state was added. */
  readonly added: string;
  /** The election dates the file holds for the state; a row of any other date is not read. */
  readonly dates: readonly string[];
  /**
   * Set when the state's rows are not read: `file_date` when the date the file gives every row of
   * the state is not the day of the state's 2018 primary.
   */
  readonly held?: 'file_date';
};

/**
 * The README's 2018 states at the pinned commit, each with the day it was added and the dates the
 * file holds for it. The file holds no other state. Arizona's rows are all dated 2018-08-02 and
 * Delaware's 2018-09-10, which are not those states' primary days, so both are held until the file
 * or a ruling gives their dates.
 */
export const MEDSL_PRIMARY_2018_STATES: Readonly<Record<string, MedslPrimaryState>> = Object.freeze(
  {
    AK: { added: '2020-05-25', dates: ['2018-08-21'] },
    AZ: { added: '2020-03-08', dates: ['2018-08-02'], held: 'file_date' },
    CT: { added: '2020-04-18', dates: ['2018-08-14'] },
    DC: { added: '2020-05-12', dates: ['2018-06-19'] },
    DE: { added: '2020-08-04', dates: ['2018-09-10'], held: 'file_date' },
    FL: { added: '2021-03-23', dates: ['2018-08-28'] },
    HI: { added: '2020-04-15', dates: ['2018-08-11'] },
    KS: { added: '2020-07-12', dates: ['2018-08-07'] },
    MA: { added: '2020-05-04', dates: ['2018-09-04'] },
    MD: { added: '2020-06-17', dates: ['2018-06-26'] },
    MN: { added: '2020-05-01', dates: ['2018-08-14'] },
    MT: { added: '2020-07-19', dates: ['2018-06-05'] },
    NC: { added: '2020-07-16', dates: ['2018-05-08', '2018-06-26'] },
    NV: { added: '2020-04-19', dates: ['2018-06-12'] },
    OH: { added: '2020-03-16', dates: ['2018-05-08'] },
    OK: { added: '2021-02-09', dates: ['2018-06-26', '2018-08-28'] },
    SC: { added: '2020-09-12', dates: ['2018-06-12', '2018-06-26'] },
    TN: { added: '2020-05-05', dates: ['2018-08-02'] },
    VA: { added: '2020-03-08', dates: ['2018-06-12'] },
    WI: { added: '2021-01-12', dates: ['2018-02-20', '2018-08-14'] },
  },
);

/** The columns of the primary file this reader needs; `votes_` is read when present. */
export const MEDSL_PRIMARY_COLUMNS = [
  'precinct',
  'office',
  'district',
  'candidate',
  'party_detailed',
  'party_simplified',
  'mode',
  'votes',
  'county_name',
  'county_fips',
  'jurisdiction_name',
  'jurisdiction_fips',
  'dataverse',
  'year',
  'stage',
  'state_po',
  'special',
  'writein',
  'date',
] as const;

/**
 * South Carolina's rows leave `votes` blank and write the count in this column; for a row with a
 * blank `votes` it is the row's count.
 */
export const MEDSL_PRIMARY_SPARE_VOTES = 'votes_';

/** The by-state MEDSL layout the primary rows are written out in. */
export const MEDSL_PRIMARY_OUTPUT_COLUMNS = [
  'year',
  'stage',
  'special',
  'state_po',
  'office',
  'district',
  'candidate',
  'party_detailed',
  'party_simplified',
  'writein',
  'votes',
  'magnitude',
  'date',
  'dataverse',
  'mode',
  'county_fips',
  'county_name',
  'jurisdiction_fips',
  'jurisdiction_name',
  'precinct',
] as const;

/** A primary row's stage as written out. */
export type MedslPrimaryStage = 'PRI' | 'PRI RUNOFF';

/** Why a row of the state is not written out. */
export type MedslPrimarySkip = {
  skip: 'date_not_listed' | 'special_primary' | 'stage' | 'masked' | 'bad_votes';
};

export type MedslHistorySource = MedslYearSource & {
  /** Rows withheld before the ordinary precinct reader sees the file. */
  readonly skipped?: ReadonlyMap<MedslPrimarySkip['skip'], number>;
};

/**
 * The file's stage values (`pri`, `PRI`, `pri runoff`, `runoff`, `pri, runoff`) as a primary or a
 * primary runoff; null for anything else. Every row of the file is of a primary, so a runoff in it
 * is a primary runoff.
 */
export function primaryStage(value: string): MedslPrimaryStage | null {
  const words = value
    .toUpperCase()
    .split(/[^A-Z]+/)
    .filter((word) => word !== '');
  if (words.length === 1 && words[0] === 'PRI') {
    return 'PRI';
  }
  if (words.at(-1) === 'RUNOFF' && words.every((word) => word === 'PRI' || word === 'RUNOFF')) {
    return 'PRI RUNOFF';
  }
  return null;
}

/** The election kind of a written-out stage. */
export function medslPrimaryKind(stage: string): 'primary' | 'primary_runoff' | null {
  return stage === 'PRI' ? 'primary' : stage === 'PRI RUNOFF' ? 'primary_runoff' : null;
}

function collapse(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

const WHOLE = /^\d+(\.0+)?$/;
const MASKED = /^-\d+(\.0+)?$/;

/** The header line's names; MedslFormatError when it cannot be read. */
function headerOf(line: string): string[] {
  try {
    const records: string[][] = parseSync(line.replace(/^\uFEFF/, ''), { relax_quotes: false });
    return (records[0] ?? []).map((name) => name.trim());
  } catch {
    throw new MedslFormatError(1);
  }
}

/**
 * The fields of one line of a comma-separated file, with RFC 4180 quoting; null when a quoted field
 * is not closed or is followed by anything but a comma.
 */
export function splitCsvLine(line: string): string[] | null {
  const fields: string[] = [];
  let at = 0;
  for (;;) {
    if (line.startsWith('"', at)) {
      let value = '';
      at += 1;
      for (;;) {
        const quote = line.indexOf('"', at);
        if (quote === -1) {
          return null;
        }
        value += line.slice(at, quote);
        if (line.startsWith('"', quote + 1)) {
          value += '"';
          at = quote + 2;
          continue;
        }
        at = quote + 1;
        break;
      }
      fields.push(value);
      if (at === line.length) {
        return fields;
      }
      if (!line.startsWith(',', at)) {
        return null;
      }
      at += 1;
    } else {
      const comma = line.indexOf(',', at);
      if (comma === -1) {
        fields.push(line.slice(at));
        return fields;
      }
      fields.push(line.slice(at, comma));
      at = comma + 1;
    }
  }
}

/**
 * The header line and the records of one state, read line by line. Both files write `state_po`
 * as a bare upper-case code, so a line is split only when it holds the code between commas (or
 * quoted, first or last), and kept when its `state_po` is the state. Throws MedslHeaderError naming the
 * missing columns of `required`, and MedslFormatError on a line of the state that cannot be read.
 */
async function* stateRecords(
  lines: AsyncIterable<string>,
  state: string,
  required: readonly string[],
): AsyncIterable<
  { headerLine: string } | { line: string; record: Readonly<Record<string, string>> }
> {
  const iterator = lines[Symbol.asyncIterator]();
  const first = await iterator.next();
  if (first.done === true) {
    throw new MedslHeaderError([...required]);
  }
  const header = headerOf(first.value);
  const names = new Set(header);
  const missing = required.filter((column) => !names.has(column));
  if (missing.length > 0) {
    throw new MedslHeaderError(missing);
  }
  yield { headerLine: first.value };
  const stateColumn = header.indexOf('state_po');
  const bare = `,${state},`;
  const quoted = `"${state}"`;
  const last = `,${state}`;
  const lead = `${state},`;
  let number = 1;
  for (;;) {
    const next = await iterator.next();
    if (next.done === true) {
      return;
    }
    number += 1;
    const line = next.value;
    if (
      !line.includes(bare) &&
      !line.includes(quoted) &&
      !line.endsWith(last) &&
      !line.startsWith(lead)
    ) {
      continue;
    }
    const values = splitCsvLine(line);
    if (values === null) {
      throw new MedslFormatError(number);
    }
    if ((values[stateColumn] ?? '').trim().toUpperCase() !== state) {
      continue;
    }
    const record: Record<string, string> = {};
    header.forEach((name, i) => {
      record[name] = values[i] ?? '';
    });
    yield { line, record };
  }
}

/** The contest a primary row counts towards: date, stage, office, district and party. */
function contestKey(record: Readonly<Record<string, string>>, stage: MedslPrimaryStage): string {
  const field = (name: string): string => collapse(record[name] ?? '').toUpperCase();
  return [field('date'), stage, field('office'), field('district'), field('party_simplified')].join(
    '|',
  );
}

/** The row's count as written: `votes`, or the spare column when `votes` is blank. */
function votesText(record: Readonly<Record<string, string>>): string {
  const votes = (record['votes'] ?? '').trim();
  return votes === '' ? (record[MEDSL_PRIMARY_SPARE_VOTES] ?? '').trim() : votes;
}

/**
 * The contests of one state whose count is masked in some row (Nevada and Kansas write a hidden
 * or missing count as -1): their totals are not known, so none of their rows is read.
 */
export async function maskedPrimaryContests(
  lines: AsyncIterable<string>,
  state: string,
): Promise<ReadonlySet<string>> {
  const masked = new Set<string>();
  for await (const item of stateRecords(lines, state, MEDSL_PRIMARY_COLUMNS)) {
    if (!('record' in item)) {
      continue;
    }
    const stage = primaryStage(item.record['stage'] ?? '');
    if (stage !== null && MASKED.test(votesText(item.record))) {
      masked.add(contestKey(item.record, stage));
    }
  }
  return masked;
}

/**
 * The state's rows of the primary file as records of MEDSL_PRIMARY_OUTPUT_COLUMNS, or why each is
 * left out. A state the table does not list, or holds, gives nothing. The file has no `magnitude`
 * column, so it is written blank: the number of nominees is not in the file.
 */
export async function* readMedslPrimaryRecords(
  lines: AsyncIterable<string>,
  state: string,
  masked: ReadonlySet<string>,
  states: Readonly<Record<string, MedslPrimaryState>> = MEDSL_PRIMARY_2018_STATES,
): AsyncIterable<{ record: Readonly<Record<string, string>> } | MedslPrimarySkip> {
  const listed = states[state];
  if (listed === undefined || listed.held !== undefined) {
    return;
  }
  const dates = new Set(listed.dates);
  for await (const item of stateRecords(lines, state, MEDSL_PRIMARY_COLUMNS)) {
    if (!('record' in item)) {
      continue;
    }
    const raw = item.record;
    const field = (name: string): string => collapse(raw[name] ?? '');
    if (!dates.has(field('date')) || field('year') !== field('date').slice(0, 4)) {
      yield { skip: 'date_not_listed' };
      continue;
    }
    const stage = primaryStage(field('stage'));
    if (stage === null) {
      yield { skip: 'stage' };
      continue;
    }
    // A special primary is neither the regular primary nor a special election, and no election
    // kind names it.
    if (field('special').toUpperCase() === 'TRUE') {
      yield { skip: 'special_primary' };
      continue;
    }
    if (masked.has(contestKey(raw, stage))) {
      yield { skip: 'masked' };
      continue;
    }
    const votes = votesText(raw);
    if (!WHOLE.test(votes)) {
      yield { skip: 'bad_votes' };
      continue;
    }
    yield {
      record: {
        year: field('year'),
        stage,
        special: field('special'),
        state_po: state,
        office: field('office'),
        district: field('district'),
        candidate: field('candidate'),
        party_detailed: field('party_detailed'),
        party_simplified: field('party_simplified'),
        writein: field('writein'),
        votes,
        magnitude: '',
        date: field('date'),
        dataverse: field('dataverse').toUpperCase(),
        mode: field('mode').toUpperCase(),
        county_fips: field('county_fips'),
        county_name: field('county_name'),
        jurisdiction_fips: field('jurisdiction_fips'),
        jurisdiction_name: field('jurisdiction_name'),
        precinct: field('precinct'),
      },
    };
  }
}

/** One CSV field, quoted when it holds a comma, a quote or a line break. */
function csvField(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/**
 * The state's primary rows as lines of the by-state MEDSL layout: the header, then one line per
 * row read. The masked contests are found once, on the first call.
 */
export function primaryLines(
  lines: () => AsyncIterable<string>,
  state: string,
  states: Readonly<Record<string, MedslPrimaryState>> = MEDSL_PRIMARY_2018_STATES,
  skipped?: Map<MedslPrimarySkip['skip'], number>,
): () => AsyncIterable<string> {
  let masked: Promise<ReadonlySet<string>> | null = null;
  return async function* written(): AsyncIterable<string> {
    masked ??= maskedPrimaryContests(lines(), state);
    const known = await masked.catch((error: unknown) => {
      masked = null;
      throw error;
    });
    // Each pass reads the same rows for mode checks, aggregation or local placement.
    skipped?.clear();
    yield MEDSL_PRIMARY_OUTPUT_COLUMNS.join(',');
    for await (const item of readMedslPrimaryRecords(lines(), state, known, states)) {
      if ('skip' in item) {
        skipped?.set(item.skip, (skipped.get(item.skip) ?? 0) + 1);
      } else {
        yield MEDSL_PRIMARY_OUTPUT_COLUMNS.map((name) => csvField(item.record[name] ?? '')).join(
          ',',
        );
      }
    }
  };
}

/** The raw URL of the release's file at its pinned commit. */
export function primaryFileUrl(release: MedslPrimaryRelease): string {
  return `https://raw.githubusercontent.com/${release.repository}/${release.commit}/${release.path}`;
}

/** The repository's page of the release's folder at its pinned commit, kept as the source. */
export function primarySourceUrl(release: MedslPrimaryRelease): string {
  const folder = release.path.split('/').slice(0, -1).join('/');
  return `https://github.com/${release.repository}/tree/${release.commit}/${folder}`;
}

/** The zipped file is about 25 MB. */
const PRIMARY_MAX_BYTES = 100_000_000;

/** Each stored key checked in a run: true when its member has the release's MD5. */
const checkedKeys = new WeakMap<RunContext, Map<string, boolean>>();

async function memberMd5(ctx: RunContext, key: string, member: string): Promise<string | null> {
  const temp = await datasetTempFile(ctx, key, '.zip');
  try {
    const entries = await listZip(temp.path);
    if (!entries.some((entry) => entry.name === member)) {
      return null;
    }
    const hash = createHash('md5');
    for await (const chunk of await openZipEntry(temp.path, member)) {
      hash.update(chunk as Buffer);
    }
    return hash.digest('hex');
  } finally {
    await temp.remove();
  }
}

function zipMemberLines(ctx: RunContext, key: string, member: string): () => AsyncIterable<string> {
  return async function* lines(): AsyncIterable<string> {
    const temp = await datasetTempFile(ctx, key, '.zip');
    try {
      yield* createInterface({ input: await openZipEntry(temp.path, member), crlfDelay: Infinity });
    } finally {
      await temp.remove();
    }
  };
}

/**
 * The state's 2018 primary rows as a MEDSL year source. A state the README does not list as
 * complete is `not_found` with `not_complete`, and a held state with its reason; neither makes a
 * request. The file is downloaded through ensureDatasetFile and read only when its CSV has the
 * release's MD5; another file is deleted and is `needs_seed` with `file_differs`.
 */
export async function loadMedslPrimary2018(
  ctx: RunContext,
  state: string,
  release: MedslPrimaryRelease = MEDSL_PRIMARY_2018,
  states: Readonly<Record<string, MedslPrimaryState>> = MEDSL_PRIMARY_2018_STATES,
): Promise<MedslHistorySource> {
  const { datasetId } = release;
  const listed = states[state];
  if (listed === undefined) {
    return { status: 'not_found', datasetId, detail: 'not_complete' };
  }
  if (listed.held !== undefined) {
    return { status: 'not_found', datasetId, detail: listed.held };
  }
  const url = primaryFileUrl(release);
  const sourceUrl = primarySourceUrl(release);
  const file = release.path.split('/').at(-1) ?? release.path;
  const result = await ensureDatasetFile(ctx, {
    dataset: datasetId,
    edition: release.edition,
    url,
    file,
    sourceUrl,
    maxBytes: PRIMARY_MAX_BYTES,
  });
  if ('needsSeed' in result) {
    return { status: 'needs_seed', datasetId, detail: `not_the_file;url=${url}` };
  }
  if ('failed' in result) {
    return { status: 'failed', datasetId, detail: `${result.failed};url=${url}` };
  }
  let checked = checkedKeys.get(ctx);
  if (checked === undefined) {
    checked = new Map();
    checkedKeys.set(ctx, checked);
  }
  let matches = checked.get(result.key);
  if (matches === undefined) {
    const md5 = await memberMd5(ctx, result.key, release.member).catch(() => null);
    matches = md5 === release.md5.toLowerCase();
    checked.set(result.key, matches);
    if (!matches) {
      // Deleted, so the next run fetches it whole instead of keeping it through a 304.
      await ctx.bucket.delete([result.key]);
    }
  }
  if (!matches) {
    return { status: 'needs_seed', datasetId, detail: `file_differs;url=${url}` };
  }
  const skipped = new Map<MedslPrimarySkip['skip'], number>();
  return {
    status: 'ok',
    datasetId,
    edition: release.edition,
    sourceUrl,
    skipped,
    lines: primaryLines(zipMemberLines(ctx, result.key, release.member), state, states, skipped),
  };
}

/** MEDSL's national 2018 local general file, as the owner seeds it. */
export type MedslLocalRelease = {
  readonly datasetId: string;
  readonly doi: string;
  /** The Dataverse release date, which Dataverse readers use as the edition. */
  readonly edition: string;
  readonly file: string;
  /** The Dataverse's MD5 of the file. */
  readonly md5: string;
  /** The SHA-256 of that same file, which the seeded edition record must list. */
  readonly sha256: string;
  readonly bytes: number;
  readonly sourceUrl: string;
};

export const MEDSL_LOCAL_2018: MedslLocalRelease = Object.freeze({
  datasetId: 'medsl-local-precinct-2018',
  doi: 'doi:10.7910/DVN/CHYXUP',
  edition: '2022-11-03',
  file: 'LOCAL_precinct_general.csv',
  md5: '3c19700261adcd2019a096c6fd826008',
  sha256: 'f0e64baaa9001e3de5bdf1911692b6705b415fda56afaaf453bf7bc22d5ff5b0',
  bytes: 342_978_543,
  sourceUrl: 'https://doi.org/10.7910/DVN/CHYXUP',
});

/** The local file's columns, in its order (version 1.1). */
export const MEDSL_LOCAL_2018_COLUMNS = [
  'precinct',
  'office',
  'party_detailed',
  'party_simplified',
  'mode',
  'votes',
  'county_name',
  'county_fips',
  'jurisdiction_name',
  'jurisdiction_fips',
  'candidate',
  'district',
  'magnitude',
  'dataverse',
  'year',
  'stage',
  'state',
  'special',
  'writein',
  'state_po',
  'state_fips',
  'state_cen',
  'state_ic',
  'date',
  'readme_check',
] as const;

/** The 32 states the local file holds rows of. */
export const MEDSL_LOCAL_2018_STATES: ReadonlySet<string> = new Set([
  'AL',
  'AZ',
  'CO',
  'CT',
  'DC',
  'DE',
  'FL',
  'HI',
  'IA',
  'IL',
  'KY',
  'LA',
  'MD',
  'ME',
  'MI',
  'MN',
  'MS',
  'MT',
  'NC',
  'NH',
  'NJ',
  'NV',
  'OH',
  'OK',
  'OR',
  'RI',
  'TX',
  'VA',
  'VT',
  'WA',
  'WV',
  'WY',
]);

/**
 * One state's lines of a national file: its header line as written, then each of the state's lines
 * as written. Throws MedslHeaderError naming the missing columns of `required`.
 */
export function stateLines(
  lines: () => AsyncIterable<string>,
  state: string,
  required: readonly string[],
): () => AsyncIterable<string> {
  return async function* filtered(): AsyncIterable<string> {
    for await (const item of stateRecords(lines(), state, required)) {
      yield 'line' in item ? item.line : item.headerLine;
    }
  };
}

/** The text lines of a stored object. */
function storedLines(ctx: RunContext, key: string): () => AsyncIterable<string> {
  return async function* lines(): AsyncIterable<string> {
    const found = await ctx.bucket.getStream(key);
    if (found === null) {
      throw new MedslFormatError(null);
    }
    yield* createInterface({ input: found.body, crlfDelay: Infinity });
  };
}

/**
 * The state's 2018 local general rows as a MEDSL year source, from the file the owner seeded
 * (`datasets seed`); nothing is fetched, because the Dataverse serves the file only behind its
 * guestbook. With no seeded file the source is `needs_seed` with `guestbook`; a seeded file that
 * is not the release's (by the SHA-256 its edition record lists) is `needs_seed` with
 * `file_differs`; a state the file has no rows of is `not_found`.
 */
export async function loadMedslLocal2018(
  ctx: RunContext,
  state: string,
  release: MedslLocalRelease = MEDSL_LOCAL_2018,
  states: ReadonlySet<string> = MEDSL_LOCAL_2018_STATES,
): Promise<MedslYearSource> {
  const { datasetId } = release;
  if (!states.has(state)) {
    return { status: 'not_found', datasetId, detail: 'no_rows' };
  }
  const where = `file=${release.file};doi=${release.doi}`;
  const record = await readEditionRecord(ctx, datasetId, release.edition);
  const listed = record?.files.find((entry) => entry.name === release.file);
  const key = bucketKeys.dataset(datasetId, release.edition, release.file);
  if (record?.seeded !== true || listed === undefined || (await ctx.bucket.head(key)) === null) {
    return { status: 'needs_seed', datasetId, detail: `guestbook;${where}` };
  }
  if (listed.sha256 !== release.sha256 || listed.bytes !== release.bytes) {
    return { status: 'needs_seed', datasetId, detail: `file_differs;${where}` };
  }
  return {
    status: 'ok',
    datasetId,
    edition: release.edition,
    sourceUrl: release.sourceUrl,
    lines: stateLines(storedLines(ctx, key), state, MEDSL_LOCAL_2018_COLUMNS),
  };
}

/**
 * The sources this module adds to the results history of a state from `fromYear` on: the 2018
 * primaries and the 2018 local general file, or none from 2019 on.
 */
export async function loadMedslHistorySources(
  ctx: RunContext,
  state: string,
  fromYear: number,
): Promise<readonly MedslHistorySource[]> {
  if (fromYear > 2018) {
    return [];
  }
  return [await loadMedslPrimary2018(ctx, state), await loadMedslLocal2018(ctx, state)];
}

/**
 * The MEDSL rows no official certified archive covers (D-1017 A1): on a contest both give, the
 * certified official row wins and the MEDSL row is left out. An uncertified official row covers
 * nothing. `covered` counts the MEDSL rows left out.
 */
export function officialFirst(
  medsl: readonly BResult[],
  official: readonly Pick<BResult, 'source_key' | 'certified'>[],
): { rows: readonly BResult[]; covered: number } {
  const certified = new Set(official.filter((row) => row.certified).map((row) => row.source_key));
  const rows = medsl.filter((row) => !certified.has(row.source_key));
  return { rows, covered: medsl.length - rows.length };
}
