import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { knownTrackRecordOf } from '@/lib/view-models/listed-money';
import type { MaybeTrackRecord } from '@/lib/view-models/listed-money';
import type { PresentCtx } from '@/ui/present/present-funding';
import { size } from '@/ui/tokens';

import { useTrackRecordLoad } from './parts-loader';

// The room the two figures take, kept while their words load, so the page does not move under a finger.
const WAITING: ViewStyle = { minHeight: size.target };

/**
 * A person's track record: votes and money, by one rule for everyone (INV-76). A half that is not
 * known has no words and no room, and with neither known nothing is drawn.
 */
export function TrackRecordBlock({
  row,
  name,
  ctx,
  form,
  testID,
}: {
  row: MaybeTrackRecord;
  name: string;
  ctx: PresentCtx;
  form: 'card' | 'row';
  testID: string;
}): JSX.Element | null {
  const halves = knownTrackRecordOf(row);
  const { parts, failed } = useTrackRecordLoad(halves !== null);
  // Words that did not load leave no empty room behind.
  if (halves === null || (parts === null && failed)) {
    return null;
  }
  return parts === null ? (
    <View style={WAITING} />
  ) : (
    <parts.TrackRecordView halves={halves} name={name} ctx={ctx} form={form} testID={testID} />
  );
}
