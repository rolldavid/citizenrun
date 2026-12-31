import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { Dialog } from '@/ui/components/dialog';
import { keepTogether } from '@/ui/components/keep-together';
import { Notice } from '@/ui/components/notice';
import { Pressable } from '@/ui/components/pressable';
import { QR_LARGE, QrCode } from '@/ui/components/qr-code';
import { Skeleton } from '@/ui/components/skeleton';
import { Text } from '@/ui/components/text';
import { size, space } from '@/ui/tokens';

import type { LockedChats, StartOver } from '../view-models/unlock.types';

import { ChatsOnTheWay } from './chats-on-the-way';
import { LockMark } from './lock-mark';
import { useFocusBack } from './use-focus-back';
import { useUnlockT } from './use-unlock-t';

const PART: ViewStyle = {
  width: '100%',
  maxWidth: size.emptyLine,
  alignSelf: 'center',
  alignItems: 'center',
  paddingVertical: space.x6,
};
const TITLE: ViewStyle = { marginTop: space.x4 };
const PRESS: ViewStyle = { alignSelf: 'stretch', gap: space.x3, marginTop: space.x6 };
const SCAN: ViewStyle = { alignItems: 'center', gap: space.x3, marginTop: space.x4 };
const LAST: ViewStyle = { marginTop: space.x4 };
const LAST_WORDS: ViewStyle = {
  minHeight: size.target,
  justifyContent: 'center',
  paddingHorizontal: space.x4,
};
/** The quiet way on without the old chats, and the one question before it. */
function StartOverPart({ way, isHeld }: { way: StartOver; isHeld: boolean }): JSX.Element {
  const t = useUnlockT();
  const label = t('unlock:startOver');
  return (
    <View style={LAST}>
      <Pressable
        role="button"
        label={label}
        feedback="fill"
        hover="fill"
        onPress={() => {
          if (!isHeld) way.onAsk();
        }}
        testID="unlock.start-over"
      >
        <View style={LAST_WORDS}>
          <Text role="label" tone="secondary" align="center">
            {label}
          </Text>
        </View>
      </Pressable>
      <Dialog
        open={way.isAsking}
        onClose={way.onCancel}
        dismissible={!way.isBusy}
        title={t('unlock:startOverTitle')}
        actions={[
          {
            label: t('common:cancel'),
            variant: 'quiet',
            onPress: way.onCancel,
            disabled: way.isBusy,
            testID: 'unlock.start-over-cancel',
          },
          {
            label,
            variant: 'destructive',
            onPress: way.onConfirm,
            busy: way.isBusy,
            testID: 'unlock.start-over-confirm',
          },
        ]}
        testID="unlock.start-over-dialog"
      >
        {way.isFailed === true ? (
          <Notice kind="error" text={t('errors:generic')} testID="unlock.start-over-failed" />
        ) : null}
      </Dialog>
    </View>
  );
}

/**
 * What stands in the place of the private chats on a device that has not opened them. The
 * discussions beside them stay open, so it takes its own height and leaves the rest to the list.
 * One press opens them; then the list's own loading rows stand here until the first chats are in.
 */
export function LockedChatsPart({ vm }: { vm: LockedChats }): JSX.Element {
  const t = useUnlockT();
  const { state, scan, startOver } = vm;
  const isBusy = state === 'busy';
  const button = useFocusBack(isBusy, vm.led);

  if (state === 'opening') {
    return <ChatsOnTheWay />;
  }
  const scanWords = t('unlock:scan');
  return (
    <View style={PART} testID="unlock.locked">
      <LockMark />
      <View style={TITLE}>
        <Text role="title" heading={2} align="center">
          {keepTogether(t('unlock:locked'))}
        </Text>
      </View>
      <View style={PRESS}>
        {state === 'failed' ? (
          <Notice kind="error" text={t('errors:generic')} testID="unlock.open-failed" />
        ) : null}
        <Button
          ref={button}
          variant="primary"
          size="lg"
          fullWidth={true}
          label={t('unlock:open')}
          busy={isBusy}
          onPress={vm.onOpen}
          testID="unlock.open"
        />
      </View>
      {scan === null ? null : (
        <View style={SCAN} testID="unlock.scan">
          <Text role="body" tone="secondary" align="center">
            {scanWords}
          </Text>
          {scan.code === null ? (
            <Skeleton shape="block" width={QR_LARGE} height={QR_LARGE} />
          ) : (
            <QrCode matrix={scan.code} label={scanWords} large={true} />
          )}
        </View>
      )}
      {startOver === null ? null : <StartOverPart way={startOver} isHeld={isBusy} />}
    </View>
  );
}
