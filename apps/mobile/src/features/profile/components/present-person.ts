import {
  SOURCE_URL_MAX,
  candidacyTimeline,
  electionOver,
  formatDate,
  electedAgain,
  incomingRace,
  licenseInCredit,
  parseSafeUrl,
  termEndOf,
  termHasRun,
  termRunOut,
  sentOrNull,
} from '@citizenrun/shared';
import type { PersonCandidacyView, PersonDetail, TFunction } from '@citizenrun/shared';

import type { PersonReadyData } from '@/features/profile/view-models/person.types';
import { currentRace } from '@/features/profile/view-models/person.build';
import type { DiscussSubject } from '@/lib/discuss-slot';
import type { SupportLink } from '@/lib/view-models/win.types';
import type { CandidateHeaderProps } from '@/ui/components/candidate-header';
import type { FilingTimelineStep } from '@/ui/components/filing-timeline';
import type { ListRowProps } from '@/ui/components/list-row';
import type { PositionSummaryProps } from '@/ui/components/position-summary';
import { joinDots, shownRoles } from '@/ui/present/present-over-time';
import { partyWords } from '@/ui/present/present-party';
import { presentPosition } from '@/ui/present/present-position';
import type { ProofCtx } from '@/ui/present/proof-day';

import { statusWord, timelineStatusLabel } from './candidacy-status';
import type { PersonPhotoProps } from './person-photo';
import { PERSON_TEST_IDS } from './person-test-ids';

/**
 * What a presenter of this page reads beside the view-model: the language, the time and, for
 * whoever holds an office, its time zone.
 */
export type PresentCtx = ProofCtx;

/** One candidacy of the filing timeline, as the page draws it. */
export type PresentedCandidacy = {
  id: string;
  officeTitle: string;
  officeHref: string;
  electionLine: string;
  /** The day of the filing, where no step of the timeline shows it; null otherwise. */
  filedLine: string | null;
  /** The way to the office's results, where they list this race's; null where they do not. */
  results: { href: string; text: string; label: string } | null;
  steps: readonly FilingTimelineStep[];
};

type PersonSeatView = PersonDetail['seats'][number];

/** Whether two sources give a date of a seat differently: the page then says neither. */
function differs(seat: PersonSeatView, field: 'since' | 'termEnd'): boolean {
  return (sentOrNull(seat.fieldMeta)?.[field]?.conflict ?? []).length > 0;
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

/** The year of a calendar date, as its first four characters; no date is built. */
function yearOf(date: string): string {
  return date.slice(0, 4);
}

/** The credit under a photo: its author and licence, as far as each is known (D-333). */
function photoCreditText(person: PersonDetail, t: TFunction): string | null {
  if (person.photoCredit === null) {
    return null;
  }
  const credit = person.photoCredit;
  const license = licenseInCredit(credit, person.photoLicense);
  if (license.kind === 'none') {
    return t('profile:photo.creditNoLicense', { credit });
  }
  return t('profile:photo.credit', {
    credit,
    license: license.kind === 'id' ? license.id : t('profile:photo.publicDomain'),
  });
}

/**
 * The whole photo under the header, for a licence that keeps it there (D-1111): with its credit,
 * the licence by the name people read, and where it came from. Null for every other person.
 */
export function presentWholePhoto(person: PersonDetail, t: TFunction): PersonPhotoProps | null {
  const profilePhoto = sentOrNull(person.profilePhoto);
  if (profilePhoto === null) {
    return null;
  }
  const { media, credit, licenseName, licenseUrl, sourceUrl } = profilePhoto;
  const source = parseSafeUrl(sourceUrl, SOURCE_URL_MAX);
  return {
    image: media,
    alt: t('profile:publicPage.photoAlt', { name: person.name }),
    credit: {
      text: t('profile:photo.creditNoLicense', { credit }),
      license: { name: licenseName, url: licenseUrl },
      source:
        source === null
          ? null
          : { name: t('profile:photo.source', { domain: source.domain }), url: source.url },
    },
    testID: PERSON_TEST_IDS.photo,
  };
}

/** The header's one link: the campaign's website where there is one, else the owner's own link. */
function headerLink(data: PersonReadyData): { href: string; domain: string } | null {
  const { person, claimedProfile } = data;
  // A website that is no https link with a host is not offered as a link.
  const website = person.website === null ? null : parseSafeUrl(person.website, SOURCE_URL_MAX);
  if (website !== null) {
    return { href: website.url, domain: website.domain };
  }
  if (
    claimedProfile !== null &&
    claimedProfile.link !== null &&
    claimedProfile.linkDomain !== null
  ) {
    return { href: claimedProfile.link, domain: claimedProfile.linkDomain };
  }
  return null;
}

/** A handle as it is written. */
const AT = '@';

/** True for a person who holds a seat now or stands in a race: the people a party is said of. */
function inSeatOrRace(data: PersonReadyData): boolean {
  return data.person.candidacies.length > 0 || data.seats.some((each) => each.seat.current);
}

/**
 * One office under a person's name, as a translated sentence whose office is a link: "County
 * Treasurer · Wren County, ZZ · Democratic", "Running for City Council, Ward 3 · Alder, ZZ" or
 * "Running for re-election", and the line under it.
 */
export type PersonLine = {
  id: 'office' | 'race';
  i18nKey:
    | 'profile:person.runningLine'
    | 'profile:person.runningLinePlain'
    | 'profile:person.runningAgain'
    | 'profile:person.electedLine'
    | 'profile:person.electedAgain'
    | 'profile:person.ranLine'
    | 'profile:person.ranLinePlain'
    | 'profile:person.officeLine'
    | 'profile:person.officeLinePlain';
  /** `party` is empty in the sentences that name none. */
  values: { office: string; place: string; party: string };
  officeId: string;
  officeHref: string;
  /** "In office since 2019", "Filed · Election on Tue, Nov 2, 2027"; null where nothing is known. */
  under: string | null;
};

/** C-CandidateHeader's props for a person's page, less its elements, which the page draws. */
export type PersonHeaderParts = Omit<
  CandidateHeaderProps,
  'lines' | 'notes' | 'actions' | 'quiet' | 'more' | 'testID'
> & {
  /** The office held, then the race: either, both or neither. */
  lines: readonly PersonLine[];
};

const dayOf = (date: string, ctx: PresentCtx): string => formatDate(date, ctx.locale, 'medium');
/** The day of an election, with its weekday. */
const electionDayOf = (date: string, ctx: PresentCtx): string =>
  formatDate(date, ctx.locale, 'weekdayMedium');

/**
 * What a seat held now says of its term. A term that ran out by the office's own calendar, or that
 * ended by law, is never said to be in office.
 */
function serviceWords(seat: PersonSeatView, t: TFunction, ctx: PresentCtx): string {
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

/** The next election of the seat held, where one is known, is to come and no two sources differ on it. */
function nextElectionOf({ depth }: PersonReadyData, ctx: PresentCtx): string | null {
  const { value, proof } = depth.nextElection;
  return value === null ||
    (proof?.conflict ?? proof?.meta?.conflict ?? []).length > 0 ||
    termHasRun(value, ctx.zone ?? null, ctx.now)
    ? null
    : value;
}

/** How far a candidacy got, and its election day. */
function raceWords(race: PersonCandidacyView, t: TFunction, ctx: PresentCtx): string {
  const status = statusWord(race.status, t);
  const day = t('profile:timeline.election', { date: electionDayOf(race.electionDate, ctx) });
  return status === null ? day : joinDots([status, day], t);
}

/**
 * What stands under a person's name: the office they hold with the time they hold it, then the race
 * they are in with how far it got and its day. A holder with no race has the seat's next election
 * beside their term, so the day to come stands once. A race they won stays, as won, until its term
 * begins. For someone with neither, the last race they were in.
 */
export function presentPersonLines(
  data: PersonReadyData,
  t: TFunction,
  ctx: PresentCtx,
): PersonLine[] {
  const party = inSeatOrRace(data) ? partyWords(data.depth.party, t) : null;
  const line = (
    id: PersonLine['id'],
    office: PersonCandidacyView['office'],
    word: string | null,
    under: string,
    again = false,
  ): PersonLine => ({
    id,
    i18nKey: again
      ? 'profile:person.runningAgain'
      : id === 'race'
        ? word === null
          ? 'profile:person.runningLinePlain'
          : 'profile:person.runningLine'
        : word === null
          ? 'profile:person.officeLinePlain'
          : 'profile:person.officeLine',
    values: { office: office.title, place: office.jurisdictionName, party: word ?? '' },
    officeId: office.id,
    officeHref: `/office/${office.slug}`,
    under,
  });
  const seat = data.seats.find((each) => each.seat.current)?.seat;
  const race = currentRace(data.person, ctx.now);
  const lines: PersonLine[] = [];
  if (seat !== undefined) {
    const next = race === null ? nextElectionOf(data, ctx) : null;
    const service = serviceWords(seat, t, ctx);
    lines.push(
      line(
        'office',
        seat.office,
        party,
        next === null
          ? service
          : joinDots(
              [service, t('profile:person.nextElection', { date: electionDayOf(next, ctx) })],
              t,
            ),
      ),
    );
  }
  if (race !== null) {
    lines.push(
      line(
        'race',
        race.office,
        seat === undefined ? party : null,
        raceWords(race, t, ctx),
        race.office.id === seat?.office.id,
      ),
    );
  }
  const won = race === null && seat !== undefined ? incomingRace(data.person, ctx.now) : null;
  if (won !== null) {
    const elected = line('race', won.office, null, raceWords(won, t, ctx));
    lines.push({
      ...elected,
      i18nKey: electedAgain(data.person, won)
        ? 'profile:person.electedAgain'
        : 'profile:person.electedLine',
    });
  }
  const [last] = data.person.candidacies;
  if (lines.length === 0 && last !== undefined) {
    const under = raceWords(last, t, ctx);
    lines.push(
      RAN.has(last.status) && electionOver(last.electionDate, ctx.now)
        ? {
            ...line('race', last.office, party, under),
            i18nKey: party === null ? 'profile:person.ranLinePlain' : 'profile:person.ranLine',
          }
        : line('office', last.office, party, under),
    );
  }
  return lines;
}

/**
 * What the person does inside the body they sit in, for the line of the office they hold (D-1166):
 * "Mayor pro tem · Chairs Finance". A role in the body of another office says which, and the ones
 * there is no room for stand with what is known of the person.
 */
export function presentPersonDuty(
  { roles }: PersonReadyData,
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

/**
 * The person as their discussion knows them. The place is the one of the first line under the name:
 * the office held, else the race. A person the answer says was merged is the one they became.
 */
export function discussSubjectOf(
  person: PersonDetail,
  lines: readonly PersonLine[],
): DiscussSubject {
  return {
    kind: 'person',
    id: person.id,
    slug: person.slug,
    name: person.name,
    place: lines[0]?.values.place ?? null,
  };
}

/**
 * C-CandidateHeader's props for a person. Every person gets the same header: the photo or the
 * initials, the name as people write it, and the office held and the race, each with its place. A
 * party the sources differ on is not said. A claimed page shows its owner's handle, bio and link and
 * how many people follow it, when any do.
 */
export function presentPersonHeader(
  data: PersonReadyData,
  t: TFunction,
  ctx: PresentCtx,
): PersonHeaderParts {
  const { person } = data;
  const owner = person.claimedBy;
  const followers =
    !person.claimed || person.followerCount === 0
      ? null
      : t('profile:stats.followers', { count: person.followerCount });
  const handle = owner === null ? null : AT + owner.handle;

  // No photo is the normal case: with neither a photo nor an owner's, the initials stand.
  const image = person.photo ?? owner?.avatar ?? null;
  return {
    image: image === null ? null : { key: image.key, url: image.url },
    name: person.name,
    lines: presentPersonLines(data, t, ctx),
    meta:
      handle !== null && followers !== null
        ? t('profile:person.meta', { handle, followers })
        : (handle ?? followers),
    bio: data.claimedProfile?.bio ?? null,
    link: headerLink(data),
    // A photo from public records carries its credit; the owner's own photo has none to state.
    photoCredit:
      person.photo === null || person.photoSource === 'owner' ? null : photoCreditText(person, t),
    linkTestID: PERSON_TEST_IDS.website,
  };
}

/**
 * One candidacy of the filing timeline: its office, its election, the statuses it has reached in
 * the order they were reached. Only what the list states is
 * drawn: no step is added, no date is worked out, and a status whose day no source states has none.
 */
export function presentCandidacy(
  candidacy: PersonCandidacyView,
  t: TFunction,
  ctx: PresentCtx,
): PresentedCandidacy {
  const officeHref = `/office/${candidacy.office.slug}`;
  // Each date is the calendar date as the list writes it, with its weekday: no date is built.
  const date = formatDate(candidacy.electionDate, ctx.locale, 'weekday');
  const timeline = candidacyTimeline(candidacy);
  return {
    id: candidacy.id,
    officeTitle: candidacy.office.title,
    officeHref,
    electionLine: t('profile:timeline.election', { date }),
    filedLine:
      timeline.filed === null
        ? null
        : t('profile:timeline.filedOn', {
            date: formatDate(timeline.filed, ctx.locale, 'medium'),
          }),
    results:
      sentOrNull(candidacy.resultOnFile) === true
        ? {
            // The office's page, opened at its results (06b section 7.1).
            href: `${officeHref}?section=results`,
            text: t('profile:timeline.results'),
            label: t('profile:timeline.resultsOf', { office: candidacy.office.title, date }),
          }
        : null,
    steps: timeline.steps.map(({ status, day }) => ({
      status,
      label: timelineStatusLabel(status, t),
      date: day === null ? null : t('common:date', { date: day }),
      reached: true,
    })),
  };
}

/** The domain to print under Donate or Volunteer; null when the address is no link to open. */
export function outsideLinkDomain(url: string | null): string | null {
  return url === null ? null : (parseSafeUrl(url, SOURCE_URL_MAX)?.domain ?? null);
}

/**
 * One office the person holds or held, as a C-ListRow that opens it: the office's title, its place,
 * and its term as far as it is known. A term end that is past by the office's own calendar says the
 * day the term ran to (D-1111), and a seat that closed with its government that day.
 */
export function presentSeat(
  item: PersonReadyData['seats'][number],
  t: TFunction,
  ctx: PresentCtx,
): ListRowProps & { subtitle: string } {
  const { seat } = item;
  const term = termWords(seat, t, ctx);
  const place = seat.office.jurisdictionName;
  return {
    title: seat.office.title,
    subtitle: term === null ? place : joinDots([place, term], t),
    trailing: { kind: 'chevron' },
    href: item.officeHref,
    testID: `${PERSON_TEST_IDS.seat}-${seat.office.slug}`,
  };
}

/** The term of a seat, held or not; null where nothing of it is known. */
function termWords(seat: PersonSeatView, t: TFunction, ctx: PresentCtx): string | null {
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

/** What the page binds its position summaries to. */
export type PositionsBind = {
  /** The issues whose quotes are open. */
  open: ReadonlySet<string>;
  onToggle: (issueId: string) => void;
  /** Kept for C-PositionSummary: an outside link opens itself. */
  onOpenLink: (url: string) => void;
};

/** The "On your issues" group: one summary for each of the viewer's issues that has one. */
export type PersonPositions = { heading: string; summaries: readonly PositionSummaryProps[] };

/**
 * Where the person stands on the viewer's issues (D-943, D-948): C-PositionSummary's props for each
 * position, in the order the view-model gives them, the starred issues first. Every person gets the
 * same group: nothing in it depends on who wrote a summary or on what it says. Nothing is drawn
 * where there is none, while the summaries are switched off, nor on a retired profile.
 */
export function presentPersonPositions(
  data: PersonReadyData,
  t: TFunction,
  ctx: PresentCtx,
  bind: PositionsBind,
): PersonPositions | null {
  const { person, positions } = data;
  if (positions === null || positions.length === 0 || person.retiredAt !== null) {
    return null;
  }
  // A visitor with no session has saved no issues, so nothing here is called theirs.
  const visitor = data.publicPage !== null;
  const heading = visitor ? t('profile:section.positionsVisitor') : t('profile:section.positions');
  const context = { ...ctx, personName: person.name };
  return {
    heading,
    summaries: positions.map((view) =>
      // The page keeps no names of its own for the issues: the neutral name the API sends stands.
      presentPosition(view, null, t, context, {
        open: bind.open.has(view.issueId),
        onToggle: () => {
          bind.onToggle(view.issueId);
        },
        onOpenLink: bind.onOpenLink,
        testID: `${PERSON_TEST_IDS.position}-${view.issueId}`,
      }),
    ),
  };
}

/** One of the campaign's own pages, as a link with the site it opens. */
export type PersonSupportLink = {
  id: 'site' | 'donate' | 'volunteer';
  label: string;
  href: string;
  host: string;
  testID: string;
};

/** The campaign's own links. */
export type PersonSupport = {
  /** The site, and each page the header has no button for. */
  links: readonly PersonSupportLink[];
  /** The donation and volunteer pages, which the header offers to everyone but the owner. */
  header: readonly PersonSupportLink[];
};

/** An address as two links are compared: as it opens, less the slashes at its end. */
function comparable(url: string | null): string | null {
  const safe = url === null ? null : parseSafeUrl(url, SOURCE_URL_MAX);
  return safe === null ? null : safe.url.replace(/\/+$/u, '');
}

/**
 * The outside pages the header offers already: its one link, and the Donate and Volunteer of a
 * claimed profile (D-095), which stand for everyone but the owner.
 */
function offeredAlready(data: PersonReadyData): ReadonlySet<string> {
  const { person, owner, links } = data;
  const urls: (string | null)[] = [headerLink(data)?.href ?? null];
  if (owner === null) {
    urls.push(links.donate === null ? null : person.donateUrl);
    urls.push(links.volunteer === null ? null : person.volunteerUrl);
  }
  const offered = new Set<string>();
  for (const url of urls) {
    const address = comparable(url);
    if (address !== null) {
      offered.add(address);
    }
  }
  return offered;
}

/**
 * The campaign's own site and its official donation and volunteer pages (D-948), as plain outside
 * links with the site each opens, the same for every candidate whose campaign publishes them. The
 * donation and volunteer pages go to the header's own buttons. A page the header offers already, as
 * its link or as a claimed profile's Donate or Volunteer, is not offered twice. Null where nothing is
 * left to draw, and on a retired profile.
 */
export function presentPersonSupport(data: PersonReadyData, t: TFunction): PersonSupport | null {
  const { person, support } = data;
  if (support === null || person.retiredAt !== null) {
    return null;
  }
  const offered = offeredAlready(data);
  const drawn: { id: PersonSupportLink['id']; label: string; link: SupportLink }[] = [];
  const add = (id: PersonSupportLink['id'], label: string, link: SupportLink | null): void => {
    if (link === null) {
      return;
    }
    const address = comparable(link.url);
    if (address !== null && !offered.has(address)) {
      drawn.push({ id, label, link });
    }
  };
  add('site', t('profile:support.site'), support.site);
  add('donate', t('profile:support.donate'), support.donate);
  add('volunteer', t('profile:support.volunteer'), support.volunteer);
  if (drawn.length === 0) {
    return null;
  }
  const links = drawn.map(({ id, label, link }) => ({
    id,
    label,
    href: link.url,
    host: link.host,
    testID: `${PERSON_TEST_IDS.support}-${id}`,
  }));
  // The owner's header holds the ways into editing alone, so their page lists every link; and a
  // button the profile's own page has taken already is not drawn twice, so the other one is listed.
  const inHeader = ({ id }: PersonSupportLink): boolean =>
    data.owner === null && id !== 'site' && data.links[id] === null;
  return {
    links: links.filter((link) => !inHeader(link)),
    header: links.filter(inHeader),
  };
}
