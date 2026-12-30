import { formatMoney } from '@citizenrun/shared';
import { SMALL_DONOR_LIMIT_CENTS } from '@citizenrun/shared/funding';
import type { RenderedLine } from '@citizenrun/shared/record';

import type { SplitBarProps } from '@/ui/components/split-bar';

import type { FundingT, PresentCtx } from './present-funding';

/** What the split reads of a period: amounts inside the lines that were sent, and no other. */
export type SplitShape = {
  individualsTotal: RenderedLine | null;
  typeBreakdown: RenderedLine | null;
  smallDonors?: { cents: number } | null | undefined;
  severalCampaigns?: boolean | null | undefined;
};

type Part = SplitBarProps['parts'][number];

function centsOf(line: RenderedLine | null, value: string): number | null {
  const cents = line?.values[value];
  return typeof cents === 'number' && Number.isInteger(cents) && cents >= 0 ? cents : null;
}

/**
 * Where what was raised came from, as the parts of one bar. Every amount is one the reports state. What is
 * left of the total has its words and no amount, because no report states one. There is no bar where the
 * total is not known or two reports disagree on it, where the parts come to more than it, or of a person
 * with several campaigns, whose amounts may not be of the same ones.
 */
export function presentMoneySplit(
  period: SplitShape,
  total: { cents: number | null; conflict: boolean },
  t: FundingT,
  ctx: PresentCtx,
): readonly Part[] {
  const { cents: whole, conflict } = total;
  if (whole === null || whole <= 0 || conflict || period.severalCampaigns === true) {
    return [];
  }
  const named = centsOf(period.individualsTotal, 'itemizedCents');
  const unnamed = centsOf(period.individualsTotal, 'unitemizedCents');
  const small = period.smallDonors?.cents ?? null;
  // The two are the same money told twice, or the small donors' money is told in words of its own.
  const isSmall = small !== null && (unnamed === null || small === unnamed);
  const known: { id: Part['id']; label: string; cents: number | null }[] = [
    {
      id: 'small',
      label: isSmall
        ? t('funding:ui.calm.small', { limit: formatMoney(SMALL_DONOR_LIMIT_CENTS, ctx.locale) })
        : t('funding:ui.calm.unnamed'),
      cents: isSmall ? small : unnamed,
    },
    {
      id: 'larger',
      label: isSmall ? t('funding:ui.calm.larger') : t('funding:ui.calm.named'),
      cents: named,
    },
    {
      id: 'committees',
      label: t('funding:ui.calm.committees'),
      cents: centsOf(period.typeBreakdown, 'committeeCents'),
    },
  ];
  const parts = known.flatMap(({ id, label, cents }): Part[] =>
    cents === null || cents === 0
      ? []
      : [{ id, label, value: formatMoney(cents, ctx.locale), share: cents / whole }],
  );
  const left = 1 - parts.reduce((sum, { share }) => sum + share, 0);
  if (parts.length === 0 || left < 0) {
    return [];
  }
  return left < 0.001
    ? parts
    : [...parts, { id: 'rest', label: t('funding:ui.calm.rest'), value: null, share: left }];
}
