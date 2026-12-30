import { formatDate } from '../i18n/format/date.ts';
import { formatLocalTime } from '../i18n/format/local-time.ts';
import { formatNumber } from '../i18n/format/number.ts';
import type { TFunction } from '../i18n/format/t-function.ts';
import {
  closingDayNotKnown,
  comingVoteDay,
  comingVoteKind,
  comingVoteLine,
  whereToVoteUrl,
} from '../office/coming-votes.ts';
import { whatComesNext } from '../office/what-comes-next.ts';
import type { ElectionView, OfficeDetail } from '../schemas/index.ts';
import { noDateText } from '../text/no-date.ts';
import { partyLabel } from '../text/party-label.ts';
import { standingWindow } from '../text/disputed-window.ts';
import { saysSeatsNotKnown } from '../text/seats-known.ts';
import { sentOrNull } from '../text/sent-or-null.ts';
import { saysWhyUnnamed, unnamedSeatLines } from '../text/unnamed-seats.ts';
import { filingStanding } from '../time/filing-standing.ts';
import { officePlace } from '../web/office-place.ts';
import { DEPTH_TEST_IDS, officeDepthOf } from './depth.ts';
import type { OfficeDepth } from './depth.types.ts';
import {
  COUNTED_DAYS,
  deadlineDate,
  deadlineInputOfElection,
  officeComingVotes,
} from './filing-words.ts';
import { OFFICE_TEST_IDS } from './office-test-ids.ts';
import { formatList, joinDots } from './words.ts';
import type { PageCtx } from './words.ts';

// The top of an office's page in words, for the app and for the server, which draws the same first
// screen: the place, who holds it, the one date and the notices.

/** The holders the one row of a board names before it counts the rest. */
const NAMED = 2;

type Holder = OfficeDetail['officeholders'][number];
type Held = { office: OfficeDetail; officeholders: readonly { holder: Holder }[] };

/**
 * Whether one person holds the office and nothing more is to be said of who does: the page's top then
 * shows the person, and there is no section of holders under it. A board of which one member is on
 * file is no such office.
 */
export function standsAlone({ office, officeholders }: Held): boolean {
  return (
    officeholders.length === 1 &&
    office.seats === 1 &&
    office.openSeat === null &&
    sentOrNull(office.endedOn) === null &&
    sentOrNull(office.incomingWinners) === null &&
    !saysWhyUnnamed(office) &&
    !saysSeatsNotKnown(office) &&
    (sentOrNull(office.holdersNotKnown) ?? 0) === 0
  );
}

/**
 * The holders of a board in one row: how many there are, and the first of them by name. Where a name
 * or the number of seats is not known the row gives no number, so the people on file are never taken
 * for the whole board.
 */
export function presentHeldBy(
  data: Held,
  t: TFunction,
  locale: string,
): { title: string; line: string } | null {
  const { office, officeholders } = data;
  const total = officeholders.length;
  if (total === 0 || standsAlone(data) || sentOrNull(office.endedOn) !== null) {
    return null;
  }
  const names = officeholders.slice(0, NAMED).map(({ holder }) => holder.person.name);
  const more = total - names.length;
  const whole =
    !saysSeatsNotKnown(office) &&
    !saysWhyUnnamed(office) &&
    (sentOrNull(office.holdersNotKnown) ?? 0) === 0;
  return {
    title: whole
      ? t('office:now.heldBy', { count: total, number: formatNumber(total, locale) })
      : t('office:section.holders'),
    line: formatList(
      more === 0
        ? names
        : [...names, t('office:now.more', { count: more, number: formatNumber(more, locale) })],
      t,
    ),
  };
}

/** The place as written: the name alone for a state, else the name with the state's code. */
export function officePlaceLine(office: OfficeDetail, t: TFunction): string | null {
  const name = office.jurisdiction.name.trim();
  if (name === '') {
    return null;
  }
  return office.jurisdiction.kind === 'state'
    ? name
    : t('cards:place.inState', { place: name, state: office.jurisdiction.state });
}

/** The one date of the page's top: what happens next, its day, and what belongs to that day. */
export type NextDate = {
  label: string;
  value: string;
  /** The hour filing closes, then the election the filing is for; null for neither. */
  line: string | null;
  daysLeft: DaysLeft | null;
  testID: string;
};

/**
 * The one date a person needs next (D-1175): the day filing closes while it can still be filed, or
 * the day it opens, with the vote it is for, and after that the next vote. A vote of another race
 * that comes sooner stands in its place. Where sources differ on the closing day, that the
 * date is unavailable, with the vote under it; where none is on file, the same under the vote. Null
 * where there is no date.
 */
export function presentNextDate(office: OfficeDetail, t: TFunction, ctx: PageCtx): NextDate | null {
  if (sentOrNull(office.endedOn) !== null || office.retiredAt !== null) {
    return null;
  }
  const votes = officeComingVotes(office, ctx.now);
  const filed = office.nextElectionDetail;
  const { days, state, date, day, time } = closingOf(office, t, ctx);
  const comes = whatComesNext({
    votes,
    filed,
    filingDay: state === 'closed' || state === 'none' ? null : day,
  });
  // A vote of another race that comes before the day to file is the next date, with its own window.
  if (comes.next === 'vote' && !comes.isFiled) {
    const sooner = comes.vote;
    const own = windowOf(sooner.election, office, t, ctx);
    return {
      label: comingVoteKind(sooner, t),
      value: comingVoteDay(sooner, t, ctx.locale, 'weekday'),
      line: own.state === 'closed' ? closedText(own.date, t) : null,
      daysLeft: null,
      testID: OFFICE_TEST_IDS.nextDate,
    };
  }
  const vote = comes.next === 'nothing' ? undefined : (comes.vote ?? undefined);
  const notKnown = closingDayNotKnown(office, ctx.now);
  const voteLine = vote === undefined ? null : comingVoteLine(vote, t, ctx.locale, 'medium');
  if (date !== null && (state === 'open' || state === 'closes' || state === 'opens')) {
    const parts = [time, voteLine].filter((part): part is string => part !== null);
    return {
      label: state === 'opens' ? t('office:now.opens') : t('office:now.closes'),
      value: t('office:track.day', { date }),
      line: parts.length === 0 ? null : joinDots(parts, t),
      daysLeft: days,
      testID: OFFICE_TEST_IDS.nextDate,
    };
  }
  if (state === 'disputed') {
    return {
      label: t('office:now.closes'),
      value: t('common:dateUnavailable'),
      line: voteLine,
      daysLeft: null,
      testID: OFFICE_TEST_IDS.nextDate,
    };
  }
  if (vote !== undefined) {
    return {
      label: comingVoteKind(vote, t),
      value: comingVoteDay(vote, t, ctx.locale, 'weekday'),
      // Why nobody can file for it any more, or that the day they have to is not on file.
      line:
        state !== 'closed'
          ? notKnown
            ? t('common:ui.closingRow.unknown')
            : null
          : closedText(date, t),
      daysLeft: null,
      testID: OFFICE_TEST_IDS.nextDate,
    };
  }
  const why = noDateText(office, t, ctx.locale);
  if (why === null && !notKnown) {
    return null;
  }
  return {
    label: why === null ? t('office:now.closes') : t('office:now.nextElection'),
    value: why ?? t('common:dateUnavailable'),
    line: null,
    daysLeft: null,
    testID: OFFICE_TEST_IDS.nextDate,
  };
}

/** That filing has closed, with its day where it is known. */
function closedText(date: string | null, t: TFunction): string {
  return date === null
    ? t('common:ui.closingRow.closedNoDay')
    : t('common:ui.closing.closed', { date });
}

export type OpenSeat = { title: string; line: string | null; testID: string };

/**
 * That the seat is open and why, or the featured holder where the page lists nobody; null for
 * neither. The one seat of an office without a name says why: "Vacant since Sep 30, 2026". A seat is
 * called open only where it is known to be vacant, never because we count its holder's terms or miss
 * them among the candidates. Where nobody is on file and no reason either, that no holder is listed:
 * silence would read as an empty seat.
 */
export function presentOpenSeat(
  office: OfficeDetail,
  officeholders: readonly unknown[],
  t: TFunction,
  locale: string,
): OpenSeat | null {
  const testID = OFFICE_TEST_IDS.openSeat;
  const [unnamed] =
    office.seats === 1 && officeholders.length === 0 && sentOrNull(office.endedOn) === null
      ? unnamedSeatLines(office, t, locale)
      : [];
  if (office.openSeat === 'vacant') {
    const { line1, line2 } = { line1: t('cards:holder.openSeat'), line2: t('cards:holder.vacant') };
    return { title: line1, line: unnamed?.reason ?? line2, testID };
  }
  if (unnamed !== undefined) {
    return { title: unnamed.reason, line: null, testID };
  }
  if (officeholders.length > 0) {
    return null;
  }
  const featured = office.featuredOfficeholder;
  if (featured !== null && sentOrNull(office.featuredHolderTermEndedOn) === null) {
    return { title: featured.name, line: t('office:holder.current'), testID };
  }
  const isListed = office.retiredAt === null && sentOrNull(office.endedOn) === null;
  // A board says under its own head why its seats have no name.
  return isListed && unnamedSeatLines(office, t, locale).length === 0
    ? { title: t('office:unnamed.notListed'), line: null, testID: OFFICE_TEST_IDS.holderNotListed }
    : null;
}

/** The official page of the state on where to vote; null without one, and until a vote is near. */
export function presentWhereToVote(
  office: OfficeDetail,
  t: TFunction,
  ctx: PageCtx,
): { label: string; href: string } | null {
  const href = whereToVoteUrl(
    sentOrNull(office.voterInfoUrl),
    officeComingVotes(office, ctx.now),
    office.jurisdiction.timezone,
    ctx.now,
  );
  return href === null ? null : { label: t('office:vote.where'), href };
}

export type EndedNotice = {
  text: string;
  /** The government that took its place, by name; null where no source gives one. */
  successor: string | null;
  /** The same office there; null where that government has none on file. */
  link: { label: string; href: string } | null;
};

/**
 * The first notice of an office whose government has ended (D-1111): the last day, and the successor
 * where a source gives one. Null for every other office.
 */
export function presentEndedNotice(
  office: OfficeDetail,
  t: TFunction,
  ctx: PageCtx,
): EndedNotice | null {
  const ended = sentOrNull(office.ended);
  if (ended === null) {
    return null;
  }
  const { successor } = ended;
  const there = successor?.office ?? null;
  return {
    text: t('office:notice.ended', { date: formatDate(ended.on, ctx.locale, 'long') }),
    successor:
      successor === null
        ? null
        : t('office:notice.successor', { place: officePlace(successor.name, successor.state) }),
    link:
      there === null
        ? null
        : {
            label: t('office:notice.successorOffice', { office: there.title }),
            href: `/office/${there.slug}`,
          },
  };
}

export type OfficeNotice = {
  key: string;
  kind: 'info' | 'warning';
  text: string;
  testID: string;
};

/**
 * What happened to the office, as the notices under its top: that it is no longer listed, and who
 * elects a party's precinct seat (D-942 O-F). An office whose government has ended has neither: its
 * own notice says all of it.
 */
export function presentNotices(
  office: OfficeDetail,
  t: TFunction,
  partySeat: OfficeDepth['partySeat'] = officeDepthOf(office).partySeat,
): OfficeNotice[] {
  const notices: OfficeNotice[] = [];
  if (sentOrNull(office.endedOn) !== null) {
    return notices;
  }
  if (office.retiredAt !== null) {
    notices.push({
      key: 'retired',
      kind: 'warning',
      text: t('office:notice.retired'),
      testID: `${OFFICE_TEST_IDS.notice}-retired`,
    });
  }
  if (partySeat !== null) {
    notices.push({
      key: 'party-seat',
      kind: 'info',
      text: t('office:notice.partySeat', {
        party: partyLabel(partySeat.party, t),
        precinct: partySeat.precinctLabel,
      }),
      testID: DEPTH_TEST_IDS.officeNoticePartySeat,
    });
  }
  return notices;
}

export type DaysLeft = { count: string | null; words: string };

/** Where filing stands, with the date and the hour that belong to it, as the page prints them. */
type Closing = {
  /**
   * `disputed`: two sources give two closing dates, and neither is printed. `closes`: the closing day
   * is known, and not whether filing is open.
   */
  state: 'none' | 'disputed' | 'opens' | 'closes' | 'open' | 'closed';
  /** Counted while filing is open, and in no other state. */
  days: DaysLeft | null;
  /** The day filing opens while it is not open yet, else the day it closes or closed. */
  date: string | null;
  /** The same day as it is counted, also where sources differ on it and it is not said. */
  day: string | null;
  /** The closing hour with its zone, only where a source states one. */
  time: string | null;
};

const NO_CLOSING: Closing = { state: 'none', days: null, date: null, day: null, time: null };

/** Where filing stands, by the day count while it is open and the dates a source gives. */
function closingOf(office: OfficeDetail, t: TFunction, ctx: PageCtx): Closing {
  const election = office.nextElectionDetail;
  if (election === null || office.filingStatus === 'no_election') {
    // Closed for an election to come, with no day to say it of.
    return office.filingStatus === 'closed' ? { ...NO_CLOSING, state: 'closed' } : NO_CLOSING;
  }
  // The office can have closed since its answer was read, and the election's own status not know it.
  return windowOf(
    office.filingStatus === 'closed' ? { ...election, filingStatus: 'closed' } : election,
    office,
    t,
    ctx,
  );
}

/** Where the filing for one election stands. */
function windowOf(
  election: ElectionView,
  office: OfficeDetail,
  t: TFunction,
  ctx: PageCtx,
): Closing {
  const { window, dispute } = deadlineInputOfElection(election, office);
  const { status } = window;
  // Closed only once the last day a source gives has passed.
  const standing = filingStanding({ ...standingWindow(window, dispute), status }, ctx.now);
  if (window.closesOn === null || standing.state === 'none' || standing.state === 'unknown') {
    return NO_CLOSING;
  }
  if (standing.state === 'closed') {
    const date = dispute.closes !== null ? null : deadlineDate(window.closesOn, window.zone, ctx);
    return { ...NO_CLOSING, state: 'closed', date, day: window.closesOn };
  }
  if (standing.state === 'opens') {
    const opensOn = dispute.opens ? null : window.opensOn;
    return {
      ...NO_CLOSING,
      state: 'opens',
      day: window.opensOn,
      date: opensOn === null ? null : deadlineDate(opensOn, window.zone, ctx),
    };
  }
  if (dispute.closes !== null) {
    return { ...NO_CLOSING, state: 'disputed', day: window.closesOn };
  }
  const time =
    dispute.hour || window.closesTime === null
      ? null
      : formatLocalTime(window.closesTime, window.zone, t);
  let days: DaysLeft | null = null;
  if (standing.state === 'open' && standing.daysLeft <= COUNTED_DAYS) {
    days =
      standing.daysLeft === 0
        ? {
            count: null,
            words:
              time === null ? t('office:actionCard.lastDayNoHour') : t('office:actionCard.lastDay'),
          }
        : {
            count: formatNumber(standing.daysLeft, ctx.locale),
            words: t('office:actionCard.left', { count: standing.daysLeft }),
          };
  }
  return {
    state: standing.state,
    days,
    date: deadlineDate(window.closesOn, window.zone, ctx),
    day: window.closesOn,
    time,
  };
}
