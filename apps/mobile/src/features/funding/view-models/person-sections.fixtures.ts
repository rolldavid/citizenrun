import type { PersonDetail } from '@citizenrun/shared';

import { personFixtures } from '@/features/profile/fixtures';
import type { PersonReadyData, PersonViewModel } from '@/features/profile';
import { recordSectionFixtures } from '@/features/record/fixtures';
import type { RecordSectionModel } from '@/features/record';

import {
  TRACK_KNOWN,
  TRACK_NOT_KNOWN,
  TRACK_STATE,
} from '@/lib/view-models/__fixtures__/track-record';

import * as fundingSectionFixtures from './funding-section.fixtures';
import type { FundingSectionModel } from './funding-section.types';

// SCR-c-slug's Funding and Record states (blocks 5a and 5b). They live with the funding feature,
// whose section fixtures they hold, so the person's page, which loads that feature on demand,
// carries none of them on its first load; the screen registry lists them with the page's own states.

const { personOfficeholder } = personFixtures;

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
  section: FundingSectionModel | null;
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
      funding: {
        href: `/c/${person.slug}/funding`,
        section: input.section === null ? null : { model: input.section },
      },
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

/** The record line E-PPL-01 sends for a person whose Record shows. */
const RECORD_SHOWN: PersonDetail['record'] = {
  coverage: 'covered',
  countedVotes: 40,
  topicsWithCounts: 1,
};

/** The page of a person whose Record shows, and whose Funding shows when `funding` is not undefined. */
function withSections(input: {
  person: Partial<PersonDetail>;
  record: RecordSectionModel;
  funding?: FundingSectionModel;
  soliciting: boolean;
}): PersonViewModel {
  const base: PersonDetail = { ...BASE.person, ...input.person, record: RECORD_SHOWN };
  const person: PersonDetail = {
    ...base,
    funding: input.funding === undefined ? null : { cycle: 2026 },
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
      record: {
        href: `/c/${person.slug}/record`,
        section: input.soliciting ? null : { model: input.record },
      },
      funding:
        input.funding === undefined
          ? null
          : {
              href: `/c/${person.slug}/funding`,
              section: input.soliciting ? null : { model: input.funding },
            },
    },
    refreshing: false,
    stale: false,
  };
}

// Unclaimed: the Record section, then the Funding section, inline.
export const personSectionsInline: PersonViewModel = withSections({
  person: {},
  record: recordSectionFixtures.recordDirected,
  funding: fundingSectionFixtures.fundingReady,
  soliciting: false,
});

// Claimed with "I'll help": the two fixed entry rows, and neither section.
export const personSectionsEntry: PersonViewModel = withSections({
  person: {
    ...CAMPAIGN_LINKS,
    claimed: true,
    tools: { claims: true, links: true, help: true },
    help: { available: true, offered: false },
  },
  record: null,
  funding: null,
  soliciting: true,
});

// Funding switched off: the Record section alone.
export const personRecordOnly: PersonViewModel = withSections({
  person: {},
  record: recordSectionFixtures.recordDirected,
  soliciting: false,
});

// The person's votes and money in two figures over the tabs: in a present and an earlier office, in
// an earlier one alone with a state campaign, and not known.
const withTrack = (trackRecord: PersonDetail['trackRecord']): PersonViewModel =>
  withFunding({
    person: { trackRecord },
    section: fundingSectionFixtures.fundingDepth,
    soliciting: false,
  });
export const personTrackRecord: PersonViewModel = withTrack(TRACK_KNOWN);
export const personTrackRecordState: PersonViewModel = withTrack(TRACK_STATE);
export const personTrackRecordNotKnown: PersonViewModel = withTrack(TRACK_NOT_KNOWN);

// Everything on file at once.
export { personFilled } from './person-filled.fixtures';
