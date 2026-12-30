import { SHARED_LEAST_WORDS } from '@citizenrun/cards/shared';
import { typeRoles } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { shareOpenedFrom } from '@/lib/shares-open';
import { Button } from '@/ui/components/button';
import { IconButton } from '@/ui/components/icon-button';
import { NamedScroll } from '@/ui/components/named-scroll';
import { Notice } from '@/ui/components/notice';
import { Sheet } from '@/ui/components/sheet';
import { Text } from '@/ui/components/text';
import { useKeptForm } from '@/ui/components/use-kept-form';
import { useFocusBackOnClose } from '@/ui/focus-back';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { size, space } from '@/ui/tokens';

import type { ShareSheetViewModel } from '../view-models/share-sheet.types';

import { ShareAction } from './share-action';
import type { ShareActionProps } from './share-action';
import { ShareCard } from './share-card';
import { SHARE_TEST_IDS } from './share-test-ids';
import { useShareT } from './use-share-t';

const BODY: ViewStyle = { gap: space.x4 };
const CARD: ViewStyle = { alignItems: 'center' };
// The scroll area cuts what leaves it: the card's shadow has its room inside.
const CARD_WITH_SHADOW: ViewStyle = { ...CARD, paddingBottom: space.x4 };
const FAILED: ViewStyle = { alignItems: 'center', gap: space.x3, paddingVertical: space.x12 };
const ACTIONS: ViewStyle = { flexDirection: 'row', justifyContent: 'center', gap: space.x2 };
// The window's own bar on a wide screen; a phone's sheet has its grabber.
const BAR: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  justifyContent: 'space-between',
  marginBottom: space.x3,
};

/** The most of the window's height the card takes, so the ways stand under it. */
const CARD_SHARE = 0.46;
/** The most of it with larger text, whose labels need the room. */
const CARD_SHARE_LARGE = 0.4;
/** A window that opens lower than this, as a phone's on its side, scrolls as one. */
const LOW_WINDOW = 420;
/** The least the card is drawn wide: its smallest words are then the size of the app's own smallest. */
const CARD_MIN = Math.ceil(typeRoles.caption.size / SHARED_LEAST_WORDS);
/** The card is four wide by five high. */
const BOX_RATIO = 4 / 5;

/** As wide as the window leaves it, and never wider than a phone shows it. */
function useCardWidth(): number {
  const { width, height, gutter, fontScale } = useBreakpoint();
  const share = fontScale > 1 ? CARD_SHARE_LARGE : CARD_SHARE;
  const room = Math.max(CARD_MIN, height * share * BOX_RATIO);
  return Math.round(Math.min(width - gutter * 2, room, size.actionCard));
}

/** The ways to share, in their order. A further one takes its place at the end of the row. */
function waysOf(vm: ShareSheetViewModel, t: TFunction): readonly ShareActionProps[] {
  const ways: ShareActionProps[] = [];
  if (vm.onMessage !== null) {
    ways.push({
      icon: 'messages',
      label: t('share:sheet.message'),
      onPress: vm.onMessage,
      testID: SHARE_TEST_IDS.sendInMessage,
    });
  }
  if (vm.onCopy !== null) {
    ways.push({
      icon: 'link',
      label: t('share:sheet.copy'),
      onPress: vm.onCopy,
      testID: SHARE_TEST_IDS.copy,
    });
  }
  if (vm.onMore !== null) {
    ways.push({
      icon: 'more',
      label: t('share:sheet.more'),
      onPress: vm.onMore,
      testID: SHARE_TEST_IDS.more,
    });
  }
  return ways;
}

/** Stands in the window: as it goes, the focus is given back to what opened it. */
function FocusBack(): null {
  useFocusBackOnClose(shareOpenedFrom);
  return null;
}

/**
 * The share window: a sheet on a phone and a small dialog on a wider screen. The card stands large
 * at its head, and the ways to share it in one row under it.
 */
export function ShareSheet({ vm }: { vm: ShareSheetViewModel }): JSX.Element {
  const { t } = useShareT();
  const isSheet = useKeptForm(vm.open);
  const width = useCardWidth();
  const asOne = useBreakpoint().height < LOW_WINDOW;
  const ways = waysOf(vm, t);
  const footer =
    ways.length === 0 ? null : (
      <View style={ACTIONS}>
        {ways.map((way) => (
          <ShareAction key={way.testID} {...way} />
        ))}
      </View>
    );

  return (
    <Sheet
      open={vm.open}
      onClose={vm.onClose}
      label={t('share:sheet.label')}
      footer={asOne ? null : footer}
      testID={SHARE_TEST_IDS.sheet}
    >
      {isSheet ? null : (
        <View style={BAR}>
          <Text role="heading" heading={2}>
            {t('share:sheet.label')}
          </Text>
          <IconButton
            icon="close"
            label={t('common:ui.close')}
            onPress={vm.onClose}
            testID={SHARE_TEST_IDS.close}
          />
        </View>
      )}
      <FocusBack />
      <NamedScroll label={t('share:sheet.scroll')}>
        <View style={BODY}>
          {vm.card.status === 'failed' ? (
            <View style={FAILED}>
              <Text role="body" tone="secondary" align="center">
                {t('share:cardFailed')}
              </Text>
              <View style={CARD}>
                <Button
                  variant="secondary"
                  label={t('common:ui.retry')}
                  onPress={vm.card.onRetry}
                  testID={SHARE_TEST_IDS.retry}
                />
              </View>
            </View>
          ) : vm.card.status === 'none' ? null : vm.card.status === 'missing' ? (
            <Notice kind="info" text={t('share:notFound')} testID={SHARE_TEST_IDS.notice} />
          ) : (
            <View style={CARD_WITH_SHADOW}>
              <ShareCard
                shared={vm.card.status === 'ready' ? vm.card.shared : null}
                width={width}
              />
            </View>
          )}
          {asOne ? footer : null}
        </View>
      </NamedScroll>
    </Sheet>
  );
}
