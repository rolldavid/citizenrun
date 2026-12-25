import { createI18n } from '@citizenrun/shared';
import {
  giftFigures,
  giftLines,
  giftsCoveredLine,
  smallDonorLine,
} from '@citizenrun/shared/funding';
import { line } from '@citizenrun/shared/record';
import { FakeClock } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';

import {
  noneReported,
  outsideTotal,
  RACE_KNOWN,
  RACE_MANY,
  RACE_NOT_KNOWN,
  racePerson,
} from '@/lib/view-models/__fixtures__/track-record';

import {
  presentGiftFigures,
  presentMoneyHistory,
  presentOutsideTotals,
  presentRaceOutside,
  presentSourceLine,
} from './present-money-depth';
import type { HistoryEntryShape } from './present-money-depth';

const { t } = createI18n();
const ctx = { locale: 'en', now: new FakeClock('2026-11-15T17:00:00.000Z').now() };
const NAME = 'Dana Fixture';

const known = giftFigures({
  giftDonorCount: 6_120,
  giftCount: 9_480,
  giftCents: 184_220_000,
  giftMedianCents: 10_000,
  giftThrough: '2026-06-30',
  itemisationThresholdCents: 20_000,
});
if (known === null) throw new Error('the figures are known');
const GIFTS = { ...known, thresholdUrl: 'https://www.fec.gov/rule/', lines: giftLines(known) };
const SMALL = { cents: 61_480_000, baseCents: 245_700_000, shareBp: 2502 };

function entry(over: Partial<HistoryEntryShape> = {}): HistoryEntryShape {
  return {
    scope: 'federal',
    level: 'federal',
    scopeName: null,
    cycle: 2024,
    from: '2023-01-01',
    to: '2024-12-31',
    through: '2024-12-31',
    office: null,
    coverage: 'covered',
    coverageLine: null,
    coverageUrl: null,
    raisedCents: 287_610_900,
    raisedNotKnown: null,
    totalsConflict: false,
    smallDonors: null,
    gifts: null,
    outside: [],
    outsideNone: null,
    sourceUrl: 'https://www.fec.gov/data/candidate/H6ZZ00001/',
    ...over,
  };
}

const history = (...entries: HistoryEntryShape[]) =>
  presentMoneyHistory(entries, t, ctx, 'funding.history');
const one = (over: Partial<HistoryEntryShape> = {}) => {
  const { props } = history(entry(over));
  const first = props?.entries[0];
  if (first === undefined) throw new Error('the entry is drawn');
  return first;
};

describe('small donors and gifts', () => {
  it('an answer without them draws nothing', () => {
    expect(presentGiftFigures({}, t, ctx, 'x.y')).toEqual({ props: null, dropped: 0 });
    expect(presentGiftFigures({ gifts: null, smallDonors: null }, t, ctx, 'x.y').props).toBeNull();
  });

  it('gives the share with what it is of, and the count, average and median with what they cover', () => {
    const { props } = presentGiftFigures(
      { gifts: GIFTS, smallDonors: { ...SMALL, line: smallDonorLine(SMALL) } },
      t,
      ctx,
      'funding.gifts',
    );
    expect(props?.smallDonors).toMatchObject({ figure: '25.0%', share: 0.2502 });
    expect(props?.smallDonors?.line).toContain('$2,457,000');
    expect(props?.gifts?.figures.map((each) => each.said)).toEqual([
      'Itemized gifts: 9,480.',
      'Average gift: $194.32.',
      'Median gift: $100.',
    ]);
    expect(props?.gifts?.lines.join(' ')).toContain('more than $200');
    expect(props?.gifts?.rule?.url).toBe('https://www.fec.gov/rule/');
  });

  it('a share that is not known is an amount and no bar', () => {
    const amount = { cents: 61_480_000, baseCents: null, shareBp: null };
    const { props } = presentGiftFigures(
      { smallDonors: { ...amount, line: smallDonorLine(amount) } },
      t,
      ctx,
      'funding.gifts',
    );
    expect(props?.smallDonors).toMatchObject({ figure: '$614,800', share: null });
  });

  it('a figure whose words this build lacks is left out and counted', () => {
    const newer = { template: 'money.newer', values: {} } as never;
    const result = presentGiftFigures(
      { gifts: { ...GIFTS, lines: { ...GIFTS.lines, covered: newer } } },
      t,
      ctx,
      'funding.gifts',
    );
    expect(result).toEqual({ props: null, dropped: 1 });
  });
});

describe('outside spending', () => {
  it('keeps the kinds and sides apart, with the period in the words, and adds nothing', () => {
    const { props } = presentOutsideTotals(
      [
        outsideTotal('ie_oppose', 'oppose', 300, NAME),
        outsideTotal('ie_support', 'support', 500, NAME),
        outsideTotal('ec', null, 700, NAME),
      ],
      t,
      ctx,
      'funding.outside',
    );
    expect(props?.kinds.map((kind) => kind.label)).toEqual([
      'Independent spending (2025-26)',
      "Electioneering communications, the FEC's calculated share (2025-26)",
    ]);
    expect(props?.kinds[0]?.sides.map((side) => [side.label, side.figure])).toEqual([
      ['For', '$5'],
      ['Against', '$3'],
    ]);
    expect(props?.kinds[0]?.sides[0]?.said).toContain(NAME);
    expect(props?.kinds[1]?.sides.map((side) => side.label)).toEqual(['Side not stated']);
  });

  it('a side that was not sent is not a none', () => {
    const { props } = presentOutsideTotals(
      [outsideTotal('ie_support', 'support', 500, NAME)],
      t,
      ctx,
      'funding.outside',
    );
    expect(props?.kinds[0]?.sides).toHaveLength(1);
    expect(presentOutsideTotals([], t, ctx, 'funding.outside').props).toBeNull();
    expect(presentOutsideTotals(undefined, t, ctx, 'funding.outside').props).toBeNull();
  });
});

describe('every campaign on record', () => {
  it('none, or a server that sends none, draws nothing', () => {
    expect(history().props).toBeNull();
    expect(presentMoneyHistory(undefined, t, ctx, 'funding.history').props).toBeNull();
  });

  it('a federal period is raised, a state one contributions between its days', () => {
    expect(one()).toMatchObject({
      heading: '2023-24 · Federal',
      amount: '$2,876,109',
      lines: ['Raised, in reports through Dec 31, 2024'],
      source: { text: 'Source: fec.gov' },
    });
    expect(
      one({ scope: 'WA', level: 'state', from: '2023-02-03', to: '2024-11-20' }),
    ).toMatchObject({
      heading: '2023-24 · Washington',
      lines: ['Contributions reported, Feb 3, 2023 to Nov 20, 2024'],
    });
  });

  it('an amount that is not known keeps its place and says why', () => {
    const none = one({ raisedCents: null, raisedNotKnown: line('money.total_not_known', {}) });
    expect(none).toMatchObject({ hasAmount: true, amount: null });
    expect(none.lines).toHaveLength(1);
  });

  it('a period with no report has its reason and its page, and no amount', () => {
    const none = one({
      coverage: 'no_report',
      coverageLine: line('money.no_report_declared', { thresholdCents: 100_000 }),
      coverageUrl: 'https://disclosure.example.org/declared',
      raisedCents: null,
      sourceUrl: null,
    });
    expect(none).toMatchObject({
      hasAmount: false,
      amount: null,
      source: { url: 'https://disclosure.example.org/declared' },
    });
    expect(none.lines).toHaveLength(1);
  });

  it('a total its own reports dispute says so, and gifts carry what they cover', () => {
    const full = one({
      totalsConflict: true,
      smallDonors: { cents: 1, shareBp: 5000 },
      gifts: { giftCount: 9_480, averageCents: 19_432, covered: giftsCoveredLine(20_000) },
      outside: [{ channel: 'ie_oppose', position: 'oppose', cents: 500 }],
    });
    expect(full.lines).toHaveLength(2);
    expect(full.figures.map((each) => each.value)).toEqual(['50.0%', '9,480', '$194.32']);
    expect(full.covered).toContain('more than $200');
    expect(full.outside[0]?.sides[0]?.said).toBe('Independent spending. Against: $5.');
  });

  it('explains only the figures a period has', () => {
    expect(history(entry()).props?.notes).toEqual([]);
    const small = history(entry({ smallDonors: { cents: 1, shareBp: null } })).props?.notes;
    expect(small).toEqual([
      'Small donors gave $200 or less in total. Their share is of the money from individuals.',
    ]);
  });

  it('keeps the order sent', () => {
    const { props } = history(entry({ cycle: 2020 }), entry({ cycle: 2026 }));
    expect(props?.entries.map((each) => each.id)).toEqual(['federal:2020', 'federal:2026']);
  });
});

describe('outside spending in a race', () => {
  const race = (over: Partial<typeof RACE_KNOWN> = {}) =>
    presentRaceOutside({ ...RACE_KNOWN, ...over }, t, ctx, 'office.race-outside');

  it('off, or with nobody in it, draws nothing', () => {
    expect(race({ status: 'off' })).toBeNull();
    expect(race({ candidates: [] })).toBeNull();
  });

  it('gives the two totals as sent and every person in the order sent', () => {
    const props = race();
    expect(props?.totals?.figures.map((each) => [each.label, each.value])).toEqual([
      ['For', '$1,243,500'],
      ['Against', '$1,291,250'],
    ]);
    expect(props?.people.map((each) => each.name)).toEqual([
      'Carol Wynn',
      'Luis Marrero',
      'Dana Okafor',
    ]);
    expect(props?.people.every((each) => each.first)).toBe(true);
    expect(props?.short).toBeNull();
    expect(props?.totals?.lines).toEqual([
      'Counted for all 3 candidates in this race, 2026 election year.',
    ]);
    expect(props?.people[2]?.line).toContain('Dana Okafor');
  });

  it('a race nothing is known of is one line', () => {
    const props = presentRaceOutside(RACE_NOT_KNOWN, t, ctx, 'office.race-outside');
    expect(props?.notKnown).toBe('Outside spending in this race is not known yet.');
  });

  it('a long race opens with those with spending and those not known, in the order sent', () => {
    const props = presentRaceOutside(RACE_MANY, t, ctx, 'office.race-outside');
    const first = props?.people.filter((each) => each.first) ?? [];
    expect(first).toHaveLength(8);
    for (const each of props?.people ?? []) {
      if (each.kinds.length > 0 || each.unknown) expect(each.first).toBe(true);
    }
    const order = props?.people.map((each) => each.id) ?? [];
    expect(first.map((each) => order.indexOf(each.id))).toEqual(
      first.map((each) => order.indexOf(each.id)).sort((a, b) => a - b),
    );
    expect(props?.short).toBe(
      '8 of 24 people are listed here. A person left out may still have outside spending.',
    );
    expect(props?.showAll).toBe('Show all 24 people');
  });

  it('a person is named and linked by the answer, and one with no name is still counted', () => {
    const [carol] = RACE_KNOWN.candidates;
    if (carol === undefined) throw new Error('the race has people');
    const nameless = { ...racePerson(9, 'x', () => []), name: undefined, slug: undefined };
    const props = presentRaceOutside(
      {
        ...RACE_KNOWN,
        candidates: [
          { ...carol, name: 'Carol A. Wynn', slug: 'carol-wynn' },
          { ...racePerson(8, 'Lee Fixture', () => [], noneReported), slug: null },
          { personId: nameless.personId, totals: [], none: nameless.none },
        ],
      },
      t,
      ctx,
      'office.race-outside',
    );
    expect(props?.people.map((each) => [each.name, each.href])).toEqual([
      ['Carol A. Wynn', '/c/carol-wynn'],
      ['Lee Fixture', null],
    ]);
    expect(props?.unnamed).toBe('1 more person in this race is not known yet.');
  });
});

describe('the official page', () => {
  it('is named by its site, and an address the app does not open is left out', () => {
    expect(presentSourceLine('https://www.fec.gov/x', t, 'a.b')?.text).toBe('Source: fec.gov');
    expect(presentSourceLine('javascript:alert(1)', t, 'a.b')).toBeNull();
    expect(presentSourceLine(undefined, t, 'a.b')).toBeNull();
  });
});
