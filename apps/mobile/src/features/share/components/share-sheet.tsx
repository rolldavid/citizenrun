import { SHARED_LEAST_WORDS } from '@citizenrun/cards/shared';
import { LIMITS, typeRoles } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useNow } from '@/lib/now';
import { shareOpenedFrom } from '@/lib/shares-open';
import { Button } from '@/ui/components/button';
import { IconButton } from '@/ui/components/icon-button';
import { NamedScroll } from '@/ui/components/named-scroll';
import { NoteField } from '@/ui/components/note-field';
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
import { earlierWords, problemWords, refusalWords } from './share-words';
import { useShareT } from './use-share-t';

const BODY: ViewStyle = { gap: space.x4 };
const CARD: ViewStyle = { alignItems: 'center' };
// The scroll area cuts what leaves it: the card's shadow has its room inside.
const CARD_WITH_SHADOW: ViewStyle = { ...CARD, paddingBottom: space.x4 };
const FAILED: ViewStyle = { alignItems: 'center', gap: space.x3, paddingVertical: space.x12 };
const FOOTER: ViewStyle = { gap: space.x4 };
const ACTIONS: ViewStyle = { flexDirection: 'row', justifyContent: 'center', gap: space.x2 };
const EARLIER: ViewStyle = { gap: space.x1 };
/** The most lines the words of an earlier share take. */
const QUOTE_LINES = 2;
const ACCOUNT: ViewStyle = { gap: space.x1 };
const ACCOUNT_BUTTONS: ViewStyle = { gap: space.x2 };
// The window's own bar on a wide screen; a phone's sheet has its grabber.
const BAR: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  justifyContent: 'space-between',
  marginBottom: space.x3,
};

/** The most of the window's height the card takes, so the words and the main button stand under it. */
const CARD_SHARE = 0.46;
/** The most of it with larger text, whose words need the room. */
const CARD_SHARE_LARGE = 0.4;
/** A window that opens lower than this, as a phone's on its side, scrolls as one: what stands still leaves no room. */
const LOW_WINDOW = 420;
/** The least the card is drawn wide: its smallest words are then the size of the app's own smallest. */
const CARD_MIN = Math.ceil(typeRoles.caption.size / SHARED_LEAST_WORDS);
/** The card is four wide by five high. */
const BOX_RATIO = 4 / 5;

/** As wide as the window leaves it, and never wider than followers see it on a phone. */
function useCardWidth(): number {
  const { width, height, gutter, fontScale } = useBreakpoint();
  const share = fontScale > 1 ? CARD_SHARE_LARGE : CARD_SHARE;
  const room = Math.max(CARD_MIN, height * share * BOX_RATIO);
  return Math.round(Math.min(width - gutter * 2, room, size.actionCard));
}

/**
 * Whether the whole window scrolls as one, and whether it is short of room now. The first is decided
 * once, as the window opens, and each opening mounts it anew (`ShareHost`): an on-screen keyboard
 * makes a browser's window lower, and the field, moved to another place, would lose the focus and the
 * keyboard at each press. A window that was tall and is low now leaves out what can wait until the
 * keyboard has gone.
 */
function useLowWindow(): { asOne: boolean; tight: boolean } {
  const low = useBreakpoint().height < LOW_WINDOW;
  const [asOne] = useState(low);
  return { asOne, tight: low && !asOne };
}

/** The one sentence over the words and the button, or none: why not now, shared before, or what failed. */
function Said({ vm, t, locale, tight }: Words & { tight: boolean }): JSX.Element | null {
  const now = useNow();
  const { problem, refusal, earlier } = vm;
  if (problem !== null) {
    return (
      <Notice
        kind={problem === 'offline' || problem === 'unknown' ? 'info' : 'error'}
        text={problemWords(problem, t)}
        testID={SHARE_TEST_IDS.notice}
      />
    );
  }
  if (refusal !== null) {
    return <Notice kind="info" text={refusalWords(refusal, t)} testID={SHARE_TEST_IDS.notice} />;
  }
  if (earlier === null) return null;
  const words = vm.note.trim();
  const kept = !earlier.replaceable && words !== '' && words !== earlier.note;
  return (
    <Notice
      kind={earlier.replaceable ? 'warning' : 'info'}
      icon={earlier.replaceable ? 'repost' : 'check'}
      text={earlierWords(earlier, t, { locale, now })}
      below={
        tight || (earlier.note === null && !kept) ? null : (
          <View style={EARLIER}>
            {earlier.note === null ? null : (
              <Text role="body" tone="secondary" numberOfLines={QUOTE_LINES}>
                {t('share:earlier.quote', { note: earlier.note })}
              </Text>
            )}
            {kept ? (
              <Text role="body" tone="secondary">
                {t('share:earlier.wordsKept')}
              </Text>
            ) : null}
          </View>
        )
      }
      testID={SHARE_TEST_IDS.notice}
    />
  );
}

type Words = { vm: ShareSheetViewModel; t: TFunction; locale: string };

/** The one large button: share, or go to the share that stands already. None where the thing cannot be shared. */
function Main({ vm, t }: Omit<Words, 'locale'>): JSX.Element | null {
  if (vm.earlier !== null && !vm.earlier.replaceable) {
    return (
      <Button
        variant="primary"
        size="lg"
        fullWidth={true}
        label={t('share:earlier.see')}
        onPress={vm.onSeeEarlier}
        testID={SHARE_TEST_IDS.earlier}
      />
    );
  }
  if (vm.refusal !== null || vm.card.status === 'failed') return null;
  return (
    <Button
      variant="primary"
      size="lg"
      fullWidth={true}
      label={vm.earlier === null ? t('share:sheet.main') : t('share:earlier.again')}
      busy={vm.sending}
      disabled={vm.card.status === 'loading'}
      onPress={vm.onShare}
      testID={SHARE_TEST_IDS.main}
    />
  );
}

/** The other ways, in their order. A further one takes its place at the end of the row. */
function otherWays(vm: ShareSheetViewModel, t: TFunction): readonly ShareActionProps[] {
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

/** Asked of a visitor at the main button, under the card and with the words kept. */
function Account({ vm, t }: Omit<Words, 'locale'>): JSX.Element {
  return (
    <View style={FOOTER}>
      <View style={ACCOUNT}>
        <Text role="heading" heading={2} align="center">
          {t('share:account.title')}
        </Text>
        <Text role="body" tone="secondary" align="center">
          {vm.note === '' ? t('share:account.body') : t('share:account.bodyWords')}
        </Text>
      </View>
      <View style={ACCOUNT_BUTTONS}>
        <Button
          variant="primary"
          size="lg"
          fullWidth={true}
          label={t('share:account.main')}
          onPress={vm.onAccount}
          testID={SHARE_TEST_IDS.account}
        />
        <Button
          variant="quiet"
          fullWidth={true}
          label={t('share:account.back')}
          onPress={vm.onAccountBack}
          testID={SHARE_TEST_IDS.accountBack}
        />
      </View>
    </View>
  );
}

/** Stands in the window: as it goes, the focus is given back to what opened it. */
function FocusBack(): null {
  useFocusBackOnClose(shareOpenedFrom);
  return null;
}

/**
 * The share window: a sheet on a phone and a small dialog on a wider screen. The card stands large
 * at its head, one line for the person's own words under it, then the main button and the other
 * ways. Opening it never brings up the keyboard: the line waits to be pressed.
 */
export function ShareSheet({ vm }: { vm: ShareSheetViewModel }): JSX.Element {
  const { t, locale } = useShareT();
  const isSheet = useKeptForm(vm.open);
  const width = useCardWidth();
  const ways = otherWays(vm, t);
  const canWrite =
    vm.step === 'share' && vm.card.status !== 'failed' && (vm.refusal === null || vm.note !== '');

  const { asOne, tight } = useLowWindow();
  const footer =
    vm.step === 'account' ? (
      <Account vm={vm} t={t} />
    ) : (
      <View style={FOOTER}>
        {/* Beside the button, so it is read before the press however low the window is. */}
        <Said vm={vm} t={t} locale={locale} tight={tight} />
        {canWrite ? (
          <NoteField
            value={vm.note}
            onChange={vm.onNote}
            label={t('share:sheet.note')}
            maxLength={LIMITS.repostNoteChars}
            testID={SHARE_TEST_IDS.note}
          />
        ) : null}
        <Main vm={vm} t={t} />
        {tight || ways.length === 0 ? null : (
          <View style={ACTIONS}>
            {ways.map((way) => (
              <ShareAction key={way.testID} {...way} />
            ))}
          </View>
        )}
      </View>
    );

  return (
    <Sheet
      open={vm.open}
      onClose={vm.onClose}
      label={t('share:sheet.label')}
      dismissible={!vm.sending}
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
            disabled={vm.sending}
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
          ) : vm.card.status === 'none' ? null : (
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
