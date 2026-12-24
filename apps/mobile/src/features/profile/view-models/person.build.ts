import type {
  CandidacyView,
  MapMeta,
  OfficeDetail,
  PersonDetail,
  UserProfile,
} from '@citizenrun/shared';
import { emailMatchesSite, parseSafeUrl } from '@citizenrun/shared';
import { districtMapModel } from '@/lib/view-models/district-map';
import { personDepthOf } from '@/lib/view-models/depth';
import type { SeatOfficeFacts } from '@/lib/view-models/depth';
import { positionsOf, supportLinksOf } from '@/lib/view-models/win';
import type { ViewerIssue } from '@/lib/view-models/win.types';

import type { ItemFocus, RecordSectionModel } from '@/features/record';
import type { FeedOriginEvent } from '@/lib/navigation';
import type { Href, ItemMenu, ReportFlow } from '@/lib/view-models/common.types';

import type { PersonReadyData, PersonSocialKey } from './person.types';
import { showsSolicitingControl } from './soliciting';

export type BuildPersonInput = {
  /** The office whose district the page maps, once it has loaded; left out where there is none. */
  seatMap?: {
    office: Pick<OfficeDetail, 'title' | 'slug' | 'outline' | 'district'> | null;
    meta: MapMeta | null;
    open: (slug: string) => void;
  };

  person: PersonDetail;
  /** Whether the office of the current seat is partisan; null while that is not known. */
  seatPartisan: boolean | null;
  /** The current seat's office once it has loaded: its ballot and its next election; null before. */
  seatOffice?: SeatOfficeFacts | null;
  /** The current seat's office is on its way. */
  seatPending?: boolean;
  openExternal: (url: string) => void;
  onRefresh: () => void;
  /** The "I'll help" control; it joins with the candidate tools, and is null until then. */
  help?: object | null;
  /** A Record section given whole (the screen registry's states); else the person's own is read. */
  recordSection?: RecordSectionModel;
  /** The viewer's issues with their stars, for "On your issues"; none when signed out. */
  viewerIssues?: readonly ViewerIssue[];
};

/** The statuses of someone who stands in a race that has not been decided. */
const STANDS: ReadonlySet<string> = new Set(['filed', 'qualified', 'on_ballot', 'advanced']);

/** From the start of an election's day, in UTC, to the end of it in the last place that votes. */
const ELECTION_DAY_MS = 36 * 60 * 60 * 1000;

/**
 * The race the person stands in now: the newest candidacy, filed and not over, whose election has
 * not passed. A committee registration is no filing, and nobody runs in an election that was held.
 */
export function currentRace(person: PersonDetail, now: Date): CandidacyView | null {
  const [newest] = person.candidacies;
  return newest !== undefined &&
    STANDS.has(newest.status) &&
    now.getTime() < Date.parse(newest.electionDate) + ELECTION_DAY_MS
    ? newest
    : null;
}

/** The office whose district the page maps: the one run for now, else the one held, else the last run for. */
export function mapOfficeSlug(person: PersonDetail, now: Date): string | null {
  return (
    currentRace(person, now)?.office.slug ??
    person.seats.find((seat) => seat.current)?.office.slug ??
    person.candidacies[0]?.office.slug ??
    null
  );
}

/** Whether the page has a Record block at all: the section sent, and a page still listed. */
export function personHasRecord(person: PersonDetail): boolean {
  return person.record !== null && person.retiredAt === null && !person.rosterOnly;
}

/** Whether the page asks for help: the "I'll help" control, which reads nothing about records or money. */
function soliciting(person: PersonDetail, help: object | null): boolean {
  return showsSolicitingControl({
    links: { donate: person.donateUrl, volunteer: person.volunteerUrl },
    help,
  });
}

/**
 * What the page asks useRecordSection for: the section is read only while the page has a Record
 * block and shows no "I'll help" (the entry row stands instead). Nothing about it depends on what
 * the record holds.
 */
export function recordSectionInput(
  person: PersonDetail | undefined,
  help: object | null,
): {
  personId: string | null;
  slug: string;
  personName: string;
  shown: boolean;
  focus: ItemFocus;
  isOwner: boolean;
} {
  return {
    personId: person?.id ?? null,
    slug: person?.slug ?? '',
    personName: person?.name ?? '',
    shown: person !== undefined && personHasRecord(person) && !soliciting(person, help),
    focus: null,
    isOwner: person?.viewer.isOwner ?? false,
  };
}

/** Whether the page has a Funding block at all: the switch on, and a profile still listed. */
export function personHasFunding(person: PersonDetail): boolean {
  return person.funding !== null && person.retiredAt === null;
}

/** Whether the Funding section is drawn inline (and read): a Funding block with no "I'll help". */
export function fundingInline(person: PersonDetail, help: object | null): boolean {
  return (
    personHasFunding(person) &&
    !showsSolicitingControl({
      links: { donate: person.donateUrl, volunteer: person.volunteerUrl },
      help,
    })
  );
}

/** Opens a stored link, or null when the person has none. */
function opener(url: string | null, openExternal: (url: string) => void): (() => void) | null {
  return url === null
    ? null
    : () => {
        openExternal(url);
      };
}

/**
 * SCR-c-slug's ready data. The party shows only where the current office is known to be partisan
 * and the person's party is known: a tag is never guessed. Seats keep the order sent.
 */
export function buildPerson({
  person,
  seatPartisan,
  seatOffice = null,
  seatPending = false,
  seatMap,
  openExternal,
  onRefresh,
  help = null,
  recordSection,
  viewerIssues = [],
}: BuildPersonInput): Omit<PersonReadyData, PersonSocialKey> {
  const links = {
    website: opener(person.website, openExternal),
    donate: opener(person.donateUrl, openExternal),
    volunteer: opener(person.volunteerUrl, openExternal),
  };
  const soliciting = showsSolicitingControl({ links, help });
  const asked = recordSectionInput(person, help);
  return {
    person,
    depth: personDepthOf(person, seatOffice),
    seatPending,
    where: !seatMap
      ? null
      : seatMap.office === null
        ? { status: 'loading' }
        : {
            status: 'ready',
            officeTitle: seatMap.office.title,
            map: districtMapModel(seatMap.office, seatMap.meta, seatMap.open),
          },
    showParty: person.party !== null && seatPartisan === true,
    onToggleFollow: null,
    links,
    seats: person.seats.map((seat) => ({ seat, officeHref: `/office/${seat.office.slug}` })),
    soliciting,
    record: personHasRecord(person)
      ? {
          href: `/c/${person.slug}/record`,
          section: soliciting
            ? null
            : recordSection === undefined
              ? {
                  person: {
                    personId: person.id,
                    slug: asked.slug,
                    personName: asked.personName,
                    isOwner: asked.isOwner,
                  },
                }
              : { model: recordSection },
        }
      : null,
    funding: personHasFunding(person)
      ? { href: `/c/${person.slug}/funding`, section: soliciting ? null : { personId: person.id } }
      : null,
    positions: positionsOf(person.positions, viewerIssues),
    support: supportLinksOf(person),
    onRefresh,
  };
}

/** The page's menu: Share, and Report to a signed-in viewer; a person cannot be blocked. */
export function personMenu(input: {
  personId: string;
  signedIn: boolean;
  share: () => void;
  report: Pick<ReportFlow, 'onOpen'>;
}): ItemMenu {
  const { personId, report } = input;
  return {
    onShare: input.share,
    onWhy: null,
    onHide: null,
    onReport: input.signedIn
      ? () => {
          report.onOpen({ type: 'person', id: personId });
        }
      : null,
    onBlock: null,
    onRemoveTag: null,
    onDelete: null,
  };
}

/** The claim control's state, or null when the person cannot be claimed here or the viewer owns it. */
export function claimStateFor(
  person: PersonDetail,
): { status: 'none' | 'pending' | 'approved' | 'rejected' | 'revoked' } | null {
  // tools.claims: the state's flag is on, the person has a candidacy and no approved claim.
  if (!person.tools.claims || person.viewer.isOwner) return null;
  return { status: person.viewer.claimStatus ?? 'none' };
}

/** The viewer's own pending claim, to show the instruction again (D-798). */
export function claimPendingFor(
  person: PersonDetail,
): { code: string; senderEmail: string; sendTo: string } | null {
  return person.viewer.pendingClaim;
}

/** One `@` between a non-empty local part and a non-empty domain. */
function looksLikeEmail(text: string): boolean {
  const at = text.indexOf('@');
  return at > 0 && at === text.lastIndexOf('@') && at < text.length - 1;
}

/** The client check before E-PPL-05 (D-798): null when the input may be sent. */
export function claimInputCheck(input: { website: string; senderEmail: string }): {
  field: 'website' | 'senderEmail';
  code: 'link_invalid' | 'invalid_request' | 'claim_email_domain_mismatch';
} | null {
  const site = parseSafeUrl(input.website);
  if (site === null) return { field: 'website', code: 'link_invalid' };
  const email = input.senderEmail.trim().toLowerCase();
  if (!looksLikeEmail(email)) return { field: 'senderEmail', code: 'invalid_request' };
  if (!emailMatchesSite(email, site.domain)) {
    return { field: 'senderEmail', code: 'claim_email_domain_mismatch' };
  }
  return null;
}

/** The help target: the owner's user id and whether the viewer's offer stands; null when no offer can be made. */
export function helpTargetFor(
  person: PersonDetail,
): { candidateUserId: string; offered: boolean } | null {
  // help is null when unclaimed, for the owner, when the owner cannot receive offers or the state's
  // tools are off (D-480); claimedBy is null when the viewer and the owner block each other.
  if (person.help === null || person.claimedBy === null) return null;
  return { candidateUserId: person.claimedBy.id, offered: person.help.offered };
}

/** The three outside links, each null when the API sent null. */
export function outsideLinksFor(person: PersonDetail): {
  website: string | null;
  donate: string | null;
  volunteer: string | null;
} {
  // donateUrl and volunteerUrl are already null where the profile is unclaimed or the flag is off.
  return { website: person.website, donate: person.donateUrl, volunteer: person.volunteerUrl };
}

/** The owner's bio and link from E-USR-01, or null. */
export function claimedProfileFor(
  profile: UserProfile | null,
): { bio: string | null; link: string | null; linkDomain: string | null } | null {
  if (profile === null) return null;
  return { bio: profile.bio, link: profile.link, linkDomain: profile.linkDomain };
}

/** The Message link to the owner, from E-USR-01 for the owner's handle; null when none is shown. */
export function messageHrefFor(
  person: PersonDetail,
  ownerProfile: UserProfile | null,
): Href | null {
  // claimedBy is read only for the owner's id; canMessage carries L-can-message.
  if (person.claimedBy === null || person.viewer.isOwner || ownerProfile === null) return null;
  return ownerProfile.canMessage ? `/messages/to-${person.claimedBy.id}` : null;
}

/** '/sign-in?next=' plus the encoded path, for a signed-out press. */
export function signInHrefFor(path: Href): Href {
  return `/sign-in?next=${encodeURIComponent(path)}`;
}

/** The feed event a press on Follow reports when the page was opened from a feed item; null when it reports none. */
export function personFollowEvent(person: PersonDetail): FeedOriginEvent | null {
  // The owner does not follow their own profile, and an unfollow reports nothing.
  return !person.viewer.isOwner && !person.viewer.following ? 'follow' : null;
}
