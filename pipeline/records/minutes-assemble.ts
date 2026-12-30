// The assembly of one minutes text (PIPE-records-minutes step 5, D-942 O-Q): the two passes'
// answers become items only when every quote grounds in the exact text sent (V1), the passes
// agree item by item and member by member (V2), the motion is final (V3), a unanimous item has a
// grounded attendance (V4), a stated tally adds up (V5), the text is no scan (V6), each name votes
// once within the body's seats (V7), the meeting date is known (V8); long titles are cut (V9).
// Anything else is counted by why and dropped, never guessed. Pure: no clock, network or bucket.
import type { MinutesItem, MinutesOption, MinutesOutput } from '@citizenrun/ai';
import type { VoteBasis } from '@citizenrun/shared/kinds';
import { isQuoteGrounded, skeletonKey, textKeys, valueInQuote } from '../extract/grounding.ts';
import type { TextKeys } from '../extract/grounding.ts';
import { isAttendanceOnly } from '../sources/legistar-model.ts';
import { cutAtSpace } from './local-rows.ts';
import {
  cutAtWord,
  minutesMotionKind,
  minutesNameKey,
  ocrSuspect,
  statedTally,
} from './minutes-validity.ts';

/** T-roll_calls' bounds of a minutes roll call's vote sentence. */
export const SOURCE_QUOTE_MIN = 20;
export const SOURCE_QUOTE_MAX = 1200;
/** V9: a title quote over this many characters is cut as matter titles are (T-measures). */
export const MINUTES_TITLE_MAX = 2000;
/** V4: the outcome sentence and the attendance sentence are joined by this. */
export const QUOTE_JOIN = ' … ';

/** The reasons an item or a text is dropped, each counted. */
export type MinutesDropReason =
  | 'ungrounded'
  | 'one_pass'
  | 'pass_disagreement'
  | 'not_final'
  | 'unanimous_without_attendance'
  | 'tally_mismatch'
  | 'ocr_suspect'
  | 'duplicate_name'
  | 'too_many_voters'
  | 'no_date'
  | 'no_votes'
  | 'no_votes_quote'
  | 'attendance_only'
  | 'quote_short'
  | 'quote_long';

/** One member's recorded vote, the name as pass A printed it. */
export type AssembledVote = {
  readonly name: string;
  readonly option: MinutesOption;
  /** Whether this individual vote was printed by name or worked out from attendance/tally. */
  readonly voteBasis?: VoteBasis;
};

/** One kept item of a minutes text. */
export type AssembledItem = {
  /** Pass A's ordinal: with the text's hash, the item's key. */
  readonly ordinal: number;
  readonly itemLabel: string | null;
  /** The title quote, cut by V9. */
  readonly title: string;
  /** The title quote whole, for the tag document. */
  readonly titleWhole: string;
  readonly motionQuote: string;
  readonly outcome: 'passed' | 'failed' | 'unclear';
  readonly outcomeQuote: string;
  readonly unanimous: boolean;
  /** Whether votes were printed by name (`named`) or worked out from a tally/attendance (`tally_derived`). */
  readonly voteBasis?: VoteBasis;
  readonly votes: readonly AssembledVote[];
  /** The roll call's `source_quote`: the votes sentence, or V4's outcome and attendance sentences. */
  readonly sourceQuote: string;
  readonly meetingDate: string;
  /** The item's title, motion and outcome sentences, one a line: the item's paragraph. */
  readonly paragraph: string;
};

export type AssembleOptions = {
  /** The document's date from its link, or null. */
  readonly documentDate: string | null;
  /** The run's day; a meeting after it is not read. */
  readonly today: string;
  /** The first day of MINUTES_WINDOW_MONTHS before the run. */
  readonly windowFrom: string;
  /** The body's seats (its offices' seats summed); null when unknown, and V7's seat test is then not made. */
  readonly seats: number | null;
};

export type AssembledAttendance = {
  readonly present: readonly string[];
  readonly absent: readonly string[];
  readonly quote: string;
};

export type AssembledText = {
  readonly items: readonly AssembledItem[];
  readonly dropped: Readonly<Partial<Record<MinutesDropReason, number>>>;
  /** Counts that drop nothing: `title_cut`, the attendance's outcome. */
  readonly counts: Readonly<Record<string, number>>;
  /** True when every item either pass read paired, grounded and agreed (the meeting counts toward listing). */
  readonly agreed: boolean;
  /** The meeting date used, or null. */
  readonly meetingDate: string | null;
  /** The two-pass agreed, quote-grounded attendance block for the meeting, or null. */
  readonly attendance: AssembledAttendance | null;
};

function bump(counts: Record<string, number>, key: string, by = 1): void {
  counts[key] = (counts[key] ?? 0) + by;
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** The date one pass read, when it is a real day and its quote grounds and states it. */
function passDate(output: MinutesOutput, keys: TextKeys): string | null {
  const date = output.meeting_date;
  const quote = output.meeting_date_quote;
  if (date === null || quote === null || !ISO.test(date)) return null;
  if (Number.isNaN(Date.parse(`${date}T00:00:00Z`))) return null;
  if (!isQuoteGrounded(quote, keys)) return null;
  // The date's format check of PIPE-grounding step 3: the quote states that month and day.
  return valueInQuote('election_date', date, quote) ? date : null;
}

/** V8: the grounded date both passes do not contradict, in the window; else the document's date. */
function meetingDateOf(
  a: MinutesOutput,
  b: MinutesOutput,
  keys: TextKeys,
  options: AssembleOptions,
): string | null {
  const inWindow = (date: string | null): date is string =>
    date !== null && date >= options.windowFrom && date <= options.today;
  const da = passDate(a, keys);
  const db = passDate(b, keys);
  const grounded = da !== null && db !== null ? (da === db ? da : null) : (da ?? db);
  if (inWindow(grounded)) return grounded;
  return inWindow(options.documentDate) ? options.documentDate : null;
}

function nameSet(names: readonly string[]): string {
  return [...new Set(names.map(minutesNameKey))].sort().join('\u0000');
}

/** The meeting's attendance: both passes list it, both quotes ground, and they agree on the names. */
function attendanceOf(
  a: MinutesOutput,
  b: MinutesOutput,
  keys: TextKeys,
  counts: Record<string, number>,
): AssembledAttendance | null {
  if (a.attendance === null && b.attendance === null) return null;
  if (a.attendance === null || b.attendance === null) {
    bump(counts, 'attendance_one_pass');
    return null;
  }
  if (!isQuoteGrounded(a.attendance.quote, keys) || !isQuoteGrounded(b.attendance.quote, keys)) {
    bump(counts, 'attendance_ungrounded');
    return null;
  }
  if (
    nameSet(a.attendance.present) !== nameSet(b.attendance.present) ||
    nameSet(a.attendance.absent) !== nameSet(b.attendance.absent)
  ) {
    bump(counts, 'attendance_disagreement');
    return null;
  }
  bump(counts, 'attendance_grounded');
  return a.attendance;
}

type Span = readonly [number, number];

/** Where a quote sits in the text's skeleton, searched from `from` first; null when absent. */
function locate(quote: string, keys: TextKeys, from: number): Span | null {
  const skeleton = skeletonKey(quote);
  if (skeleton === '') return null;
  let at = keys.skeleton.indexOf(skeleton, from);
  if (at < 0) at = keys.skeleton.indexOf(skeleton);
  return at < 0 ? null : [at, at + skeleton.length];
}

/** The span of an item's motion quote, read after its title where the title is found. */
function motionSpan(item: MinutesItem, keys: TextKeys): Span | null {
  const title = locate(item.title_quote, keys, 0);
  return locate(item.motion_quote, keys, title?.[0] ?? 0);
}

function overlaps(a: Span, b: Span): boolean {
  return a[0] < b[1] && b[0] < a[1];
}

/** V1: every quote of the item grounds in the text. */
function itemGrounded(item: MinutesItem, keys: TextKeys): boolean {
  const quotes = [item.title_quote, item.motion_quote, item.outcome_quote];
  if (item.votes_quote !== null) quotes.push(item.votes_quote);
  return quotes.every((quote) => isQuoteGrounded(quote, keys));
}

/** Each printed name's options, by its compared form. */
function votesByName(item: MinutesItem): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const vote of item.votes) {
    const key = minutesNameKey(vote.name);
    const list = out.get(key) ?? [];
    list.push(vote.option);
    out.set(key, list.sort());
  }
  return out;
}

/** V2: the same outcome, the same unanimous flag, and for every name either lists the same options. */
function passesAgree(a: MinutesItem, b: MinutesItem): boolean {
  if (a.outcome !== b.outcome || a.unanimous !== b.unanimous) return false;
  const va = votesByName(a);
  const vb = votesByName(b);
  if (va.size !== vb.size) return false;
  for (const [name, options] of va) {
    const other = vb.get(name);
    if (other === undefined || other.join(',') !== options.join(',')) return false;
  }
  return true;
}

/** The pairs of A and B items whose motion quotes sit at overlapping spans, with the unpaired. */
function pairItems(
  a: readonly MinutesItem[],
  b: readonly MinutesItem[],
  keys: TextKeys,
): { pairs: [MinutesItem, MinutesItem][]; unpaired: MinutesItem[] } {
  const spansB = b.map((item) => motionSpan(item, keys));
  const used = new Set<number>();
  const pairs: [MinutesItem, MinutesItem][] = [];
  const unpaired: MinutesItem[] = [];
  for (const item of [...a].sort((x, y) => x.ordinal - y.ordinal)) {
    const span = motionSpan(item, keys);
    const at =
      span === null
        ? -1
        : spansB.findIndex((other, i) => !used.has(i) && other !== null && overlaps(span, other));
    const partner = at < 0 ? undefined : b[at];
    if (partner === undefined) {
      unpaired.push(item);
      continue;
    }
    used.add(at);
    pairs.push([item, partner]);
  }
  b.forEach((item, i) => {
    if (!used.has(i)) unpaired.push(item);
  });
  return { pairs, unpaired };
}

/** V4: a unanimous item's rows from the attendance: present `yes`, absent `absent`, named abstainers as printed. */
function unanimousVotes(item: MinutesItem, attendance: AssembledAttendance): AssembledVote[] {
  const named = new Map(item.votes.map((vote) => [minutesNameKey(vote.name), vote]));
  const out: AssembledVote[] = [];
  const seen = new Set<string>();
  for (const name of attendance.present) {
    const key = minutesNameKey(name);
    const vote = named.get(key);
    const explicitException = vote !== undefined && vote.option !== 'yes';
    out.push({
      name,
      option: explicitException ? vote.option : 'yes',
      voteBasis: explicitException ? 'named' : 'tally_derived',
    });
    seen.add(key);
  }
  for (const name of attendance.absent) {
    out.push({ name, option: 'absent', voteBasis: 'tally_derived' });
    seen.add(minutesNameKey(name));
  }
  for (const vote of item.votes) {
    if (!seen.has(minutesNameKey(vote.name))) {
      out.push({ name: vote.name, option: vote.option, voteBasis: 'named' });
    }
  }
  return out;
}

function codePoints(value: string): number {
  return Array.from(value).length;
}

type Judged = { readonly kept: AssembledItem } | { readonly dropped: MinutesDropReason };

/** V3 to V9 on one agreed pair; V1 and V2 are the caller's. */
function judgePair(
  a: MinutesItem,
  attendance: AssembledAttendance | null,
  meetingDate: string | null,
  options: AssembleOptions,
  counts: Record<string, number>,
): Judged {
  // V3: final motions only.
  if (minutesMotionKind(a.motion_quote) !== 'passage') return { dropped: 'not_final' };
  // V4: a unanimous item with no recorded yes or no takes its rows from the attendance.
  const recorded = a.votes.some((vote) => vote.option === 'yes' || vote.option === 'no');
  let votes: AssembledVote[];
  let sourceQuote: string;
  let voteBasis: VoteBasis;
  if (a.unanimous && !recorded) {
    if (attendance === null) return { dropped: 'unanimous_without_attendance' };
    votes = unanimousVotes(a, attendance);
    sourceQuote = cutAtWord(`${a.outcome_quote}${QUOTE_JOIN}${attendance.quote}`, SOURCE_QUOTE_MAX);
    voteBasis = 'tally_derived';
  } else {
    if (a.votes.length === 0) return { dropped: 'no_votes' };
    if (a.votes_quote === null) return { dropped: 'no_votes_quote' };
    votes = a.votes.map((vote) => ({ name: vote.name, option: vote.option, voteBasis: 'named' }));
    sourceQuote = a.votes_quote;
    voteBasis = 'named';
  }
  // A list with no yes and no no is attendance, never a vote.
  if (isAttendanceOnly(votes.map((vote) => vote.option))) return { dropped: 'attendance_only' };
  // V5: a stated tally adds up, and the side that won is the larger.
  const yes = votes.filter((vote) => vote.option === 'yes').length;
  const no = votes.filter((vote) => vote.option === 'no').length;
  const tally = statedTally(a.outcome_quote);
  if (tally !== null && (tally.yes !== yes || tally.no !== no))
    return { dropped: 'tally_mismatch' };
  if ((a.outcome === 'passed' && yes <= no) || (a.outcome === 'failed' && yes > no)) {
    return { dropped: 'tally_mismatch' };
  }
  // V7: one vote a name, and no more voters than seats.
  const names = votes.map((vote) => minutesNameKey(vote.name));
  if (new Set(names).size !== names.length) return { dropped: 'duplicate_name' };
  if (options.seats !== null && votes.length > options.seats) return { dropped: 'too_many_voters' };
  // V8: the meeting date.
  if (meetingDate === null) return { dropped: 'no_date' };
  // The vote sentence fits roll_calls_source_quote_check.
  const length = codePoints(sourceQuote);
  if (length < SOURCE_QUOTE_MIN) return { dropped: 'quote_short' };
  if (length > SOURCE_QUOTE_MAX) return { dropped: 'quote_long' };
  // V9: a long title is cut.
  const title = cutAtSpace(a.title_quote, MINUTES_TITLE_MAX);
  if (title.cut) bump(counts, 'title_cut');
  return {
    kept: {
      ordinal: a.ordinal,
      itemLabel: a.item_label,
      title: title.text,
      titleWhole: a.title_quote,
      motionQuote: a.motion_quote,
      outcome: a.outcome,
      outcomeQuote: a.outcome_quote,
      unanimous: a.unanimous,
      voteBasis,
      votes,
      sourceQuote,
      meetingDate,
      paragraph: [a.title_quote, a.motion_quote, a.outcome_quote].join('\n'),
    },
  };
}

/**
 * The items of one minutes text that both passes read alike and that every validity rule keeps,
 * in pass A's ordinal order, with the count of each reason an item was dropped. A text whose
 * layer reads like a scan (V6) gives no item.
 */
export function assembleMinutes(
  text: string,
  findingsA: MinutesOutput,
  findingsB: MinutesOutput,
  options: AssembleOptions,
): AssembledText {
  const dropped: Partial<Record<MinutesDropReason, number>> = {};
  const counts: Record<string, number> = {};
  const drop = (reason: MinutesDropReason): void => {
    dropped[reason] = (dropped[reason] ?? 0) + 1;
  };
  if (ocrSuspect(text)) {
    drop('ocr_suspect');
    return { items: [], dropped, counts, agreed: false, meetingDate: null, attendance: null };
  }
  const keys = textKeys(text);
  const meetingDate = meetingDateOf(findingsA, findingsB, keys, options);
  const attendance = attendanceOf(findingsA, findingsB, keys, counts);
  const { pairs, unpaired } = pairItems(findingsA.items, findingsB.items, keys);
  let agreed = true;
  for (const item of unpaired) {
    agreed = false;
    drop(itemGrounded(item, keys) ? 'one_pass' : 'ungrounded');
  }
  const items: AssembledItem[] = [];
  for (const [a, b] of pairs) {
    // V1: every quote of both passes grounds.
    if (!itemGrounded(a, keys) || !itemGrounded(b, keys)) {
      agreed = false;
      drop('ungrounded');
      continue;
    }
    // V2: both passes read the item alike.
    if (!passesAgree(a, b)) {
      agreed = false;
      drop('pass_disagreement');
      continue;
    }
    const judged = judgePair(a, attendance, meetingDate, options, counts);
    if ('dropped' in judged) {
      drop(judged.dropped);
      continue;
    }
    items.push(judged.kept);
  }
  return { items, dropped, counts, agreed, meetingDate, attendance };
}
