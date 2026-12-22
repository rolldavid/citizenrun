import { SOURCE_URL_MAX, formatDate, parseSafeUrl, partyLabel } from '@citizenrun/shared';
import type { CandidacyView, PersonDetail, TFunction } from '@citizenrun/shared';
import { createElement } from 'react';

import type { PersonReadyData } from '@/features/profile/view-models/person.types';
import type { FilingTimelineStep } from '@/ui/components/filing-timeline';
import type { ListRowProps } from '@/ui/components/list-row';
import { OfficeTile } from '@/ui/components/office-tile';
import type { ProfileHeaderProps } from '@/ui/components/profile-header';

import { candidacyTagFor, timelineStatusLabel } from './candidacy-status';
import type { CandidacyTag } from './candidacy-status';
import { PERSON_TEST_IDS } from './person-test-ids';

export { candidacyTagFor } from './candidacy-status';

/** What a presenter of this page reads beside the view-model: the language and the day. */
export type PresentCtx = { locale: string; now: Date };

/** C-ProfileHeader's props for a person's page, without its actions and its id; the tag by its words. */
export type PersonHeaderParts = Omit<ProfileHeaderProps, 'actions' | 'testID' | 'tag'> & {
  tag: CandidacyTag | null;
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

/**
 * C-ProfileHeader's props for a person from public records. Every person gets the same header:
 * the photo or the initials, the name, the status of the newest candidacy as a tag (or the party
 * as a word, only where the page knows the office held is partisan), the office run for or held
 * and its place, and the followers. A profile made from a filing that nobody has claimed says so;
 * a claimed one shows its owner's handle, bio and link.
 */
export function presentPersonHeader(data: PersonReadyData, t: TFunction): PersonHeaderParts {
  const { person } = data;
  const [newest] = person.candidacies;
  const current = data.seats.find((each) => each.seat.current) ?? null;
  const owner = person.claimedBy;

  let tag: CandidacyTag | null = null;
  if (newest !== undefined) {
    tag = candidacyTagFor(newest.status, t);
  } else if (data.showParty && person.party !== null) {
    tag = { label: partyLabel(person.party, t), variant: 'outline' };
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

  // No photo is the normal case: with neither a photo nor an owner's, the initials stand.
  const image = person.photo ?? owner?.avatar ?? null;
  return {
    image: image === null ? null : { key: image.key, url: image.url },
    name: person.name,
    handle: owner?.handle ?? null,
    tag,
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
    partTestIDs: {
      tag: PERSON_TEST_IDS.badge,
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

/**
 * C-ListRow's props for one office the person holds or held: the plain office tile, the office's
 * title, and the year the seat began or ended as far as it is known. The row opens the office.
 */
export function presentSeatRow(item: PersonReadyData['seats'][number], t: TFunction): ListRowProps {
  const { seat } = item;
  let subtitle: string;
  if (seat.current && seat.since !== null) {
    subtitle = t('profile:person.since', { year: yearOf(seat.since) });
  } else if (!seat.current && seat.until !== null) {
    subtitle = t('profile:person.until', { year: yearOf(seat.until) });
  } else {
    subtitle = t('profile:person.sinceUnknown');
  }
  return {
    // A seat names its office without the office's type, so the tile carries no glyph.
    leading: createElement(OfficeTile, { illustration: null, size: 'md' }),
    title: seat.office.title,
    subtitle,
    trailing: { kind: 'chevron' },
    href: item.officeHref,
    testID: `${PERSON_TEST_IDS.seat}-${seat.office.slug}`,
  };
}
