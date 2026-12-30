import type { PersonDetail, PersonRecordCoverage } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import {
  PERSON_SECTION_PARTS,
  hasMoney,
  hasVotes,
  mayHoldRecord,
  opensOnPage,
} from './person-parts';
import { personOfficeholder } from './person.fixtures';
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

describe('the votes and the record', () => {
  it('are votes where some can be read, a record to look into where the office casts none, else nothing', () => {
    const says: Record<PersonRecordCoverage, 'votes' | 'record' | null> = {
      covered: 'votes',
      incomplete: 'votes',
      prior_office_only: 'votes',
      documents_only: 'record',
      no_recorded_votes: 'record',
      no_votes_yet: null,
      no_vote_data: null,
      no_covered_office: null,
    };
    for (const [coverage, part] of Object.entries(says) as [PersonRecordCoverage, string][]) {
      const data = page({ person: { record: { ...VOTES, coverage } } });
      expect(hasVotes(data), coverage).toBe(part === 'votes');
      expect(mayHoldRecord(data), coverage).toBe(part === 'record');
    }
  });

  it('are neither on a page with no record', () => {
    expect(hasVotes(page({}))).toBe(false);
    expect(mayHoldRecord(page({}))).toBe(false);
  });

  it('are not looked into where the record has a screen of its own', () => {
    const record = { ...VOTES, coverage: 'documents_only' as const };
    expect(mayHoldRecord(page({ person: { record }, soliciting: true }))).toBe(false);
  });
});

describe('the money', () => {
  it('is there with a period on file, the one the page opens on or an earlier one', () => {
    expect(hasMoney(page({ person: { funding: MONEY } }))).toBe(true);
    expect(hasMoney(page({ person: { funding: { cycle: null } } }))).toBe(false);
    const earlier = {
      ...HOLDER.person.trackRecord,
      funding: { ...HOLDER.person.trackRecord.funding, status: 'known' as const },
    };
    expect(hasMoney(page({ person: { funding: { cycle: null }, trackRecord: earlier } }))).toBe(
      true,
    );
  });

  it('is not there where the page has none', () => {
    expect(hasMoney(page({}))).toBe(false);
  });
});

describe('an address of the page', () => {
  it('opens its part where the section stands on the page, and never where it has its own screen', () => {
    const person = { record: VOTES, funding: MONEY };
    for (const section of ['record', 'funding'] as const) {
      expect(opensOnPage(page({ person }), section), section).toBe(true);
      expect(opensOnPage(page({ person, soliciting: true }), section), section).toBe(false);
      expect(opensOnPage(page({}), section), section).toBe(false);
    }
    expect(PERSON_SECTION_PARTS).toEqual({ record: ['votes', 'record'], funding: ['money'] });
  });
});
