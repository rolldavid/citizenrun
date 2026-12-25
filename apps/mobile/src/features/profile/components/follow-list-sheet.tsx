import type { CardContext } from '@citizenrun/cards';
import { assertNever } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { useState } from 'react';
import type { JSX, ReactElement } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Dialog } from '@/ui/components/dialog';
import { EmptyState } from '@/ui/components/empty-state';
import { FollowButton } from '@/ui/components/follow-button';
import { List } from '@/ui/components/list';
import { OfficeRow } from '@/ui/components/office-row';
import { PersonRow } from '@/ui/components/person-row';
import { Sheet } from '@/ui/components/sheet';
import { Text } from '@/ui/components/text';
import { presentOfficeRow } from '@/ui/present/present-office-row';
import { presentPersonRow } from '@/ui/present/present-person-row';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { rule, size, space } from '@/ui/tokens';

import type { FollowListEntry, FollowListViewModel } from '../view-models/user-profile.types';

export type FollowListSheetProps = {
  /** The open list; null while none is open. */
  list: FollowListViewModel | null;
  t: TFunction;
  ctx: CardContext;
};

const SHEET_ID = 'profile.follow-list';
const ROW_ID = `${SHEET_ID}-row`;

/** A handle as it is written. */
const AT = '@';

// The dialog has no height of its own: the list in it takes seven rows' room and gives way in a
// short window.
// The list draws its focus ring inside its own edge, so it stands that much wider than the title
// and its rows stay in line with it.
const RING = rule.focus + rule.focusGap;
const DIALOG_LIST: ViewStyle = {
  height: size.listRowMin * 7,
  flexShrink: 1,
  minHeight: 0,
  marginHorizontal: -RING,
};
const SHEET_LIST: ViewStyle = { flex: 1, minHeight: 0, marginHorizontal: -RING };
const CAPPED: ViewStyle = { paddingVertical: space.x4 };
// Each row stands a step from the next, and clear of the ring the list draws while it has the
// keyboard's focus.
const ROW: ViewStyle = { paddingHorizontal: RING, paddingVertical: space.x2 / 2 };
const FULL = ['full'] as const;

function keyOf(item: FollowListEntry): string {
  switch (item.kind) {
    case 'user':
      return `user:${item.entry.user.id}`;
    case 'person':
      return `person:${item.entry.person.id}`;
    case 'office':
      return item.entry.itemKey;
    default:
      return assertNever(item);
  }
}

/**
 * One entry of a list. An account is a row with a small Follow button where the view-model offers
 * one; a person from public records is a row with no button; an office is the row every list of
 * offices draws. A row leads where its entry says.
 */
function rowOf(item: FollowListEntry, t: TFunction, ctx: CardContext): ReactElement {
  switch (item.kind) {
    case 'user': {
      const { user, href, onToggleFollow } = item.entry;
      return (
        <PersonRow
          {...presentPersonRow({ kind: 'account', user, href, testID: ROW_ID }, t, ctx)}
          action={
            onToggleFollow === null ? null : (
              <FollowButton
                size="sm"
                following={user.viewer.following}
                onToggle={onToggleFollow}
                subject={user.name ?? AT + user.handle}
                itemKey={`user:${user.id}`}
                testID={`${SHEET_ID}-follow`}
              />
            )
          }
        />
      );
    }
    case 'person': {
      const { person, href } = item.entry;
      return (
        <PersonRow
          image={person.photo === null ? null : { key: person.photo.key, url: person.photo.url }}
          name={person.name}
          handle={null}
          line={null}
          tag={null}
          action={null}
          href={href}
          testID={ROW_ID}
        />
      );
    }
    case 'office':
      return (
        <OfficeRow
          {...presentOfficeRow(item.entry.office, t, ctx)}
          tag={null}
          action={null}
          href={item.entry.href}
          testID={ROW_ID}
        />
      );
    default:
      return assertNever(item);
  }
}

/**
 * The followers or the following of an account: a full sheet on a phone and a small dialog on a
 * wider screen, holding one list that pages as it is scrolled. A list cut at its first thousand
 * says so after its last row. It is no route: closing it leaves the profile as it was.
 */
export function FollowListSheet({ list, t, ctx }: FollowListSheetProps): JSX.Element | null {
  const layout = useBreakpoint();
  // The list last open stays drawn while its sheet leaves.
  const [last, setLast] = useState(list);
  if (list !== null && list !== last) {
    setLast(list);
  }
  const shown = list ?? last;
  if (shown === null) {
    return null;
  }
  const open = list !== null;
  const followers = shown.which === 'followers';
  const title = followers ? t('profile:followers.title') : t('profile:following.title');
  const { items, status } = shown.list;
  const none = items.length === 0 && status === 'end';
  const rows = (
    <List<FollowListEntry>
      items={items}
      renderItem={(item) => <View style={ROW}>{rowOf(item, t, ctx)}</View>}
      keyOf={keyOf}
      typeOf={(item) => item.kind}
      loadingShape="row"
      inset={RING}
      // The list draws its empty state only while it is ready: a list that ended with nothing is that.
      status={none ? 'ready' : status}
      empty={
        <EmptyState
          art="none"
          title={followers ? t('profile:followers.none') : t('profile:following.none')}
        />
      }
      end={
        shown.capped ? (
          <View style={CAPPED}>
            <Text role="caption" tone="secondary">
              {t('profile:follows.capped')}
            </Text>
          </View>
        ) : null
      }
      onEndReached={shown.list.onEndReached}
      onRetryMore={shown.list.onRetryMore}
      testID={`${SHEET_ID}-rows`}
    />
  );
  if (layout.breakpoint === 'compact') {
    return (
      <Sheet open={open} onClose={shown.onClose} title={title} detents={FULL} testID={SHEET_ID}>
        <View style={SHEET_LIST}>{rows}</View>
      </Sheet>
    );
  }
  return (
    <Dialog
      open={open}
      onClose={shown.onClose}
      size="sm"
      title={title}
      ownScroll={true}
      testID={SHEET_ID}
    >
      <View style={DIALOG_LIST}>{rows}</View>
    </Dialog>
  );
}
