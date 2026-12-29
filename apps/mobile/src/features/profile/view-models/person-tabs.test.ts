import type { PersonDetail, PersonRecordCoverage } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { personOfficeholder } from './person.fixtures';
import { openingTab, personTabsOf } from './person-tabs';
import type { PersonReadyData, PersonViewModel } from './person.types';

function dataOf(vm: PersonViewModel): PersonReadyData {
  if (vm.status !== 'ready') throw new Error('expected a ready fixture');
  return vm.data;
}

const HOLDER = dataOf(personOfficeholder);
type Change = {
  person?: Partial<PersonDetail>;
  soliciting?: boolean;
};

/** The holder's data with votes and money as the person's own answer gives them. */
function page({ person = {}, soliciting = false }: Change): PersonReadyData {
  const detail: PersonDetail = { ...HOLDER.person, ...person };
  return {
    ...HOLDER,
    person: detail,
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
  it('is the first tab that has something', () => {
    expect(openingTab(page({ person: { record: VOTES, funding: MONEY } }))).toBe('record');
    expect(openingTab(page({ person: { funding: MONEY } }))).toBe('funding');
    expect(openingTab(page({}))).toBe('filings');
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
    expect(personTabsOf(data)).toEqual(['filings']);
    expect(openingTab(data)).toBe('filings');
  });

  it('is a section that only says why it is short where nothing else stands, and none on a bare page', () => {
    const bare = { seats: [], candidacies: [] };
    const short = page({ person: { ...bare, record: { ...VOTES, coverage: 'no_votes_yet' } } });
    expect(openingTab(short)).toBe('record');
    expect(personTabsOf(page({ person: bare }))).toEqual([]);
    expect(openingTab(page({ person: bare }))).toBeNull();
  });
});
