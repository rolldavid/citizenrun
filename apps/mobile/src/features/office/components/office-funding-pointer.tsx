import type { TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';

import type { MaybeTrackRecord } from '@/lib/view-models/listed-money';

import { useOfficeFundingPointer } from './funding-pointer-loader';

/**
 * The funding line under a person's row on the office page, inside the row's indent, or nothing for
 * a person who has none. Whether a person has one is the answer's alone: the page adds no rule of
 * its own, so every person with a line reads the same words. The line is drawn once its words have
 * loaded.
 */
export function OfficeFundingPointer({
  item,
  slug,
  underFigures,
  t,
}: {
  item:
    | ({
        fundingPointer: { cycle: number | null } | null;
        person: { name: string };
      } & MaybeTrackRecord)
    | undefined;
  slug: string | undefined;
  /** Their figures stand right above the line. */
  underFigures: boolean;
  t: TFunction;
}): JSX.Element | null {
  const parts = useOfficeFundingPointer(
    item !== undefined && slug !== undefined && item.fundingPointer !== null,
  );
  if (item === undefined || slug === undefined || parts === null) {
    return null;
  }
  return <parts.FundingPointerLine item={item} slug={slug} underFigures={underFigures} t={t} />;
}
