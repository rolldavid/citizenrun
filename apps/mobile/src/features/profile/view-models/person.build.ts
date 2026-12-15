import type { OfficeDetail, MapMeta, PersonDetail } from '@citizenrun/shared';
import { districtMapModel } from '@/lib/view-models/district-map';

import type { ItemFocus, RecordSectionModel } from '@/features/record';
import type { ItemMenu, ReportFlow } from '@/lib/view-models/common.types';

import type { PersonReadyData, PersonSocialKey } from './person.types';
import { showsSolicitingControl } from './soliciting';

export type BuildPersonInput = {
  seatMap?: {
    office: Pick<OfficeDetail, 'title' | 'slug' | 'outline' | 'district'> | null;
    meta: MapMeta | null;
    open: (slug: string) => void;
  };

  person: PersonDetail;
  /** Whether the office of the current seat is partisan; null while that is not known. */
  seatPartisan: boolean | null;
  openExternal: (url: string) => void;
  onRefresh: () => void;
  /** The "I'll help" control; it joins with the candidate tools, and is null until then. */
  help?: object | null;
  /** A Record section given whole (the screen registry's states); else the person's own is read. */
  recordSection?: RecordSectionModel;
};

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
  seatMap,
  openExternal,
  onRefresh,
  help = null,
  recordSection,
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
    where:
      !seatMap || !person.seats.some((seat) => seat.current)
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
