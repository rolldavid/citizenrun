import type { PersonDetail } from '@citizenrun/shared';

import type { ItemMenu, ReportFlow } from '@/lib/view-models/common.types';

import type { PersonReadyData, PersonSocialKey } from './person.types';
import { showsSolicitingControl } from './soliciting';

export type BuildPersonInput = {
  person: PersonDetail;
  /** Whether the office of the current seat is partisan; null while that is not known. */
  seatPartisan: boolean | null;
  openExternal: (url: string) => void;
  onRefresh: () => void;
  /** The "I'll help" control; it joins with the candidate tools, and is null until then. */
  help?: object | null;
};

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
  openExternal,
  onRefresh,
  help = null,
}: BuildPersonInput): Omit<PersonReadyData, PersonSocialKey> {
  const links = {
    website: opener(person.website, openExternal),
    donate: opener(person.donateUrl, openExternal),
    volunteer: opener(person.volunteerUrl, openExternal),
  };
  const soliciting = showsSolicitingControl({ links, help });
  return {
    person,
    showParty: person.party !== null && seatPartisan === true,
    onToggleFollow: null,
    links,
    seats: person.seats.map((seat) => ({ seat, officeHref: `/office/${seat.office.slug}` })),
    soliciting,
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
