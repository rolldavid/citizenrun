import { createI18n } from '@citizenrun/shared';
import type { RaceCampaigns } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';

import {
  CAMPAIGNS_KNOWN,
  CAMPAIGNS_NOT_KNOWN,
  raceCampaign,
  SEAT_KNOWN,
} from '@/lib/view-models/__fixtures__/race-campaigns';

import type { FundingT, PresentCtx } from './present-funding';
import { presentRaceMoney, presentSeatMoney } from './present-race-money';

const i18n = createI18n();
const t = i18n.t as unknown as FundingT;
const ctx: PresentCtx = {
  locale: 'en',
  tz: 'America/New_York',
  now: new FakeClock('2026-11-15T17:00:00.000Z').now(),
} as PresentCtx;

const bind = {
  holderIds: [] as string[],
  severalSeats: false,
  level: 'federal' as 'federal' | 'state' | 'local',
  outsideUnknown: false,
  testID: 'race',
};
const race = (campaigns: RaceCampaigns['campaigns'], unread = 0): RaceCampaigns => ({
  status: 'known',
  campaigns,
  unread,
});
const present = (value: RaceCampaigns, over: Partial<typeof bind> = {}) => {
  const props = presentRaceMoney(value, t, ctx, { ...bind, ...over });
  if (props === null) throw new Error('nothing to draw');
  return props;
};

describe('presentRaceMoney', () => {
  it('puts the largest first on one scale, and those nothing is known of last', () => {
    const props = present(CAMPAIGNS_KNOWN);
    expect(props.people.map(({ name, raised, words }) => [name, raised?.value ?? words])).toEqual([
      ['Carol Wynn', '$4.3M'],
      ['Luis Marrero', '$1.9M'],
      ['Alexandria Montgomery-Featherstone', '$384K'],
      ['Dana Okafor', 'Reported no money raised or spent'],
      ['Morgan Sample', 'No report on file'],
    ]);
    const shares = props.people.map(({ raised }) => raised?.share);
    expect(shares[0]).toBe(1);
    expect(shares[1]).toBeCloseTo(190_005 / 428_250, 5);
    expect(props.people[0]?.beside.map(({ text }) => text)).toEqual(['Spent $3.2M', 'Cash $1.1M']);
    expect(props.showAll).toBe('Show all 5 people');
  });

  it('says the day once, and by a person whose reports end on another', () => {
    const props = present(CAMPAIGNS_KNOWN);
    expect(props.note).toBe('Raised by each campaign, in reports through Sep 30, 2026');
    expect(props.people.map(({ day }) => day)).toEqual([
      null,
      null,
      'Only through Jun 30, 2026',
      null,
      null,
    ]);
    expect(props.people[2]?.said).toBe(
      'Alexandria Montgomery-Featherstone. Only through Jun 30, 2026. $384K. Spent $210K. Cash $174K. The first amount is what was raised.',
    );
  });

  it('marks who holds the seat, or a seat where the office has several', () => {
    const holder = String(CAMPAIGNS_KNOWN.campaigns[1]?.personId);
    const marks = (severalSeats: boolean) =>
      present(CAMPAIGNS_KNOWN, { holderIds: [holder], severalSeats }).people.map(
        ({ mark }) => mark,
      );
    expect(marks(false)).toEqual(['Holds the seat', null, null, null, null]);
    expect(marks(true)[0]).toBe('Holds a seat');
  });

  it('has the exact amounts, the shares and the own money a press away', () => {
    const [first, , , zero, none] = present(CAMPAIGNS_KNOWN).people;
    const facts = first?.detail?.groups.map(({ heading, facts: each }) => [
      heading,
      each.map(({ label, value, note = null }) => [label, value, note]),
    ]);
    expect(facts).toEqual([
      [
        null,
        [
          ['Raised, 2025-26', '$4,282,500', null],
          ['Spent', '$3,204,118', null],
          ['Cash on hand', '$1,078,382', null],
          ['Debts', '$120,000', null],
        ],
      ],
      [
        'Where it came from',
        [
          ['Committees', '21.3%', 'Of the total'],
          ['Small donors', '18.4%', 'Of the money from individuals'],
        ],
      ],
      [
        'Own money',
        [
          ['Gifts', '$25,000', null],
          ['Loans', '$150,000', null],
        ],
      ],
    ]);
    expect(first?.detail?.link).toEqual({
      label: 'See funding',
      said: 'See funding of Carol Wynn',
      href: '/c/carol-wynn/funding',
    });
    expect(first?.detail?.sources.map(({ url }) => url)).toEqual([
      'https://www.fec.gov/data/candidate/H6ZZ00001/',
    ]);
    // A reported zero is a figure behind its words, and nobody's money is no detail.
    expect(zero?.raised).toBeNull();
    expect(zero?.beside).toEqual([]);
    expect(zero?.detail?.groups[0]?.facts[0]?.value).toBe('$0');
    expect(none?.detail).toBeNull();
  });

  it('never reads an amount that was not sent as none', () => {
    const props = present(
      race(
        [
          raceCampaign(1, 'Only Raised', { raisedCents: 5_000_000 }),
          raceCampaign(2, 'Only Cash', { cashCents: 1_000_000, raisedCents: null }),
          raceCampaign(3, 'Zero Raised', { raisedCents: 0, cashCents: 250_000 }),
        ],
        2,
      ),
    );
    expect(props.people.map(({ name, words }) => [name, words])).toEqual([
      ['Only Raised', null],
      ['Zero Raised', null],
      ['Only Cash', 'Raised: not known yet'],
    ]);
    expect(props.people[1]?.raised).toEqual({ value: '$0', share: 0 });
    expect(props.people[0]?.detail?.groups[0]?.facts.map(({ value }) => value)).toEqual([
      '$50,000',
      null,
      null,
    ]);
    expect(props.under).toEqual(['2 more people in this race are not listed here.']);
    // What was spent and is left is said once where it is known of nobody.
    const raisedOnly = present(race([raceCampaign(1, 'Only Raised', { raisedCents: 5_000_000 })]));
    expect(raisedOnly.under).toEqual(['What was spent and what is left are not known yet.']);
    expect(raisedOnly.people[0]?.raised?.share).toBe(1);
  });

  it('is one line where no amount is known of anyone, for both kinds of money if need be', () => {
    const props = present(CAMPAIGNS_NOT_KNOWN);
    expect(props.people).toEqual([]);
    expect(props.notKnown).toBe('What the campaigns in this race raised is not known yet.');
    expect(props.coverageLink?.url).toBe('/how-we-count#places');
    expect(present(CAMPAIGNS_NOT_KNOWN, { outsideUnknown: true }).notKnown).toBe(
      'What the campaigns in this race raised, and what others spent on it, is not known yet.',
    );
  });

  it('draws nothing while it is off or for a race with nobody in it', () => {
    expect(presentRaceMoney({ ...CAMPAIGNS_KNOWN, status: 'off' }, t, ctx, bind)).toBeNull();
    expect(presentRaceMoney(race([]), t, ctx, bind)).toBeNull();
  });

  it('never calls the money of a state race raised in two years', () => {
    const [first] = present(CAMPAIGNS_KNOWN, { level: 'state' }).people;
    expect(first?.detail?.groups[0]?.facts[0]?.label).toBe('Raised');
  });
});

describe('presentSeatMoney', () => {
  const seat = (over: Partial<(typeof SEAT_KNOWN)['races'][number]>) => {
    const [last] = SEAT_KNOWN.races;
    if (last === undefined) throw new Error('no race');
    return presentSeatMoney({ races: [{ ...last, ...over }] }, t, ctx, 'seat');
  };

  it('says what the last winner and the runner-up spent, with the day', () => {
    const props = presentSeatMoney(SEAT_KNOWN, t, ctx, 'seat');
    expect(props?.line).toBe('The last winner spent $1.9M, the runner-up $850K');
    expect(props?.day).toBe('Election of Nov 5, 2024');
    expect(props?.groups.map(({ heading }) => heading)).toEqual([
      'Election of Nov 5, 2024',
      'Election of Nov 8, 2022',
    ]);
    expect(props?.groups[0]?.facts.map(({ label, value, note }) => [label, value, note])).toEqual([
      ['Winner', '$1,904,220', 'Carol Wynn. $10.42 spent for each vote'],
      ['Runner-up', '$850,410', 'Tomas Reyes. $5.10 spent for each vote'],
      ['Won by', '4.6%', 'Of all votes'],
    ]);
    expect(props?.groups[1]?.facts.map(({ note }) => note)).toEqual([
      'Carol Wynn. Raised; the spending is not known yet',
    ]);
    expect(props?.sources[0]?.text).toBe('Winner, Nov 5, 2024: fec.gov');
    expect(props?.sources).toHaveLength(3);
  });

  it('says no more than is known', () => {
    const [winner, runnerUp] = SEAT_KNOWN.races[0]?.campaigns ?? [];
    if (winner === undefined || runnerUp === undefined) throw new Error('two campaigns');
    expect(seat({ campaigns: [winner] })?.line).toBe('The last winner spent $1.9M');
    expect(seat({ campaigns: [{ ...winner, spentCents: null }] })?.line).toBe(
      'The last winner raised $2M',
    );
    expect(seat({ campaigns: [runnerUp] })?.line).toBe(
      'Campaign money in the last races for this seat',
    );
    expect(presentSeatMoney({ races: [] }, t, ctx, 'seat')).toBeNull();
  });
});
