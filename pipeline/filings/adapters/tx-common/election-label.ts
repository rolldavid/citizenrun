// The election a Texas list part is for. A Texas list names its election in an option or page
// title, not per row: the label gives a year, a kind, a party for a party primary and sometimes a
// date, matched to Texas's elections in s04-expand. Texas party primaries are separate elections
// per party, so a primary row's election carries its label's party.
import type { ElectionKind } from '@citizenrun/shared';
import { filingParty } from '../../status-map.ts';
import type { ParseContext } from '../../types.ts';
import { normaliseTxOfficeText } from './office-text.ts';

export type TxElectionLabel = {
  readonly year: number;
  readonly kind: ElectionKind;
  readonly party: string | null;
  readonly date: string | null;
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

const NUMERIC_DATE = /(?<!\d)(\d{1,2})\/(\d{1,2})\/(\d{4})(?!\d)/u;
const WRITTEN_DATE =
  /\b(january|february|march|april|may|june|july|august|september|october|november|december)\s+(\d{1,2}),?\s+(\d{4})(?!\d)/iu;
const YEAR = /(?<!\d)(\d{4})(?!\d)/u;

/** The kinds a label's words name, tried in this order; the first that matches wins. */
const KIND_WORDS: readonly { readonly kind: ElectionKind; readonly word: RegExp }[] = [
  { kind: 'primary_runoff', word: /\bPRIMARY RUNOFF\b/u },
  { kind: 'primary', word: /\bPRIMARY\b/u },
  { kind: 'general_runoff', word: /\bRUNOFF\b/u },
  { kind: 'special', word: /\bSPECIAL\b/u },
  { kind: 'general', word: /\b(?:GENERAL|UNIFORM|CONSTITUTIONAL AMENDMENT)\b/u },
];

/** The party words a Texas primary label writes before PRIMARY. */
const PRIMARY_PARTIES: ReadonlySet<string> = new Set([
  'REPUBLICAN',
  'DEMOCRATIC',
  'LIBERTARIAN',
  'GREEN',
]);
const WORD_BEFORE_PRIMARY = /\b([A-Z]+) PRIMARY\b/u;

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

/** Pure: an election option or page title as the source writes it; null when no rule reads it. */
export function parseTxElectionLabel(label: string): TxElectionLabel | null {
  const words = normaliseTxOfficeText(label);
  const kind = KIND_WORDS.find((entry) => entry.word.test(words))?.kind;
  if (kind === undefined) {
    return null;
  }
  const date = dateInLabel(label);
  const year =
    date === null ? Number(YEAR.exec(label)?.[1] ?? Number.NaN) : Number(date.slice(0, 4));
  if (!Number.isInteger(year)) {
    return null;
  }
  let party: string | null = null;
  if (kind === 'primary' || kind === 'primary_runoff') {
    const word = WORD_BEFORE_PRIMARY.exec(words)?.[1];
    if (word !== undefined && PRIMARY_PARTIES.has(word)) {
      party = filingParty(word);
    }
  }
  return { year, kind, party, date };
}

/**
 * The election of a row: with an office, that office's election in parse.elections with the
 * label's year, kind and party (and date when the label has one); without one, the date shared by
 * every Texas election of that year, kind and party (and date); null when the label is null,
 * nothing matches, or the matches do not share one date.
 */
export function resolveTxElection(
  label: TxElectionLabel | null,
  officeSlug: string | null,
  parse: ParseContext,
): { readonly date: string; readonly kind: ElectionKind; readonly party: string | null } | null {
  if (label === null) {
    return null;
  }
  const year = `${String(label.year)}-`;
  const dates = new Set(
    parse.elections
      .filter(
        (election) =>
          (officeSlug === null || election.officeSlug === officeSlug) &&
          election.date.startsWith(year) &&
          election.kind === label.kind &&
          election.party === label.party &&
          (label.date === null || election.date === label.date),
      )
      .map((election) => election.date),
  );
  const [date] = dates;
  return dates.size === 1 && date !== undefined
    ? { date, kind: label.kind, party: label.party }
    : null;
}
