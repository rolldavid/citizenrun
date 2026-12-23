// The election a list part is for, from its label: the label names the election (its kind word)
// and its date, as the part's manifest records them from the list's own title and the state's
// published election calendar. Shared by the Colorado and Nebraska lists.
import type { ElectionKind } from '@citizenrun/shared';

const MONTHS: readonly string[] = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];

const WRITTEN_DATE =
  /\b(january|february|march|april|may|june|july|august|september|october|november|december)\s+(\d{1,2}),?\s+(\d{4})\b/iu;
const NUMERIC_DATE = /(?<!\d)(\d{1,2})\/(\d{1,2})\/(\d{4})(?!\d)/u;

/** The date and kind a label names; null when it names no real date or not exactly one of primary and general. */
export function electionOfLabel(label: string): { date: string; kind: ElectionKind } | null {
  let year: number;
  let month: number;
  let day: number;
  const written = WRITTEN_DATE.exec(label);
  if (written !== null) {
    month = MONTHS.indexOf((written[1] ?? '').toLowerCase()) + 1;
    year = Number(written[3]);
    day = Number(written[2]);
  } else {
    const numeric = NUMERIC_DATE.exec(label);
    if (numeric === null) {
      return null;
    }
    month = Number(numeric[1]);
    day = Number(numeric[2]);
    year = Number(numeric[3]);
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  const primary = /\bprimary\b/iu.test(label);
  const general = /\bgeneral\b/iu.test(label);
  if (primary === general) {
    return null;
  }
  return { date: date.toISOString().slice(0, 10), kind: primary ? 'primary' : 'general' };
}
