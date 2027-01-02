import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { Dialog } from '@/ui/components/dialog';
import { keepTogether } from '@/ui/components/keep-together';
import { Notice } from '@/ui/components/notice';
import { QR_LARGE, QrCode } from '@/ui/components/qr-code';
import { Skeleton } from '@/ui/components/skeleton';
import { Text } from '@/ui/components/text';
import { size, space } from '@/ui/tokens';

import type { LockedChats, StartOver } from '../view-models/unlock.types';

import { ChatsOnTheWay } from './chats-on-the-way';
import { LockMark } from './lock-mark';
import { NoSecretNotice } from './no-secret-notice';
import { SayYesLine } from './say-yes-line';
import { StartOverPress } from './start-over-press';
import { StartsOverLine } from './starts-over-line';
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

/** The quiet way on without the old chats, and the one question before it. */
function StartOverPart({ way, isHeld }: { way: StartOver; isHeld: boolean }): JSX.Element {
  const t = useUnlockT();
  const label = t('unlock:startOver');
  return (
    <View style={LAST}>
      {way.startsAt == null ? (
        <StartOverPress isHeld={isHeld} onPress={way.onAsk} />
      ) : (
        <StartsOverLine at={way.startsAt} />
      )}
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

/** The one question after a sign-in with the passkey of another device. */
function AskedPart({ vm, onNotNow }: { vm: LockedChats; onNotNow: () => void }): JSX.Element {
  const t = useUnlockT();
  return (
    <View style={PART} testID="unlock.asked">
      <LockMark />
      <View style={TITLE}>
        <Text role="title" heading={2} align="center">
          {keepTogether(t('unlock:here'))}
        </Text>
      </View>
      <View style={PRESS}>
        <Button
          variant="primary"
          size="lg"
          fullWidth={true}
          label={t('unlock:openHere')}
          onPress={vm.onOpen ?? onNotNow}
          testID="unlock.open"
        />
        <Button
          variant="quiet"
          size="lg"
          fullWidth={true}
          label={t('unlock:notNow')}
          onPress={onNotNow}
          testID="unlock.not-now"
        />
      </View>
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
  const { state, scan, startOver, onOpen, closed = null, isFirst = false, onNotNow = null } = vm;
  const isBusy = state === 'busy';
  const button = useFocusBack(isBusy, vm.led);

  if (state === 'opening') {
    return <ChatsOnTheWay />;
  }
  if (onNotNow !== null) return <AskedPart vm={vm} onNotNow={onNotNow} />;
  const scanWords = t('unlock:scan');
  return (
    <View style={PART} testID="unlock.locked">
      <LockMark />
      {isFirst ? null : (
        <View style={TITLE}>
          <Text role="title" heading={2} align="center">
            {keepTogether(closed?.isOver === true ? t('unlock:over') : t('unlock:locked'))}
          </Text>
        </View>
      )}
      {closed === null || closed.isOver ? null : <SayYesLine until={closed.until} />}
      <View style={PRESS}>
        {state === 'failed' ? (
          <Notice kind="error" text={t('errors:generic')} testID="unlock.open-failed" />
        ) : null}
        {state === 'paused' ? (
          <Notice kind="info" text={t('unlock:notNowHere')} testID="unlock.paused" />
        ) : null}
        <NoSecretNotice of={state} />
        {onOpen === null ? null : (
          <Button
            ref={button}
            variant="primary"
            size="lg"
            fullWidth={true}
            label={
              isFirst
                ? t('unlock:start')
                : state === 'paused'
                  ? t('common:device.tryAgain')
                  : t('unlock:open')
            }
            busy={isBusy}
            onPress={onOpen}
            testID="unlock.open"
          />
        )}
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
