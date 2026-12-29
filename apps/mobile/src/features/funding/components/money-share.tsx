import { moneyShareKey } from '@citizenrun/shared';
import type { JSX } from 'react';

import { ShareButton } from '@/features/share';
import type { ShareTarget } from '@/features/share';

import { FUNDING_TEST_IDS } from './funding-ids';

export type SharedPeriod = { personId: string; scope: string; cycle: number };

/** What a share of a period's money names: its person, its scope and its cycle, as the API reads them. */
export function moneyShareTarget(period: SharedPeriod): ShareTarget {
  return { type: 'money', key: moneyShareKey(period) };
}

/**
 * Whether what was raised can be shared: with the day it runs through, and never while two reports
 * disagree on it, nor of a person with several campaigns, some of which it may not hold.
 */
export function canShareMoney(
  total: { cents: number | null; conflict: boolean },
  through: string | null,
  severalCampaigns = false,
): boolean {
  return total.cents !== null && !total.conflict && through !== null && !severalCampaigns;
}

/** The share icon of a period's money, named with the period. */
export function MoneyShare({ period, name }: { period: SharedPeriod; name: string }): JSX.Element {
  return (
    <ShareButton
      target={moneyShareTarget(period)}
      name={name}
      size="sm"
      testID={FUNDING_TEST_IDS.share}
    />
  );
}
