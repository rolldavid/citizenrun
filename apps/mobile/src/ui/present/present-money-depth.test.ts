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
  periodName,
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
  individualItemisedCents: 184_220_000,
  scope: 'federal',
  through: '2026-06-30',
  cycle: 2026,
  electionsInCycle: 2,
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
    outsideChecked: true,
    outsideNone: null,
    sourceUrl: 'https://www.fec.gov/data/candidate/H6ZZ00001/',
    ...over,
  };
}

const history = (...entries: HistoryEntryShape[]) =>
  presentMoneyHistory(entries, t, ctx, null, 'funding.history');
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
    expect(props?.gifts?.rule?.url).toBe('https://www.fec.gov/rule/');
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
  const SOURCE = 'https://www.fec.gov/data/candidate/H6ZZ00001/';
  const totals = (
    sent: Parameters<typeof presentOutsideTotals>[0],
    { checked = true, sourceUrl = SOURCE }: { checked?: boolean; sourceUrl?: string | null } = {},
  ) => presentOutsideTotals(sent, t, ctx, { checked, sourceUrl, testID: 'funding.outside' });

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
    expect(props?.source).toEqual({
      text: 'Source: fec.gov',
      url: SOURCE,
      testID: 'funding.outside-source',
    });
  });

  it('a side with no total says that none is listed where the file was read', () => {
    const { props } = totals([outsideTotal('ie_support', 'support', 500, NAME)]);
    expect(props?.kinds[0]?.sides[1]).toEqual({
      id: 'oppose',
      label: 'Against',
      value: null,
      none: 'No spending against this person is listed',
      said: 'Independent spending. Against: No spending against this person is listed.',
    });
    const against = totals([outsideTotal('ie_oppose', 'oppose', 500, NAME)]).props;
    expect(against?.kinds[0]?.sides[0]).toMatchObject({
      id: 'support',
      none: 'No spending for this person is listed',
    });
    expect(totals([]).props).toBeNull();
    expect(totals(undefined).props).toBeNull();
    expect(
      totals([outsideTotal('ec', null, 1, NAME)], { sourceUrl: null }).props?.source,
    ).toBeNull();
  });

  it('a side with no total is not known where it was not checked, or in a state', () => {
    const unknown = { id: 'oppose', label: 'Against', value: null, said: null };
    const federal = [outsideTotal('ie_support', 'support', 500, NAME)];
    expect(totals(federal, { checked: false }).props?.kinds[0]?.sides[1]).toEqual(unknown);
    const state = [outsideTotal('state_ie', 'support', 500, NAME, { year: 2024 })];
    expect(totals(state).props?.kinds[0]?.sides[1]).toEqual(unknown);
  });

  it('a side whose total this build cannot word is not known, never none', () => {
    const newer = { template: 'money.newer', values: {} } as never;
    const { props, dropped } = totals([
      outsideTotal('ie_support', 'support', 500, NAME),
      { ...outsideTotal('ie_oppose', 'oppose', 300, NAME), line: newer },
    ]);
    expect(dropped).toBe(1);
    expect(props?.kinds[0]?.sides[1]).toEqual({
      id: 'oppose',
      label: 'Against',
      value: null,
      said: null,
    });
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
      lines: ['Raised, in reports through Dec 31, 2024'],
      source: { text: 'Source: fec.gov' },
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

  it('a side with no total is denied only where the server says it was looked at', () => {
    const outside = [{ channel: 'ie_support', position: 'support', cents: 500 }] as const;
    const against = (over: Partial<HistoryEntryShape>) =>
      one({ outside, ...over }).outside[0]?.sides[1];
    expect(against({})?.none).toBe('No spending against this person is listed');
    const unknown = { id: 'oppose', label: 'Against', value: null, said: null };
    // A row under review, or a file nobody read; an older answer does not say.
    expect(against({ outsideChecked: false })).toEqual(unknown);
    const { outsideChecked: _checked, ...older } = entry({ outside });
    expect(history(older).props?.entries[0]?.outside[0]?.sides[1]).toEqual(unknown);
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
      { scope: 'federal', cycle: 2024, cents: 287_610_900, conflict: false },
      'funding.history',
    );
    expect(props?.entries.map((each) => each.shownAbove)).toEqual(['Shown above', null]);
    expect(props?.entries[0]).toMatchObject({
      heading: '2023-24 · Federal',
      amount: '$2,876,109',
      lines: [],
      figures: [],
      outside: [],
      source: null,
    });
    // Nothing drawn needs a note.
    expect(props?.notes).toEqual([]);
  });

  it('an entry is shortened only where its amount stands above', () => {
    const drawn = (over: Partial<HistoryEntryShape>, cents: number | null, conflict = false) => {
      const above = { scope: 'federal', cycle: 2024, cents, conflict };
      const { props } = presentMoneyHistory([entry(over)], t, ctx, above, 'funding.history');
      return props?.entries[0];
    };
    // The section shows no amount, or another one.
    for (const cents of [null, 1]) {
      expect(drawn({}, cents)).toMatchObject({
        shownAbove: null,
        lines: ['Raised, in reports through Dec 31, 2024'],
        source: { text: 'Source: fec.gov' },
      });
    }
    const unknown = { raisedCents: null, raisedNotKnown: line('money.total_not_known', {}) };
    expect(drawn(unknown, null)).toMatchObject({
      shownAbove: null,
      lines: ['The total raised is not known yet.'],
    });
    // That the reports disagree is said above, or else here.
    const conflict = "The reports' own summary pages state another total.";
    expect(drawn({ totalsConflict: true }, 287_610_900, true)).toMatchObject({
      shownAbove: 'Shown above',
      lines: [],
    });
    expect(drawn({ totalsConflict: true }, 287_610_900, false)).toMatchObject({
      shownAbove: 'Shown above',
      lines: [conflict],
    });
  });

  it('an amount that is not known keeps its place and says why', () => {
    const none = one({ raisedCents: null, raisedNotKnown: line('money.total_not_known', {}) });
    expect(none).toMatchObject({ amount: null });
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
      amount: null,
      source: { url: 'https://disclosure.example.org/declared' },
    });
    expect(none.lines).toHaveLength(1);
  });

  it('a total of a person with several campaigns says that some may not be in it', () => {
    const some = 'Some of their campaigns in this period may not be in these amounts.';
    expect(one({ severalCampaigns: true }).lines[1]).toBe(some);
    expect(one({}).lines).not.toContain(some);
    // Without an amount there is nothing it could be missing from.
    expect(one({ severalCampaigns: true, raisedCents: null }).lines).not.toContain(some);
  });

  it('a total its own reports dispute says so, and gifts carry what they cover', () => {
    const full = one({
      totalsConflict: true,
      smallDonors: { cents: 1, shareBp: 5000 },
      gifts: { giftCount: 9_480, averageCents: 19_432, covered: giftsCoveredLine(20_000) },
      outside: [{ channel: 'ie_oppose', position: 'oppose', cents: 500 }],
    });
    expect(full.lines).toHaveLength(2);
    expect(full.figures.map((each) => each.value)).toEqual(['$0.01', '9,480', '$194.32']);
    expect(full.figures[0]?.detail).toBe('50% of the money from individuals');
    expect(full.covered).toContain('more than $200');
    expect(full.outside[0]?.sides.map((side) => side.said)).toEqual([
      'Independent spending. For: No spending for this person is listed.',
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

describe('outside spending in a race', () => {
  type Race = Parameters<typeof presentRaceOutside>[0];
  const drawn = (race: Race, listedAbove: number | null = null) =>
    presentRaceOutside(race, t, ctx, { listedAbove, testID: 'office.race-outside' });
  const race = (over: Partial<Race> = {}) => drawn({ ...RACE_KNOWN, ...over });
  const spending = (n: number) =>
    racePerson(n, `Spent ${String(n)}`, (name) => [outsideTotal('ie_support', 'support', n, name)]);
  const quiet = (n: number) => racePerson(n, `Quiet ${String(n)}`, () => [], noneReported);
  const unread = (n: number) => racePerson(n, `Unread ${String(n)}`, () => []);
  const span = (from: number, count: number) =>
    Array.from({ length: count }, (_each, index) => from + index);

  it('off, or with nobody in it, draws nothing', () => {
    expect(race({ status: 'off' })).toBeNull();
    expect(race({ candidates: [] })).toBeNull();
  });

  it('gives the two totals as sent, their page, and every person in the order sent', () => {
    const props = race();
    expect(props?.totals?.figures.map((each) => [each.label, each.value])).toEqual([
      ['For', '$1,243,500'],
      ['Against', '$1,291,250'],
    ]);
    expect(props?.totals?.source).toMatchObject({
      text: 'Source: fec.gov',
      url: RACE_KNOWN.sourceUrl,
    });
    // An older answer sends no page.
    expect(race({ sourceUrl: undefined })?.totals?.source).toBeNull();
    expect(props?.people.map((each) => each.name)).toEqual([
      'Carol Wynn',
      'Luis Marrero',
      'Dana Okafor',
    ]);
    expect(props?.people.every((each) => each.first)).toBe(true);
    expect(props).toMatchObject({ under: [], hasMore: false });
    expect(props?.totals?.lines).toEqual([
      'Counted for all 3 candidates in this race, 2026 election year.',
    ]);
    expect(props?.people[2]?.line).toContain('Dana Okafor');
  });

  it('a side of a person with no total is none listed only where their file was read', () => {
    const [, luis] = RACE_KNOWN.candidates;
    if (luis === undefined) throw new Error('the race has people');
    const side = (over: Partial<typeof luis>, counted: Race['counted'] = null) =>
      race({ candidates: [{ ...luis, ...over }], counted })?.people[0]?.kinds[0]?.sides[0];
    expect(side({})?.none).toBe('No spending for this person is listed');
    expect(side({ through: null })).toMatchObject({ value: null, said: null });
    const review = line('money.race_outside_counted_review', {
      year: 2026,
      counted: 2,
      listed: 3,
    });
    expect(side({}, review)).toMatchObject({ value: null, said: null });
  });

  it('a side of the race with no total is none listed only for a race that is known', () => {
    const against = (over: Partial<Race>) => race(over)?.totals?.figures[1];
    expect(against({ oppose: null })?.none).toBe(
      'No spending against the people counted is listed',
    );
    expect(against({ oppose: null, status: 'not_known' })).toMatchObject({
      value: null,
      said: null,
    });
    // Both sides empty: the period is the people's own.
    const none = race({ support: null, oppose: null })?.totals;
    expect(none?.label).toBe('Independent spending in the race (2025-26)');
    expect(none?.lines).toEqual(['Counted for all 3 candidates in this race.']);
  });

  it("a state's total has the words of its own sentence, and denies no side", () => {
    const values = { amountCents: 500, year: 2024, from: '2021-01-01', to: '2024-12-31' };
    const totals = race({
      support: { cents: 500, line: line('money.race_outside_state_support', values) },
      oppose: null,
    })?.totals;
    expect(totals?.label).toBe(
      'Independent spending in the race, from the spenders identified so far (Jan 1, 2021 to Dec 31, 2024)',
    );
    expect(totals?.figures[1]).toMatchObject({ value: null, said: null });
  });

  it('a race nothing is known of is one line', () => {
    const unknown = drawn(RACE_NOT_KNOWN);
    expect(unknown?.notKnown).toBe('Outside spending in this race is not known yet.');
    expect(unknown?.coverageLink).toMatchObject({ url: '/how-we-count#places', inApp: true });
    expect(drawn(RACE_KNOWN)?.coverageLink).toBeNull();
  });

  it('says why its number is not the one of the list above, only where they differ', () => {
    const said = (listed: number | null) =>
      drawn(RACE_KNOWN, listed)?.totals?.lines.filter((each) => each.startsWith('This covers'));
    expect(said(null)).toEqual([]);
    expect(said(3)).toEqual([]);
    expect(said(4)).toEqual([
      'This covers 3 people. The list above counts a person once for each election they are in, so its number can differ.',
    ]);
  });

  it('a long race has a card for each person with spending and names those not known', () => {
    const props = drawn(RACE_MANY);
    const first = props?.people.filter((each) => each.first) ?? [];
    expect(first.map((each) => each.name)).toEqual([
      'Fixture Candidate 7',
      'Fixture Candidate 14',
      'Fixture Candidate 21',
    ]);
    expect(props?.people).toHaveLength(24);
    expect(props?.under).toEqual([
      'Not known yet: Fixture Candidate 5, Fixture Candidate 10, Fixture Candidate 15, and Fixture Candidate 20.',
      'No independent spending appears for the other 17 so far.',
    ]);
    expect(props).toMatchObject({ hasMore: true, showAll: 'Show all 24 people' });
  });

  it('says that a person left out may have spending when one with spending is left out', () => {
    const props = race({ candidates: [...span(1, 9).map(spending), quiet(10)] });
    expect(props?.people.filter((each) => each.first)).toHaveLength(8);
    expect(props?.under).toEqual([
      '8 of 10 people are listed here. A person left out may still have outside spending.',
    ]);
  });

  it('or when one not known is neither listed nor named', () => {
    const props = race({ candidates: [spending(1), ...span(2, 9).map(unread)] });
    expect(props?.under[0]).toContain('Unread 9');
    expect(props?.under[0]).not.toContain('Unread 10');
    expect(props?.under[1]).toBe(
      '9 of 10 people are listed here. A person left out may still have outside spending.',
    );
  });

  it('counts everyone in the race, also the people the answer does not hold', () => {
    const props = race({
      candidates: [spending(1), ...span(2, 199).map(quiet)],
      counted: line('money.race_outside_counted', { year: 2026, counted: 200, listed: 260 }),
    });
    expect(props?.under).toEqual([
      '1 of 260 people is listed here. A person left out may still have outside spending.',
    ]);
    expect(props?.showAll).toBe('Show all 200 people');
  });

  it('a long race with no spending says it once, over the list', () => {
    const props = race({ candidates: span(1, 9).map(quiet), support: null, oppose: null });
    expect(props).toMatchObject({ under: [], hasMore: true });
    expect(props?.totals?.figures.map((each) => each.none)).toEqual([
      'No spending for the people counted is listed',
      'No spending against the people counted is listed',
    ]);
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
      { listedAbove: null, testID: 'office.race-outside' },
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
