import type { PersonDetail, PersonRecordCoverage } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { personOfficeholder, personPosts } from './person.fixtures';
import { openingTab, personTabsOf } from './person-tabs';
import type { PersonReadyData, PersonViewModel } from './person.types';

function dataOf(vm: PersonViewModel): PersonReadyData {
  if (vm.status !== 'ready') throw new Error('expected a ready fixture');
  return vm.data;
}

const HOLDER = dataOf(personOfficeholder);
const POSTS = dataOf(personPosts).posts;
const NO_POSTS: PersonReadyData['posts'] = {
  items: [],
  status: 'end',
  onEndReached: () => undefined,
  onRetryMore: () => undefined,
};

type Change = {
  posts?: PersonReadyData['posts'];
  person?: Partial<PersonDetail>;
  soliciting?: boolean;
};

/** The holder's data with votes and money as the person's own answer gives them. */
function page({ posts = NO_POSTS, person = {}, soliciting = false }: Change): PersonReadyData {
  const detail: PersonDetail = { ...HOLDER.person, ...person };
  return {
    ...HOLDER,
    person: detail,
    posts,
    record:
      detail.record === null
        ? null
        : {
            href: '/c/carol-wynn/record',
            section: soliciting
              ? null
              : {
                  person: {
                    personId: detail.id,
                    slug: detail.slug,
                    personName: detail.name,
                    isOwner: false,
                  },
                },
          },
    funding:
      detail.funding === null
        ? null
        : {
            href: '/c/carol-wynn/funding',
            section: soliciting ? null : { personId: detail.id },
          },
  };
}

const VOTES: PersonDetail['record'] = {
  coverage: 'covered',
  countedVotes: null,
  topicsWithCounts: null,
};
const MONEY: PersonDetail['funding'] = { cycle: 2026 };

describe('openingTab', () => {
  it('is the posts wherever there are some', () => {
    expect(openingTab(page({ posts: POSTS, person: { record: VOTES, funding: MONEY } }))).toBe(
      'posts',
    );
  });

  it('without posts is the first tab that has something', () => {
    expect(openingTab(page({ person: { record: VOTES, funding: MONEY } }))).toBe('record');
    expect(openingTab(page({ person: { funding: MONEY } }))).toBe('funding');
    expect(openingTab(page({}))).toBe('filings');
    // Posts that have not come, or did not load, are none that can be read.
    expect(openingTab(page({ posts: null, person: { funding: MONEY } }))).toBe('funding');
  });

  it('passes over a record that only says why it has no votes', () => {
    const opens: Record<PersonRecordCoverage, 'record' | 'filings'> = {
      covered: 'record',
      incomplete: 'record',
      prior_office_only: 'record',
      no_votes_yet: 'filings',
      no_vote_data: 'filings',
      documents_only: 'filings',
      no_recorded_votes: 'filings',
      no_covered_office: 'filings',
    };
    for (const [coverage, tab] of Object.entries(opens) as [PersonRecordCoverage, string][]) {
      expect(openingTab(page({ person: { record: { ...VOTES, coverage } } })), coverage).toBe(tab);
    }
  });

  it('passes over money with no covered period', () => {
    expect(openingTab(page({ person: { funding: { cycle: null } } }))).toBe('filings');
  });

  it('never lands on a section that has a screen of its own', () => {
    const data = page({ person: { record: VOTES, funding: MONEY }, soliciting: true });
    expect(personTabsOf(data)).toEqual(['posts', 'filings']);
    expect(openingTab(data)).toBe('filings');
  });

  it('stays on the posts where nothing has anything', () => {
    expect(openingTab(page({ person: { seats: [], candidacies: [] } }))).toBe('posts');
    expect(
      openingTab(page({ posts: null, person: { seats: [], candidacies: [], record: null } })),
    ).toBe('posts');
  });
});
