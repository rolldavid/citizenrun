import { describe, expect, it } from 'vitest';
import { englishT } from '../i18n/format/english-t.fixtures.ts';
import { impact, type UserIssue } from '../scoring/impact.ts';
import { impactLevel } from '../scoring/impact-level.ts';
import type { ScoringElection } from '../scoring/target-election.ts';
import type { TurnoutClass } from '../scoring/turnout-class.ts';
import {
  votesToWin,
  type ScoringResult,
  type VotesInput,
  type VotesOutput,
} from '../scoring/votes.ts';
import { dealLine } from './deal-line.ts';
import type { DealInput } from './deal-line.ts';

const t = englishT();
const LOCALE = 'en';

const BASE: DealInput = {
  pay: { amountCents: 5_294_100, period: 'year', kind: 'salary', benefits: null, about: false },
  hours: { perWeek: 20, fullTime: false, about: false },
  impact: { level: 'high', issueName: 'Rent and housing costs' },
  votes: { value: 2_100, about: false },
};

// The inputs of the Impact rows I2 and I6 and the votes rows V2, V3 and V6.
const I2_ISSUES: UserIssue[] = [
  { issueId: 'rent-housing', starred: true },
  { issueId: 'transit', starred: false },
];
const I2_RELEVANCE = new Map<string, 1 | 2 | 3>([
  ['rent-housing', 3],
  ['transit', 2],
]);
const I6_ISSUES: UserIssue[] = [
  { issueId: 'schools', starred: false },
  { issueId: 'climate', starred: false },
  { issueId: 'transit', starred: false },
];
const I6_RELEVANCE = new Map<string, 1 | 2 | 3>([['schools', 3]]);

function target(turnoutClass: TurnoutClass): ScoringElection {
  return {
    id: 'fixture-election',
    electionDate: '2028-11-07',
    kind: 'general',
    party: null,
    filingOpens: null,
    filingDeadline: null,
    filingDeadlineTime: null,
    turnoutClass,
  };
}

function winner(winnerVotes: number, turnoutClass: TurnoutClass): ScoringResult {
  return {
    id: 'fixture-result',
    electionDate: '2026-11-03',
    kind: 'general',
    party: null,
    turnoutClass,
    totalVotes: null,
    winnerVotes,
    marginVotes: null,
    contested: null,
    hadOpponent: null,
    certified: true,
    sourceUrl: null,
    checkedAt: null,
  };
}

function votesInput(overrides: Partial<VotesInput>): VotesInput {
  return {
    target: null,
    results: [],
    electorateKind: 'public',
    electorateCount: null,
    population18: null,
    geometryQuality: 'exact',
    votesModel: null,
    ...overrides,
  };
}

function withPay(pay: Partial<DealInput['pay']>): DealInput {
  return { ...BASE, pay: { ...BASE.pay, ...pay } };
}

function withHours(hours: Partial<DealInput['hours']>): DealInput {
  return { ...BASE, hours: { ...BASE.hours, ...hours } };
}

function withVotes(votes: Partial<DealInput['votes']>): DealInput {
  return { ...BASE, votes: { ...BASE.votes, ...votes } };
}

function payOf(input: DealInput): string | undefined {
  return dealLine(input, t, LOCALE)[0];
}

function hoursOf(input: DealInput): string | undefined {
  return dealLine(input, t, LOCALE)[1];
}

function lastOf(input: DealInput): string | undefined {
  return dealLine(input, t, LOCALE).at(-1);
}

describe('dealLine pay', () => {
  it('kind none is unpaid', () => {
    expect(payOf(withPay({ kind: 'none', amountCents: null, period: null }))).toBe('Unpaid.');
  });

  it('amount 0 is unpaid', () => {
    expect(payOf(withPay({ amountCents: 0 }))).toBe('Unpaid.');
  });

  it('a null amount is not known', () => {
    expect(payOf(withPay({ amountCents: null }))).toBe('Pay not known yet.');
  });

  it('a year with benefits', () => {
    expect(payOf(withPay({ benefits: ['health'] }))).toBe('Pays $52,941 a year plus benefits.');
    expect(payOf(withPay({ benefits: ['health'], about: true }))).toBe(
      'Pays about $52,941 a year plus benefits.',
    );
  });

  it('a year with no benefits listed', () => {
    expect(payOf(withPay({ benefits: [] }))).toBe('Pays $52,941 a year.');
    expect(payOf(withPay({ benefits: null, about: true }))).toBe('Pays about $52,941 a year.');
  });

  it('a month', () => {
    expect(payOf(withPay({ amountCents: 30_000, period: 'month', kind: 'stipend' }))).toBe(
      'Pays $300 a month.',
    );
    expect(payOf(withPay({ amountCents: 30_000, period: 'month', about: true }))).toBe(
      'Pays about $300 a month.',
    );
  });

  it('a day of service', () => {
    expect(payOf(withPay({ amountCents: 12_050, period: 'day', kind: 'stipend' }))).toBe(
      'Pays $120.50 per day of service.',
    );
    expect(
      payOf(withPay({ amountCents: 12_050, period: 'day', kind: 'stipend', about: true })),
    ).toBe('Pays about $120.50 per day of service.');
  });

  it('a meeting', () => {
    expect(payOf(withPay({ amountCents: 10_000, period: 'meeting', kind: 'per_meeting' }))).toBe(
      'Pays $100 per meeting.',
    );
    expect(
      payOf(withPay({ amountCents: 10_000, period: 'meeting', kind: 'per_meeting', about: true })),
    ).toBe('Pays about $100 per meeting.');
  });

  it('a known amount without a period is not known', () => {
    expect(payOf(withPay({ amountCents: 30_000, period: null }))).toBe('Pay not known yet.');
  });

  it('cents are shown when the amount is not whole dollars', () => {
    expect(payOf(withPay({ amountCents: 3_750, period: 'meeting' }))).toBe(
      'Pays $37.50 per meeting.',
    );
  });

  it('a negative amount is refused', () => {
    expect(() => dealLine(withPay({ amountCents: -100 }), t, LOCALE)).toThrow(RangeError);
  });
});

describe('dealLine hours', () => {
  it('full-time', () => {
    expect(hoursOf(withHours({ fullTime: true, perWeek: 40 }))).toBe('Full-time.');
  });

  it('hours a week', () => {
    expect(hoursOf(withHours({ perWeek: 1 }))).toBe('1 hour a week.');
    expect(hoursOf(withHours({ perWeek: 20 }))).toBe('20 hours a week.');
  });

  it('about hours a week', () => {
    expect(hoursOf(withHours({ perWeek: 20, about: true }))).toBe('About 20 hours a week.');
    expect(hoursOf(withHours({ perWeek: 1, about: true }))).toBe('About 1 hour a week.');
  });

  it('hours not known', () => {
    expect(hoursOf(withHours({ perWeek: null, fullTime: null }))).toBe('Hours not known yet.');
    expect(hoursOf(withHours({ perWeek: null, fullTime: false }))).toBe('Hours not known yet.');
  });

  it('negative hours are refused', () => {
    expect(() => dealLine(withHours({ perWeek: -1 }), t, LOCALE)).toThrow(RangeError);
  });
});

describe('dealLine impact', () => {
  it('each level names the issue', () => {
    const line = (level: 'high' | 'medium' | 'low'): string | undefined =>
      dealLine({ ...BASE, impact: { level, issueName: 'Schools' } }, t, LOCALE)[2];
    expect(line('high')).toBe('High impact on Schools.');
    expect(line('medium')).toBe('Medium impact on Schools.');
    expect(line('low')).toBe('Low impact on Schools.');
  });

  it('impact level null gives no impact on your issues', () => {
    expect(dealLine({ ...BASE, impact: { level: null, issueName: null } }, t, LOCALE)[2]).toBe(
      'No impact on your issues.',
    );
  });

  it('impact null leaves the part out', () => {
    expect(dealLine({ ...BASE, impact: null }, t, LOCALE)).toEqual([
      'Pays $52,941 a year.',
      '20 hours a week.',
      '2,100 votes win it.',
    ]);
  });

  it('a level without an issue name is refused', () => {
    expect(() =>
      dealLine({ ...BASE, impact: { level: 'high', issueName: null } }, t, LOCALE),
    ).toThrow(RangeError);
  });
});

describe('dealLine votes', () => {
  it('votes', () => {
    expect(lastOf(withVotes({ value: 1 }))).toBe('1 vote wins it.');
    expect(lastOf(withVotes({ value: 2_100 }))).toBe('2,100 votes win it.');
  });

  it('about votes', () => {
    expect(lastOf(withVotes({ value: 2_100, about: true }))).toBe('About 2,100 votes win it.');
    expect(lastOf(withVotes({ value: 1, about: true }))).toBe('About 1 vote wins it.');
  });

  it('votes not known', () => {
    expect(lastOf(withVotes({ value: null }))).toBe('Votes to win not known yet.');
  });

  it('negative votes are refused', () => {
    expect(() => dealLine(withVotes({ value: -1 }), t, LOCALE)).toThrow(RangeError);
  });
});

describe('dealLine', () => {
  it('the D-517 example', () => {
    const lines = dealLine(
      {
        pay: {
          amountCents: 5_294_100,
          period: 'year',
          kind: 'salary',
          benefits: ['health'],
          about: false,
        },
        hours: { perWeek: 20, fullTime: false, about: true },
        impact: { level: 'high', issueName: 'Rent and housing costs' },
        votes: { value: 2_100, about: true },
      },
      t,
      LOCALE,
    );
    expect(lines.join(t('cards:deal.separator'))).toBe(
      'Pays $52,941 a year plus benefits. About 20 hours a week. High impact on Rent and housing costs. About 2,100 votes win it.',
    );
  });

  it('the separator is one space', () => {
    expect(t('cards:deal.separator')).toBe(' ');
  });

  it('everything not known', () => {
    expect(
      dealLine(
        {
          pay: { amountCents: null, period: null, kind: null, benefits: null, about: false },
          hours: { perWeek: null, fullTime: null, about: false },
          impact: null,
          votes: { value: null, about: false },
        },
        t,
        LOCALE,
      ),
    ).toEqual(['Pay not known yet.', 'Hours not known yet.', 'Votes to win not known yet.']);
  });
});

describe('dealLine from scoring values', () => {
  function impactLine(impactValue: number | null, issueName: string): string | undefined {
    return dealLine(
      { ...BASE, impact: { level: impactLevel(impactValue), issueName } },
      t,
      LOCALE,
    )[2];
  }

  function votesLine(votes: VotesOutput): string | undefined {
    return lastOf(withVotes({ value: votes.votesToWin, about: votes.votesEstimated === true }));
  }

  it("a scored office's impact sentence", () => {
    const i2 = impact(I2_ISSUES, I2_RELEVANCE, 0.8, 1, 1);
    expect(impactLevel(i2)).toBe('high');
    expect(impactLine(i2, 'Rent and housing costs')).toBe('High impact on Rent and housing costs.');
  });

  it('a medium impact sentence', () => {
    const i6 = impact(I6_ISSUES, I6_RELEVANCE, 0.5, 0.75, 1);
    expect(impactLevel(i6)).toBe('medium');
    expect(impactLine(i6, 'Fixture issue')).toBe('Medium impact on Fixture issue.');
  });

  it('an estimated votes sentence', () => {
    const v3 = votesToWin(votesInput({ target: target('odd_year_general'), population18: 12_000 }));
    expect(v3.votesEstimated).toBe(true);
    expect(votesLine(v3)).toBe('About 1,320 votes win it.');
  });

  it('a results votes sentence', () => {
    const v2 = votesToWin(
      votesInput({
        target: target('midterm_general'),
        results: [winner(2_000, 'midterm_general')],
      }),
    );
    expect(v2.votesEstimated).toBe(false);
    expect(votesLine(v2)).toBe('2,200 votes win it.');
  });

  it('unknown votes', () => {
    const v6 = votesToWin(votesInput({ target: target('standalone_local') }));
    expect(v6.votesToWin).toBeNull();
    expect(votesLine(v6)).toBe('Votes to win not known yet.');
  });

  it('the D-517 example from scoring values', () => {
    const i2 = impact(I2_ISSUES, I2_RELEVANCE, 0.8, 1, 1);
    // 9,545 × 40 × 5,500 ÷ 1,000,000 = 2,099.9, rounded up
    const votes = votesToWin(
      votesInput({ target: target('midterm_general'), population18: 9_545 }),
    );
    expect(votes.votesToWin).toBe(2_100);
    const lines = dealLine(
      {
        pay: {
          amountCents: 5_294_100,
          period: 'year',
          kind: 'salary',
          benefits: ['health'],
          about: false,
        },
        hours: { perWeek: 20, fullTime: false, about: true },
        impact: { level: impactLevel(i2), issueName: 'Rent and housing costs' },
        votes: { value: votes.votesToWin, about: votes.votesEstimated === true },
      },
      t,
      LOCALE,
    );
    expect(lines.join(t('cards:deal.separator'))).toBe(
      'Pays $52,941 a year plus benefits. About 20 hours a week. High impact on Rent and housing costs. About 2,100 votes win it.',
    );
  });
});

describe('dealLine pay maximum and electoral votes', () => {
  const PAY_NOT_KNOWN = { amountCents: null, period: null, kind: null } as const;

  it('pays up to a year', () => {
    expect(
      payOf({
        ...withPay(PAY_NOT_KNOWN),
        payMax: { cents: 1_200_000, period: 'year' },
      }),
    ).toBe('Pays up to $12,000 a year.');
  });

  it('pays up to a month, a meeting and a day', () => {
    const upTo = (period: 'month' | 'meeting' | 'day') =>
      payOf({ ...withPay(PAY_NOT_KNOWN), payMax: { cents: 15_000, period } });
    expect(upTo('month')).toBe('Pays up to $150 a month.');
    expect(upTo('meeting')).toBe('Pays up to $150 a meeting.');
    expect(upTo('day')).toBe('Pays up to $150 per day of service.');
  });

  it('pay beats the maximum', () => {
    expect(payOf({ ...BASE, payMax: { cents: 6_000_000, period: 'year' } })).toBe(
      'Pays $52,941 a year.',
    );
  });

  it('an unpaid office stays unpaid whatever the maximum', () => {
    expect(
      payOf({
        ...withPay({ kind: 'none', amountCents: null, period: null }),
        payMax: { cents: 1_200_000, period: 'year' },
      }),
    ).toBe('Unpaid.');
  });

  it('no maximum leaves the pay not known', () => {
    expect(payOf({ ...withPay(PAY_NOT_KNOWN), payMax: null })).toBe('Pay not known yet.');
  });

  it('a negative maximum is refused', () => {
    expect(() =>
      dealLine({ ...withPay(PAY_NOT_KNOWN), payMax: { cents: -1, period: 'year' } }, t, LOCALE),
    ).toThrow(RangeError);
  });

  it('electoral votes', () => {
    const lines = dealLine({ ...BASE, electoral: { votesToWin: 270 } }, t, LOCALE);
    expect(lines.at(-1)).toBe('270 electoral votes win it.');
    expect(
      lines.some((line) => line.includes('votes win it.') && !line.includes('electoral')),
    ).toBe(false);
    expect(lines).toHaveLength(4);
  });

  it('one electoral vote', () => {
    expect(lastOf({ ...BASE, electoral: { votesToWin: 1 } })).toBe('1 electoral vote wins it.');
  });

  it('no electoral figure keeps the votes to win', () => {
    expect(lastOf({ ...BASE, electoral: null })).toBe('2,100 votes win it.');
  });
});
