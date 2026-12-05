import type { PersonDetail } from '@citizenrun/shared';

import { fundingSectionFixtures } from '@/features/funding';
import type { FundingSectionModel } from '@/features/funding';

import { personOfficeholder } from './person.fixtures';
import type { PersonReadyData, PersonViewModel } from './person.types';

// SCR-c-slug's Funding states (block 5b). They are kept apart from person.fixtures.ts because they
// hold the funding feature's section fixtures; the profile index lists both files as one set.

const noop = (): void => undefined;

function baseData(): PersonReadyData {
  if (personOfficeholder.status !== 'ready') {
    throw new RangeError('personOfficeholder is a ready state');
  }
  return personOfficeholder.data;
}

const BASE = baseData();

/** The campaign's own pages, as a claimed profile sends them. */
const CAMPAIGN_LINKS: Pick<PersonDetail, 'donateUrl' | 'volunteerUrl'> = {
  donateUrl: 'https://carolwynn.example/give',
  volunteerUrl: 'https://carolwynn.example/help',
};

/** The page of a person whose Funding shows, its section as given (null for the entry row). */
function withFunding(input: {
  person: Partial<PersonDetail>;
  section: FundingSectionModel;
  soliciting: boolean;
  cycle?: number | null;
}): PersonViewModel {
  const person: PersonDetail = {
    ...BASE.person,
    ...input.person,
    funding: { cycle: input.cycle === undefined ? 2026 : input.cycle },
  };
  return {
    status: 'ready',
    data: {
      ...BASE,
      person,
      links: {
        ...BASE.links,
        donate: person.donateUrl === null ? null : noop,
        volunteer: person.volunteerUrl === null ? null : noop,
      },
      soliciting: input.soliciting,
      funding: { href: `/c/${person.slug}/funding`, section: input.section },
    },
    refreshing: false,
    stale: false,
  };
}

// The switch off: no Funding block at all, the page as before.
export const personSectionsOff: PersonViewModel = personOfficeholder;

// Unclaimed: the Funding section inline.
export const personFundingInline: PersonViewModel = withFunding({
  person: {},
  section: fundingSectionFixtures.fundingReady,
  soliciting: false,
});

// Claimed with "I'll help": Funding is the entry row, and no amount is anywhere on the page.
export const personFundingEntry: PersonViewModel = withFunding({
  person: {
    ...CAMPAIGN_LINKS,
    claimed: true,
    tools: { claims: true, links: true, help: true },
    help: { available: true, offered: false },
  },
  section: null,
  soliciting: true,
});

// Claimed with the campaign's own Donate and Volunteer links and no "I'll help": the section inline
// beside them (D-948).
export const personFundingDonate: PersonViewModel = withFunding({
  person: { ...CAMPAIGN_LINKS, claimed: true, tools: { claims: true, links: true, help: false } },
  section: fundingSectionFixtures.fundingReady,
  soliciting: false,
});

// An official whose office is not covered: the section with its coverage line and the footer.
export const personFundingNotCovered: PersonViewModel = withFunding({
  person: {},
  section: fundingSectionFixtures.fundingNotCovered,
  soliciting: false,
  cycle: null,
});
