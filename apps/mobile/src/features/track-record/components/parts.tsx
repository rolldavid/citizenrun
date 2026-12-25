import type { RaceOutsideMoney } from '@citizenrun/shared';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import type { TrackRecordHalves } from '@/lib/view-models/listed-money';
import { RaceOutside } from '@/ui/components/race-outside';
import { TrackRecord } from '@/ui/components/track-record';
import type { TrackRecordProps } from '@/ui/components/track-record';
import type { FundingT, PresentCtx } from '@/ui/present/present-funding';
import { presentRaceOutside } from '@/ui/present/present-money-depth';
import { presentTrackRecord } from '@/ui/present/present-track-record';
import type { TrackRecordT } from '@/ui/present/present-track-record';

const NAMESPACES = ['funding', 'record', 'common'] as const;

/** A person's track record, worded from the record and funding catalogs. */
export function TrackRecordView({
  halves,
  name,
  ctx,
  form,
  testID,
}: {
  halves: TrackRecordHalves;
  name: string;
  ctx: PresentCtx;
  form: TrackRecordProps['form'];
  testID: string;
}): JSX.Element | null {
  const { t } = useTranslation(NAMESPACES);
  // The presenter names the catalogs it reads.
  const props = presentTrackRecord(halves, name, t as unknown as TrackRecordT, ctx, {
    form,
    testID,
  });
  return props === null ? null : <TrackRecord {...props} />;
}

/** The race's outside spending, worded from the funding catalog. */
export function RaceOutsideView({
  race,
  listedAbove,
  ctx,
  testID,
}: {
  race: RaceOutsideMoney;
  listedAbove: number | null;
  ctx: PresentCtx;
  testID: string;
}): JSX.Element | null {
  const { t } = useTranslation(NAMESPACES);
  const props = presentRaceOutside(race, t as unknown as FundingT, ctx, {
    listedAbove,
    testID,
  });
  return props === null ? null : <RaceOutside {...props} />;
}
