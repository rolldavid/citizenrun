import type { MoneyMethod, MoneyPlace } from '@citizenrun/shared';
import { createI18n } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import {
  cycleEnded,
  newestEndedCycle,
  presentDonorGroups,
  presentPeriod,
  presentPlaces,
  presentSplits,
} from './present-method-money';
import type { MethodMoneyT } from './present-method-money';

const i18n = createI18n();
// The typed t accepts catalog keys only; the presenters name the namespaces they read.
const t = i18n.t as unknown as MethodMoneyT;
const NOW = new Date('2026-12-26T12:00:00.000Z');
const ctx = { locale: 'en', now: NOW };

function place(over: Partial<MoneyPlace> & Pick<MoneyPlace, 'scope' | 'level'>): MoneyPlace {
  return {
    name: null,
    system: null,
    status: 'loaded',
    cycles: [2024],
    through: null,
    checkedAt: null,
    linked: true,
    siteUrl: `https://${over.scope.toLowerCase()}.example.org/money`,
    ...over,
  };
}

const FEDERAL = place({
  scope: 'federal',
  level: 'federal',
  cycles: [2026, 2024],
  through: '2026-11-30',
  checkedAt: '2026-12-20T09:00:00.000Z',
});
const WA = place({ scope: 'WA', level: 'state', name: 'Fixture WA', cycles: [2024, 2022, 2020] });
const DC = place({ scope: 'DC', level: 'state', name: 'Fixture DC', linked: false });
const CITY = place({ scope: 'CA-SF', level: 'local', system: 'Fixture City Commission' });
const missing = (scope: string, status: 'not_known' | 'not_shown'): MoneyPlace =>
  place({ scope, level: 'state', status, cycles: [], linked: null });

describe('the period a table opens on', () => {
  it('a two-year period has ended when its last day has passed', () => {
    expect(cycleEnded(2026, new Date('2026-12-31T23:59:59.000Z'))).toBe(false);
    expect(cycleEnded(2026, new Date('2027-01-01T00:00:00.000Z'))).toBe(true);
  });

  it('is the newest that has ended, and never the one that has only begun', () => {
    expect(newestEndedCycle([2022, 2026, 2024], NOW)).toBe(2024);
    // On January 1 the 2027-28 period begins, almost empty: the page opens 2025-26.
    const january = new Date('2027-01-01T00:00:00.000Z');
    expect(newestEndedCycle([2028, 2026, 2024], january)).toBe(2026);
  });

  it('with none ended it is the newest, and its name says it is not over', () => {
    expect(newestEndedCycle([2026], NOW)).toBe(2026);
    expect(newestEndedCycle([], NOW)).toBeNull();
    expect(presentPeriod(2026, t, ctx)).toBe('2025-26 so far');
    expect(presentPeriod(2024, t, ctx)).toBe('2023-24');
  });
});

describe('the places', () => {
  it('says in words how many places are loaded, not known and not shown', () => {
    const shown = presentPlaces(
      [FEDERAL, WA, DC, missing('OH', 'not_known'), missing('NC', 'not_shown'), CITY],
      t,
      ctx,
    );
    expect(shown.lead).toEqual([
      'Campaign money is loaded for the federal level, 1 state, the District of Columbia, and 1 city or county.',
      'It is not known yet for 1 state.',
      'It is not shown for North Carolina.',
    ]);
  });

  it('nothing loaded, and nothing missing, are each said as they are', () => {
    expect(presentPlaces([missing('DC', 'not_known')], t, ctx).lead).toEqual([
      'No campaign money is loaded yet.',
      'It is not known yet for the District of Columbia.',
    ]);
    expect(presentPlaces([FEDERAL], t, ctx).lead).toEqual([
      'Campaign money is loaded for the federal level.',
    ]);
  });

  it('a loaded place has its periods, the last day covered, its site and whether anyone is linked', () => {
    const { loaded } = presentPlaces([FEDERAL, WA, DC, CITY], t, ctx);
    expect(loaded).toEqual([
      {
        name: 'Federal',
        url: 'https://federal.example.org/money',
        words:
          '2 two-year periods, 2023-24 to 2025-26. Reports through Nov 30, 2026. Last checked Dec 20, 2026. Official site: federal.example.org.',
      },
      {
        name: 'Fixture WA',
        url: 'https://wa.example.org/money',
        words:
          '3 campaign periods, ending 2020 to 2024. The last day the reports cover is not known yet. Official site: wa.example.org.',
      },
      {
        name: 'Fixture DC',
        url: 'https://dc.example.org/money',
        words:
          '1 campaign period, ending 2024. The last day the reports cover is not known yet. No one is linked to it yet. Official site: dc.example.org.',
      },
      {
        name: 'Fixture City Commission',
        url: 'https://ca-sf.example.org/money',
        words:
          '1 campaign period, ending 2024. The last day the reports cover is not known yet. Official site: ca-sf.example.org.',
      },
    ]);
  });

  it('says no one is linked only where that is known', () => {
    const words = (linked: boolean | null): string =>
      presentPlaces([{ ...WA, linked }], t, ctx).loaded[0]?.words ?? '';
    expect(words(false)).toContain('No one is linked to it yet.');
    expect(words(true)).not.toContain('linked');
    expect(words(null)).not.toContain('linked');
  });

  it('a state without money data says so and where to look; a refused link is left out', () => {
    const shown = presentPlaces(
      [
        missing('OH', 'not_known'),
        missing('NC', 'not_shown'),
        { ...missing('ME', 'not_known'), siteUrl: 'http://maine.example.org' },
      ],
      t,
      ctx,
    );
    expect(shown.loaded).toEqual([]);
    expect(shown.missing).toEqual([
      {
        name: 'Ohio',
        url: 'https://oh.example.org/money',
        words: 'Not known yet. Official site: oh.example.org.',
      },
      {
        name: 'North Carolina',
        url: 'https://nc.example.org/money',
        words: 'Not shown here. Official site: nc.example.org.',
      },
      { name: 'Maine', url: null, words: 'Not known yet.' },
    ]);
  });
});

type Categories = NonNullable<MoneyMethod['donorCategories']>;
type Split = Categories['split'][number];

const split = (over: Partial<Split>): Split => ({
  scope: 'federal',
  cycle: 2024,
  givers: 'individuals',
  ruleBp: 0,
  modelBp: 0,
  reviewBp: 0,
  filedCodeBp: 0,
  notClassifiedBp: 0,
  ...over,
});

describe('the donor groups', () => {
  it('each group has its kind and its official basis', () => {
    const groups = presentDonorGroups(
      [
        {
          code: 'naics-11',
          kind: 'industry',
          name: 'Fixture farming',
          basisCode: '11',
          basisUrl: 'https://www.census.gov/naics/',
        },
        {
          code: 'ig-labor',
          kind: 'interest_group',
          name: 'Fixture unions',
          basisCode: 'L',
          basisUrl: 'not a link',
        },
        {
          code: 'st-retired',
          kind: 'status',
          name: 'Retired',
          basisCode: 'occupation',
          basisUrl: 'https://www.fec.gov/x',
        },
      ],
      t,
    );
    expect(groups).toEqual([
      {
        name: 'Fixture farming',
        url: 'https://www.census.gov/naics/',
        words: 'Industry. Basis: code 11, census.gov.',
      },
      { name: 'Fixture unions', url: null, words: 'Interest group. Basis: code L.' },
      {
        name: 'Retired',
        url: 'https://www.fec.gov/x',
        words: 'Work status. Basis: code occupation, fec.gov.',
      },
    ]);
  });

  it('how much was sorted is of the newest period that has ended, by how it was sorted', () => {
    const shown = presentSplits(
      [
        split({ cycle: 2026, ruleBp: 100, notClassifiedBp: 9_900 }),
        split({ ruleBp: 6_000, modelBp: 1_000, notClassifiedBp: 3_000 }),
        split({ givers: 'committees', filedCodeBp: 7_550, reviewBp: 450, notClassifiedBp: 2_000 }),
      ],
      [],
      t,
      ctx,
    );
    expect(shown).toEqual([
      {
        scope: 'federal',
        title: 'How much was sorted, 2023-24',
        tables: [
          {
            givers: 'individuals',
            caption: 'Money from individuals',
            rows: [
              { label: 'By the published rule', share: '60%' },
              { label: 'By an AI model', share: '10%' },
              { label: 'Not classified', share: '30%' },
            ],
          },
          {
            givers: 'committees',
            caption: 'Money from committees',
            rows: [
              { label: 'By codes filed with the FEC', share: '75.5%' },
              { label: 'By a reviewed decision', share: '4.5%' },
              { label: 'Not classified', share: '20%' },
            ],
          },
        ],
      },
    ]);
  });

  it('a share sorted in an unusual way is never left out, so the shares add up', () => {
    const [shown] = presentSplits(
      [split({ ruleBp: 5_000, reviewBp: 2_000, notClassifiedBp: 3_000 })],
      [],
      t,
      ctx,
    );
    expect(shown?.tables[0]?.rows.map((row) => row.share)).toEqual(['50%', '0%', '20%', '30%']);
  });

  it('a place that has no committee codes of the FEC has no row for them', () => {
    const labels = (over: Partial<Split>): string[] | undefined =>
      presentSplits(
        [split({ givers: 'committees', reviewBp: 4_000, notClassifiedBp: 6_000, ...over })],
        [WA],
        t,
        ctx,
      )[0]?.tables[0]?.rows.map((row) => row.label);
    expect(labels({ scope: 'WA' })).toEqual(['By a reviewed decision', 'Not classified']);
    // A share that was sent is never left out, and the federal level always has the row.
    expect(labels({ scope: 'WA', reviewBp: 3_000, filedCodeBp: 1_000 })).toContain(
      'By codes filed with the FEC',
    );
    expect(labels({})).toContain('By codes filed with the FEC');
  });

  it('another place is named, after the federal level', () => {
    const shown = presentSplits(
      [split({ scope: 'WA', cycle: 2022 }), split({ cycle: 2024 })],
      [WA],
      t,
      ctx,
    );
    expect(shown.map((each) => each.title)).toEqual([
      'How much was sorted, 2023-24',
      'How much was sorted in Fixture WA, period ending 2022',
    ]);
  });
});
