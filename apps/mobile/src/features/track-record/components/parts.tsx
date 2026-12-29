import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import type { TrackRecordHalves } from '@/lib/view-models/listed-money';
import { TrackRecord } from '@/ui/components/track-record';
import type { TrackRecordProps } from '@/ui/components/track-record';
import type { PresentCtx } from '@/ui/present/present-funding';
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
