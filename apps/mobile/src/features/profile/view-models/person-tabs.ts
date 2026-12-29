import type { PersonRecordCoverage } from '@citizenrun/shared';

import type { PersonReadyData } from './person.types';

/** The sections of a person's page that stand on the page itself. */
export type PersonTab = 'posts' | 'record' | 'funding' | 'filings';

type TabFacts = Pick<PersonReadyData, 'record' | 'funding' | 'person'>;
type OpeningFacts = TabFacts & Pick<PersonReadyData, 'posts'>;

/** The coverages with votes to read; every other one is a sentence that says why there are none. */
const WITH_VOTES: readonly PersonRecordCoverage[] = ['covered', 'incomplete', 'prior_office_only'];

/** Whether a period of campaign money is on file: the one the page opens on, or an earlier one. */
function hasMoney({ funding, trackRecord }: TabFacts['person']): boolean {
  return funding !== null && (funding.cycle !== null || trackRecord.funding.status === 'known');
}

/**
 * The page's sections, in order: Record and Funding only where they stand on this screen, Funding
 * only with a period on file, and the filings only where a race or an office is on file.
 */
export function personTabsOf(data: TabFacts): readonly PersonTab[] {
  return [
    'posts',
    ...(data.record !== null && data.record.section !== null ? (['record'] as const) : []),
    ...(data.funding !== null && data.funding.section !== null && hasMoney(data.person)
      ? (['funding'] as const)
      : []),
    ...(data.person.seats.length > 0 || data.person.candidacies.length > 0
      ? (['filings'] as const)
      : []),
  ];
}

/** Whether a section has something to read, by what the person's own answer says of it. */
function holds(tab: PersonTab, { person, posts }: OpeningFacts): boolean {
  switch (tab) {
    case 'posts':
      return posts !== null && posts.items.length > 0;
    case 'record':
      return person.record !== null && WITH_VOTES.includes(person.record.coverage);
    case 'funding':
      return person.funding !== null && person.funding.cycle !== null;
    case 'filings':
      return person.seats.length > 0 || person.candidacies.length > 0;
  }
}

/**
 * The tab a person's page opens on: the first that has something to read, and the posts where none
 * has. Record and Funding on screens of their own are links and never places to land.
 */
export function openingTab(data: OpeningFacts): PersonTab {
  return personTabsOf(data).find((tab) => holds(tab, data)) ?? 'posts';
}
