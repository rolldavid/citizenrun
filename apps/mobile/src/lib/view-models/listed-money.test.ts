import type { OfficeDetail, RaceOutsideMoney } from '@citizenrun/shared';
import { NOT_KNOWN_TRACK_RECORD } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { raceOutsideOf, trackFundingOf, trackRecordOf } from './listed-money';

const RACE: RaceOutsideMoney = {
  status: 'not_known',
  candidates: [],
  support: null,
  oppose: null,
  counted: null,
  sourceUrl: null,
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

describe('the track record of a listed person', () => {
  it('an answer from before the field, or with both halves off, has none', () => {
    expect(trackRecordOf({})).toBeNull();
    expect(trackRecordOf({ trackRecord: {} })).toBeNull();
    expect(
      trackRecordOf({
        trackRecord: {
          votes: { status: 'off', bodies: [] },
          funding: { status: 'off', period: null },
        },
      }),
    ).toBeNull();
  });

  it('gives each half as answered, and null for one that is off', () => {
    expect(trackRecordOf({ trackRecord: NOT_KNOWN_TRACK_RECORD })).toEqual(NOT_KNOWN_TRACK_RECORD);
    expect(
      trackRecordOf({
        trackRecord: { ...NOT_KNOWN_TRACK_RECORD, votes: { status: 'off', bodies: [] } },
      }),
    ).toEqual({ votes: null, funding: NOT_KNOWN_TRACK_RECORD.funding });
  });
});
