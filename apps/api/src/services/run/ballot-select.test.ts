import { ApiError } from '@citizenrun/shared';
import { BALLOT_TRACK_CASES } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  ballotContextOf,
  electionIdOf,
  syntheticShapeIds,
} from './__fixtures__/ballot-shapes.fixtures.ts';
import {
  assertBallotLine,
  ballotOptions,
  isValidBallotLine,
  selectBallot,
} from './ballot-select.ts';
import type { BallotContext } from './ballot-select.ts';

// Today in every shape's zone; the shapes count days from it.
const TODAY = '2027-03-05';

const PARTY = syntheticShapeIds('PARTY_PRIMARIES');
const TOP_TWO = syntheticShapeIds('TOP_TWO');
const NONPARTISAN = syntheticShapeIds('NONPARTISAN_WITH_INCUMBENT');
const CLOSED = syntheticShapeIds('FILING_CLOSED');

const party = (): BallotContext => ballotContextOf('PARTY_PRIMARIES', TODAY);
const topTwo = (): BallotContext => ballotContextOf('TOP_TWO', TODAY);
const nonpartisan = (): BallotContext => ballotContextOf('NONPARTISAN_WITH_INCUMBENT', TODAY);

describe('ballotOptions', () => {
  it('partisan options in order', () => {
    expect(ballotOptions(party())).toEqual([
      { line: 'party:democratic', electionId: electionIdOf(PARTY, 'dem1'), available: true },
      { line: 'party:republican', electionId: electionIdOf(PARTY, 'rep'), available: true },
      { line: 'independent', electionId: electionIdOf(PARTY, 'general'), available: true },
      { line: 'write_in', electionId: electionIdOf(PARTY, 'general'), available: true },
    ]);
    // The retired green primary is not upcoming, so it offers no line.
    expect(ballotOptions(party()).map((option) => option.line)).not.toContain('party:green');
  });

  it('the earliest primary of a party', () => {
    const democratic = ballotOptions(party()).find((option) => option.line === 'party:democratic');
    expect(democratic?.electionId).toBe(electionIdOf(PARTY, 'dem1'));
    expect(democratic?.electionId).not.toBe(electionIdOf(PARTY, 'dem2'));
  });

  it('independent on a general whose only track is nonpartisan is available (D-959)', () => {
    expect(ballotOptions(topTwo())).toEqual([
      { line: 'independent', electionId: electionIdOf(TOP_TWO, 'general'), available: true },
    ]);
  });

  it('independent without an independent track', () => {
    const base = topTwo();
    const ctx: BallotContext = {
      ...base,
      upcoming: base.upcoming.map((election) =>
        election.kind === 'general' ? { ...election, trackKinds: ['party_primary'] } : election,
      ),
    };
    expect(ballotOptions(ctx)).toEqual([
      { line: 'independent', electionId: electionIdOf(TOP_TWO, 'general'), available: false },
    ]);
  });

  it('a partisan office with no general offers independent unavailable', () => {
    const ctx: BallotContext = {
      ...party(),
      upcoming: party().upcoming.filter((election) => election.kind !== 'general'),
    };
    expect(ballotOptions(ctx).filter((option) => option.line === 'independent')).toEqual([
      { line: 'independent', electionId: null, available: false },
    ]);
    expect(ballotOptions(ctx).map((option) => option.line)).not.toContain('write_in');
  });

  it('nonpartisan options', () => {
    expect(ballotOptions(nonpartisan())).toEqual([
      { line: null, electionId: electionIdOf(NONPARTISAN, 'general'), available: true },
    ]);
    const base = nonpartisan();
    const withWriteIn: BallotContext = {
      ...base,
      upcoming: base.upcoming.map((election) => ({
        ...election,
        trackKinds: [...election.trackKinds, 'write_in'],
      })),
    };
    expect(ballotOptions(withWriteIn)).toEqual([
      { line: 'write_in', electionId: electionIdOf(NONPARTISAN, 'general'), available: true },
      { line: null, electionId: electionIdOf(NONPARTISAN, 'general'), available: true },
    ]);
  });

  it('a null partisan flag takes the nonpartisan branch', () => {
    const ctx: BallotContext = { ...nonpartisan(), partisan: null };
    expect(ballotOptions(ctx)).toEqual([
      { line: null, electionId: electionIdOf(NONPARTISAN, 'general'), available: true },
    ]);
  });

  it('no election', () => {
    expect(ballotOptions(ballotContextOf('NO_ELECTION', TODAY))).toEqual([
      { line: null, electionId: null, available: false },
    ]);
  });
});

describe('isValidBallotLine and assertBallotLine', () => {
  it('validation', () => {
    expect(isValidBallotLine(party(), 'party:green')).toBe(false);
    expect(isValidBallotLine(nonpartisan(), 'independent')).toBe(false);
    expect(isValidBallotLine(party(), null)).toBe(true);
    expect(isValidBallotLine(nonpartisan(), null)).toBe(true);
    expect(isValidBallotLine(topTwo(), 'independent')).toBe(true);
    expect(isValidBallotLine(party(), 'party:democratic')).toBe(true);

    let thrown: unknown = null;
    try {
      assertBallotLine(party(), 'party:green');
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(ApiError);
    if (!(thrown instanceof ApiError)) {
      throw new Error('assertBallotLine did not throw an ApiError');
    }
    expect(thrown.code).toBe('ballot_line_invalid');
    expect(thrown.message).not.toContain('green');
    expect(thrown.message).not.toContain('party:');
    expect(() => {
      assertBallotLine(topTwo(), 'independent');
    }).not.toThrow();
  });
});

describe('selectBallot', () => {
  it('selection', () => {
    expect(selectBallot(party(), 'party:republican')).toEqual({
      electionId: electionIdOf(PARTY, 'rep'),
      trackKind: 'party_primary',
      hasIncumbentTrack: false,
    });
    expect(selectBallot(party(), 'party:democratic')).toEqual({
      electionId: electionIdOf(PARTY, 'dem1'),
      trackKind: 'party_primary',
      hasIncumbentTrack: false,
    });
    expect(selectBallot(party(), 'independent')).toEqual({
      electionId: electionIdOf(PARTY, 'general'),
      trackKind: 'independent',
      hasIncumbentTrack: false,
    });
    expect(selectBallot(party(), 'write_in')).toEqual({
      electionId: electionIdOf(PARTY, 'general'),
      trackKind: 'write_in',
      hasIncumbentTrack: false,
    });
    expect(selectBallot(party(), null)).toEqual({
      electionId: electionIdOf(PARTY, 'dem1'),
      trackKind: null,
      hasIncumbentTrack: false,
    });
    expect(selectBallot(nonpartisan(), null)).toEqual({
      electionId: electionIdOf(NONPARTISAN, 'general'),
      trackKind: 'nonpartisan',
      hasIncumbentTrack: true,
    });
  });

  it('independent on an election whose only track is nonpartisan selects that track (D-959)', () => {
    expect(selectBallot(topTwo(), 'independent')).toEqual({
      electionId: electionIdOf(TOP_TWO, 'general'),
      trackKind: 'nonpartisan',
      hasIncumbentTrack: false,
    });
  });

  it('independent on an election with no independent track selects the election and no track', () => {
    const base = topTwo();
    const ctx: BallotContext = {
      ...base,
      upcoming: base.upcoming.map((election) =>
        election.kind === 'general' ? { ...election, trackKinds: ['party_primary'] } : election,
      ),
    };
    expect(selectBallot(ctx, 'independent')).toEqual({
      electionId: electionIdOf(TOP_TWO, 'general'),
      trackKind: null,
      hasIncumbentTrack: false,
    });
  });

  it('the shared ballot-track cases on a partisan office (D-959)', () => {
    for (const { name, line, trackKinds, selects } of BALLOT_TRACK_CASES) {
      const party = line?.startsWith('party:') === true ? line.slice('party:'.length) : null;
      const ctx: BallotContext = {
        officeId: 'office',
        partisan: true,
        nextElectionId: 'election',
        timezone: 'America/Los_Angeles',
        upcoming: [
          {
            id: 'election',
            kind: party === null ? 'general' : 'primary',
            party,
            electionDate: '2027-11-02',
            trackKinds,
          },
        ],
      };
      expect(selectBallot(ctx, line), name).toEqual({
        electionId: 'election',
        trackKind: selects,
        hasIncumbentTrack: trackKinds.includes('incumbent'),
      });
    }
  });

  it('a top-two primary with a write-in track serves the null line with its nonpartisan track (D-959)', () => {
    // California's voter-nominated offices: the primary's declaration track and write-in track,
    // and a general with no filing track.
    const ctx: BallotContext = {
      officeId: 'office',
      partisan: true,
      nextElectionId: 'primary',
      timezone: 'America/Los_Angeles',
      upcoming: [
        {
          id: 'primary',
          kind: 'primary',
          party: null,
          electionDate: '2027-06-01',
          trackKinds: ['nonpartisan', 'write_in'],
        },
        { id: 'general', kind: 'general', party: null, electionDate: '2027-11-02', trackKinds: [] },
      ],
    };
    expect(selectBallot(ctx, null)).toEqual({
      electionId: 'primary',
      trackKind: 'nonpartisan',
      hasIncumbentTrack: false,
    });
    expect(selectBallot(ctx, 'write_in')).toEqual({
      electionId: 'primary',
      trackKind: 'write_in',
      hasIncumbentTrack: false,
    });
  });

  it('null on a partisan office whose next election is not upcoming takes the first upcoming', () => {
    const ctx: BallotContext = { ...party(), nextElectionId: electionIdOf(PARTY, 'green') };
    expect(selectBallot(ctx, null).electionId).toBe(electionIdOf(PARTY, 'dem1'));
    // TOP_TWO stores no next election: the first upcoming is its primary, whose only track is
    // nonpartisan, so the null line selects it (D-959).
    expect(selectBallot(topTwo(), null)).toEqual({
      electionId: electionIdOf(TOP_TWO, 'primary'),
      trackKind: 'nonpartisan',
      hasIncumbentTrack: false,
    });
  });

  it('null line after filing closed', () => {
    expect(selectBallot(ballotContextOf('FILING_CLOSED', TODAY), null)).toEqual({
      electionId: electionIdOf(CLOSED, 'general'),
      trackKind: 'nonpartisan',
      hasIncumbentTrack: false,
    });
  });

  it('a stale line selects nothing', () => {
    expect(() => selectBallot(party(), 'party:libertarian')).not.toThrow();
    expect(selectBallot(party(), 'party:libertarian')).toEqual({
      electionId: null,
      trackKind: null,
      hasIncumbentTrack: false,
    });
    expect(selectBallot(nonpartisan(), 'independent')).toEqual({
      electionId: null,
      trackKind: null,
      hasIncumbentTrack: false,
    });
  });

  it('no election selects nothing', () => {
    expect(selectBallot(ballotContextOf('NO_ELECTION', TODAY), null)).toEqual({
      electionId: null,
      trackKind: null,
      hasIncumbentTrack: false,
    });
  });
});
