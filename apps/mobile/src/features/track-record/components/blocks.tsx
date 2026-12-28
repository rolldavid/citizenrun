import type { RaceCampaigns, RaceOutsideMoney, SeatCampaigns } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { knownTrackRecordOf, trackRecordOf } from '@/lib/view-models/listed-money';
import type { MaybeTrackRecord } from '@/lib/view-models/listed-money';
import { Skeleton } from '@/ui/components/skeleton';
import type { PresentCtx } from '@/ui/present/present-funding';
import { size } from '@/ui/tokens';

import { useTrackRecordParts } from './parts-loader';

// The room the two figures take, kept while their words load, so the page does not move under a finger.
const WAITING: ViewStyle = { minHeight: size.target };

/**
 * A person's track record: votes and money, the same for everyone a page lists (INV-76). Nothing is
 * drawn while both are switched off, or for an answer from a server that sends neither. With
 * `knownOnly` a half that is not known is left out too, for a list that says so once for them all.
 */
export function TrackRecordBlock({
  row,
  name,
  ctx,
  form,
  knownOnly = false,
  testID,
}: {
  row: MaybeTrackRecord;
  name: string;
  ctx: PresentCtx;
  form: 'card' | 'row';
  knownOnly?: boolean;
  testID: string;
}): JSX.Element | null {
  const halves = knownOnly ? knownTrackRecordOf(row) : trackRecordOf(row);
  const parts = useTrackRecordParts(halves !== null);
  if (halves === null) {
    return null;
  }
  return parts === null ? (
    <View style={WAITING} />
  ) : (
    <parts.TrackRecordView halves={halves} name={name} ctx={ctx} form={form} testID={testID} />
  );
}

/** Outside spending in the race of an office, once its words have loaded. */
export function RaceOutsideBlock({
  race,
  listedAbove,
  ctx,
  testID,
}: {
  race: RaceOutsideMoney;
  /** How many entries the page's own list of the people running has; null without one. */
  listedAbove: number | null;
  ctx: PresentCtx;
  testID: string;
}): JSX.Element {
  const parts = useTrackRecordParts(true);
  return parts === null ? (
    <Skeleton shape="row" />
  ) : (
    <parts.RaceOutsideView race={race} listedAbove={listedAbove} ctx={ctx} testID={testID} />
  );
}

/** Everyone in the race of an office side by side, once its words have loaded. */
export function RaceMoneyBlock({
  race,
  ...bind
}: {
  race: RaceCampaigns;
  /** The people who hold the office now, and whether it has more than one seat. */
  holderIds: readonly string[];
  severalSeats: boolean;
  level: 'federal' | 'state' | 'local';
  /** Nothing is known of what others spent in the race either. */
  outsideUnknown: boolean;
  ctx: PresentCtx;
  testID: string;
}): JSX.Element {
  const parts = useTrackRecordParts(true);
  return parts === null ? <Skeleton shape="row" /> : <parts.RaceMoneyView race={race} {...bind} />;
}

/** What the last races for a seat cost, once its words have loaded. */
export function SeatMoneyBlock({
  seat,
  ctx,
  testID,
}: {
  seat: SeatCampaigns;
  ctx: PresentCtx;
  testID: string;
}): JSX.Element {
  const parts = useTrackRecordParts(true);
  return parts === null ? (
    <Skeleton shape="row" />
  ) : (
    <parts.SeatMoneyView seat={seat} ctx={ctx} testID={testID} />
  );
}
