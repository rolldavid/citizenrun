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

import { outsideTotal } from '@/lib/view-models/__fixtures__/track-record';

import {
  periodName,
  presentGiftFigures,
  presentMoneyHistory,
  presentOutsideTotals,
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
  individualItemisedCents: 184_220_000,
  scope: 'federal',
  through: '2026-06-30',
  cycle: 2026,
  electionsInCycle: 2,
});
if (known === null) throw new Error('the figures are known');
const GIFTS = { ...known, thresholdUrl: 'https://www.fec.gov/rule/', lines: giftLines(known) };
const SMALL = { cents: 61_480_000, baseCents: 245_700_000, shareBp: 2502 };

/** A period as the API sends it: what the presenter reads, and more. */
type SentEntry = HistoryEntryShape & {
  coverageUrl: string | null;
  totalsConflict: boolean;
  outsideChecked: boolean;
  outsideNone: null;
  sourceUrl: string | null;
};

function entry(over: Partial<SentEntry> = {}): SentEntry {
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
    outsideChecked: true,
    outsideNone: null,
    sourceUrl: 'https://www.fec.gov/data/candidate/H6ZZ00001/',
    ...over,
  };
}

const history = (...entries: HistoryEntryShape[]) =>
  presentMoneyHistory(entries, t, ctx, null, 'funding.history');
const one = (over: Partial<SentEntry> = {}) => {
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
    expect(props?.smallDonors).toMatchObject({
      figure: '$614,800',
      share: { of: 0.2502, label: '25% of the money from individuals' },
    });
    expect(props?.smallDonors?.line).toContain('$2,457,000');
    expect(props?.gifts?.figures.map((each) => each.said)).toEqual([
      'Itemized gifts: 9,480.',
      'Average gift: $194.32.',
      'Median gift: $100.',
    ]);
    expect(props?.gifts?.lines.join(' ')).toContain('more than $200');
  });

  it('a share too small to round to a figure is said to be under one', () => {
    const few = { cents: 1_000, baseCents: 245_700_000, shareBp: 1 };
    const { props } = presentGiftFigures(
      { smallDonors: { ...few, line: smallDonorLine(few) } },
      t,
      ctx,
      'funding.gifts',
    );
    expect(props?.smallDonors?.share?.label).toBe('Under 0.1% of the money from individuals');
    expect(props?.smallDonors?.line).toContain(', under 0.1% of the $2,457,000');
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

describe('the name of a period', () => {
  const window = { from: '2021-01-01', to: '2024-12-31' };

  it('is the two years of a federal period, whatever days came with it', () => {
    expect(periodName({ level: 'federal', cycle: 2024, ...window }, t, ctx)).toBe('2023-24');
  });

  it("is a state's or a place's own days, of any length", () => {
    for (const level of ['state', 'local'] as const) {
      expect(periodName({ level, cycle: 2024, ...window }, t, ctx)).toBe(
        'Jan 1, 2021 to Dec 31, 2024',
      );
    }
  });

  it('is the election year where the days are not both sent, odd or even', () => {
    for (const from of [undefined, null]) {
      expect(periodName({ level: 'state', cycle: 2023, from, to: '2023-12-31' }, t, ctx)).toBe(
        '2023 election year',
      );
    }
    expect(periodName({ level: 'local', cycle: 2024 }, t, ctx)).toBe('2024 election year');
  });
});

describe('outside spending', () => {
  const totals = (sent: Parameters<typeof presentOutsideTotals>[0]) =>
    presentOutsideTotals(sent, t, ctx, 'funding.outside');

  it('keeps the kinds and sides apart, with the period in the words, and adds nothing', () => {
    const { props } = totals([
      outsideTotal('ie_oppose', 'oppose', 300, NAME),
      outsideTotal('ie_support', 'support', 500, NAME),
      outsideTotal('ec', null, 700, NAME),
    ]);
    expect(props?.kinds.map((kind) => kind.label)).toEqual([
      'Independent spending (2025-26)',
      "Electioneering communications, the FEC's calculated share (2025-26)",
    ]);
    expect(props?.kinds[0]?.sides.map((side) => [side.label, side.value])).toEqual([
      ['For', '$5'],
      ['Against', '$3'],
    ]);
    expect(props?.kinds[0]?.sides[0]?.said).toContain(NAME);
    expect(props?.kinds[1]?.sides.map((side) => side.label)).toEqual(['Side not stated']);
  });

  it('a side with no total has no place, and it is never said that nothing was spent', () => {
    const { props } = totals([outsideTotal('ie_support', 'support', 500, NAME)]);
    expect(props?.kinds[0]?.sides.map(({ id }) => id)).toEqual(['support']);
    const against = totals([outsideTotal('state_ie', 'oppose', 500, NAME, { year: 2024 })]).props;
    expect(against?.kinds[0]?.sides.map(({ id }) => id)).toEqual(['oppose']);
    expect(JSON.stringify([props, against])).not.toMatch(/is listed|not known/u);
    expect(totals([]).props).toBeNull();
    expect(totals(undefined).props).toBeNull();
  });

  it('a side whose total this build cannot word is left out and counted', () => {
    const newer = { template: 'money.newer', values: {} } as never;
    const { props, dropped } = totals([
      outsideTotal('ie_support', 'support', 500, NAME),
      { ...outsideTotal('ie_oppose', 'oppose', 300, NAME), line: newer },
    ]);
    expect(dropped).toBe(1);
    expect(props?.kinds[0]?.sides.map(({ id }) => id)).toEqual(['support']);
  });
});

describe('every campaign on record', () => {
  it('none, or a server that sends none, draws nothing', () => {
    expect(history().props).toBeNull();
    expect(presentMoneyHistory(undefined, t, ctx, null, 'funding.history').props).toBeNull();
  });

  it('a federal period is raised, a state one contributions between its days', () => {
    expect(one()).toMatchObject({
      heading: '2023-24 · Federal',
      amount: '$2,876,109',
      lines: ['Raised, through Dec 31, 2024'],
    });
    expect(
      one({ scope: 'WA', level: 'state', from: '2023-02-03', to: '2024-11-20' }),
    ).toMatchObject({
      heading: 'Feb 3, 2023 to Nov 20, 2024 · Washington',
      lines: ['Contributions reported'],
    });
    expect(one({ scope: 'LA', level: 'state', from: '2021-01-01', to: '2024-12-31' }).heading).toBe(
      'Jan 1, 2021 to Dec 31, 2024 · Louisiana',
    );
    expect(one({ scope: 'VA', level: 'state', cycle: 2023, from: null, to: null }).heading).toBe(
      '2023 election year · Virginia',
    );
  });

  it("names a state's outside spending by its election, whose days are the money's", () => {
    const [kind] = one({
      scope: 'LA',
      level: 'state',
      from: '2021-01-01',
      to: '2024-12-31',
      outside: [{ channel: 'state_ie', position: 'support', cents: 500 }],
    }).outside;
    expect(kind?.label).toBe(
      'Independent spending, from the spenders identified so far (2024 election year)',
    );
  });

  it('a side with no total has no place, whatever was looked at', () => {
    const outside = [{ channel: 'ie_support', position: 'support', cents: 500 }] as const;
    for (const outsideChecked of [true, false]) {
      const [kind] = one({ outside, outsideChecked }).outside;
      expect(kind?.sides.map(({ id }) => id)).toEqual(['support']);
    }
  });

  it('the period shown above is found by its scope and period, and is its head alone', () => {
    const outside = [{ channel: 'ie_oppose', position: 'oppose', cents: 500 }] as const;
    const smallDonors = { cents: 1, shareBp: 5000 };
    const federal = entry({ outside, smallDonors });
    const state = entry({ scope: 'LA', level: 'state', from: null, to: null });
    const { props } = presentMoneyHistory(
      [federal, state],
      t,
      ctx,
      { scope: 'federal', cycle: 2024, cents: 287_610_900 },
      'funding.history',
    );
    expect(props?.entries.map((each) => each.shownAbove)).toEqual(['Shown above', null]);
    expect(props?.entries[0]).toMatchObject({
      heading: '2023-24 · Federal',
      amount: '$2,876,109',
      lines: [],
      figures: [],
      outside: [],
    });
    // Nothing drawn needs a note.
    expect(props?.notes).toEqual([]);
  });

  it('an entry is shortened only where its amount stands above', () => {
    const drawn = (over: Partial<SentEntry>, cents: number | null) => {
      const above = { scope: 'federal', cycle: 2024, cents };
      const { props } = presentMoneyHistory([entry(over)], t, ctx, above, 'funding.history');
      return props?.entries[0];
    };
    // The section shows no amount, or another one.
    for (const cents of [null, 1]) {
      expect(drawn({}, cents)).toMatchObject({
        shownAbove: null,
        lines: ['Raised, through Dec 31, 2024'],
      });
    }
    expect(drawn({}, 287_610_900)).toMatchObject({ shownAbove: 'Shown above', lines: [] });
  });

  it('a period with nothing to say is not drawn, and one with something keeps its place', () => {
    const unknown = { raisedCents: null, raisedNotKnown: line('money.total_not_known', {}) };
    const outside = [{ channel: 'ie_support', position: 'support', cents: 500 }] as const;
    const { props, dropped } = history(
      entry({ ...unknown, cycle: 2026 }),
      entry({ ...unknown, cycle: 2024, outside }),
      entry({ cycle: 2022 }),
    );
    expect(dropped).toBe(0);
    expect(props?.entries.map((each) => each.id)).toEqual(['federal:2024', 'federal:2022']);
    expect(props?.entries[0]).toMatchObject({ amount: null, lines: [] });
    expect(props?.showAll).toContain('2');
    expect(JSON.stringify(props)).not.toMatch(/not known/u);
    // Nothing at all to say: no list and no heading.
    expect(history(entry(unknown)).props).toBeNull();
  });

  it('a period with no report has its reason, and no amount', () => {
    const none = one({
      coverage: 'no_report',
      coverageLine: line('money.no_report_declared', { thresholdCents: 100_000 }),
      coverageUrl: 'https://disclosure.example.org/declared',
      raisedCents: null,
      sourceUrl: null,
    });
    expect(none).toMatchObject({
      amount: null,
      lines: ['The campaign declared it would stay under $1,000.'],
    });
    expect(JSON.stringify(none)).not.toContain('disclosure.example.org');
  });

  it('a total of a person with several campaigns says that some may not be in it', () => {
    const some = 'Some of their campaigns in this period may not be in these amounts.';
    expect(one({ severalCampaigns: true }).lines[1]).toBe(some);
    expect(one({}).lines).not.toContain(some);
    // Without an amount there is nothing it could be missing from.
    const outside = [{ channel: 'ie_support', position: 'support', cents: 500 }] as const;
    const none = one({ severalCampaigns: true, raisedCents: null, outside });
    expect(none.lines).not.toContain(some);
  });

  it('gifts carry what they cover, and a side with no amount is not there', () => {
    const full = one({
      totalsConflict: true,
      smallDonors: { cents: 1, shareBp: 5000 },
      gifts: { giftCount: 9_480, averageCents: 19_432, covered: giftsCoveredLine(20_000) },
      outside: [{ channel: 'ie_oppose', position: 'oppose', cents: 500 }],
    });
    expect(full.lines).toEqual(['Raised, through Dec 31, 2024']);
    expect(full.figures.map((each) => each.value)).toEqual(['$0.01', '9,480', '$194.32']);
    expect(full.figures[0]?.detail).toBe('50% of the money from individuals');
    expect(full.covered).toContain('more than $200');
    expect(full.outside[0]?.sides.map((side) => side.said)).toEqual([
      'Independent spending. Against: $5.',
    ]);
  });

  it('explains only the figures a period has', () => {
    expect(history(entry()).props?.notes).toEqual([]);
    const small = history(entry({ smallDonors: { cents: 1, shareBp: null } })).props?.notes;
    expect(small).toEqual([
      'A small donor is someone who gave $200 or less in total. The share is of the money from individuals.',
    ]);
    const outside = [{ channel: 'ie_support', position: 'support', cents: 500 }] as const;
    expect(history(entry({ outside })).props?.notes).toEqual([
      'Outside spending is spent by others, not received by the campaign.',
    ]);
  });

  it('keeps the order sent', () => {
    const { props } = history(entry({ cycle: 2020 }), entry({ cycle: 2026 }));
    expect(props?.entries.map((each) => each.id)).toEqual(['federal:2020', 'federal:2026']);
  });
});
