// The election a Kentucky list part is for, and the election date of a row. The Secretary of
// State's filings page names its election in its election selector ("2027 Primary Election"); the
// county clerk filings page names none, so a row's election there follows from its filing: a
// candidate of a party that nominates by primary who files in the primary's filing period files
// for that primary, every other candidate for the next regular November election. Dates are the
// context's elections of that kind, with the regular election days of KRS 118.025 beside them.
import type { ElectionKind } from '@citizenrun/shared';
import {
  MONDAY,
  TUESDAY,
  addDays,
  firstWeekdayAfter,
  nthWeekdayOfMonth,
  novemberElectionDay,
} from '@citizenrun/rules';
import type { ParseContext } from '../../types.ts';

export type KyElectionLabel = { readonly year: number; readonly kind: ElectionKind };

/** The kinds a label's words name, tried in this order; the first that matches wins. */
const KIND_WORDS: readonly { readonly kind: ElectionKind; readonly word: RegExp }[] = [
  { kind: 'primary', word: /\bprimary\b/u },
  { kind: 'special', word: /\bspecial\b/u },
  { kind: 'general', word: /\b(?:general|regular)\b/u },
];

const LABEL = /^(\d{4})\s+(.*\belection)$/u;

/** A selector option's text (`2027 Primary Election`) as its year and kind; null for any other text. */
export function parseKyElectionLabel(label: string): KyElectionLabel | null {
  const match = LABEL.exec(label.replace(/\s+/gu, ' ').trim().toLowerCase());
  if (match === null) {
    return null;
  }
  const words = match[2] ?? '';
  const found = KIND_WORDS.find((entry) => entry.word.test(words));
  return found === undefined ? null : { year: Number(match[1]), kind: found.kind };
}

/** The parties that nominate by primary in Kentucky (KRS 118.015's political parties with a primary). */
export const KY_PRIMARY_PARTIES: ReadonlySet<string> = new Set(['democratic', 'republican']);

/**
 * The regular election days of a year: the primary on the first Tuesday after the third Monday in
 * May (KRS 118.025(3)) and the regular election on the first Tuesday after the first Monday in
 * November (KRS 118.025(4)).
 */
export function kyRegularElectionDays(year: number): { primary: string; general: string } {
  return {
    primary: firstWeekdayAfter(nthWeekdayOfMonth(year, 5, MONDAY, 3), TUESDAY),
    general: novemberElectionDay(year),
  };
}

/** A filing opens at most this many days before its election (KRS 118.165: November to November). */
export const KY_FILING_REACH_DAYS = 400;

/**
 * A primary candidate files from the first Wednesday after the first Monday in November to the
 * first Friday following the first Monday in January (KRS 118.165(1)), at most 200 days before the
 * May primary; a party's candidate who files later is its nominee for the November election.
 */
export const KY_PRIMARY_REACH_DAYS = 200;

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

export type KyElectionInput = {
  /** The part's selector label, or null when the list page has no selector. */
  readonly label: string | null;
  /** The row's party key (`filingParty`), or null. */
  readonly party: string | null;
  /** The row's filing date, or null when the cell is empty or not a date. */
  readonly filedOn: string | null;
  /** The office the contest map placed the row on, or null. */
  readonly officeSlug: string | null;
};

/**
 * The election a row is for. With a label: its kind, the earliest date of that kind in its year
 * and not before the filing date. Without one: for a candidate of a party that nominates by
 * primary, the earliest primary within KY_PRIMARY_REACH_DAYS after the filing date, else (and for
 * every other candidate) the earliest November election within KY_FILING_REACH_DAYS after it.
 * Dates come from the placed office's elections when one fits, else from the context's and the
 * regular election days; none falls before the year of `parse.today` (a list holds the current
 * cycle's filings), and a filing dated after `parse.today` is misdated. Null when nothing fits.
 */
export function resolveKyElection(
  input: KyElectionInput,
  parse: ParseContext,
): { date: string; kind: ElectionKind } | null {
  const label =
    input.label === null || input.label === '' ? null : parseKyElectionLabel(input.label);
  if (input.label !== null && input.label !== '' && label === null) {
    return null;
  }
  const filedOn = input.filedOn;
  if ((filedOn !== null && filedOn > parse.today) || (label === null && filedOn === null)) {
    return null;
  }
  const floor = `${parse.today.slice(0, 4)}-01-01`;
  const kinds: readonly ElectionKind[] =
    label !== null
      ? [label.kind]
      : input.party !== null && KY_PRIMARY_PARTIES.has(input.party)
        ? ['primary', 'general']
        : ['general'];
  for (const kind of kinds) {
    const fits = (date: string): boolean => {
      if (date < floor || (filedOn !== null && date < filedOn)) {
        return false;
      }
      if (label !== null) {
        return date.startsWith(`${String(label.year)}-`);
      }
      const reach = kind === 'primary' ? KY_PRIMARY_REACH_DAYS : KY_FILING_REACH_DAYS;
      return filedOn !== null && date <= addDays(filedOn, reach);
    };
    const pick = (dates: readonly string[]): string | null =>
      [...new Set(dates.filter(fits))].sort(byteOrder)[0] ?? null;
    const ofKind = parse.elections.filter(
      (election) =>
        election.kind === kind &&
        (kind !== 'primary' || election.party === null || election.party === input.party),
    );
    const officeDate =
      input.officeSlug === null
        ? null
        : pick(ofKind.filter((e) => e.officeSlug === input.officeSlug).map((e) => e.date));
    if (officeDate !== null) {
      return { date: officeDate, kind };
    }
    const years =
      label !== null
        ? [label.year]
        : filedOn === null
          ? []
          : [Number(filedOn.slice(0, 4)), Number(filedOn.slice(0, 4)) + 1];
    const regular =
      kind === 'primary' || kind === 'general'
        ? years
            .filter((year) => year >= 1900 && year <= 2100)
            .map((year) => kyRegularElectionDays(year)[kind])
        : [];
    const date = pick([...ofKind.map((e) => e.date), ...regular]);
    if (date !== null) {
      return { date, kind };
    }
  }
  return null;
}
