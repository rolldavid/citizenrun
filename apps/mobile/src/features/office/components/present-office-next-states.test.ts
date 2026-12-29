import { createI18n } from '@citizenrun/shared';
import type { ElectorContestView, TFunction } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { describe, expect, it, vi } from 'vitest';

import * as fixtures from '@/features/office/view-models/office.fixtures';

import { presentNextStates } from './present-office-next-states';

// The presenter is pure; the parts its imports load draw only on a page or a phone.
vi.mock('@/ui/components/flag', () => ({ Flag: (): null => null }));
vi.mock('@/ui/components/text', () => ({ Text: (): null => null }));
vi.mock('@/ui/components/office-tile', () => ({ OfficeTile: (): null => null }));
vi.mock('./office-result-year', () => ({ OfficeResultWords: (): null => null }));

const t = createI18n().getFixedT('en') as unknown as TFunction;
const ctx = { locale: 'en', now: new FakeClock('2026-11-15T17:00:00.000Z').now() };

const vm = fixtures.officePresidentNextVote;
if (vm.status !== 'ready') {
  throw new Error('the fixture is not a ready state');
}
const { office } = vm.data;
const BOTH = office.electorContests;
const NEXT = BOTH.filter(({ electionDate }) => electionDate === '2028-11-07');

const present = (contests: ElectorContestView[], of = office) =>
  presentNextStates(of, contests, t, ctx);

describe('the electoral votes of the election to come', () => {
  it('stand by the name of the state, and add up to 538', () => {
    const states = present(BOTH);
    expect(states?.labels).toEqual({
      open: 'Electoral votes by state, 2028',
      close: 'Hide the electoral votes',
    });
    expect(states?.table.columns.map(({ header }) => header)).toEqual(['State', 'Electoral votes']);
    expect(states?.lines).toHaveLength(56);
    expect(states?.lines.slice(0, 2)).toMatchObject([
      { place: 'Alabama', votes: '9 electoral votes', winner: null },
      { place: 'Alaska', votes: '3 electoral votes', winner: null },
    ]);
    expect(
      states?.lines.filter(({ place }) => place.startsWith('Maine')).map(({ place }) => place),
    ).toEqual(['Maine, statewide', 'Maine, district 1', 'Maine, district 2']);
    const sum = states?.table.rows.reduce(
      (total, { cells }) => total + Number((cells['votes'] as { text: string }).text),
      0,
    );
    expect(sum).toBe(538);
    expect(states?.missing).toBeNull();
  });

  it('cite the page the electors were read from', () => {
    expect(present(BOTH)?.sources).toEqual([
      { url: 'https://example.test/fixture-electoral-college', text: expect.any(String) },
    ]);
    expect(present(NEXT.map((contest) => ({ ...contest, fieldMeta: {} })))?.sources).toEqual([]);
  });

  it('name each state whose electors are not on file', () => {
    expect(present(NEXT.filter(({ state }) => !['OH', 'DC'].includes(state)))?.missing).toBe(
      'The electoral votes of District of Columbia and Ohio are not known yet.',
    );
  });

  it('are nothing where that election is not on file, or already has a winner', () => {
    expect(present(BOTH.filter((contest) => !NEXT.includes(contest)))).toBeNull();
    expect(present([])).toBeNull();
    expect(present(BOTH, { ...office, electoral: null })).toBeNull();
    const [first, ...rest] = NEXT;
    if (first === undefined) {
      throw new Error('no contest');
    }
    const won = {
      ...first,
      candidates: [
        { name: 'Avery Fixture', party: null, votes: null, electoralVotes: 9, winner: true },
      ],
    };
    expect(present([won, ...rest])).toBeNull();
    // Names on a ballot are no result.
    const named = {
      ...won,
      candidates: won.candidates.map((each) => ({ ...each, winner: false })),
    };
    expect(present([named, ...rest])?.lines).toHaveLength(56);
  });
});
