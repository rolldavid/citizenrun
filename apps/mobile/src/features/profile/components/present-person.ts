import {
  SOURCE_URL_MAX,
  candidacyTimeline,
  formatDate,
  licenseInCredit,
  parseSafeUrl,
  termEndOf,
  termHasRun,
  termRunOut,
  sentOrNull,
} from '@citizenrun/shared';
import type { PersonCandidacyView, PersonDetail, TFunction } from '@citizenrun/shared';
import { createElement } from 'react';

import type { PersonReadyData } from '@/features/profile/view-models/person.types';
import { currentRace } from '@/features/profile/view-models/person.build';
import { DEPTH_TEST_IDS, proofOf } from '@/lib/view-models/depth';
import type { PersonDepth, Proof } from '@/lib/view-models/depth.types';
import type { SupportLink } from '@/lib/view-models/win.types';
import type { CandidateHeaderProps } from '@/ui/components/candidate-header';
import type { FactTileProps } from '@/ui/components/fact-tile';
import type { FieldProofProps } from '@/ui/components/field-proof-sheet';
import type { FilingTimelineStep } from '@/ui/components/filing-timeline';
import type { ListRowProps } from '@/ui/components/list-row';
import { OfficeTile } from '@/ui/components/office-tile';
import type { PositionSummaryProps } from '@/ui/components/position-summary';
import type { SourceLinkProps } from '@/ui/components/source-link';
import { formatList } from '@/ui/present/list';
import { presentFactMark, presentFieldProof } from '@/ui/present/present-field-proof';
import type { FieldProofBind } from '@/ui/present/present-field-proof';
import { besideName, presentNameLine, presentNameProof } from '@/ui/present/present-name-proof';
import { presentPartyFacts, presentPartyProof } from '@/ui/present/present-party';
import type { PartyTags } from '@/ui/present/present-party';
import { presentPosition } from '@/ui/present/present-position';
import { sourceLine } from '@/ui/present/present-sources';
import type { ProofCtx } from '@/ui/present/proof-day';

import { candidacyTagFor, timelineStatusLabel } from './candidacy-status';
import type { CandidacyTag } from './candidacy-status';
import type { PersonPhotoProps } from './person-photo';
import { PERSON_TEST_IDS } from './person-test-ids';

export { candidacyTagFor } from './candidacy-status';

/**
 * What a presenter of this page reads beside the view-model: the language, the time and, for
 * whoever holds an office, its time zone.
 */
export type PresentCtx = ProofCtx;

/**
 * The one line under a person's name, as a translated sentence whose office is a link: "Running for
 * City Council, Ward 3 · Alder, ZZ · Democratic", or without "Running for" for whoever holds the
 * office or no longer runs for it.
 */
export type PersonLine = {
  i18nKey:
    | 'profile:person.runningLine'
    | 'profile:person.runningLinePlain'
    | 'profile:person.officeLine'
    | 'profile:person.officeLinePlain';
  /** `party` is empty in the two sentences that name none. */
  values: { office: string; place: string; party: string };
  officeHref: string;
};

/** C-CandidateHeader's props for a person's page, less its elements, which the page draws. */
export type PersonHeaderParts = Omit<
  CandidateHeaderProps,
  'tag' | 'line' | 'actions' | 'quiet' | 'more' | 'testID'
> & {
  /** Where the person stands, in one tag; null for someone with no seat and no race. */
  tag: CandidacyTag | null;
  line: PersonLine | null;
};

/** What the Facts group holds: its tiles, and the facts no source gives, each as one quiet line. */
export type PersonFacts = {
  known: readonly PersonFact[];
  missing: readonly { id: PersonFact['id']; text: string; testID: string }[];
};

/** One tile of the Facts group: C-FactTile's props, less the press the page binds. */
export type PersonFact = Required<
  Pick<FactTileProps, 'label' | 'value' | 'valueRole' | 'line' | 'form' | 'mark' | 'proof'>
> & {
  id: 'party' | 'since' | 'termEnds' | 'nextElection';
  testID: string;
};

/** One office held: its row, the whole line a screen reader hears, and the note under it. */
export type PresentedSeat = {
  row: ListRowProps & { subtitle: string };
  /** The office and its term as one line; null where the row's own words say all of it. */
  line: string | null;
  /**
   * The last day of a term that ended, or how a date of the seat was worked out or how old it is;
   * null for a date read and fresh.
   */
  note: string | null;
};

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
  source: { href: string; domain: string } | null;
};

/** The year of a calendar date, as its first four characters; no date is built. */
function yearOf(date: string): string {
  return date.slice(0, 4);
}

/** The credit under a photo: its author and licence, as far as each is known (D-333). */
function photoCreditText(person: PersonDetail, t: TFunction): string {
  if (person.photoCredit === null) {
    return t('profile:photo.creditUnknown');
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

const NO_PARTY: PartyTags = { tags: [], note: null };

/** True for a person who holds a seat now or stands in a race: the people a party is said of. */
function inSeatOrRace(data: PersonReadyData): boolean {
  return data.person.candidacies.length > 0 || data.seats.some((each) => each.seat.current);
}

/**
 * The party of a holder or a candidate as words in neutral tags, as the seat's ballot reads it,
 * with the note where sources differ (D-944). A person with no seat and no race has none.
 */
export function presentPersonParty(data: PersonReadyData, t: TFunction): PartyTags {
  return inSeatOrRace(data) ? presentPartyFacts(data.depth.party, t) : NO_PARTY;
}

/**
 * C-FieldProofSheet's props for the party the header's tags say: every source with the party it
 * names. Null where no party tag is drawn and where nothing says where the party was read.
 */
export function presentPersonPartyProof(
  data: PersonReadyData,
  t: TFunction,
  ctx: PresentCtx,
  bind: FieldProofBind,
): FieldProofProps | null {
  if (!inSeatOrRace(data)) {
    return null;
  }
  return presentPartyProof(t('profile:facts.party'), data.depth.party, t, ctx, bind);
}

/** The office the header names, and whether the person runs for it. */
export type PersonOffice = { office: PersonCandidacyView['office']; running: boolean };

/**
 * The one office a person's header and its row beside the page name: the one they run for now, else
 * the one they hold, else the one they last ran for.
 */
export function presentPersonOffice(data: PersonReadyData, now: Date): PersonOffice | null {
  const race = currentRace(data.person, now);
  if (race !== null) {
    return { office: race.office, running: true };
  }
  const held = data.seats.find((each) => each.seat.current);
  const office = held?.seat.office ?? data.person.candidacies[0]?.office;
  return office === undefined ? null : { office, running: false };
}

/** The one tag beside the name: the race's status, else that the office is held, else how it ended. */
function tagOf(data: PersonReadyData, t: TFunction, now: Date): CandidacyTag | null {
  const race = currentRace(data.person, now);
  if (race !== null) {
    return candidacyTagFor(race.status, t);
  }
  const held = data.seats.filter((each) => each.seat.current);
  const unmarked = held.filter((each) => sentOrNull(each.seat.termEndedOn) === null);
  if (unmarked.some(({ seat }) => termRunOut(seat, sentOrNull(seat.timezone), now) === null)) {
    return { label: t('profile:person.inOffice'), variant: 'solid' };
  }
  if (unmarked.length > 0) {
    // The last day has passed: the seat's row says so, and nobody is said to be in office.
    return null;
  }
  if (held.length > 0) {
    // Shown as the holder still, and no longer said to be in office (D-1111).
    return { label: t('profile:person.termEnded'), variant: 'outline' };
  }
  const [newest] = data.person.candidacies;
  return newest === undefined ? null : candidacyTagFor(newest.status, t);
}

/**
 * C-CandidateHeader's props for a person from public records. Every person gets the same header:
 * the photo or the initials, the name as people write it, one tag for where they stand, and one
 * line that names the office, its place and the party as a word. Where sources differ on the party
 * the line holds every party named and a note says so. A claimed page shows its owner's handle,
 * bio and link and how many people follow it, when any do; an unclaimed one shows none of them,
 * because it is a record of a person and no account.
 */
export function presentPersonHeader(
  data: PersonReadyData,
  t: TFunction,
  ctx: PresentCtx,
): PersonHeaderParts {
  const { person } = data;
  const owner = person.claimedBy;
  const named = presentPersonOffice(data, ctx.now);
  const party = presentPersonParty(data, t);
  const word =
    party.tags.length === 0
      ? null
      : formatList(
          party.tags.map((tag) => tag.text),
          t,
        );

  const notes: { text: string; testID: string }[] = [];
  if (party.note !== null) {
    notes.push({ text: party.note, testID: DEPTH_TEST_IDS.personPartyNote });
  }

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
    tag: tagOf(data, t, ctx.now),
    line:
      named === null
        ? null
        : {
            i18nKey: named.running
              ? word === null
                ? 'profile:person.runningLinePlain'
                : 'profile:person.runningLine'
              : word === null
                ? 'profile:person.officeLinePlain'
                : 'profile:person.officeLine',
            values: {
              office: named.office.title,
              place: named.office.jurisdictionName,
              party: word ?? '',
            },
            officeHref: `/office/${named.office.slug}`,
          },
    meta:
      handle !== null && followers !== null
        ? t('profile:person.meta', { handle, followers })
        : (handle ?? followers),
    notes,
    bio: data.claimedProfile?.bio ?? null,
    link: headerLink(data),
    // A photo from public records carries its credit; the owner's own photo has none to state.
    photoCredit:
      person.photo === null || person.photoSource === 'owner' ? null : photoCreditText(person, t),
    linkTestID: PERSON_TEST_IDS.website,
  };
}

/**
 * Where a page nobody has claimed came from, in one sentence: it is the public record of a person
 * and not an account. Null for a claimed page. Whether a page is claimed is its own fact: an owner
 * hidden from this viewer still owns it.
 */
export function presentPersonOrigin(data: PersonReadyData, t: TFunction): string | null {
  const { person } = data;
  if (person.claimed) {
    return null;
  }
  return person.origin === 'filing'
    ? t('profile:person.fromFilings')
    : t('profile:person.fromRecords');
}

/**
 * One candidacy of the filing timeline: its office, its election, the statuses it has reached in
 * the order they were reached, and where the list is published. Only what the list states is
 * drawn: no step is added, no date is worked out, and a status whose day no source states has none.
 */
export function presentCandidacy(
  candidacy: PersonCandidacyView,
  t: TFunction,
  ctx: PresentCtx,
): PresentedCandidacy {
  const source =
    candidacy.sourceUrl === null ? null : parseSafeUrl(candidacy.sourceUrl, SOURCE_URL_MAX);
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
    source: source === null ? null : { href: source.url, domain: source.domain },
  };
}

/** The domain to print under Donate or Volunteer; null when the address is no link to open. */
export function outsideLinkDomain(url: string | null): string | null {
  return url === null ? null : (parseSafeUrl(url, SOURCE_URL_MAX)?.domain ?? null);
}

/** How a date was worked out or how old it is, as the one caption under it; null for neither. */
function dateNote(proof: Proof | null, t: TFunction, ctx: PresentCtx): string | null {
  const mark = presentFactMark(proof, t, ctx);
  if (mark === null) {
    return null;
  }
  const from = proof?.derivedFrom ?? null;
  if (mark.kind === 'derived' && from !== null && from.kind === 'result' && from.year !== null) {
    return t('profile:seat.derived', { year: String(from.year) });
  }
  return mark.text;
}

/**
 * One office the person holds or held, as a C-ListRow: the plain office tile, the office's title,
 * and its term. A seat held now says the year it began and the day its term ends, as far as each
 * is known, with a note under a date that was worked out (D-942); a term end that is past by the
 * office's own calendar says the day the term ran to (D-1111). A seat that ended says the year it
 * ended, or the day where its government ended (D-1111); one whose term ended with no successor on
 * file says so, and after the days its holder is still shown, that the holder is not known. The row
 * opens the office. `facts` are the seat's depth facts, null where none came. With `datesAbove` the
 * tiles over the row say when the term began and when it ends, so the row says the place instead.
 */
export function presentSeat(
  item: PersonReadyData['seats'][number],
  facts: PersonDepth['seats'][number] | null,
  t: TFunction,
  ctx: PresentCtx,
  datesAbove = false,
): PresentedSeat {
  const { seat } = item;
  const office = seat.office.title;
  const since = seat.since === null ? null : yearOf(seat.since);
  const termEnd = termEndOf(seat);
  // A default with no source is not stated, but nobody is said to hold the seat past it.
  const end = termEnd?.stated === true ? formatDate(termEnd.day, ctx.locale, 'medium') : null;
  const over = termEnd !== null && termHasRun(termEnd.day, sentOrNull(seat.timezone), ctx.now);
  const endedOn = sentOrNull(seat.termEndedOn);
  const closedOn = sentOrNull(seat.governmentEndedOn);
  let subtitle: string;
  let line: string | null = null;
  if (endedOn !== null) {
    // Within the days a holder is still shown the mark stands; after them nobody is named (D-1111).
    const day = formatDate(endedOn, ctx.locale, 'medium');
    subtitle = seat.current ? t('common:termEnded') : t('profile:seat.endedNotKnown', { end: day });
    line = seat.current ? t('profile:seat.ended', { office }) : null;
  } else if (seat.current && since !== null && end !== null) {
    subtitle = over
      ? t('profile:seat.sinceRan', { since, end })
      : t('profile:seat.sinceEnds', { since, end });
    line = over
      ? t('profile:seat.termTo', { office, since, end })
      : t('profile:seat.term', { office, since, end });
  } else if (seat.current && end === null && over) {
    subtitle = since === null ? t('office:holder.lastKnown') : t('office:holder.took', { since });
    line =
      since === null
        ? t('profile:seat.termLastKnown', { office })
        : t('profile:seat.termTook', { office, since });
  } else if (seat.current && since !== null) {
    subtitle = t('profile:person.since', { year: since });
    line = t('profile:seat.termSince', { office, since });
  } else if (seat.current && end !== null) {
    subtitle = over ? t('profile:seat.ran', { end }) : t('profile:seat.ends', { end });
    line = over
      ? t('profile:seat.termRan', { office, end })
      : t('profile:seat.termEnds', { office, end });
  } else if (closedOn !== null) {
    subtitle = t('profile:seat.governmentEnded', {
      end: formatDate(closedOn, ctx.locale, 'medium'),
    });
  } else if (!seat.current && seat.until !== null) {
    subtitle = t('profile:person.until', { year: yearOf(seat.until) });
  } else {
    subtitle = t('profile:person.sinceUnknown');
  }
  // One note, under a term that is said: the last day of a term that ended, else how the term end was
  // worked out before how the start was.
  const note =
    line === null
      ? null
      : endedOn !== null
        ? t('profile:seat.ran', { end: formatDate(endedOn, ctx.locale, 'medium') })
        : (dateNote(end === null ? null : (facts?.termEndsOn.proof ?? null), t, ctx) ??
          dateNote(since === null ? null : (facts?.since.proof ?? null), t, ctx));
  const dated = line !== null && datesAbove;
  if (dated) {
    subtitle = endedOn === null ? seat.office.jurisdictionName : subtitle;
  }
  return {
    row: {
      // A seat names its office without the office's type, so the tile carries no glyph.
      leading: createElement(OfficeTile, { illustration: null, size: 'md' }),
      title: office,
      subtitle,
      trailing: { kind: 'chevron' },
      href: item.officeHref,
      testID: `${PERSON_TEST_IDS.seat}-${seat.office.slug}`,
    },
    line: dated && endedOn === null ? null : line,
    note: dated ? null : note,
  };
}

/** The source line of a seat: its row under the seat, and the footing it opens. */
export type SeatSource = Pick<SourceLinkProps, 'confidence' | 'text' | 'testID'> & {
  proof: FieldProofProps;
};

/** The zone the days of a seat are read in: its office's own. */
function seatCtx(item: PersonReadyData['seats'][number], ctx: PresentCtx): PresentCtx {
  return { ...ctx, zone: sentOrNull(item.seat.timezone) };
}

/**
 * Where the name of whoever holds a seat was read and when (D-1140). For a term that ended with no
 * successor on file the footing has the source of its last day too (D-1114). Else the source of
 * that day, or of the day the seat's government ended (D-1111); null for a seat with none of them.
 */
export function presentSeatSource(
  item: PersonReadyData['seats'][number],
  facts: PersonDepth['seats'][number] | null,
  t: TFunction,
  pageCtx: PresentCtx,
  bind: FieldProofBind,
): SeatSource | null {
  const ctx = seatCtx(item, pageCtx);
  const ended = seatEndSource(item, facts, t, ctx, bind);
  const name = facts?.name ?? null;
  const text = name === null ? null : presentNameLine(name, t, ctx);
  if (name === null || text === null) {
    return ended;
  }
  const { office } = item.seat;
  const proof = presentNameProof(t('profile:seat.holder'), office.title, name, t, ctx, bind);
  const last = ended?.proof ?? null;
  return {
    // One quiet line: how sure the source is stands in the footing it opens. That sources differ is said.
    confidence: null,
    text: name.disputed
      ? t('common:source.withNote', { note: t('common:proof.holderDisputed'), line: text })
      : text,
    testID: `${PERSON_TEST_IDS.seatSource}-${office.slug}`,
    proof:
      last === null
        ? proof
        : {
            ...proof,
            // Said of every source in the sheet, or of none.
            cadence: proof.cadence === last.cadence ? proof.cadence : null,
            sources: [
              ...proof.sources,
              // The name's own words stand over it, so the last day keeps what is true of it alone.
              ...besideName(
                {
                  ...last,
                  sources: last.sources.map((source) => ({
                    ...source,
                    value:
                      source.value ??
                      t('common:ui.factRow.label', { label: last.label, value: last.value }),
                  })),
                },
                t,
              ).sources,
            ],
            disputed: proof.disputed ?? last.disputed,
          },
  };
}

/** The source of the day a term or its government ended; null where neither has one stored. */
function seatEndSource(
  item: PersonReadyData['seats'][number],
  facts: PersonDepth['seats'][number] | null,
  t: TFunction,
  ctx: PresentCtx,
  bind: FieldProofBind,
): SeatSource | null {
  const { fieldMeta } = item.seat;
  const governmentEndedOn = sentOrNull(item.seat.governmentEndedOn);
  const { value = null, proof = null } =
    governmentEndedOn === null
      ? (facts?.termEndedOn ?? {})
      : { value: governmentEndedOn, proof: proofOf(fieldMeta.governmentEndedOn) };
  const meta = proof?.meta ?? null;
  if (value === null || proof === null || meta === null) {
    return null;
  }
  const day = t('profile:facts.day', { date: formatDate(value, ctx.locale, 'medium') });
  return {
    confidence: meta.confidence,
    text: sourceLine(meta, t, ctx),
    testID: `${PERSON_TEST_IDS.seatSource}-${item.seat.office.slug}`,
    proof: presentFieldProof(
      governmentEndedOn === null ? t('profile:facts.termRan') : t('profile:facts.governmentEnded'),
      day,
      proof,
      t,
      ctx,
      bind,
    ),
  };
}

/**
 * The office the header names as one row beside the page: with the day of the election for whoever
 * runs for it, and with its term for whoever holds it. `note` is the last day of a term that ended
 * with no successor on file (D-1114), else null. `held` is the seat's place where the person holds
 * the office, else null. The row opens the office.
 */
export function presentPersonOfficeRow(
  data: PersonReadyData,
  t: TFunction,
  ctx: PresentCtx,
): {
  row: ListRowProps & { subtitle: string };
  note: string | null;
  held: number | null;
} | null {
  const named = presentPersonOffice(data, ctx.now);
  if (named === null) {
    return null;
  }
  const { office } = named;
  const held = named.running ? -1 : data.seats.findIndex((each) => each.seat.current);
  const seat = data.seats[held];
  // The race that names the office: `presentPersonOffice` takes the same one.
  const race = currentRace(data.person, ctx.now) ?? data.person.candidacies[0];
  let subtitle: string;
  let note: string | null = null;
  if (seat !== undefined) {
    const presented = presentSeat(seat, data.depth.seats[held] ?? null, t, ctx);
    subtitle = presented.row.subtitle;
    note = sentOrNull(seat.seat.termEndedOn) === null ? null : presented.note;
  } else {
    subtitle =
      race === undefined
        ? office.jurisdictionName
        : t('profile:timeline.election', {
            date: formatDate(race.electionDate, ctx.locale, 'medium'),
          });
  }
  return {
    row: {
      leading: createElement(OfficeTile, { illustration: null, icon: 'pin', size: 'md' }),
      title: office.title,
      subtitle,
      trailing: { kind: 'chevron' },
      href: `/office/${office.slug}`,
      testID: PERSON_TEST_IDS.officeRow,
    },
    note,
    held: seat === undefined ? null : held,
  };
}

/** A value's footing as the sheet shows it; null for a value with none. */
function proofFor(
  label: string,
  value: string | null,
  proof: Proof | null,
  t: TFunction,
  ctx: PresentCtx,
  bind: FieldProofBind,
): FieldProofProps | null {
  return value === null || proof === null
    ? null
    : presentFieldProof(label, value, proof, t, ctx, bind);
}

/**
 * The Facts group of a holder's or a candidate's page (D-943 item 5): the party, and for a seat
 * held now the year it began, the day its term ends or ran to and the seat's next election, each a
 * tile one tap from its footing where it has one. The header names the party, so its tile stands
 * only where it has a footing to open or a mark to show. A start nobody knows is said by the seat's
 * own row. The term's end and the next election are named under the tiles where no source gives
 * them; the election is left out while the seat's office is still on its way, so nothing is called
 * unknown before it is read. On a phone a party of two words or more takes a whole row. A person
 * with no seat and no race has no facts.
 */
export function presentPersonFacts(
  data: PersonReadyData,
  t: TFunction,
  ctx: PresentCtx,
  bind: FieldProofBind,
  compact: boolean,
): PersonFacts {
  if (!inSeatOrRace(data)) {
    return { known: [], missing: [] };
  }
  const { depth } = data;
  const facts: PersonFact[] = [];
  const missing: PersonFacts['missing'][number][] = [];
  const id = (part: PersonFact['id']): string => `${DEPTH_TEST_IDS.personFacts}-${part}`;
  const lacks = (part: PersonFact['id'], label: string): void => {
    missing.push({
      id: part,
      text: t('common:ui.factRow.label', { label, value: t('common:notKnownYet') }),
      testID: id(part),
    });
  };

  const party = presentPersonParty(data, t);
  const partyProof = presentPersonPartyProof(data, t, ctx, bind);
  const partyMark: PersonFact['mark'] =
    party.note === null
      ? presentFactMark(depth.party.proof, t, ctx)
      : { kind: 'disputed', text: t('common:mark.disputed') };
  const said = party.tags.some((tag) => tag.variant !== 'unknown');
  if (said && (partyProof !== null || partyMark !== null)) {
    const words = formatList(
      party.tags.map((tag) => tag.text),
      t,
    );
    facts.push({
      id: 'party',
      label: t('profile:facts.party'),
      value: { text: words, about: false },
      valueRole: 'heading',
      line: null,
      form: compact && /\s/u.test(words) ? 'wide' : 'plain',
      mark: partyMark,
      proof: partyProof,
      testID: id('party'),
    });
  }

  const held = data.seats.findIndex((each) => each.seat.current);
  const seat = held === -1 ? null : (depth.seats[held] ?? null);
  const sent = data.seats[held]?.seat;
  if (seat !== null && sent !== undefined) {
    const ended = sentOrNull(sent.termEndedOn);
    const termEnd = termEndOf(sent);
    const over =
      ended !== null ||
      (termEnd !== null && termHasRun(termEnd.day, sentOrNull(sent.timezone), ctx.now));
    if (seat.since.value !== null) {
      const label = over ? t('profile:facts.took') : t('profile:facts.since');
      const text = yearOf(seat.since.value);
      facts.push({
        id: 'since',
        label,
        value: { text, about: false },
        valueRole: 'heading',
        line: null,
        form: 'plain',
        mark: presentFactMark(seat.since.proof, t, ctx),
        proof: proofFor(label, text, seat.since.proof, t, ctx, bind),
        testID: id('since'),
      });
    }
    // The day the bundle says the term ended, else the day it was to end, where it can be stated.
    const endDay = ended ?? (termEnd?.stated === true ? termEnd.day : null);
    const endProof = ended === null ? seat.termEndsOn.proof : seat.termEndedOn.proof;
    const endLabel =
      over && endDay !== null ? t('profile:facts.termRan') : t('profile:facts.termEnds');
    const endText =
      endDay === null
        ? null
        : t('profile:facts.day', { date: formatDate(endDay, ctx.locale, 'medium') });
    if (endText === null) {
      lacks('termEnds', endLabel);
    } else {
      facts.push({
        id: 'termEnds',
        label: endLabel,
        value: { text: endText, about: false },
        valueRole: 'heading',
        line: null,
        form: 'plain',
        mark: presentFactMark(endProof, t, ctx),
        proof: proofFor(endLabel, endText, endProof, t, ctx, bind),
        testID: id('termEnds'),
      });
    }
    if (!data.seatPending) {
      const nextLabel = t('profile:facts.nextElection');
      const nextText =
        depth.nextElection.value === null
          ? null
          : t('profile:facts.day', {
              date: formatDate(depth.nextElection.value, ctx.locale, 'medium'),
            });
      if (nextText === null) {
        lacks('nextElection', nextLabel);
      } else {
        facts.push({
          id: 'nextElection',
          label: nextLabel,
          value: { text: nextText, about: false },
          valueRole: 'heading',
          line: null,
          form: 'plain',
          mark: presentFactMark(depth.nextElection.proof, t, ctx),
          proof: proofFor(nextLabel, nextText, depth.nextElection.proof, t, ctx, bind),
          testID: id('nextElection'),
        });
      }
    }
  }
  return { known: facts, missing };
}

/** What the page binds its position summaries to. */
export type PositionsBind = {
  /** The issues whose quotes are open. */
  open: ReadonlySet<string>;
  onToggle: (issueId: string) => void;
  /** Kept for C-PositionSummary: an outside link opens itself. */
  onOpenLink: (url: string) => void;
};

/**
 * The "On your issues" group: one summary for each of the viewer's issues that has one, or the one
 * sentence that says there is nothing to summarize.
 */
export type PersonPositions = { heading: string } & (
  { kind: 'none'; text: string } | { kind: 'summaries'; summaries: readonly PositionSummaryProps[] }
);

/**
 * Where the person stands on the viewer's issues (D-943, D-948): C-PositionSummary's props for each
 * position, in the order the view-model gives them, the starred issues first. Every person gets the
 * same group: nothing in it depends on who wrote a summary or on what it says. An empty list reads
 * as one sentence. Nothing is drawn while the summaries are switched off, nor on a retired profile.
 */
export function presentPersonPositions(
  data: PersonReadyData,
  t: TFunction,
  ctx: PresentCtx,
  bind: PositionsBind,
): PersonPositions | null {
  const { person, positions } = data;
  if (positions === null || person.retiredAt !== null) {
    return null;
  }
  // A visitor with no session has saved no issues, so nothing here is called theirs.
  const visitor = data.publicPage !== null;
  const heading = visitor ? t('profile:section.positionsVisitor') : t('profile:section.positions');
  if (positions.length === 0) {
    const text = visitor ? t('profile:positions.noneVisitor') : t('profile:positions.none');
    return { heading, kind: 'none', text };
  }
  const context = { ...ctx, personName: person.name };
  return {
    heading,
    kind: 'summaries',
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

/** The campaign's own links, and where and when they were read. */
export type PersonSupport = {
  /** The links drawn with their source: the site, and each page the header has no button for. */
  links: readonly PersonSupportLink[];
  /** The donation and volunteer pages, which the header offers to everyone but the owner. */
  header: readonly PersonSupportLink[];
  source: {
    /** Where the links were read, and the day of the oldest check among them. */
    text: string;
    /** The pages they were read on, each as a link by its site. */
    pages: readonly { href: string; label: string; testID: string }[];
  };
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

/** The sentence that says where the links were read: the campaign's site, public records, or both. */
function supportSourceText(links: readonly SupportLink[], date: string, t: TFunction): string {
  const fromSite = links.some((link) => link.sourceKind === 'campaign_site');
  const fromRecords = links.some((link) => link.sourceKind !== 'campaign_site');
  if (fromSite && fromRecords) {
    return t('profile:support.sourceBoth', { date });
  }
  return fromSite
    ? t('profile:support.source', { date })
    : t('profile:support.sourceRecords', { date });
}

/**
 * The campaign's own site and its official donation and volunteer pages (D-948), as plain outside
 * links, the same for every candidate whose campaign publishes them: each with the site it opens,
 * then where the links were read and when. The donation and volunteer pages go to the header's own
 * buttons, and the sentence speaks for them too. A page the header offers already, as its link or as
 * a claimed profile's Donate or Volunteer, is not offered twice. The day is the oldest check among
 * the links drawn, so none is said to be fresher than it is. Null where nothing is left to draw,
 * and on a retired profile.
 */
export function presentPersonSupport(
  data: PersonReadyData,
  t: TFunction,
  ctx: PresentCtx,
): PersonSupport | null {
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
  const [first] = drawn;
  if (first === undefined) {
    return null;
  }

  const sources = drawn.map((each) => each.link);
  const oldest = sources.reduce(
    (found, link) => (Date.parse(link.checkedAt) < Date.parse(found.checkedAt) ? link : found),
    first.link,
  );
  // A page that is one of the links themselves is not named a second time as their source.
  const own = new Set(sources.map((link) => comparable(link.url)));
  const pages: PersonSupport['source']['pages'][number][] = [];
  const seen = new Set<string>();
  for (const link of sources) {
    const page = parseSafeUrl(link.sourceUrl, SOURCE_URL_MAX);
    const address = comparable(link.sourceUrl);
    if (page === null || address === null || own.has(address) || seen.has(address)) {
      continue;
    }
    seen.add(address);
    pages.push({
      href: page.url,
      label: t('profile:timeline.source', { domain: page.domain }),
      testID: `${PERSON_TEST_IDS.supportSource}-${String(pages.length + 1)}`,
    });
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
    source: {
      // The check's calendar day as its instant writes it: no date is built.
      text: supportSourceText(
        sources,
        formatDate(oldest.checkedAt.slice(0, 10), ctx.locale, 'medium'),
        t,
      ),
      pages,
    },
  };
}
