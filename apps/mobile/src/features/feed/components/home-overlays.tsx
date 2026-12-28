import type { TFunction } from '@citizenrun/shared';
import type { JSX, RefObject } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';
import { RepostOverlay } from '@/features/post';
import { SafetyOverlays, ShareMenu } from '@/features/safety';
import { Button, QUIET_EDGE } from '@/ui/components/button';
import { Dialog } from '@/ui/components/dialog';
import { Link } from '@/ui/components/link';
import { Menu } from '@/ui/components/menu';
import type { MenuProps } from '@/ui/components/menu';
import { Notice } from '@/ui/components/notice';
import { Sheet } from '@/ui/components/sheet';
import { Text } from '@/ui/components/text';
import { presentItemMenu } from '@/ui/present/item-menu';
import { size } from '@/ui/tokens';
import type { HomeData } from '../view-models/home.types';
import type { Row } from './feed-items';
import { presentItemReason, presentReasonLabel } from './present-home';

export function menuFor(
  row: Row | undefined,
  t: TFunction,
  close: () => void,
  offline = false,
): MenuProps['items'] {
  if (!row || row.kind === 'prompt' || row.kind === 'suggestions') return [];
  const post = row.kind === 'post' || row.kind === 'own' ? row.post : null;
  const menu = 'menu' in row ? row.menu : row.post.menu;
  const handle =
    post?.post.author.handle ?? (row.kind === 'office' ? row.sharer?.user.handle : null) ?? null;
  const items = [...presentItemMenu(menu, t, { handle, deleteLabel: 'plain' })];
  const index = menu.onShare === null ? 0 : 1;
  if (menu.onHide)
    items.splice(index, 0, { id: 'hide', label: t('feed:menu.hide'), onSelect: menu.onHide });
  if (menu.onWhy)
    items.splice(index, 0, { id: 'why', label: t('feed:menu.why'), onSelect: menu.onWhy });
  return items.map((item) => {
    const disabled = offline && item.id !== 'share' && item.id !== 'why';
    return {
      ...item,
      disabled,
      label: disabled ? item.label + ' · ' + t('common:states.offlineAction') : item.label,
      onSelect: () => {
        if (disabled) return;
        close();
        item.onSelect();
      },
    };
  });
}

const QUIET_FOOT: ViewStyle = { ...QUIET_EDGE, alignItems: 'flex-start' };

export function HomeOverlays({
  data,
  row,
  anchor,
  shareAnchor,
  offline,
  now,
  t,
}: {
  data: HomeData;
  row: Row | undefined;
  anchor: RefObject<ViewInstance | null>;
  shareAnchor: RefObject<ViewInstance | null>;
  offline: boolean;
  now: Date; // Home's clock, shared with the cards
  t: TFunction;
}): JSX.Element {
  const { t: translate, i18n } = useTranslation(['feed', 'common'] as const);
  const { why, deletePost } = data;
  const explained = why && data.items.find(({ item }) => item.id === why.itemId);
  const sending = deletePost?.status === 'sending';
  const items = menuFor(row, t, data.onCloseMenu, offline);
  return (
    <>
      <Menu
        open={items.length > 0}
        items={items}
        anchor={anchor}
        width={size.accountMenu}
        onClose={data.onCloseMenu}
        label={t('feed:menu.label')}
        testID="feed.item"
      />
      <Sheet
        open={why !== null}
        title={t('feed:why.title')}
        onClose={data.onCloseWhy}
        testID="feed.why-sheet"
      >
        {why && (
          <>
            <Text role="body">
              {explained
                ? presentItemReason(explained.item, t, { now, locale: i18n.language })
                : presentReasonLabel(why.reason, t)}
            </Text>
            <Text role="caption" tone="secondary">
              <Trans
                t={translate}
                i18nKey="feed:why.personalize"
                components={{
                  privacy: (
                    <Link href={why.personalizeHref} testID="feed.why-personalize">
                      {null}
                    </Link>
                  ),
                }}
              />
            </Text>
            <View style={QUIET_FOOT}>
              <Button
                variant="quiet"
                disabled={offline}
                label={offline ? t('common:states.offlineAction') : t('feed:menu.hide')}
                onPress={why.onHide}
                testID="feed.why-hide"
              />
            </View>
          </>
        )}
      </Sheet>
      <Dialog
        open={deletePost !== null}
        title={t('post:delete.title')}
        body={t('post:delete.body')}
        onClose={data.onCancelDelete}
        dismissible={!sending}
        testID="feed.delete"
        actions={[
          {
            variant: 'quiet',
            label: t('common:cancel'),
            onPress: data.onCancelDelete,
            disabled: sending,
            testID: 'feed.delete-cancel',
          },
          {
            variant: 'destructive',
            disabled: offline,
            label: offline ? t('common:states.offlineAction') : t('post:delete.confirm'),
            onPress: data.onConfirmDelete,
            busy: sending,
            testID: 'feed.delete-confirm',
          },
        ]}
      >
        {deletePost?.errorCode && (
          <Notice kind="error" text={t(`errors:${deletePost.errorCode}`)} />
        )}
      </Dialog>
      <SafetyOverlays report={data.report} block={data.block} />
      <RepostOverlay flow={data.repostFlow} />
      <ShareMenu vm={data.shareMenu} anchor={shareAnchor} />
    </>
  );
}
