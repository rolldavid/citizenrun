import { BRAND, assertNever } from '@citizenrun/shared';
import type { BrandContacts } from '@citizenrun/shared';
import { useMemo } from 'react';
import type { JSX, ReactElement } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useFilingNow } from '@/lib/filing-clock';
import { NudgeSlot } from '@/features/nudges';
import { EmptyState } from '@/ui/components/empty-state';
import { FollowButton } from '@/ui/components/follow-button';
import { List } from '@/ui/components/list';
import { NotificationRow } from '@/ui/components/notification-row';
import { SectionHeader } from '@/ui/components/section-header';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { size, space } from '@/ui/tokens';

import type { ActivityRow, ActivityViewModel } from '../view-models/activity.types';

import { ActivityPushNotice } from './activity-push-notice';
import { ClaimActionButton } from './claim-action-button';
import { MarkAllRead } from './mark-all-read';
import { dayLabel } from './day-label';
import { activityWindows, presentActivityRow } from './present-activity-row';
import type { ActivityRowCtx } from './present-activity-row';
import { useActivityT } from './use-activity-t';

// What Activity draws once it has loaded: its rows and what stands over them. The screen loads it
// on demand, by './activity-list-loader' (D-448).

type ReadyActivity = Extract<ActivityViewModel, { status: 'ready' }>;

/** One cell of the list: a pinned notice, a day's head, or a row under its day. */
type Item =
  | { kind: 'pinned'; row: ActivityRow }
  | { kind: 'day'; date: string }
  | { kind: 'row'; row: ActivityRow };

/** Where the list keeps its scroll offset. */
const RESTORE_KEY = '/activity#list';

const FILL: ViewStyle = { flex: 1, minHeight: 0 };
// What stands under the app bar starts a step below it.
const TOP: ViewStyle = { paddingTop: space.x4 };
// A day's head after the rows of the day before: with the room under a row, one section apart.
const DAY_AFTER: ViewStyle = { paddingTop: space.x4 };
// The first head keeps the room of the button beside it, so nothing moves as the button goes.
const FIRST_DAY: ViewStyle = { minHeight: size.buttonSmall + space.x2, justifyContent: 'center' };
const END_ROOM: ViewStyle = { height: space.x6 };
// The empty state, then the nudge a section under it. The stack is laid out from the top and the
// gap stands only between what is drawn, so the empty state keeps its place with or without one.
const EMPTY: ViewStyle = { gap: space.x6 };

function keyOf(item: Item): string {
  switch (item.kind) {
    case 'pinned':
      return `pinned:${item.row.notification.id}`;
    case 'day':
      return `day:${item.date}`;
    case 'row':
      return `row:${item.row.notification.id}`;
    default:
      return assertNever(item);
  }
}

function typeOf(item: Item): string {
  return item.kind;
}

// OI-support-email: null until the owner gives the address
function supportEmailOf(): string | null {
  const contacts: BrandContacts = BRAND.contacts;
  return contacts.supportEmail;
}

/**
 * One notification, drawn in the form of the list it arrived in; nothing for a kind this build does
 * not draw. A single new follower's row ends in a small Follow, and a claim prompt carries "This is
 * me": each a target of its own, beside the row or under a pinned notice.
 */
function Row({
  row,
  place,
  ctx,
}: {
  row: ActivityRow;
  place: 'pinned' | 'day';
  ctx: ActivityRowCtx;
}): JSX.Element | null {
  const { t } = useActivityT();
  const props = presentActivityRow(row, t, ctx, place);
  if (props === null) {
    return null;
  }
  const { followBack, claim, ...rest } = props;
  const action =
    followBack !== null ? (
      <FollowButton size="sm" emphasis="lead" {...followBack} testID="activity.follow-back" />
    ) : claim !== null ? (
      <ClaimActionButton {...claim} />
    ) : null;
  return <NotificationRow {...rest} action={action} testID="activity.row" />;
}

/** The ready screen: the pinned notices, then each day's rows under its head, in one list. */
export function ActivityList({
  vm,
  title,
}: {
  vm: ReadyActivity;
  /** The page's title, which scrolls away with the rows. */
  title: ReactElement;
}): JSX.Element {
  const { t, locale } = useActivityT();
  const layout = useBreakpoint();
  const now = useFilingNow(
    activityWindows([...vm.data.pinned, ...vm.data.days.flatMap(({ rows }) => rows)]),
  );
  const { data } = vm;
  const { zone } = data;

  const ctx = useMemo<ActivityRowCtx>(
    () => ({ locale, now, zone, supportEmail: supportEmailOf() }),
    [locale, now, zone],
  );
  const items = useMemo<Item[]>(
    () => [
      ...data.pinned.map((row): Item => ({ kind: 'pinned', row })),
      ...data.days.flatMap((day): Item[] => [
        { kind: 'day', date: day.date },
        ...day.rows.map((row): Item => ({ kind: 'row', row })),
      ]),
    ],
    [data.pinned, data.days],
  );

  // The list runs the width of the column, so a row card's shadow is not cut at the list's edge;
  // each cell keeps the gutter itself.
  const bleed: ViewStyle = { marginHorizontal: -layout.gutter };
  const cell: ViewStyle = { paddingHorizontal: layout.gutter };

  const renderItem = (item: Item, index: number): ReactElement => {
    switch (item.kind) {
      case 'pinned':
        return (
          <View style={cell}>
            <Row row={item.row} place="pinned" ctx={ctx} />
          </View>
        );
      case 'day':
        return (
          <View style={[cell, index === 0 ? null : DAY_AFTER]}>
            <View style={item.date === data.days[0]?.date ? FIRST_DAY : null}>
              <SectionHeader
                label={dayLabel(item.date, zone, now, locale, t)}
                level={2}
                trailing={
                  item.date === data.days[0]?.date && data.onMarkAllRead !== null ? (
                    <MarkAllRead onPress={data.onMarkAllRead} />
                  ) : null
                }
              />
            </View>
          </View>
        );
      case 'row':
        return (
          <View style={cell}>
            <Row row={item.row} place="day" ctx={ctx} />
          </View>
        );
      default:
        return assertNever(item);
    }
  };

  const notice = <ActivityPushNotice push={data.push} />;
  const none = items.length === 0 && data.list.status === 'end';

  return (
    <View style={[FILL, bleed]}>
      <List<Item>
        items={items}
        renderItem={renderItem}
        keyOf={keyOf}
        typeOf={typeOf}
        separator="none"
        loadingShape="row"
        // The list draws its empty state only while it is ready: a list that ended with nothing is that.
        status={none ? 'ready' : data.list.status}
        header={
          <View style={cell}>
            {title}
            <View style={TOP}>{notice}</View>
          </View>
        }
        empty={
          <View style={cell}>
            {title}
            <View style={TOP}>{notice}</View>
            <View style={EMPTY}>
              <EmptyState
                kind="empty"
                art="chair"
                title={t('activity:empty.title')}
                body={t('activity:empty.body')}
                action={{
                  label: t('activity:empty.action'),
                  href: data.exploreHref,
                  variant: 'primary',
                  testID: 'activity.empty-explore',
                }}
              />
              <NudgeSlot
                slot="activity_empty"
                eligible={data.pinned.length === 0 && data.days.length === 0}
              />
            </View>
          </View>
        }
        end={<View style={END_ROOM} />}
        onEndReached={data.list.onEndReached}
        onRetryMore={data.list.onRetryMore}
        onRefresh={data.onRefresh}
        refreshing={vm.refreshing}
        restoreKey={RESTORE_KEY}
        testID="activity.list"
      />
    </View>
  );
}
