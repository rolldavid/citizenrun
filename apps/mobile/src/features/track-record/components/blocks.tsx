import type { RaceCampaigns, RaceOutsideMoney, SeatCampaigns } from '@citizenrun/shared';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import {
  knownTrackRecordOf,
  saysCampaignMoney,
  trackRecordOf,
} from '@/lib/view-models/listed-money';
import type { MaybeTrackRecord, TrackRecordHalves } from '@/lib/view-models/listed-money';
import { Notice } from '@/ui/components/notice';
import { Skeleton } from '@/ui/components/skeleton';
import type { PresentCtx } from '@/ui/present/present-funding';
import { size } from '@/ui/tokens';

import { useTrackRecordLoad } from './parts-loader';

// The room the two figures take, kept while their words load, so the page does not move under a finger.
const WAITING: ViewStyle = { minHeight: size.target };
/** The most people the race's money shows before it is opened. */
const PEOPLE_SHOWN = 5;
/** The room one person of a race takes, and the title with its line over them. */
const PERSON_ROOM = size.target * 2;

/** The votes alone; null where they are not shown. */
function votesHalfOf(halves: TrackRecordHalves): TrackRecordHalves | null {
  return halves.votes === null ? null : { votes: halves.votes, funding: null };
}

/**
 * A person's track record: votes and money, the same for everyone a page lists (INV-76). Nothing is
 * drawn while both are switched off, or for an answer from a server that sends neither. With
 * `knownOnly` a half that is not known is left out too, for a list that says so once for them all; with
 * `votesOnly` the money is left out, for a page that says it elsewhere.
 */
export function TrackRecordBlock({
  row,
  name,
  ctx,
  form,
  knownOnly = false,
  votesOnly = false,
  testID,
}: {
  row: MaybeTrackRecord;
  name: string;
  ctx: PresentCtx;
  form: 'card' | 'row';
  knownOnly?: boolean;
  votesOnly?: boolean;
  testID: string;
}): JSX.Element | null {
  const all = knownOnly ? knownTrackRecordOf(row) : trackRecordOf(row);
  const halves = votesOnly && all !== null ? votesHalfOf(all) : all;
  const { parts, failed } = useTrackRecordLoad(halves !== null);
  if (halves === null || (parts === null && failed)) {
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
}): JSX.Element | null {
  const { parts, failed } = useTrackRecordLoad(true);
  if (parts === null && failed) {
    return null;
  }
  return parts === null ? (
    <Skeleton shape="row" />
  ) : (
    <parts.RaceOutsideView race={race} listedAbove={listedAbove} ctx={ctx} testID={testID} />
  );
}

/**
 * Everyone in the race of an office side by side, once its words have loaded. It alone of these
 * blocks offers to try again where they do not come: one press then draws them all.
 */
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
  const { t } = useTranslation('common');
  const { parts, failed, retry } = useTrackRecordLoad(true);
  if (parts !== null) {
    return <parts.RaceMoneyView race={race} {...bind} />;
  }
  if (failed) {
    return (
      <Notice
        kind="error"
        text={t('states.errorTitle')}
        action={{ label: t('ui.retry'), onPress: retry, testID: `${bind.testID}-again` }}
      />
    );
  }
  // As high as what is coming, so the page under it does not move.
  return saysCampaignMoney(race) ? (
    <Skeleton
      shape="block"
      height={PERSON_ROOM * (Math.min(race.campaigns.length, PEOPLE_SHOWN) + 1)}
    />
  ) : (
    <Skeleton shape="row" />
  );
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
}): JSX.Element | null {
  const { parts, failed } = useTrackRecordLoad(true);
  if (parts === null && failed) {
    return null;
  }
  return parts === null ? (
    <Skeleton shape="row" />
  ) : (
    <parts.SeatMoneyView seat={seat} ctx={ctx} testID={testID} />
  );
}
