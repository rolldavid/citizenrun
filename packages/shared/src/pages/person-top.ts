import type { TFunction } from '../i18n/format/t-function.ts';
import { formatDate } from '../i18n/format/date.ts';
import { voteKindText } from '../office/coming-votes.ts';
import type { PersonCandidacyView, PersonDetail } from '../schemas/index.ts';
import { sentOrNull } from '../text/sent-or-null.ts';
import { termEndOf, termHasRun, termRunOut } from '../time/term.ts';
import { currentRace, electedAgain, electionOver, incomingRace } from '../web/person-standing.ts';
import { statusWord } from './candidacy-status.ts';
import type { PersonDepth } from './depth.types.ts';
import type { FactLine, PersonRoleLine } from './over-time.types.ts';
import { joinDots, partyWords, shownRoles } from './words.ts';
import type { PageCtx } from './words.ts';

// The top of a person's page in words, for the app and for the server, which draws the same first
// screen: the party and the time in office, the office and the race, and the one date.

/** What the words of a person's page are made of. */
export type PersonFacts = {
  person: PersonDetail;
  depth: Pick<PersonDepth, 'party' | 'nextElection'>;
  seats: readonly { seat: PersonDetail['seats'][number] }[];
  /** Inside the bodies the person sits in, today. */
  roles: readonly PersonRoleLine[];
  facts: readonly FactLine[];
  /** The page asks for help for the person: votes and money then stand on screens of their own. */
  soliciting: boolean;
  /** Null where the page has no such part; `section` is null where it has a screen of its own. */
  record: { href: string; section: object | null } | null;
  funding: { href: string; section: object | null } | null;
};

type PersonSeatView = PersonDetail['seats'][number];

/** Whether two sources give a date of a seat differently: the page then says neither. */
function differs(seat: PersonSeatView, field: 'since' | 'termEnd'): boolean {
  return (sentOrNull(seat.fieldMeta)?.[field]?.conflict ?? []).length > 0;
}

/** The year of a calendar date, as its first four characters; no date is built. */
function yearOf(date: string): string {
  return date.slice(0, 4);
}

/** The year a seat was taken; null where it is not known or its sources differ on it. */
function sinceOf(seat: PersonSeatView): string | null {
  return seat.since === null || differs(seat, 'since') ? null : yearOf(seat.since);
}

/** The statuses of someone who stood in an election that is over: a committee alone is no race. */
const RAN: ReadonlySet<PersonCandidacyView['status']> = new Set([
  'filed',
  'qualified',
  'on_ballot',
  'advanced',
  'won',
  'lost',
]);

/** True for a person who holds a seat now or stands in a race: the people a party is said of. */
function inSeatOrRace(data: PersonFacts): boolean {
  return data.person.candidacies.length > 0 || data.seats.some((each) => each.seat.current);
}

/** One office at the top of a person's page: the one they hold, or the one they stand for. */
export type PersonLine = {
  id: 'office' | 'race';
  /** "County Treasurer", "Running for Mayor", "Elected to City Council, Ward 3". */
  title: string;
  place: string;
  /** The day they were elected to an office they do not hold yet; null otherwise. */
  note: string | null;
  officeId: string;
  officeHref: string;
};

/** The one date a page says at its top: "Next election", its day, and what is known beside it. */
export type PersonDate = { label: string; value: string; line: string | null };

/** The top of a person's page. */
export type PersonTop = {
  /** Under the name, one line each: the party, and how long they hold the office. */
  facts: string[];
  /** The office held, then the race: either, both or neither. */
  lines: PersonLine[];
  date: PersonDate | null;
};

const dayOf = (date: string, ctx: PageCtx): string => formatDate(date, ctx.locale, 'medium');

/** The day of an election, with its weekday. */
const electionDayOf = (date: string, ctx: PageCtx): string =>
  formatDate(date, ctx.locale, 'weekdayMedium');

/**
 * What a seat held now says of its term. A term that ran out by the office's own calendar, or that
 * ended by law, is never said to be in office.
 */
function serviceWords(seat: PersonSeatView, t: TFunction, ctx: PageCtx): string {
  const ended = sentOrNull(seat.termEndedOn);
  if (ended !== null) {
    return t('profile:seat.ran', { end: dayOf(ended, ctx) });
  }
  if (sentOrNull(seat.nameProof)?.disputed === true) {
    return t('office:holder.lastKnown');
  }
  const since = sinceOf(seat);
  if (termRunOut(seat, sentOrNull(seat.timezone), ctx.now) !== null) {
    return since === null ? t('office:holder.lastKnown') : t('office:holder.took', { since });
  }
  return since === null ? t('profile:person.inOffice') : t('office:holder.since', { year: since });
}

/**
 * The next vote of the office held, where one is known, is to come and no two sources differ on it. It
 * is their next election only where their own seat is known to be in it, else a vote for the office.
 */
function nextElectionOf(
  { depth }: PersonFacts,
  t: TFunction,
  ctx: PageCtx,
): Pick<PersonDate, 'label' | 'value'> | null {
  const { value, proof, kind, isTheirs } = depth.nextElection;
  if (
    value === null ||
    (proof?.conflict ?? proof?.meta?.conflict ?? []).length > 0 ||
    termHasRun(value, ctx.zone ?? null, ctx.now)
  ) {
    return null;
  }
  const date = electionDayOf(value, ctx);
  return {
    label:
      isTheirs !== true
        ? t('profile:person.officeVoteDay')
        : kind === 'retention'
          ? voteKindText(kind, t)
          : t('profile:person.nextElectionDay'),
    value:
      proof?.derivedFrom != null
        ? t('office:vote.dayExpected', { date })
        : t('profile:person.day', { date }),
  };
}

const PRIMARIES: ReadonlySet<string> = new Set(['primary', 'primary_runoff']);

/** The newest race the person won for an office, once its day is over; a primary gives nobody one. */
function lastWon(person: PersonDetail, officeId: string, now: Date): PersonCandidacyView | null {
  return person.candidacies.reduce<PersonCandidacyView | null>(
    (newest, race) =>
      race.status === 'won' &&
      race.office.id === officeId &&
      !PRIMARIES.has(race.electionKind) &&
      electionOver(race.electionDate, now) &&
      (newest === null || race.electionDate > newest.electionDate)
        ? race
        : newest,
    null,
  );
}

/** "Re-elected Nov 3, 2026" where they sat in the office before that election, else "Elected". */
function electedWords(
  person: PersonDetail,
  won: PersonCandidacyView,
  t: TFunction,
  ctx: PageCtx,
): string {
  const date = dayOf(won.electionDate, ctx);
  return electedAgain(person, won)
    ? t('profile:person.reelectedOn', { date })
    : t('profile:person.electedOn', { date });
}

/**
 * The top of a person's page: their party and how long they hold their office, that office and the
 * race they are in as rows, and one date. The date is the election they stand in, else the next one of
 * the seat they hold, with how the last one went under it. A race they won for another office stays, as
 * won, until its term begins. For someone with neither an office nor a race, the last race they were in.
 */
export function presentPersonTop(data: PersonFacts, t: TFunction, ctx: PageCtx): PersonTop {
  const { person } = data;
  const party = inSeatOrRace(data) ? partyWords(data.depth.party, t) : null;
  const line = (
    id: PersonLine['id'],
    { id: officeId, slug, jurisdictionName: place }: PersonCandidacyView['office'],
    title: string,
    note: string | null = null,
  ): PersonLine => ({ id, title, place, note, officeId, officeHref: `/office/${slug}` });
  const election = (race: PersonCandidacyView, before: string | null = null): PersonDate => ({
    label: t('profile:person.electionDay'),
    value: t('profile:person.day', { date: electionDayOf(race.electionDate, ctx) }),
    line:
      joinDots(
        [before, statusWord(race.status, t)].filter((each) => each !== null),
        t,
      ) || null,
  });
  const seat = data.seats.find((each) => each.seat.current)?.seat;
  const race = currentRace(person, ctx.now);
  // The office stands in a row of its own, so its time in it is a line under the name.
  const service = seat === undefined ? null : serviceWords(seat, t, ctx);
  const facts = [party, service].filter((each) => each !== null);
  const held = seat === undefined ? [] : [line('office', seat.office, seat.office.title)];
  if (race !== null) {
    const again = race.office.id === seat?.office.id;
    const running = t('profile:person.runningFor', { office: race.office.title });
    return {
      facts,
      lines: again ? held : [...held, line('race', race.office, running)],
      date: election(race, again ? t('profile:person.runningAgain') : null),
    };
  }
  if (seat !== undefined) {
    const next = nextElectionOf(data, t, ctx);
    const incoming = incomingRace(person, ctx.now);
    const last = lastWon(person, seat.office.id, ctx.now);
    const other = incoming === null || incoming.office.id === seat.office.id ? null : incoming;
    return {
      facts,
      lines:
        other === null
          ? held
          : [
              ...held,
              line(
                'race',
                other.office,
                t('profile:person.electedTo', { office: other.office.title }),
                t('profile:person.electedOn', { date: dayOf(other.electionDate, ctx) }),
              ),
            ],
      date:
        next === null
          ? // The day they were chosen stands while their new term has not begun.
            incoming === null || other !== null
            ? null
            : election(incoming)
          : {
              ...next,
              line: last === null ? null : electedWords(person, last, t, ctx),
            },
    };
  }
  const [last] = person.candidacies;
  if (last === undefined) {
    return { facts, lines: [], date: null };
  }
  const ran = RAN.has(last.status) && electionOver(last.electionDate, ctx.now);
  const { title } = last.office;
  return {
    facts,
    lines: [
      line(
        ran ? 'race' : 'office',
        last.office,
        ran ? t('profile:person.ranFor', { office: title }) : title,
      ),
    ],
    date: election(last),
  };
}

/**
 * What the person does inside the body they sit in, for the row of the office they hold (D-1166):
 * "Mayor pro tem · Chairs Finance". A role in the body of another office says which, and the ones
 * there is no room for stand with what is known of the person.
 */
export function presentPersonDuty(
  { roles }: PersonFacts,
  line: PersonLine,
  t: TFunction,
): string | null {
  if (line.id === 'race') {
    return null;
  }
  const { shown } = shownRoles(
    roles.map((role) =>
      role.office.id === line.officeId
        ? role
        : {
            ...role,
            text: t('common:overTime.roleIn', { role: role.text, office: role.office.title }),
          },
    ),
  );
  return shown.length === 0 ? null : joinDots(shown, t);
}

/** Whether the words of a term say no more than the page's top: that they hold it, and since when. */
export function saidAtTop(seat: PersonSeatView, term: string, t: TFunction, ctx: PageCtx): boolean {
  const since = sinceOf(seat);
  return (
    seat.current &&
    (term === serviceWords(seat, t, ctx) ||
      (since !== null && term === t('profile:person.since', { year: since })))
  );
}

/** The term of a seat, held or not; null where nothing of it is known. */
export function presentTerm(seat: PersonSeatView, t: TFunction, ctx: PageCtx): string | null {
  const since = sinceOf(seat);
  const endedOn = sentOrNull(seat.termEndedOn);
  const closedOn = sentOrNull(seat.governmentEndedOn);
  if (endedOn !== null) {
    return t('profile:seat.ran', { end: dayOf(endedOn, ctx) });
  }
  if (closedOn !== null) {
    return t('profile:seat.governmentEnded', { end: dayOf(closedOn, ctx) });
  }
  if (!seat.current) {
    return seat.until === null ? null : t('profile:person.until', { year: yearOf(seat.until) });
  }
  const termEnd = termEndOf(seat);
  const over = termEnd !== null && termHasRun(termEnd.day, sentOrNull(seat.timezone), ctx.now);
  // A default with no source is not stated, but nobody is said to hold the seat past it.
  if (termEnd?.stated !== true || differs(seat, 'termEnd')) {
    return over
      ? since === null
        ? t('office:holder.lastKnown')
        : t('office:holder.took', { since })
      : since === null
        ? null
        : t('profile:person.since', { year: since });
  }
  const end = dayOf(termEnd.day, ctx);
  if (since === null) {
    return over ? t('profile:seat.ran', { end }) : t('profile:seat.ends', { end });
  }
  return over
    ? t('profile:seat.sinceRan', { since, end })
    : t('profile:seat.sinceEnds', { since, end });
}
