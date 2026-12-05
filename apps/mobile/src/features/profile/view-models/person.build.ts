import type { PersonDetail } from '@citizenrun/shared';

import type { FundingSectionModel } from '@/features/funding';

import type { PersonReadyData } from './person.types';
import { showsSolicitingControl } from './soliciting';

export type BuildPersonInput = {
  person: PersonDetail;
  /** Whether the office of the current seat is partisan; null while that is not known. */
  seatPartisan: boolean | null;
  openExternal: (url: string) => void;
  onRefresh: () => void;
  /** The Funding section as useFundingSection answers it; null when it is not drawn inline. */
  fundingSection: FundingSectionModel;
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
  fundingSection,
  help = null,
}: BuildPersonInput): PersonReadyData {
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
      ? { href: `/c/${person.slug}/funding`, section: soliciting ? null : fundingSection }
      : null,
    onRefresh,
  };
}
