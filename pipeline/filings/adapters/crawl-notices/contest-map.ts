// The notice adapters' contest map (8.4, PIPE-crawl-candidates): a body line names its office by
// slug, so the office is that slug when the state's ParseContext holds it, and the election is the
// office's earliest election on or after today whose date the page also states, else the office's
// earliest general on or after today.
import { localDateTimeIn } from '@citizenrun/shared';
import type { ContestElection, ParseContext } from '../../types.ts';

/** The zone whose calendar date is the matcher's today: the last zone where a day ends (02 5.4). */
export const NOTICE_TODAY_ZONE = 'Pacific/Pago_Pago';

/**
 * The today an election is compared with. In a live run (`today` is the UTC date of `checkedAt`)
 * the Pago Pago date of `checkedAt`, the matcher's today, so a candidate is never dropped while
 * the matcher still counts the election as today or later; in a replay, `today`.
 */
export function noticeToday(parse: ParseContext): string {
  if (parse.today === parse.checkedAt.slice(0, 10)) {
    return localDateTimeIn(NOTICE_TODAY_ZONE, new Date(parse.checkedAt)).date;
  }
  return parse.today;
}

/** The office slug of a line: its own when the ParseContext holds it, else null. */
export function resolveOffice(
  row: { readonly office_slug: string },
  parse: ParseContext,
): string | null {
  return parse.offices.some((office) => office.slug === row.office_slug) ? row.office_slug : null;
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** Date first, then a party-less election before a party's, then the key: one order for every choice. */
function electionOrder(a: ContestElection, b: ContestElection): number {
  return (
    byteOrder(a.date, b.date) ||
    Number(a.party !== null) - Number(b.party !== null) ||
    byteOrder(a.key, b.key)
  );
}

/** The office's elections on or after today, in election order. */
export function upcomingElections(
  slug: string,
  parse: ParseContext,
  today: string = noticeToday(parse),
): ContestElection[] {
  return parse.elections
    .filter((election) => election.officeSlug === slug && election.date >= today)
    .sort(electionOrder);
}

/**
 * The election of a line (8.8): the office's earliest election on or after today on the date the
 * page states (`hint`), else the office's earliest general on or after today; null when neither
 * exists.
 */
export function electionFor(
  slug: string,
  hint: string | null,
  parse: ParseContext,
  today: string = noticeToday(parse),
): ContestElection | null {
  const upcoming = upcomingElections(slug, parse, today);
  if (hint !== null) {
    const stated = upcoming.find((election) => election.date === hint);
    if (stated !== undefined) {
      return stated;
    }
  }
  return upcoming.find((election) => election.kind === 'general') ?? null;
}

/**
 * The page's stated election date for an office: the earliest of the page's grounded
 * `election_date` values that is the date of one of the office's elections on or after today,
 * else the earliest of them on or after today; null when the page states none.
 */
export function electionHint(
  slug: string,
  pageDates: readonly string[],
  parse: ParseContext,
  today: string = noticeToday(parse),
): string | null {
  const dates = [...new Set(pageDates)].filter((date) => date >= today).sort(byteOrder);
  const upcoming = new Set(upcomingElections(slug, parse, today).map((election) => election.date));
  return dates.find((date) => upcoming.has(date)) ?? dates[0] ?? null;
}
