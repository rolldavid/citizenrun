import type { OfficeDetail, RaceOutsideMoney } from '@citizenrun/shared';
import { NOT_KNOWN_TRACK_RECORD } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { raceOutsideOf, trackFundingOf } from './listed-money';

const RACE: RaceOutsideMoney = {
  status: 'not_known',
  candidates: [],
  support: null,
  oppose: null,
  counted: null,
};

describe('money of the people an office lists', () => {
  it('an answer from before the fields reads as none', () => {
    expect(raceOutsideOf({})).toBeNull();
    expect(trackFundingOf({})).toBeNull();
    expect(trackFundingOf({ trackRecord: {} })).toBeNull();
  });

  it('is none for everyone while Funding is off, and otherwise as answered', () => {
    expect(raceOutsideOf({ raceOutside: { ...RACE, status: 'off' } })).toBeNull();
    expect(raceOutsideOf({ raceOutside: RACE })).toBe(RACE);
    expect(
      trackFundingOf({ trackRecord: { funding: { status: 'off', period: null } } }),
    ).toBeNull();
    expect(trackFundingOf({ trackRecord: NOT_KNOWN_TRACK_RECORD })).toBe(
      NOT_KNOWN_TRACK_RECORD.funding,
    );
  });

  it('takes the answers the client returns', () => {
    const read = (office: OfficeDetail) => [
      raceOutsideOf(office),
      ...office.officeholders.map(trackFundingOf),
      ...office.candidates.map(trackFundingOf),
    ];
    expect(read({ raceOutside: RACE, officeholders: [], candidates: [] } as never)).toEqual([RACE]);
  });
});
