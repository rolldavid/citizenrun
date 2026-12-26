import type { OfficeDetail, RaceOutsideMoney } from '@citizenrun/shared';
import { NOT_KNOWN_TRACK_RECORD } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { TRACK_KNOWN } from './__fixtures__/track-record';
import {
  knownTrackRecordOf,
  raceOutsideOf,
  trackFundingOf,
  trackRecordGaps,
  trackRecordOf,
} from './listed-money';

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

  it('keeps the halves that say a figure, and tells which are missing', () => {
    const { votes, funding } = TRACK_KNOWN;
    const none = NOT_KNOWN_TRACK_RECORD;
    expect(knownTrackRecordOf({ trackRecord: none })).toBeNull();
    expect(trackRecordGaps({ trackRecord: none })).toEqual({
      votes: true,
      incomplete: false,
      money: true,
    });
    expect(knownTrackRecordOf({ trackRecord: { votes, funding: none.funding } })).toEqual({
      votes,
      funding: null,
    });
    expect(trackRecordGaps({ trackRecord: { votes, funding: none.funding } })).toEqual({
      votes: false,
      incomplete: false,
      money: true,
    });
    expect(trackRecordGaps({ trackRecord: TRACK_KNOWN })).toEqual({
      votes: false,
      incomplete: false,
      money: false,
    });
    // A half that is off, or was not sent, is not missing.
    expect(trackRecordGaps({ trackRecord: { funding } })).toEqual({
      votes: false,
      incomplete: false,
      money: false,
    });
    expect(trackRecordGaps({})).toEqual({ votes: false, incomplete: false, money: false });
  });

  it('a body with its votes counted leads one without, and no count at all is not known', () => {
    const [first] = TRACK_KNOWN.votes.bodies;
    if (first === undefined) throw new Error('the fixture has a body');
    const uncounted = { ...first, bodyKey: 'uncounted', votesCast: null };
    const of = (bodies: (typeof first)[]) => ({
      trackRecord: { votes: { status: 'known' as const, bodies } },
    });
    expect(knownTrackRecordOf(of([uncounted, first]))?.votes?.bodies).toEqual([first, uncounted]);
    expect(knownTrackRecordOf(of([uncounted]))).toBeNull();
    expect(trackRecordGaps(of([uncounted]))).toEqual({
      votes: true,
      incomplete: false,
      money: false,
    });
    // Some of the votes are on file: they are not complete, which is another thing.
    const partly = { ...uncounted, incomplete: true };
    expect(trackRecordGaps(of([partly]))).toEqual({ votes: false, incomplete: true, money: false });
    expect(trackRecordGaps(of([partly, first]))).toEqual({
      votes: false,
      incomplete: false,
      money: false,
    });
  });
});
