// Maine county-office turnover guard: pre-2027 county directory rows (March 2026 MCCA county
// directory PDF and pre-2027 MPA prosecutorial district listings) must not replace certified
// November 3, 2026 election winners on or after January 1, 2027 (Me. Const. art. IX, § 10;
// 30-A M.R.S. §§ 62, 151, 251; 33 M.R.S. § 601; 4 M.R.S. § 301) until a verified 2027 directory
// edition is published, while county officers whose seats were not up in 2026 remain seated.
import { namesShareKey, parseName, type BResult } from '@citizenrun/shared';

export const ME_NOV_2026_ELECTION_DATE = '2026-11-03';
export const ME_COUNTY_NEW_TERM_START = '2027-01-01';

export type MeCertifiedWinnerName = {
  readonly first: string | null;
  readonly middle: string | null;
  readonly last: string | null;
  readonly suffix: string | null;
};

export type MeCertifiedNov2026Winners = ReadonlyMap<string, readonly MeCertifiedWinnerName[]>;

const normNameToken = (value: string): string =>
  value
    .toLowerCase()
    .replaceAll('\u2019', "'")
    .replace(/[^a-z0-9]/gu, '')
    .trim();

/**
 * Indexes certified November 3, 2026 Maine election winners by office slug so pre-2027 county
 * directory rows can be checked seat by seat from January 1, 2027. Supports both `"Last, First M."`
 * (Maine Secretary of State tabulation order) and `"First M. Last"` candidate strings.
 */
export function meCertifiedNov2026WinnersByOffice(
  results: readonly Pick<
    BResult,
    'office_key' | 'election_date' | 'kind' | 'certified' | 'candidates'
  >[],
): MeCertifiedNov2026Winners {
  const byOffice = new Map<string, MeCertifiedWinnerName[]>();
  for (const result of results) {
    if (
      !result.certified ||
      result.election_date !== ME_NOV_2026_ELECTION_DATE ||
      (result.kind !== 'general' && result.kind !== 'special') ||
      result.candidates === null
    ) {
      continue;
    }
    for (const candidate of result.candidates) {
      if (!candidate.winner) continue;
      const parsed = parseName(candidate.name, 'auto');
      if (parsed.first === null || parsed.last === null) continue;
      let list = byOffice.get(result.office_key);
      if (list === undefined) {
        list = [];
        byOffice.set(result.office_key, list);
      }
      list.push({
        first: parsed.first,
        middle: parsed.middle,
        last: parsed.last,
        suffix: parsed.suffix,
      });
    }
  }
  return byOffice;
}

/**
 * Strict first-and-last name agreement between a Maine county directory entry and a certified
 * election winner (rejecting relatives sharing only a surname or conflicting generational suffixes).
 */
export function meCountyWinnerAgrees(
  holder: MeCertifiedWinnerName,
  winner: MeCertifiedWinnerName,
): boolean {
  if (
    holder.first === null ||
    holder.last === null ||
    winner.first === null ||
    winner.last === null
  ) {
    return false;
  }
  if (!namesShareKey(holder, winner)) return false;
  if (holder.suffix !== null && winner.suffix !== null) {
    if (normNameToken(holder.suffix) !== normNameToken(winner.suffix)) return false;
  }
  if (holder.middle !== null && winner.middle !== null) {
    const a = normNameToken(holder.middle);
    const b = normNameToken(winner.middle);
    if (a !== '' && b !== '' && a !== b) {
      const initialMatches = (a.length === 1 || b.length === 1) && a[0] === b[0];
      if (!initialMatches) return false;
    }
  }
  return true;
}

/**
 * Seat-by-seat turnover check for Maine county directory rows (`me-mcca-county-officials` and
 * `me-mpa-district-attorneys`):
 * - Before January 1, 2027 (`today < '2027-01-01'`), all directory rows remain valid.
 * - Once a verified post-turnover edition is published (`asOf >= '2027-01-01'`), the updated
 *   directory is accepted normally.
 * - Seats with no certified November 2026 winner on file (such as off-cycle 2024 county offices
 *   or seats not on the November 2026 ballot) pass through unchanged.
 * - On or after January 1, 2027, a pre-2027 or undated directory row for a seat with a certified
 *   November 2026 winner is accepted only when its name agrees with the certified winner (confirming
 *   a re-elected incumbent, never replacing a newly elected winner with an outgoing officer).
 */
export function meCountyDirectoryRowAcceptedAfterTurnover(input: {
  readonly today: string;
  readonly asOf: string | null;
  readonly officeSlug: string;
  readonly holder: MeCertifiedWinnerName;
  readonly certifiedNov2026Winners?: MeCertifiedNov2026Winners | undefined;
}): boolean {
  if (input.today < ME_COUNTY_NEW_TERM_START) return true;
  if (input.asOf !== null && input.asOf >= ME_COUNTY_NEW_TERM_START) return true;
  const winnersByOffice = input.certifiedNov2026Winners;
  if (winnersByOffice === undefined || winnersByOffice.size === 0) return true;

  const winners = winnersByOffice.get(input.officeSlug);
  if (winners === undefined || winners.length === 0) return true;
  return winners.some((winner) => meCountyWinnerAgrees(input.holder, winner));
}
