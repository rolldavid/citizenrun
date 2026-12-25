import type { TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';

import type { MaybeTrackRecord } from '@/lib/view-models/listed-money';

import { useOfficeRecordPointer } from './record-pointer-loader';

/**
 * The voting-record line under a person's row on the office page, inside the row's indent and above
 * the funding line, or nothing for a person who has none. Whether a person has one is the answer's
 * alone: the page adds no rule of its own, so equal counts read the same words. The line is drawn
 * once its words have loaded.
 */
export function OfficeRecordPointer({
  item,
  slug,
  t,
}: {
  item:
    | ({
        recordPointer: { countedVotes: number; issuesCounted: number | null } | null;
      } & MaybeTrackRecord)
    | undefined;
  slug: string | undefined;
  t: TFunction;
}): JSX.Element | null {
  const parts = useOfficeRecordPointer(
    item !== undefined && slug !== undefined && item.recordPointer !== null,
  );
  if (item === undefined || slug === undefined || parts === null) {
    return null;
  }
  return <parts.RecordPointerLine item={item} slug={slug} t={t} />;
}
