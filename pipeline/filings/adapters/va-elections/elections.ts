// The election a Virginia list page is for. A page carries no election date per row: it comes from
// the page's label (its link text on the index, or its heading), matched to Virginia's elections in
// the parse context. Virginia's parties may nominate without a primary (PIPE-adapter-va), so a
// general-election page is the normal case for many offices; no primary is ever inferred.
import type { ElectionKind } from '@citizenrun/shared';
import { filingParty } from '../../status-map.ts';
import type { ContestElection, ParseContext } from '../../types.ts';

/** What a page label says about its election; null fields are not stated. */
export type VaElectionLabel = {
  readonly year: number;
  readonly month: number | null;
  readonly date: string | null;
  readonly kind: ElectionKind | null;
  readonly party: string | null;
};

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
const YEAR_FIRST_WRITTEN_DATE =
  /(?<!\d)(\d{4})[\s_-]+(january|february|march|april|may|june|july|august|september|october|november|december)[\s_-]+(\d{1,2})(?:st|nd|rd|th)?\b(?!\d)/i;
const MONTH_WORD =
  /\b(january|february|march|april|may|june|july|august|september|october|november|december)\b/i;
const YEAR = /(?<!\d)(\d{4})(?!\d)/;
const PARTY_PRIMARY = /\b(democratic|republican|libertarian|green)\b.*\bprimary\b/i;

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

/** The date written in a label (`M/D/YYYY`, `Month D, YYYY`, or `YYYY Month D`), or null. */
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
  const yearFirst = YEAR_FIRST_WRITTEN_DATE.exec(label);
  if (yearFirst !== null) {
    const month = MONTHS[(yearFirst[2] ?? '').toLowerCase()];
    return month === undefined ? null : isoDate(Number(yearFirst[1]), month, Number(yearFirst[3]));
  }
  return null;
}

/** The kind the label's words name: Special when named, else Primary or General (`Gen` as the pages abbreviate it) when exactly one is named. */
function kindInLabel(label: string): ElectionKind | null {
  if (/\bspecial\b/i.test(label)) {
    return 'special';
  }
  const primary = /\bprimary\b/i.test(label);
  const general = /\b(?:general|gen)\b/i.test(label);
  if (primary === general) {
    return null;
  }
  return primary ? 'primary' : 'general';
}

/** Pure: what a page label states; null when it names no year. */
export function parseVaLabel(label: string): VaElectionLabel | null {
  const normalized = label.replaceAll('_', ' ');
  const date = dateInLabel(normalized);
  const yearText = date === null ? YEAR.exec(normalized)?.[1] : date.slice(0, 4);
  if (yearText === undefined) {
    return null;
  }
  const monthWord = MONTH_WORD.exec(normalized)?.[1];
  const month =
    date === null
      ? monthWord === undefined
        ? null
        : (MONTHS[monthWord.toLowerCase()] ?? null)
      : Number(date.slice(5, 7));
  const kind = kindInLabel(normalized);
  const partyWord = kind === 'primary' ? PARTY_PRIMARY.exec(normalized)?.[1] : undefined;
  return {
    year: Number(yearText),
    month,
    date,
    kind,
    party: partyWord === undefined ? null : filingParty(partyWord),
  };
}

/** True when the election falls on the label's date, or in its year and month. */
function onLabel(election: ContestElection, label: VaElectionLabel): boolean {
  if (label.date !== null) {
    return election.date === label.date;
  }
  if (Number(election.date.slice(0, 4)) !== label.year) {
    return false;
  }
  return label.month === null || Number(election.date.slice(5, 7)) === label.month;
}

function matches(election: ContestElection, label: VaElectionLabel): boolean {
  return (
    onLabel(election, label) &&
    (label.kind === null || election.kind === label.kind) &&
    (label.party === null || election.party === label.party)
  );
}

type Resolved = {
  readonly date: string;
  readonly kind: ElectionKind;
  readonly party: string | null;
};

/** The one value every item gives, or null when they give none or several. */
function shared<T>(values: readonly T[]): T | null {
  const distinct = [...new Set(values)];
  return distinct.length === 1 ? (distinct[0] ?? null) : null;
}

/** Without an office: the one date (and kind) every matching Virginia election shares. */
function stateElection(label: VaElectionLabel, parse: ParseContext): Resolved | null {
  const found = parse.elections.filter((election) => matches(election, label));
  let date = label.date ?? shared(found.map((election) => election.date));
  if (date === null && label.kind === 'special' && label.month !== null) {
    // A special election held concurrently on a scheduled election day (e.g. "2026 November ...
    // Special Election") is not pre-listed as a special in parse.elections; take the one shared
    // election date for that year and month.
    const sameMonth = parse.elections.filter((election) => onLabel(election, label));
    date = shared(sameMonth.map((election) => election.date));
  }
  const kind = label.kind ?? shared(found.map((election) => election.kind));
  if (date === null || kind === null) {
    return null;
  }
  return { date, kind, party: label.party };
}

/**
 * The election of a page's row: with an office, that office's one election the label names (when
 * several match and the label names no party, the one with no party); without an office, or when the
 * office has no such election, the date and kind every matching Virginia election shares. Null when
 * the label cannot be read or nothing places it.
 */
export function resolveVaElection(
  label: string,
  officeSlug: string | null,
  parse: ParseContext,
): Resolved | null {
  const parsed = parseVaLabel(label);
  if (parsed === null) {
    return null;
  }
  if (officeSlug !== null) {
    const own = parse.elections.filter(
      (election) => election.officeSlug === officeSlug && matches(election, parsed),
    );
    const picked = own.length === 1 ? own : own.filter((election) => election.party === null);
    const [one] = picked;
    if (picked.length === 1 && one !== undefined) {
      return { date: one.date, kind: one.kind, party: one.party };
    }
  }
  return stateElection(parsed, parse);
}
