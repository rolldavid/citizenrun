// Shared local contest term, seat-count, and ballot-title extractor for Ohio and Michigan
// election results (state exports, county canvass PDFs, Clarity/Enhanced Voting portals).
//
// Extracts explicit term metadata printed in contest headings before contest maps strip those
// qualifiers (for example `Full Term Commencing 1/1/2026`, `FTC 1/1/2026`, `Unexpired Term Ending
// 12/31/2027`, `UTE 12/31/2027`, `4 YEAR TERM (1) POSITION`, `PARTIAL TERM ENDING 11/20/2026 (2)
// POSITIONS`, `Vote for not more than 3`). Refuses ballot measures, levies, millages, bonds, and
// titles without explicit term qualifiers; never guesses.

import { parseContestTerm } from './contest-term.ts';
import type { ParseContestTermOptions } from './contest-term.ts';

export type OhMiTermKind = 'full' | 'short';

export type OhMiLocalContestTerm = {
  readonly kind: OhMiTermKind;
  readonly years: number | null;
  readonly startDate: string | null;
  readonly endDate: string | null;
  readonly positions: number | null;
  /** True when an Ohio-style term-commencing or unexpired-term heading names one specific seat. */
  readonly singleSeatByTermQualifier: boolean;
  /** Contest title with trailing OH/MI term, filing-county, and vote-for qualifiers removed. */
  readonly strippedTitle: string;
};

const WORD_NUMBERS: Readonly<Record<string, number>> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
};

const MEASURE_REJECT_RE =
  /\b(?:tax\s+levy|levy|millage|bond(?:\s+issue)?|proposal\s+\d|state\s+issue\s+\d|issue\s+\d|local\s+liquor|ballot\s+(?:measure|question|proposal)|constitutional\s+amendment|charter\s+amendment|referendum|proposition|shall\s+(?:the|a)\b)\b/iu;

const DATE_GROUP = String.raw`(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})`;

const MI_POSITIONS_RE =
  /\(\s*(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\s*\)\s*positions?\b|\b(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\s+positions?\b/iu;

const VOTE_FOR_RE =
  /\b(?:vote\s+for\s+(?:not\s+more\s+than\s+|up\s+to\s+|no\s+more\s+than\s+)?|elect\s+)(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\b/iu;

const SINGLE_SEAT_TERM_QUALIFIER_RE =
  /\b(?:(?:full\s+)?term\s+commencing|unexp\w*\s+term(?:\s+ending)?|unepired\s+term|unexpried\s+term|partial\s+term\s+ending|to\s+fill\s+(?:a\s+|the\s+)?vacancy)\b|(?<![A-Za-z])(?:FTC|UTE|TFV)(?![A-Za-z])/iu;

const STRIP_QUALIFIERS: readonly RegExp[] = [
  /\s+files\s+(?:in\s+.+?\s+|with\s+)county\s*$/iu,
  /\s*(?:-|\u2013|\u2014|,)?\s*\(?\s*(?:vote\s+for\s+(?:not\s+more\s+than\s+|up\s+to\s+|no\s+more\s+than\s+)?|elect\s+)(?:\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\s*\)?\s*$/iu,
  /\s*(?:-|\u2013|\u2014|,)?\s*\(\s*(?:\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\s*\)\s*positions?\s*$/iu,
  /\s*(?:-|\u2013|\u2014|,)?\s*(?:non-?incumbent|incumbent)\s+positions?\s*$/iu,
  new RegExp(
    String.raw`\s*(?:-|\u2013|\u2014|,|\()?\s*(?:full\s+term\s+commencing|term\s+commencing|commencing|FTC|unexpired\s+term\s+ending|partial\s+term\s+ending|short\s+term\s+ending|UTE)\s*(?:on\s*)?(?:${DATE_GROUP}|[a-z]+\s+\d{1,2},?\s+\d{4})?\)?\s*$`,
    'iu',
  ),
  /\s*(?:-|\u2013|\u2014|,|\()?\s*(?:(?:\d{1,2}|one|two|three|four|five|six|eight)[- ]*(?:\(\d{1,2}\)[- ]*)?(?:year|yr)s?\s+)?(?:full|unexpired|partial|short)\s+terms?(?:\s+to\s+fill\s+(?:a\s+|the\s+)?vacancy)?\)?\s*$/iu,
  /\s*(?:-|\u2013|\u2014|,|\()?\s*(?:\d{1,2}|one|two|three|four|five|six|eight)[- ]*(?:\(\d{1,2}\)[- ]*)?(?:year|yr)s?\s+terms?\)?\s*$/iu,
  /\s*(?:-|\u2013|\u2014|,|\()?\s*to\s+fill\s+(?:a\s+|the\s+)?vacancy\)?\s*$/iu,
];

function parseSmallNumber(raw: string | undefined): number | null {
  if (raw === undefined || raw === '') return null;
  const lowered = raw.trim().toLowerCase();
  const word = WORD_NUMBERS[lowered];
  if (word !== undefined) return word;
  if (!/^\d{1,2}$/u.test(lowered)) return null;
  const parsed = Number(lowered);
  return Number.isInteger(parsed) ? parsed : null;
}

/** Strips trailing OH/MI term, position, filing-county, and vote-for qualifiers from a contest heading. */
export function stripOhMiTermQualifiers(title: string): string {
  let current = title.replace(/\s+/gu, ' ').trim();
  for (let pass = 0; pass < 5; pass += 1) {
    const before = current;
    for (const pattern of STRIP_QUALIFIERS) {
      current = current.replace(pattern, '').trim();
    }
    current = current.replace(/[\s,\-\u2013\u2014]+$/u, '').trim();
    if (current === before) break;
  }
  return current;
}

/**
 * Extracts explicit OH/MI local contest term length, full/short kind, commencing/ending dates,
 * and seat count from a ballot title. Returns `null` for ballot measures or titles carrying no
 * explicit term or seat-position qualifier.
 */
export function extractOhMiContestTerm(
  title: string,
  options?: ParseContestTermOptions,
): OhMiLocalContestTerm | null {
  const cleaned = title.replace(/\s+/gu, ' ').trim();
  if (cleaned === '' || MEASURE_REJECT_RE.test(cleaned)) return null;

  const parsed = parseContestTerm(cleaned, options);

  const posMatch = MI_POSITIONS_RE.exec(cleaned);
  const voteForMatch = VOTE_FOR_RE.exec(cleaned);
  const parsedPositions =
    parseSmallNumber(posMatch?.[1] ?? posMatch?.[2]) ?? parseSmallNumber(voteForMatch?.[1]);
  const positions =
    parsedPositions !== null && parsedPositions >= 1 && parsedPositions <= 25
      ? parsedPositions
      : null;

  if (parsed === null && positions === null) {
    return null;
  }

  const singleSeatByTermQualifier =
    positions === null && SINGLE_SEAT_TERM_QUALIFIER_RE.test(cleaned);

  return {
    kind: parsed?.kind ?? 'full',
    years: parsed?.years ?? null,
    startDate: parsed?.start ?? null,
    endDate: parsed?.end ?? null,
    positions,
    singleSeatByTermQualifier,
    strippedTitle: stripOhMiTermQualifiers(cleaned),
  };
}
