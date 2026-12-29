import { createI18n } from '@citizenrun/shared';
import type { OfficeLastResult, OfficeSummary, TFunction } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { FIXTURE_NOW, LAST_RESULT_FIXTURES, OFFICE_FIXTURES } from './office-summary.fixtures';
import { presentLastResult } from './present-last-result';

// The typed t accepts catalog keys only; the presenter passes each key as a plain string.
const t = createI18n().getFixedT('en') as unknown as TFunction;
const ctx = { locale: 'en', now: FIXTURE_NOW };

const { wonBy, unopposed } = LAST_RESULT_FIXTURES;

/** The office won by a margin, with these values of its last result changed. */
function wonByWith(over: Partial<OfficeLastResult>, seats = 1): OfficeSummary {
  if (wonBy.lastResult === null) {
    throw new Error('the fixture has no last result');
  }
  return { ...wonBy, seats, lastResult: { ...wonBy.lastResult, ...over } };
}

/** The office whose winner ran alone, with these values of its last result changed. */
function unopposedWith(over: Partial<OfficeLastResult>): OfficeSummary {
  if (unopposed.lastResult === null) {
    throw new Error('the fixture has no last result');
  }
  return { ...unopposed, lastResult: { ...unopposed.lastResult, ...over } };
}

describe('presentLastResult', () => {
  it('won by points and votes', () => {
    expect(presentLastResult(wonBy, t, ctx)).toBe('Won by 10.4 points (5,400 votes) in 2024.');
    // A race nobody marked as contested or not still has its margin.
    expect(presentLastResult(wonByWith({ contested: null }), t, ctx)).toBe(
      'Won by 10.4 points (5,400 votes) in 2024.',
    );
    // The year is the election's, written as the date writes it.
    expect(presentLastResult(wonByWith({ electionDate: '2025-04-01' }), t, ctx)).toBe(
      'Won by 10.4 points (5,400 votes) in 2025.',
    );
  });

  it('unopposed', () => {
    expect(presentLastResult(unopposed, t, ctx)).toBe('The winner ran unopposed in 2024.');
    // Nobody lost: a margin that came with the row is not said.
    expect(
      presentLastResult(unopposedWith({ marginVotes: 31250, marginPoints: 100 }), t, ctx),
    ).toBe('The winner ran unopposed in 2024.');
  });

  it('no other candidate listed, where votes went to names not listed', () => {
    const listed = { nobodyElseRan: false };
    expect(presentLastResult(unopposedWith(listed), t, ctx)).toBe(
      'No other candidate was listed in 2024.',
    );
    expect(presentLastResult(unopposedWith({ ...listed, certified: false }), t, ctx)).toBe(
      'No other candidate was listed in 2024, unofficial.',
    );
    // An answer from before the verdict was sent bears nothing out.
    const older = unopposedWith({});
    const { nobodyElseRan: _verdict, ...rest } = older.lastResult ?? {};
    expect(presentLastResult({ ...older, lastResult: rest as OfficeLastResult }, t, ctx)).toBe(
      'No other candidate was listed in 2024.',
    );
  });

  it('unofficial', () => {
    expect(presentLastResult(wonByWith({ certified: false }), t, ctx)).toBe(
      'Won by 10.4 points (5,400 votes) in 2024, unofficial.',
    );
    expect(presentLastResult(unopposedWith({ certified: false }), t, ctx)).toBe(
      'The winner ran unopposed in 2024, unofficial.',
    );
    expect(
      presentLastResult(
        wonByWith({ certified: false, totalVotes: null, marginPoints: null }),
        t,
        ctx,
      ),
    ).toBe('Won by 5,400 votes in 2024, unofficial.');
    expect(presentLastResult(wonByWith({ certified: false }, 3), t, ctx)).toBe(
      'The closest seat was won by 10.4 points (5,400 votes) in 2024, unofficial.',
    );
  });

  it('votes without points', () => {
    expect(presentLastResult(wonByWith({ totalVotes: null, marginPoints: null }), t, ctx)).toBe(
      'Won by 5,400 votes in 2024.',
    );
    // An office of several seats with no total says the votes alone too.
    expect(presentLastResult(wonByWith({ totalVotes: null, marginPoints: null }, 3), t, ctx)).toBe(
      'Won by 5,400 votes in 2024.',
    );
  });

  it('a multi-seat office', () => {
    expect(presentLastResult(wonByWith({}, 3), t, ctx)).toBe(
      'The closest seat was won by 10.4 points (5,400 votes) in 2024.',
    );
    expect(presentLastResult(wonByWith({}, 2), t, ctx)).toBe(
      'The closest seat was won by 10.4 points (5,400 votes) in 2024.',
    );
  });

  it('where the number of seats is not known, the race was decided and nobody won alone', () => {
    const says = (office: OfficeSummary): string | null =>
      presentLastResult({ ...office, seatsKnown: false }, t, ctx);
    expect(says(wonBy)).toBe('Decided by 10.4 points (5,400 votes) in 2024.');
    expect(says(wonByWith({ certified: false }))).toBe(
      'Decided by 10.4 points (5,400 votes) in 2024, unofficial.',
    );
    const noPoints = { totalVotes: null, marginPoints: null };
    expect(says(wonByWith(noPoints))).toBe('Decided by 5,400 votes in 2024.');
    expect(says(wonByWith({ ...noPoints, certified: false }))).toBe(
      'Decided by 5,400 votes in 2024, unofficial.',
    );
    expect(says(unopposed)).toBe('The race was uncontested in 2024.');
    expect(says(unopposedWith({ certified: false }))).toBe(
      'The race was uncontested in 2024, unofficial.',
    );
  });

  it('an office that does not say whether its seats are known reads as before', () => {
    const { seatsKnown: _won, ...won } = wonBy;
    const { seatsKnown: _alone, ...alone } = unopposed;
    expect(presentLastResult(won as OfficeSummary, t, ctx)).toBe(
      'Won by 10.4 points (5,400 votes) in 2024.',
    );
    expect(presentLastResult(alone as OfficeSummary, t, ctx)).toBe(
      'The winner ran unopposed in 2024.',
    );
  });

  it('nothing known', () => {
    expect(presentLastResult(OFFICE_FIXTURES.known, t, ctx)).toBeNull();
    expect(
      presentLastResult(wonByWith({ marginVotes: null, marginPoints: null }), t, ctx),
    ).toBeNull();
    // Not known to be contested, and no margin: still nothing to say.
    expect(
      presentLastResult(
        wonByWith({ contested: null, marginVotes: null, marginPoints: null }),
        t,
        ctx,
      ),
    ).toBeNull();
  });

  it('one vote is a vote', () => {
    expect(
      presentLastResult(
        wonByWith({ totalVotes: null, marginVotes: 1, marginPoints: null }),
        t,
        ctx,
      ),
    ).toBe('Won by 1 vote in 2024.');
    expect(
      presentLastResult(wonByWith({ totalVotes: 40, marginVotes: 1, marginPoints: 2.5 }), t, ctx),
    ).toBe('Won by 2.5 points (1 vote) in 2024.');
    expect(
      presentLastResult(
        wonByWith({ totalVotes: 40, marginVotes: 1, marginPoints: 2.5, certified: false }, 2),
        t,
        ctx,
      ),
    ).toBe('The closest seat was won by 2.5 points (1 vote) in 2024, unofficial.');
  });

  it('long figures are grouped and the points keep one decimal at most', () => {
    expect(
      presentLastResult(
        wonByWith({ totalVotes: 4_000_000, marginVotes: 1_234_567, marginPoints: 30.9 }),
        t,
        ctx,
      ),
    ).toBe('Won by 30.9 points (1,234,567 votes) in 2024.');
    expect(
      presentLastResult(
        wonByWith({ totalVotes: 50000, marginVotes: 6000, marginPoints: 12 }),
        t,
        ctx,
      ),
    ).toBe('Won by 12 points (6,000 votes) in 2024.');
  });
});
