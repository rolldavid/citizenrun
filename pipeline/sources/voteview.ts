// Voteview's roll calls, member votes and members per Congress (PIPE-records-congress steps
// 1, 2 and 5 for the facts they give). Each file's header must equal the `fields` its
// data/sources.yaml entry recorded; no name or party column is ever read (INV-72).
import { congressMeasureKey, rollCallKey } from '@citizenrun/shared/record';
import type { CongressMeasureType } from '@citizenrun/shared/record';
import { parse } from 'csv-parse/sync';
import type { SourceEntry } from '../lib/data-files.ts';
import type { RunContext } from '../lib/runner.ts';
import { DatasetUnavailableError, ensureDatasetFile } from './dataset.ts';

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
export const MEMBER_COLUMNS: readonly string[] = ['congress', 'chamber', 'icpsr', 'bioguide_id'];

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

  constructor(dataset: string, missing: readonly string[], extra: readonly string[]) {
    super(
      `the ${dataset} header differs from its recorded fields: missing ${missing.join(', ') || 'none'}; extra ${extra.join(', ') || 'none'}`,
    );
    this.dataset = dataset;
    this.missing = missing;
    this.extra = extra;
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
    throw new VoteviewHeaderError(dataset, missing, extra);
  }
  return parse<Record<string, string>>(text, {
    columns: true,
    bom: true,
    skip_empty_lines: true,
    relax_column_count: false,
  });
}

function int(value: string | undefined): number {
  if (value === undefined || !/^\d+$/.test(value)) {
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
      out.push({
        congress: int(row['congress']),
        chamber,
        icpsr: int(row['icpsr']),
        bioguideId: bioguide === '' ? null : bioguide,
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
