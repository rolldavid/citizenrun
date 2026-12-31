import { BRAND } from '@citizenrun/shared';
import type { BrandContacts } from '@citizenrun/shared';
import { useMemo } from 'react';
import type { JSX, ReactElement } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useFilingNow } from '@/lib/filing-clock';
import { EmptyState } from '@/ui/components/empty-state';
import { FollowButton } from '@/ui/components/follow-button';
import { List } from '@/ui/components/list';
import { NotificationRow } from '@/ui/components/notification-row';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { space } from '@/ui/tokens';

import type { ActivityRow, ActivityViewModel } from '../view-models/activity.types';

import { ActivityPushNotice } from './activity-push-notice';
import { ClaimActionButton } from './claim-action-button';
import { activityWindows, presentActivityRow } from './present-activity-row';
import type { ActivityRowCtx } from './present-activity-row';
import { useActivityT } from './use-activity-t';

// What Activity draws once it has loaded: its rows and what stands over them. The screen loads it
// on demand, by './activity-list-loader' (D-448).

type ReadyActivity = Extract<ActivityViewModel, { status: 'ready' }>;

/** Where the list keeps its scroll offset. */
const RESTORE_KEY = '/activity#list';

const FILL: ViewStyle = { flex: 1, minHeight: 0 };
// What stands under the app bar starts a step below it.
const TOP: ViewStyle = { paddingTop: space.x4 };
const END_ROOM: ViewStyle = { height: space.x6 };

function keyOf(row: ActivityRow): string {
  return row.notification.id;
}

function typeOf(): string {
  return 'row';
}

// OI-support-email: null until the owner gives the address
function supportEmailOf(): string | null {
  const contacts: BrandContacts = BRAND.contacts;
  return contacts.supportEmail;
}

/**
 * One notification; nothing for a kind this build does not draw. A single new follower's row ends in
 * a small Follow, and a claim prompt carries "This is me": each a target of its own beside the row.
 */
function Row({ row, ctx }: { row: ActivityRow; ctx: ActivityRowCtx }): JSX.Element | null {
  const { t } = useActivityT();
  const props = presentActivityRow(row, t, ctx);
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

/** The ready screen: every notification in one list. */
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
  const now = useFilingNow(activityWindows(vm.data.rows));
  const { data } = vm;
  const { zone } = data;

  const ctx = useMemo<ActivityRowCtx>(
    () => ({ locale, now, zone, supportEmail: supportEmailOf() }),
    [locale, now, zone],
  );
  // The list runs the width of the column, so a row card's shadow is not cut at the list's edge;
  // each cell keeps the gutter itself.
  const bleed: ViewStyle = { marginHorizontal: -layout.gutter };
  const cell: ViewStyle = { paddingHorizontal: layout.gutter };

  const renderItem = (row: ActivityRow): ReactElement => (
    <View style={cell}>
      <Row row={row} ctx={ctx} />
    </View>
  );

  const notice = <ActivityPushNotice push={data.push} />;
  const none = data.rows.length === 0 && data.list.status === 'end';

  return (
    <View style={[FILL, bleed]}>
      <List<ActivityRow>
        items={data.rows}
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
            <EmptyState
              kind="empty"
              art="chair"
              title={t('activity:empty.title')}
              action={{
                label: t('activity:empty.action'),
                href: data.exploreHref,
                variant: 'primary',
                testID: 'activity.empty-explore',
              }}
            />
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
