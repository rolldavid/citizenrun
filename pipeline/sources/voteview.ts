// Voteview's roll calls, member votes and members per Congress (PIPE-records-congress steps
// 1, 2 and 5 for the facts they give). Each file's header must equal the `fields` its
// data/sources.yaml entry recorded; no name column is ever read, and the members' party code is
// read only to count party tallies (INV-72). No score column is ever read.
import { congressMeasureKey, rollCallKey } from '@citizenrun/shared/record';
import type { CongressMeasureType } from '@citizenrun/shared/record';
import { parse } from 'csv-parse/sync';
import type { SourceEntry } from '../lib/data-files.ts';
import type { RunContext } from '../lib/runner.ts';
import { DatasetUnavailableError, ensureDatasetFile } from './dataset.ts';
import { ensureNewestEdition } from './voteview-edition.ts';

export const SOURCE_IDS = ['voteview-rollcalls', 'voteview-votes', 'voteview-members'] as const;
export const VOTEVIEW_CONGRESSES = [118, 119] as const;
export type VoteviewKind = 'rollcalls' | 'votes' | 'members';

/** The largest Voteview file read (the 118th's votes are about 17 MB). */
const VOTEVIEW_MAX_BYTES = 100_000_000;

export function voteviewUrl(kind: VoteviewKind, congress: number): string {
  return `https://voteview.com/static/data/out/${kind}/HS${String(congress)}_${kind}.csv`;
}

/** The columns read from each file, by name. */
export const ROLLCALL_COLUMNS: readonly string[] = [
  'congress',
  'chamber',
  'rollnumber',
  'date',
  'session',
  'clerk_rollnumber',
  'yea_count',
  'nay_count',
  'bill_number',
  'vote_result',
  'vote_desc',
  'vote_question',
];
export const VOTE_COLUMNS: readonly string[] = [
  'congress',
  'chamber',
  'rollnumber',
  'icpsr',
  'cast_code',
];
export const MEMBER_COLUMNS: readonly string[] = [
  'congress',
  'chamber',
  'icpsr',
  'bioguide_id',
  'party_code',
];

export type VoteviewRollCall = {
  congress: number;
  chamber: 'House' | 'Senate';
  rollnumber: number;
  date: string;
  session: 1 | 2;
  clerkRollnumber: number;
  yea: number;
  nay: number;
  billNumber: string | null;
  voteResult: string;
  voteDesc: string;
  voteQuestion: string;
  rollCallKey: string;
  measureKey: string | null;
};
export type VoteviewVote = {
  congress: number;
  chamber: 'House' | 'Senate';
  rollnumber: number;
  icpsr: number;
  option: 'yes' | 'no' | 'present' | 'not_voting';
};
export type VoteviewMember = {
  congress: number;
  chamber: 'House' | 'Senate' | 'President';
  icpsr: number;
  bioguideId: string | null;
  /** Voteview's party code (100, 200, 328, ...); null when the row has none. */
  partyCode: number | null;
};
export type VoteviewCongress = {
  congress: number;
  rollCalls: readonly VoteviewRollCall[];
  votes: readonly VoteviewVote[];
  members: readonly VoteviewMember[];
  edition: string;
};

/** Rows a parser skipped: a row that breaks a column's form, and a cast code outside PC12B-35. */
export type VoteviewCounts = { bad_row: number; bad_cast_code: number };

export function emptyVoteviewCounts(): VoteviewCounts {
  return { bad_row: 0, bad_cast_code: 0 };
}

/** A header that differs from the recorded `fields`; it names columns, never a row. */
export class VoteviewHeaderError extends Error {
  override readonly name = 'VoteviewHeaderError';
  readonly code = 'voteview_header';
  readonly dataset: string;
  readonly missing: readonly string[];
  readonly extra: readonly string[];
  /** The first column, in header order, that differs from the recorded fields. */
  readonly column: string;

  constructor(
    dataset: string,
    missing: readonly string[],
    extra: readonly string[],
    column: string = missing[0] ?? extra[0] ?? '',
  ) {
    super(
      `the ${dataset} header differs from its recorded fields at ${column}: missing ${missing.join(', ') || 'none'}; extra ${extra.join(', ') || 'none'}`,
    );
    this.dataset = dataset;
    this.missing = missing;
    this.extra = extra;
    this.column = column;
  }
}

/** A dataset entry with no recorded `fields`: the header cannot be checked. */
export class VoteviewFieldsMissingError extends Error {
  override readonly name = 'VoteviewFieldsMissingError';

  constructor(dataset: string) {
    super(`data/sources.yaml has no fields for ${dataset}`);
  }
}

class BadRow extends Error {
  override readonly name = 'BadRow';
}

/** Checks the header line against `fields` and the columns read; returns the rows by name. */
function rowsOf(
  dataset: string,
  csvText: string,
  fields: readonly string[],
  read: readonly string[],
): Record<string, string>[] {
  const text = csvText.replace(/^\uFEFF/, '');
  const newline = text.indexOf('\n');
  const headerLine = (newline === -1 ? text : text.slice(0, newline)).replace(/\r$/, '');
  const header = headerLine.split(',');
  const sameHeader =
    header.length === fields.length && header.every((name, i) => name === fields[i]);
  const unread = read.filter((name) => !header.includes(name));
  if (!sameHeader || unread.length > 0) {
    const missing = [...new Set([...fields.filter((name) => !header.includes(name)), ...unread])];
    const extra = header.filter((name) => !fields.includes(name));
    const at = header.findIndex((name, i) => name !== fields[i]);
    const column =
      at >= 0 ? (header[at] ?? '') : (fields[header.length] ?? missing[0] ?? extra[0] ?? '');
    throw new VoteviewHeaderError(dataset, missing, extra, column);
  }
  return parse<Record<string, string>>(text, {
    columns: true,
    bom: true,
    skip_empty_lines: true,
    relax_column_count: false,
  });
}

/** A whole number, written `200` or, as the 115th Congress's members file writes it, `200.0`. */
function int(value: string | undefined): number {
  if (value === undefined || !/^\d+(?:\.0+)?$/.test(value)) {
    throw new BadRow('not a whole number');
  }
  return Number(value);
}

function chamberOf(value: string | undefined): 'House' | 'Senate' {
  if (value === 'House' || value === 'Senate') {
    return value;
  }
  throw new BadRow('not a chamber');
}

function isoDate(value: string | undefined): string {
  if (value === undefined || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new BadRow('not a date');
  }
  return value;
}

/** Voteview's `bill_number` prefixes, longest first, and the Congress measure type of each. */
const BILL_PREFIXES: readonly (readonly [string, CongressMeasureType])[] = [
  ['HCONRES', 'hconres'],
  ['SCONRES', 'sconres'],
  ['HJRES', 'hjres'],
  ['SJRES', 'sjres'],
  ['HRES', 'hres'],
  ['SRES', 'sres'],
  ['HR', 'hr'],
  ['S', 's'],
];
const BILL_NUMBER = /^(HCONRES|SCONRES|HJRES|SJRES|HRES|SRES|HR|S)(\d+)$/;

/**
 * The measure key of a roll call's `bill_number`, or null for a roll call with no measure (a
 * blank, a nomination `PN…`, an amendment or any other form).
 */
export function measureKeyFromBillNumber(
  congress: number,
  billNumber: string | null,
): string | null {
  if (billNumber === null) {
    return null;
  }
  const match = BILL_NUMBER.exec(billNumber);
  if (match === null) {
    return null;
  }
  const type = BILL_PREFIXES.find(([prefix]) => prefix === match[1])?.[1];
  const number = Number(match[2]);
  if (type === undefined || !Number.isSafeInteger(number) || number < 1) {
    return null;
  }
  return congressMeasureKey(congress, type, number);
}

/** The Congress of a day (a Congress begins on January 3 of an odd year). */
export function currentCongress(today: string): number {
  const year = Number(today.slice(0, 4));
  const congress = Math.floor((year - 1789) / 2) + 1;
  return year % 2 === 1 && today.slice(5) < '01-03' ? congress - 1 : congress;
}

/** The first Congress of the records window, the one in session on 2017-01-03 (D-1024). */
export const RECORDS_FIRST_CONGRESS = 115;

/** The Congresses of the records window: RECORDS_FIRST_CONGRESS through the Congress of `today`. */
export function congressesInWindow(today: string): number[] {
  const out: number[] = [];
  for (let congress = RECORDS_FIRST_CONGRESS; congress <= currentCongress(today); congress += 1) {
    out.push(congress);
  }
  return out;
}

/**
 * A member's option from Voteview's cast code (PC12B-35): 1 yes; 6 no; 7 and 8 present; 9 and the
 * paired and announced codes 2 to 5 not voting; 0 (not a member) and any other code null.
 */
export function memberOption(castCode: number): VoteviewVote['option'] | null {
  switch (castCode) {
    case 1:
      return 'yes';
    case 6:
      return 'no';
    case 7:
    case 8:
      return 'present';
    case 2:
    case 3:
    case 4:
    case 5:
    case 9:
      return 'not_voting';
    default:
      return null;
  }
}

/** `memberOption` under the name the records stage uses. */
export const castOption = memberOption;

export function parseRollcalls(
  csvText: string,
  fields: readonly string[],
  counts: VoteviewCounts = emptyVoteviewCounts(),
): VoteviewRollCall[] {
  const out: VoteviewRollCall[] = [];
  for (const row of rowsOf('voteview-rollcalls', csvText, fields, ROLLCALL_COLUMNS)) {
    try {
      const congress = int(row['congress']);
      const chamber = chamberOf(row['chamber']);
      const session = int(row['session']);
      if (session !== 1 && session !== 2) {
        throw new BadRow('not a session');
      }
      const clerkRollnumber = int(row['clerk_rollnumber']);
      const bill = row['bill_number'] ?? '';
      const billNumber = bill === '' ? null : bill;
      out.push({
        congress,
        chamber,
        rollnumber: int(row['rollnumber']),
        date: isoDate(row['date']),
        session,
        clerkRollnumber,
        yea: int(row['yea_count']),
        nay: int(row['nay_count']),
        billNumber,
        voteResult: row['vote_result'] ?? '',
        voteDesc: row['vote_desc'] ?? '',
        voteQuestion: row['vote_question'] ?? '',
        rollCallKey: rollCallKey({
          chamber: chamber === 'House' ? 'house' : 'senate',
          congress,
          session,
          number: clerkRollnumber,
        }),
        measureKey: measureKeyFromBillNumber(congress, billNumber),
      });
    } catch (error) {
      if (!(error instanceof BadRow) && !(error instanceof RangeError)) {
        throw error;
      }
      counts.bad_row += 1;
    }
  }
  return out;
}

export function parseVotes(
  csvText: string,
  fields: readonly string[],
  counts: VoteviewCounts = emptyVoteviewCounts(),
): VoteviewVote[] {
  const out: VoteviewVote[] = [];
  for (const row of rowsOf('voteview-votes', csvText, fields, VOTE_COLUMNS)) {
    let castCode: number;
    let base: Omit<VoteviewVote, 'option'>;
    try {
      base = {
        congress: int(row['congress']),
        chamber: chamberOf(row['chamber']),
        rollnumber: int(row['rollnumber']),
        icpsr: int(row['icpsr']),
      };
      castCode = int(row['cast_code']);
    } catch (error) {
      if (!(error instanceof BadRow)) {
        throw error;
      }
      counts.bad_row += 1;
      continue;
    }
    const option = memberOption(castCode);
    if (option === null) {
      if (castCode !== 0) {
        counts.bad_cast_code += 1;
      }
      continue;
    }
    out.push({ ...base, option });
  }
  return out;
}

export function parseMembers(
  csvText: string,
  fields: readonly string[],
  counts: VoteviewCounts = emptyVoteviewCounts(),
): VoteviewMember[] {
  const out: VoteviewMember[] = [];
  for (const row of rowsOf('voteview-members', csvText, fields, MEMBER_COLUMNS)) {
    try {
      const chamberText = row['chamber'];
      const chamber = chamberText === 'President' ? 'President' : chamberOf(chamberText);
      const bioguide = row['bioguide_id'] ?? '';
      const party = row['party_code'] ?? '';
      out.push({
        congress: int(row['congress']),
        chamber,
        icpsr: int(row['icpsr']),
        bioguideId: bioguide === '' ? null : bioguide,
        partyCode: party === '' ? null : int(party),
      });
    } catch (error) {
      if (!(error instanceof BadRow)) {
        throw error;
      }
      counts.bad_row += 1;
    }
  }
  return out;
}

/** The person key of a member with a bioguide id (08 PIPE-known-bodies). */
export function memberPersonKey(member: VoteviewMember): string | null {
  return member.bioguideId === null ? null : `bioguide:${member.bioguideId}`;
}

function recordedFields(sources: readonly SourceEntry[], dataset: string): readonly string[] {
  const fields = sources.find((entry) => entry.id === dataset)?.fields;
  if (fields === undefined) {
    throw new VoteviewFieldsMissingError(dataset);
  }
  return fields;
}

async function readKind(
  ctx: RunContext,
  kind: VoteviewKind,
  congress: number,
  edition: string,
): Promise<string> {
  const dataset = `voteview-${kind}`;
  const result = await ensureDatasetFile(ctx, {
    dataset,
    edition,
    url: voteviewUrl(kind, congress),
    file: `HS${String(congress)}_${kind}.csv`,
    maxBytes: VOTEVIEW_MAX_BYTES,
  });
  if (!('key' in result)) {
    throw new DatasetUnavailableError(
      dataset,
      'needsSeed' in result ? 'needs_seed' : result.failed,
    );
  }
  const bytes = await ctx.bucket.getBytes(result.key);
  if (bytes === null) {
    throw new DatasetUnavailableError(dataset, 'not_stored');
  }
  return Buffer.from(bytes).toString('utf8');
}

/**
 * Downloads (conditionally) and parses one Congress's three files. The files are re-issued as
 * votes arrive, so the edition is the day of the run.
 */
export async function loadVoteview(
  ctx: RunContext,
  congress: (typeof VOTEVIEW_CONGRESSES)[number],
  sources: readonly SourceEntry[],
): Promise<VoteviewCongress> {
  const edition = `${String(congress)}-${ctx.today}`;
  const counts = emptyVoteviewCounts();
  const rollCalls = parseRollcalls(
    await readKind(ctx, 'rollcalls', congress, edition),
    recordedFields(sources, 'voteview-rollcalls'),
    counts,
  );
  const votes = parseVotes(
    await readKind(ctx, 'votes', congress, edition),
    recordedFields(sources, 'voteview-votes'),
    counts,
  );
  const members = parseMembers(
    await readKind(ctx, 'members', congress, edition),
    recordedFields(sources, 'voteview-members'),
    counts,
  );
  ctx.log.info('voteview.read', {
    congress,
    rollCalls: rollCalls.length,
    votes: votes.length,
    members: members.length,
    badRows: counts.bad_row,
    badCastCodes: counts.bad_cast_code,
  });
  return { congress, rollCalls, votes, members, edition };
}

/** One stored Voteview file of a Congress, or nothing when the source has no such file yet. */
export type VoteviewDownload =
  | { readonly kind: 'ok'; readonly key: string; readonly edition: string; readonly fresh: boolean }
  | { readonly kind: 'not_found' };

/**
 * One Voteview file through PIPE-fetch (class `dataset`), conditional on the newest stored
 * edition, to `datasets/voteview-<kind>/<edition>/HS<congress>_<kind>.csv`, the edition being the
 * file's Last-Modified day; a 304 reuses the newest stored edition. A 404 is `not_found`; any
 * other failure throws DatasetUnavailableError.
 */
export async function downloadVoteview(
  ctx: RunContext,
  kind: VoteviewKind,
  congress: number,
): Promise<VoteviewDownload> {
  return ensureNewestEdition(ctx, {
    dataset: `voteview-${kind}`,
    file: `HS${String(congress)}_${kind}.csv`,
    url: voteviewUrl(kind, congress),
    maxBytes: VOTEVIEW_MAX_BYTES,
  });
}

export type VoteviewCongressFiles =
  | { readonly kind: 'empty'; readonly congress: number }
  | {
      readonly kind: 'ok';
      readonly congress: number;
      readonly rollCalls: readonly VoteviewRollCall[];
      readonly votes: readonly VoteviewVote[];
      readonly members: readonly VoteviewMember[];
      /** The edition read of each file, by dataset id. */
      readonly editions: Readonly<Record<string, string>>;
      readonly counts: VoteviewCounts;
    };

/**
 * The three files of one Congress for the records stage, each header checked against its
 * recorded fields (VoteviewHeaderError: the blocking `voteview_header` gate). When `mayBeEmpty`
 * (the newest Congress, before all three files are published) a 404 for any of the three files
 * is treated as an empty Congress; any other 404 throws DatasetUnavailableError.
 */
export async function readVoteviewCongress(
  ctx: RunContext,
  congress: number,
  sources: readonly SourceEntry[],
  mayBeEmpty: boolean,
): Promise<VoteviewCongressFiles> {
  const counts = emptyVoteviewCounts();
  const editions: Record<string, string> = {};
  const texts: Record<VoteviewKind, string> = { rollcalls: '', votes: '', members: '' };
  for (const kind of ['rollcalls', 'votes', 'members'] as const) {
    const dataset = `voteview-${kind}`;
    const got = await downloadVoteview(ctx, kind, congress);
    if (got.kind === 'not_found') {
      if (mayBeEmpty) {
        ctx.log.info('voteview.congress_file_missing', { congress, dataset });
        return { kind: 'empty', congress };
      }
      throw new DatasetUnavailableError(dataset, 'not_found');
    }
    const bytes = await ctx.bucket.getBytes(got.key);
    if (bytes === null) {
      throw new DatasetUnavailableError(dataset, 'not_stored');
    }
    editions[dataset] = got.edition;
    texts[kind] = Buffer.from(bytes).toString('utf8');
  }
  const rollCalls = parseRollcalls(
    texts.rollcalls,
    recordedFields(sources, 'voteview-rollcalls'),
    counts,
  );
  const votes = parseVotes(texts.votes, recordedFields(sources, 'voteview-votes'), counts);
  const members = parseMembers(texts.members, recordedFields(sources, 'voteview-members'), counts);
  return { kind: 'ok', congress, rollCalls, votes, members, editions, counts };
}
