import { SOURCE_URL_MAX, formatDate, parseSafeUrl } from '@citizenrun/shared';
import type { CandidacyView, PersonDetail, TFunction } from '@citizenrun/shared';
import { createElement } from 'react';

import type { PersonReadyData } from '@/features/profile/view-models/person.types';
import { DEPTH_TEST_IDS } from '@/lib/view-models/depth';
import type { PersonDepth, Proof } from '@/lib/view-models/depth.types';
import type { SupportLink } from '@/lib/view-models/win.types';
import type { FactTileProps } from '@/ui/components/fact-tile';
import type { FieldProofProps } from '@/ui/components/field-proof-sheet';
import type { FilingTimelineStep } from '@/ui/components/filing-timeline';
import type { ListRowProps } from '@/ui/components/list-row';
import { OfficeTile } from '@/ui/components/office-tile';
import type { PersonRowTag } from '@/ui/components/person-row';
import type { PositionSummaryProps } from '@/ui/components/position-summary';
import type { ProfileHeaderProps } from '@/ui/components/profile-header';
import { formatList } from '@/ui/present/list';
import { presentFactMark, presentFieldProof } from '@/ui/present/present-field-proof';
import type { FieldProofBind } from '@/ui/present/present-field-proof';
import { presentPartyFacts, presentPartyProof } from '@/ui/present/present-party';
import type { PartyTags } from '@/ui/present/present-party';
import { presentPosition } from '@/ui/present/present-position';

import { candidacyTagFor, timelineStatusLabel } from './candidacy-status';
import { PERSON_TEST_IDS } from './person-test-ids';

export { candidacyTagFor } from './candidacy-status';

/** What a presenter of this page reads beside the view-model: the language and the day. */
export type PresentCtx = { locale: string; now: Date };

/** One tag of the header: the status of the newest candidacy, or a party word (D-944). */
export type PersonHeaderTag = PersonRowTag & { part: 'status' | 'party' };

/**
 * C-ProfileHeader's props for a person's page, without its actions and its id. The tags by their
 * words, the status first. Where sources differ on the party, the last of the lines says so.
 */
export type PersonHeaderParts = Omit<ProfileHeaderProps, 'actions' | 'testID' | 'tag'> & {
  tags: readonly PersonHeaderTag[];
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
  /** How a date of the seat was worked out, or how old it is; null for a date read and fresh. */
  note: string | null;
};

/** One candidacy of the filing timeline, as the page draws it. */
export type PresentedCandidacy = {
  id: string;
  officeTitle: string;
  officeHref: string;
  electionLine: string;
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
  if (person.photoLicense === null) {
    return t('profile:photo.creditNoLicense', { credit: person.photoCredit });
  }
  return t('profile:photo.credit', { credit: person.photoCredit, license: person.photoLicense });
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

/**
 * C-ProfileHeader's props for a person from public records. Every person gets the same header:
 * the photo or the initials, the name, the status of the newest candidacy as a tag, then the party
 * of a holder or a candidate as a word in a neutral tag (D-944), the office run for or held and
 * its place, and the followers. Where sources differ on the party every word is a tag and one line
 * says so. A profile made from a filing that nobody has claimed says so; a claimed one shows its
 * owner's handle, bio and link.
 */
export function presentPersonHeader(data: PersonReadyData, t: TFunction): PersonHeaderParts {
  const { person } = data;
  const [newest] = person.candidacies;
  const current = data.seats.find((each) => each.seat.current) ?? null;
  const owner = person.claimedBy;

  const status = newest === undefined ? null : candidacyTagFor(newest.status, t);
  const party = presentPersonParty(data, t);
  const tags: PersonHeaderTag[] = [];
  if (status !== null) {
    tags.push({
      text: status.label,
      variant: status.variant === 'solid' ? 'solid' : 'neutral',
      part: 'status',
    });
  }
  for (const tag of party.tags) {
    tags.push({ ...tag, part: 'party' });
  }

  const lines: string[] = [];
  const partLines: (string | null)[] = [];
  const office = newest?.office ?? current?.seat.office ?? null;
  if (office !== null) {
    lines.push(t('profile:person.holds', { office: office.title, place: office.jurisdictionName }));
    partLines.push(null);
  }
  // Whether a profile is claimed is its own fact: an owner hidden from this viewer still owns it.
  if (person.origin === 'filing' && !person.claimed) {
    lines.push(t('profile:person.fromFilings'));
    partLines.push(PERSON_TEST_IDS.unclaimedNote);
  }
  if (party.note !== null) {
    lines.push(party.note);
    partLines.push(DEPTH_TEST_IDS.personPartyNote);
  }

  // No photo is the normal case: with neither a photo nor an owner's, the initials stand.
  const image = person.photo ?? owner?.avatar ?? null;
  return {
    image: image === null ? null : { key: image.key, url: image.url },
    name: person.name,
    handle: owner?.handle ?? null,
    tags,
    lines,
    bio: data.claimedProfile?.bio ?? null,
    link: headerLink(data),
    // A photo from public records carries its credit; the owner's own photo has none to state.
    photoCredit:
      person.photo === null || person.photoSource === 'owner' ? null : photoCreditText(person, t),
    stats: [
      { id: 'followers', text: t('profile:stats.followers', { count: person.followerCount }) },
    ],
    notice: null,
    note: data.owner?.photoPending === true ? t('profile:own.photoPending') : null,
    // The tags carry their own ids: the status and the party are two parts.
    partTestIDs: {
      link: PERSON_TEST_IDS.website,
      lines: partLines,
    },
  };
}

/**
 * One candidacy of the filing timeline: its office, its election, the statuses it has reached in
 * the order they were reached, and where the list is published. Only what the list states is
 * drawn: no step is added and no date is worked out.
 */
export function presentCandidacy(
  candidacy: CandidacyView,
  t: TFunction,
  ctx: PresentCtx,
): PresentedCandidacy {
  const source =
    candidacy.sourceUrl === null ? null : parseSafeUrl(candidacy.sourceUrl, SOURCE_URL_MAX);
  return {
    id: candidacy.id,
    officeTitle: candidacy.office.title,
    officeHref: `/office/${candidacy.office.slug}`,
    // Each date is the calendar date as the list writes it, with its weekday: no date is built.
    electionLine: t('profile:timeline.election', {
      date: formatDate(candidacy.electionDate, ctx.locale, 'weekday'),
    }),
    steps: candidacy.statusHistory.map((entry) => ({
      status: entry.status,
      label: timelineStatusLabel(entry.status, t),
      date: t('common:date', { date: entry.on }),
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
 * is known, with a note under a date that was worked out (D-942); a seat that ended says the year
 * it ended. The row opens the office. `facts` are the seat's depth facts, null where none came.
 */
export function presentSeat(
  item: PersonReadyData['seats'][number],
  facts: PersonDepth['seats'][number] | null,
  t: TFunction,
  ctx: PresentCtx,
): PresentedSeat {
  const { seat } = item;
  const office = seat.office.title;
  const since = seat.since === null ? null : yearOf(seat.since);
  const end = seat.termEnd === null ? null : formatDate(seat.termEnd, ctx.locale, 'medium');
  let subtitle: string;
  let line: string | null = null;
  if (seat.current && since !== null && end !== null) {
    subtitle = t('profile:seat.sinceEnds', { since, end });
    line = t('profile:seat.term', { office, since, end });
  } else if (seat.current && since !== null) {
    subtitle = t('profile:person.since', { year: since });
    line = t('profile:seat.termSince', { office, since });
  } else if (seat.current && end !== null) {
    subtitle = t('profile:seat.ends', { end });
    line = t('profile:seat.termEnds', { office, end });
  } else if (!seat.current && seat.until !== null) {
    subtitle = t('profile:person.until', { year: yearOf(seat.until) });
  } else {
    subtitle = t('profile:person.sinceUnknown');
  }
  // One note, under a term that is said: the term end's before the start's.
  const note =
    line === null
      ? null
      : (dateNote(end === null ? null : (facts?.termEndsOn.proof ?? null), t, ctx) ??
        dateNote(since === null ? null : (facts?.since.proof ?? null), t, ctx));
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
    line,
    note,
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
 * held now the year it began, the day its term ends and the seat's next election, each a tile one
 * tap from its footing where it has one. A party nobody knows is said once, by the header's tag,
 * and a start nobody knows by the seat's own row: neither is a tile here. The term's end and the
 * next election stand as "not known yet" where no source gives them; the election is left out
 * while the seat's office is still on its way, so nothing is called unknown before it is read. On
 * a phone a party of two words or more takes a whole row. A person with no seat and no race has no
 * facts.
 */
export function presentPersonFacts(
  data: PersonReadyData,
  t: TFunction,
  ctx: PresentCtx,
  bind: FieldProofBind,
  compact: boolean,
): readonly PersonFact[] {
  if (!inSeatOrRace(data)) {
    return [];
  }
  const { depth } = data;
  const facts: PersonFact[] = [];
  const id = (part: PersonFact['id']): string => `${DEPTH_TEST_IDS.personFacts}-${part}`;

  const party = presentPersonParty(data, t);
  const said = party.tags.some((tag) => tag.variant !== 'unknown');
  if (said) {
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
      mark:
        party.note === null
          ? presentFactMark(depth.party.proof, t, ctx)
          : { kind: 'disputed', text: t('common:mark.disputed') },
      proof: presentPersonPartyProof(data, t, ctx, bind),
      testID: id('party'),
    });
  }

  const held = data.seats.findIndex((each) => each.seat.current);
  const seat = held === -1 ? null : (depth.seats[held] ?? null);
  if (seat !== null) {
    if (seat.since.value !== null) {
      const label = t('profile:facts.since');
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
    const endLabel = t('profile:facts.termEnds');
    const endText =
      seat.termEndsOn.value === null
        ? null
        : t('profile:facts.day', { date: formatDate(seat.termEndsOn.value, ctx.locale, 'medium') });
    facts.push({
      id: 'termEnds',
      label: endLabel,
      value: { text: endText, about: false },
      valueRole: 'heading',
      line: null,
      form: 'plain',
      mark: endText === null ? null : presentFactMark(seat.termEndsOn.proof, t, ctx),
      proof: proofFor(endLabel, endText, seat.termEndsOn.proof, t, ctx, bind),
      testID: id('termEnds'),
    });
    if (data.where?.status !== 'loading') {
      const nextLabel = t('profile:facts.nextElection');
      const nextText =
        depth.nextElection.value === null
          ? null
          : t('profile:facts.day', {
              date: formatDate(depth.nextElection.value, ctx.locale, 'medium'),
            });
      facts.push({
        id: 'nextElection',
        label: nextLabel,
        value: { text: nextText, about: false },
        valueRole: 'heading',
        line: null,
        form: 'plain',
        mark: nextText === null ? null : presentFactMark(depth.nextElection.proof, t, ctx),
        proof: proofFor(nextLabel, nextText, depth.nextElection.proof, t, ctx, bind),
        testID: id('nextElection'),
      });
    }
  }
  return facts;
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
export type PersonPositions =
  | { kind: 'none'; text: string }
  | { kind: 'summaries'; summaries: readonly PositionSummaryProps[] };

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
  if (positions.length === 0) {
    return { kind: 'none', text: t('profile:positions.none') };
  }
  const context = { ...ctx, personName: person.name };
  return {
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
  links: readonly PersonSupportLink[];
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
 * then where the links were read and when. A page the header offers already, as its link or as a
 * claimed profile's Donate or Volunteer, is not offered twice. The day is the oldest check among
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
  return {
    links: drawn.map(({ id, label, link }) => ({
      id,
      label,
      href: link.url,
      host: link.host,
      testID: `${PERSON_TEST_IDS.support}-${id}`,
    })),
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
