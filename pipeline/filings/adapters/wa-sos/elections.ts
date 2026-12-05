// The election a VoteWA candidate list is for. A list carries no election date per row: the date
// comes from the election dropdown's label, matched to Washington's elections in s04-expand.
import { addDays } from '@citizenrun/rules';
import type { ElectionKind } from '@citizenrun/shared';
import type { ParseContext } from '../../types.ts';

/** How far back a list stays exported: a primary list is kept until after certification, so `advanced` arrives. */
export const WA_EXPORT_LOOKBACK_DAYS = 60;

const MONTHS: Readonly<Record<string, number>> = {
  january: 1,
  february: 2,
  march: 3,
  april: 4,
  may: 5,
  june: 6,
  july: 7,
  august: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12,
};

const NUMERIC_DATE = /(?<!\d)(\d{1,2})\/(\d{1,2})\/(\d{4})(?!\d)/;
const WRITTEN_DATE =
  /\b(january|february|march|april|may|june|july|august|september|october|november|december)\s+(\d{1,2}),?\s+(\d{4})(?!\d)/i;
const YEAR = /(?<!\d)(\d{4})(?!\d)/;

/** The kinds a label's words name, in the order the kind tie-break uses. */
const KIND_WORDS: readonly { readonly kind: ElectionKind; readonly word: RegExp }[] = [
  { kind: 'primary', word: /\bprimary\b/i },
  { kind: 'general', word: /\bgeneral\b/i },
  { kind: 'special', word: /\bspecial\b/i },
];

/** 'YYYY-MM-DD' for a real calendar date, else null. */
function isoDate(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date.toISOString().slice(0, 10);
}

/** The date written in a label (`M/D/YYYY` or `Month D, YYYY`), or null. */
function dateInLabel(label: string): string | null {
  const numeric = NUMERIC_DATE.exec(label);
  if (numeric !== null) {
    return isoDate(Number(numeric[3]), Number(numeric[1]), Number(numeric[2]));
  }
  const written = WRITTEN_DATE.exec(label);
  if (written !== null) {
    const month = MONTHS[(written[1] ?? '').toLowerCase()];
    return month === undefined ? null : isoDate(Number(written[3]), month, Number(written[2]));
  }
  return null;
}

/** The one kind the label's words name; null for none or for words naming several kinds. */
function kindInLabel(label: string): ElectionKind | null {
  const named = KIND_WORDS.filter((entry) => entry.word.test(label));
  return named.length === 1 ? (named[0]?.kind ?? null) : null;
}

/** The value with the most votes; ties go to the one `before` orders first. */
function mostCommon<T>(values: readonly T[], before: (a: T, b: T) => number): T | null {
  const counts = new Map<T, number>();
  for (const value of values) {
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  let best: T | null = null;
  let bestCount = 0;
  for (const [value, count] of counts) {
    if (count > bestCount || (count === bestCount && best !== null && before(value, best) < 0)) {
      best = value;
      bestCount = count;
    }
  }
  return best;
}

const KIND_ORDER: readonly ElectionKind[] = KIND_WORDS.map((entry) => entry.kind);

function kindOrder(a: ElectionKind, b: ElectionKind): number {
  const rank = (kind: ElectionKind): number => {
    const index = KIND_ORDER.indexOf(kind);
    return index === -1 ? KIND_ORDER.length : index;
  };
  return rank(a) - rank(b);
}

function dateOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The election a VoteWA list is for, from its dropdown label and the state's elections; null when it cannot be placed. */
export function resolveWaElection(
  label: string | null,
  parse: ParseContext,
): { date: string; kind: ElectionKind } | null {
  if (label === null) {
    return null;
  }
  const kind = kindInLabel(label);
  const date = dateInLabel(label);
  if (date !== null) {
    if (kind !== null) {
      return { date, kind };
    }
    const onDate = parse.elections
      .filter((election) => election.date === date)
      .map((election) => election.kind);
    const common = mostCommon(onDate, kindOrder);
    return common === null ? null : { date, kind: common };
  }
  const year = YEAR.exec(label)?.[1];
  if (kind === null || year === undefined) {
    return null;
  }
  const dates = parse.elections
    .filter((election) => election.kind === kind && election.date.startsWith(`${year}-`))
    .map((election) => election.date);
  const common = mostCommon(dates, dateOrder);
  return common === null ? null : { date: common, kind };
}

/** The election ids to export: labels that resolve to a date from today - 60 days to the latest WA election date in the context. */
export function electionsToExport(
  options: readonly { id: string; label: string }[],
  parse: ParseContext,
): readonly { id: string; label: string }[] {
  const latest = parse.elections.reduce<string | null>(
    (max, election) => (max === null || election.date > max ? election.date : max),
    null,
  );
  if (latest === null) {
    return [];
  }
  const earliest = addDays(parse.today, -WA_EXPORT_LOOKBACK_DAYS);
  return options.filter((option) => {
    const election = resolveWaElection(option.label, parse);
    return election !== null && election.date >= earliest && election.date <= latest;
  });
}
