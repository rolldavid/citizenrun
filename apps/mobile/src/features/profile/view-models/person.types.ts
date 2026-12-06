import type { PersonDetail } from '@citizenrun/shared';

import type { FundingSectionModel } from '@/features/funding';
import type { Href } from '@/lib/view-models/common.types';
import type { ViewState } from '@/lib/view-state';

/**
 * Block 5b's section as the page draws it inline: the person's own, which the funding feature reads
 * and draws once the page has loaded it, or a section given whole (the screen registry's states).
 */
export type PersonFundingSection = { personId: string } | { model: FundingSectionModel };

export type PersonReadyData = {
  person: PersonDetail;
  showParty: boolean; // the current office is partisan and the party is known
  onToggleFollow: (() => void) | null; // null until person follows exist
  links: {
    website: (() => void) | null;
    donate: (() => void) | null;
    volunteer: (() => void) | null;
  }; // links.openExternal; null when the URL is null
  seats: readonly { seat: PersonDetail['seats'][number]; officeHref: Href }[];
  soliciting: boolean; // showsSolicitingControl
  funding: { href: Href; section: PersonFundingSection | null } | null; // null when person.funding is null or the person is retired; section is null when soliciting
  onRefresh: () => void;
};

export type PersonViewModel = ViewState<PersonReadyData>;
