import { useContext, useState } from 'react';
import type { JSX, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { GestureResponderEvent, ViewStyle } from 'react-native';

import { replaceWith } from '@/lib/navigation';
import { LEAVE_CHATS_PATH, PRIVATE_CHATS_PATH } from '@/lib/protected-chats';
import { Dialog } from '@/ui/components/dialog';
import { Text } from '@/ui/components/text';
import { elevationStyle } from '@/ui/elevation';
import { useTheme } from '@/ui/theme';
import { radius, space } from '@/ui/tokens';

import type { SettingsViewModel } from '../view-models/settings.types';

import { PaneLinkContext } from './pane-link';
import { KeepChatsPart } from './private-chats-late';
import { newRowKeys } from './row-keys';
import type { RowKeys } from './row-keys';
import { SettingsRow } from './settings-row';
import type { SettingsRowProps } from './settings-row';
import { SETTINGS_NAMESPACES } from './settings-translation';
import type { SettingsT } from './settings-translation';

type SettingsData = Extract<SettingsViewModel, { status: 'ready' }>['data'];

/** The page `/settings` shows beside the list, whose own address is its row's. */
const FIRST_PAGE = '/settings/profile';
const LIST_PATH = '/settings';

const GROUP: ViewStyle = { marginTop: space.x4 + space.x1 };
// The rows stand on one card, each with the corner of what holds it less the card's own edge.
const CARD: ViewStyle = { gap: space.pip, padding: space.x1, borderRadius: radius.row };
const VERSION: ViewStyle = { marginTop: space.x4, paddingHorizontal: space.x3 };
// The label of a group stands a little in from the card's edge.
const HEAD: ViewStyle = { paddingLeft: space.x3, paddingBottom: space.x2 };

type RowSpec = Pick<SettingsRowProps, 'icon' | 'label' | 'testID'> & { href: string };

/** The rows that lead to a page, group by group, in the order they stand in. */
/** `isChatsPlace`: private chats are open here, so they have a page. */
function groupsOf(
  t: SettingsT,
  isChatsPlace: boolean,
): readonly { label: string; rows: readonly RowSpec[] }[] {
  return [
    {
      label: t('settings:group.account'),
      rows: [
        {
          icon: 'profile',
          label: t('settings:row.profile'),
          href: FIRST_PAGE,
          testID: 'settings.row-profile',
        },
        {
          icon: 'star',
          label: t('settings:row.issues'),
          href: '/settings/issues',
          testID: 'settings.row-issues',
        },
        {
          icon: 'pin',
          label: t('settings:row.location'),
          href: '/settings/location',
          testID: 'settings.row-location',
        },
        {
          icon: 'key',
          label: t('settings:row.account'),
          href: '/settings/account',
          testID: 'settings.row-account',
        },
      ],
    },
    {
      label: t('settings:group.app'),
      rows: [
        {
          icon: 'moon',
          label: t('settings:row.appearance'),
          href: '/settings/appearance',
          testID: 'settings.row-appearance',
        },
        {
          icon: 'activity',
          label: t('settings:row.notifications'),
          href: '/settings/notifications',
          testID: 'settings.row-notifications',
        },
        {
          icon: 'calendar',
          label: t('settings:row.calendar'),
          href: '/settings/calendar',
          testID: 'settings.row-calendar',
        },
      ],
    },
    {
      label: t('settings:group.privacy'),
      rows: [
        {
          icon: 'lock',
          label: t('settings:row.privacy'),
          href: '/settings/privacy',
          testID: 'settings.row-privacy',
        },
        ...(isChatsPlace
          ? [
              {
                icon: 'chats',
                label: t('settings:row.privateChats'),
                href: PRIVATE_CHATS_PATH,
                testID: 'settings.row-private-chats',
              } as const,
            ]
          : []),
        {
          icon: 'block',
          label: t('settings:row.blocked'),
          href: '/settings/blocked',
          testID: 'settings.row-blocked',
        },
        {
          icon: 'doc',
          label: t('settings:row.export'),
          href: '/settings/export',
          testID: 'settings.row-export',
        },
      ],
    },
    {
      label: t('settings:group.about'),
      rows: [
        {
          icon: 'info',
          label: t('settings:row.about'),
          href: '/settings/about',
          testID: 'settings.row-about',
        },
      ],
    },
  ];
}

/** A row that the arrow keys can move to. */
function PlacedRow({
  keys,
  at,
  ...row
}: Omit<SettingsRowProps, 'ref' | 'onFocusChange'> & { keys: RowKeys; at: number }): JSX.Element {
  return (
    <SettingsRow
      {...row}
      ref={(node) => {
        keys.place(at, node);
      }}
      onFocusChange={(on) => {
        keys.focus(at, on);
      }}
    />
  );
}

function Card({ children }: { children: ReactNode }): JSX.Element {
  const theme = useTheme();
  return (
    <View
      style={[CARD, elevationStyle(theme.name, 'raised'), { backgroundColor: theme.color.surface }]}
    >
      {children}
    </View>
  );
}

/**
 * The settings list: a row for each page, in groups, then the way out of the account and the way
 * to delete it. Beside a page, `path` marks the row of the one shown, and a row chosen while that
 * page holds an unsaved change asks first. The arrow keys move through the rows, which are each a
 * Tab stop. `data` is null while the account is not known: the pages can be opened all the same.
 */
export function SettingsList({
  data,
  path,
}: {
  data: SettingsData | null;
  /** The address shown, where the list stands beside a page; null where the list is the screen. */
  path: string | null;
}): JSX.Element {
  const { t } = useTranslation(SETTINGS_NAMESPACES);
  const link = useContext(PaneLinkContext);
  // The page a row would open, while the list asks about the change it would drop.
  const [asking, setAsking] = useState<string | null>(null);
  const [question, setQuestion] = useState(false);
  const [isRemoving, setIsRemoving] = useState(false);
  const [keys] = useState(newRowKeys);

  const shown = path === LIST_PATH ? FIRST_PAGE : path;
  const isChatsPlace = data?.isChatsPlace === true;
  const groups = groupsOf(t, isChatsPlace).map((group, index, all) => ({
    ...group,
    // The place of its first row among all the rows.
    from: all.slice(0, index).reduce((count, each) => count + each.rows.length, 0),
  }));
  const pages = groups.reduce((count, group) => count + group.rows.length, 0);
  const onRemoveChats = data?.onRemoveChats ?? null;
  const keepFirst = data?.keepFirst ?? null;
  const keepChats = (): void => {
    setIsRemoving(false);
  };

  const onPressEvent = (event: GestureResponderEvent, href: string): void => {
    if (link === null) {
      return;
    }
    if (href === shown) {
      // The page is there already: the row leads into it.
      event.preventDefault();
      link.focusTitle();
      return;
    }
    if (link.isUnsaved()) {
      event.preventDefault();
      setAsking(href);
      setQuestion(true);
    }
  };
  const close = (): void => {
    setQuestion(false);
  };

  const pageRow = (row: RowSpec, at: number, danger = false): JSX.Element => (
    <PlacedRow
      key={row.testID}
      {...row}
      keys={keys}
      at={at}
      danger={danger}
      current={row.href === shown}
      onPressEvent={(event) => {
        onPressEvent(event, row.href);
      }}
    />
  );

  return (
    <View
      onKeyDown={(event) => {
        const { key, altKey, ctrlKey, metaKey } = event.nativeEvent;
        // A key held with Alt, Ctrl or the command key is a shortcut of the browser or the system.
        if (!altKey && !ctrlKey && !metaKey && keys.move(key)) {
          event.preventDefault();
        }
      }}
    >
      {groups.map((group, index) => (
        <View key={group.label} style={index === 0 ? null : GROUP}>
          <View style={HEAD}>
            <Text role="eyebrow" tone="secondary" heading={2}>
              {group.label}
            </Text>
          </View>
          <Card>{group.rows.map((row, place) => pageRow(row, group.from + place))}</Card>
        </View>
      ))}
      <View style={GROUP}>
        <Card>
          <PlacedRow
            keys={keys}
            at={pages}
            icon="logOut"
            label={t('settings:logout')}
            {...(data === null ? {} : { onPress: data.onLogout })}
            busy={data?.logoutStatus === 'sending'}
            disabled={data === null}
            testID="settings.logout"
          />
          {onRemoveChats === null ? null : isChatsPlace ? (
            pageRow(
              {
                icon: 'messages',
                label: t('settings:chats.remove'),
                href: LEAVE_CHATS_PATH,
                testID: 'settings.remove-chats',
              },
              pages + 1,
              true,
            )
          ) : (
            <PlacedRow
              keys={keys}
              at={pages + 1}
              icon="messages"
              label={t('settings:chats.remove')}
              danger={true}
              onPress={() => {
                if (keepFirst?.onAskRemove != null) keepFirst.onAskRemove();
                else setIsRemoving(true);
              }}
              testID="settings.remove-chats"
            />
          )}
          {pageRow(
            {
              icon: 'trash',
              label: t('settings:row.deleteAccount'),
              href: '/settings/delete-account',
              testID: 'settings.row-delete-account',
            },
            pages + (onRemoveChats === null ? 1 : 2),
            true,
          )}
        </Card>
      </View>
      {data === null ? null : (
        <View style={VERSION}>
          <Text role="meta" tone="secondary">
            {t('settings:version', { version: data.appVersion })}
          </Text>
        </View>
      )}
      <Dialog
        open={question}
        onClose={close}
        size="sm"
        title={t('settings:unsaved.title')}
        body={t('settings:unsaved.body')}
        actions={[
          {
            label: t('settings:unsaved.keep'),
            variant: 'quiet',
            onPress: close,
            testID: 'settings.unsaved-keep',
          },
          {
            label: t('settings:unsaved.discard'),
            variant: 'primary',
            onPress: () => {
              close();
              if (asking !== null) {
                // The page with the dropped change leaves the history too, so Back never shows it.
                replaceWith(asking);
              }
            },
            testID: 'settings.unsaved-discard',
          },
        ]}
        testID="settings.unsaved-dialog"
      />
      <Dialog
        open={isRemoving}
        onClose={keepChats}
        size="sm"
        title={t('settings:chats.title')}
        {...(keepFirst?.isKept === true ? {} : { body: t('settings:chats.body') })}
        actions={[
          {
            label: t('common:cancel'),
            variant: 'quiet',
            onPress: keepChats,
            testID: 'settings.remove-chats-cancel',
          },
          {
            label: t('settings:chats.confirm'),
            variant: 'destructive',
            onPress: () => {
              keepChats();
              onRemoveChats?.();
            },
            testID: 'settings.remove-chats-confirm',
          },
        ]}
        testID="settings.remove-chats-dialog"
      />
      {keepFirst === null ? null : (
        <>
          <KeepChatsPart vm={keepFirst.signOut} before="signOut" />
          <KeepChatsPart vm={keepFirst.remove} before="remove" />
        </>
      )}
    </View>
  );
}
