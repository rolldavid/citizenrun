import { createI18n, loadRecordCatalogs } from '@citizenrun/shared';
import { line } from '@citizenrun/shared/record';
import { beforeAll, describe, expect, it } from 'vitest';

import type { FundingT } from './present-funding';
import { outsideShares } from './present-money-depth';
import { presentMoneySplit } from './present-money-split';
import type { SplitShape } from './present-money-split';

const t = createI18n().getFixedT(null, ['common', 'funding']) as unknown as FundingT;
const ctx = { locale: 'en-US', now: new Date('2026-11-15T17:00:00.000Z') };
const PERIOD: SplitShape = {
  individualsTotal: line('money.individuals_total', {
    itemizedCents: 40_000,
    unitemizedCents: 10_000,
    cycle: 2026,
  }),
  typeBreakdown: line('money.type_breakdown', { committeeCents: 30_000, cycle: 2026 }),
  smallDonors: { cents: 10_000 },
};
const TOTAL = { cents: 100_000, conflict: false };

beforeAll(loadRecordCatalogs);

describe('where the money came from', () => {
  it('has the amounts the reports state, and the rest with no amount', () => {
    expect(presentMoneySplit(PERIOD, TOTAL, t, ctx)).toEqual([
      { id: 'small', label: 'Small donors, $200 or less', value: '$100', share: 0.1 },
      { id: 'larger', label: 'Larger gifts from people', value: '$400', share: 0.4 },
      { id: 'committees', label: 'Committees', value: '$300', share: 0.3 },
      {
        id: 'rest',
        label: 'Everything else raised',
        value: null,
        share: expect.closeTo(0.2) as number,
      },
    ]);
  });

  it('does not call gifts small where the small donors are another sum', () => {
    const parts = presentMoneySplit({ ...PERIOD, smallDonors: { cents: 12_500 } }, TOTAL, t, ctx);
    expect(parts.slice(0, 2).map(({ label }) => label)).toEqual([
      'Gifts given without a name',
      'Gifts given with a name',
    ]);
  });

  it('draws nothing where the bar would not be true', () => {
    const none = [
      presentMoneySplit(PERIOD, { cents: null, conflict: false }, t, ctx),
      presentMoneySplit(PERIOD, { ...TOTAL, conflict: true }, t, ctx),
      presentMoneySplit(PERIOD, { cents: 60_000, conflict: false }, t, ctx),
      presentMoneySplit({ ...PERIOD, severalCampaigns: true }, TOTAL, t, ctx),
      presentMoneySplit({ individualsTotal: null, typeBreakdown: null }, TOTAL, t, ctx),
    ];
    expect(none).toEqual([[], [], [], [], []]);
  });
});

it('compares the two sides of one kind of outside spending, and never two kinds', () => {
  const share = outsideShares([
    { channel: 'ie_support', position: 'support', cents: 200 },
    { channel: 'ie_oppose', position: 'oppose', cents: 50 },
    { channel: 'comm_cost_support', position: 'support', cents: 900 },
  ] as Parameters<typeof outsideShares>[0]);
  expect(share('independent', 'support')).toBe(1);
  expect(share('independent', 'oppose')).toBe(0.25);
  expect(share('members', 'support')).toBeNull();
});
