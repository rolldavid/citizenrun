import { NOT_KNOWN_TRACK_RECORD } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { TRACK_KNOWN } from './__fixtures__/track-record';
import { knownTrackRecordOf, trackFundingOf, trackRecordOf } from './listed-money';

describe('the money of a person', () => {
  it('an answer from before the fields reads as none', () => {
    expect(trackFundingOf({})).toBeNull();
    expect(trackFundingOf({ trackRecord: {} })).toBeNull();
  });

  it('is none for everyone while Funding is off, and otherwise as answered', () => {
    expect(
      trackFundingOf({ trackRecord: { funding: { status: 'off', period: null } } }),
    ).toBeNull();
    expect(trackFundingOf({ trackRecord: NOT_KNOWN_TRACK_RECORD })).toBe(
      NOT_KNOWN_TRACK_RECORD.funding,
    );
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

  it('keeps the halves that say a figure', () => {
    const { votes } = TRACK_KNOWN;
    const none = NOT_KNOWN_TRACK_RECORD;
    expect(knownTrackRecordOf({ trackRecord: none })).toBeNull();
    expect(knownTrackRecordOf({})).toBeNull();
    expect(knownTrackRecordOf({ trackRecord: { votes, funding: none.funding } })).toEqual({
      votes,
      funding: null,
    });
    expect(knownTrackRecordOf({ trackRecord: TRACK_KNOWN })).toEqual(TRACK_KNOWN);
  });

  it('leaves out a body whose votes are not counted, on file in part or not at all', () => {
    const [first] = TRACK_KNOWN.votes.bodies;
    if (first === undefined) throw new Error('the fixture has a body');
    const uncounted = { ...first, bodyKey: 'uncounted', votesCast: null };
    const partly = { ...uncounted, incomplete: true };
    const of = (bodies: (typeof first)[]) => ({
      trackRecord: { votes: { status: 'known' as const, bodies } },
    });
    expect(knownTrackRecordOf(of([uncounted, first, partly]))?.votes?.bodies).toEqual([first]);
    expect(knownTrackRecordOf(of([uncounted]))).toBeNull();
    expect(knownTrackRecordOf(of([partly]))).toBeNull();
  });
});
