import { candidacyTimeline, formatCompact, formatDate, sentOrNull } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { cycleLabel } from '@citizenrun/shared/funding';

import type { PersonReadyData } from '@/features/profile/view-models/person.types';
import { joinDots } from '@/ui/present/present-over-time';

import { statusWord } from './candidacy-status';
import { presentAbout, presentAboutRoles } from './present-about';
import type { AboutLine } from './present-about';
import { presentTerm, saidAtTop } from './present-person';
import type { PresentCtx } from './present-person';

// What each folded part of a person's page says in one line. Every figure is one the person's own answer
// sent: nothing is added up, and a line that is not known is left out.

/** "3,812 votes on record": the first body with a count, for votes of two bodies are never added. */
export function votesLine({ person }: PersonReadyData, t: TFunction): string | null {
  const body = person.trackRecord.votes.bodies.find(({ votesCast }) => (votesCast ?? 0) > 0);
  if (body === undefined || body.votesCast === null) {
    return null;
  }
  const count = body.votesCast;
  return body.relation === 'prior_office'
    ? t('profile:person.votesEarlier', { count })
    : t('profile:person.votesOnRecord', { count });
}

/** "$4.1M raised, 2025–26"; null where the total may not hold every campaign of the period. */
export function moneyLine(
  { person }: PersonReadyData,
  t: TFunction,
  { locale }: PresentCtx,
): string | null {
  const { period } = person.trackRecord.funding;
  if (period === null || period.severalCampaigns) {
    return null;
  }
  const amount = formatCompact(Math.round(period.raisedCents / 100), locale, t);
  // Two-year periods are the federal ones; a state's or a place's is named by its election year.
  return period.level === 'federal'
    ? t('profile:person.raised', { amount, period: cycleLabel(period.cycle) })
    : t('profile:person.contributions', { amount, year: period.cycle });
}

/** "Filed Mar 12, 2026", or how far the newest race got where no day of filing is on file. */
export function filingsLine(
  { person }: PersonReadyData,
  t: TFunction,
  { locale }: PresentCtx,
): string | null {
  const [newest] = person.candidacies;
  if (newest === undefined) {
    return null;
  }
  const filed = sentOrNull(newest.filedOn) ?? candidacyTimeline(newest).filed;
  const day = (date: string): string => formatDate(date, locale, 'medium');
  if (filed !== null) {
    return t('profile:person.filedOn', { date: day(filed) });
  }
  const status = statusWord(newest.status, t);
  const election = t('profile:timeline.election', { date: day(newest.electionDate) });
  return status === null ? election : joinDots([status, election], t);
}

/**
 * "2 offices since 2015", or the term of the only one. Null where the page's top says all that is known
 * of it: the page then has no such part.
 */
export function officesLine(
  { seats }: PersonReadyData,
  t: TFunction,
  ctx: PresentCtx,
): string | null {
  const [only, second] = seats;
  if (only === undefined) {
    return null;
  }
  if (second === undefined) {
    const term = presentTerm(only.seat, t, ctx);
    if (term === null) {
      // An office held once, with no year on file: its name is all there is, and it stands nowhere else.
      return only.seat.current ? null : only.seat.office.title;
    }
    return saidAtTop(only.seat, term, t, ctx) ? null : term;
  }
  const offices = t('profile:person.officesHeld', { count: seats.length });
  const starts = seats.map(({ seat }) => sentOrNull(seat.since)?.slice(0, 4) ?? null);
  const [first] = starts.filter((year) => year !== null).sort();
  // The first start is known only where every one is.
  return first === undefined || starts.includes(null)
    ? offices
    : t('profile:person.officesHeldSince', { offices, year: first });
}

/** What is known of the person beside the office, one line for each kind. */
export function backgroundLines(
  { roles, facts }: PersonReadyData,
  t: TFunction,
  locale: string,
): AboutLine[] {
  const duties = presentAboutRoles(roles, t, locale);
  return [...(duties === null ? [] : [duties]), ...presentAbout(facts, t)];
}
