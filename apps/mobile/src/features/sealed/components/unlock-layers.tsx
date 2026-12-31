import { useEffect } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { onDemand } from '@/lib/on-demand';
import { Button } from '@/ui/components/button';
import { Text } from '@/ui/components/text';
import { showToast } from '@/ui/components/toast';
import { space } from '@/ui/tokens';

import type { EncryptedAsk, LockedChats } from '../view-models/unlock.types';

import { ChatsOnTheWay } from './chats-on-the-way';
import { useUnlockT } from './use-unlock-t';

// The way into private chats, whose code loads as it is asked for: a person meets it once or twice.

const askCode = onDemand(() => import('./encrypted-sheet'));
const lockedCode = onDemand(() => import('./locked-chats'));

/** Loads both, for what draws them at once. */
export async function loadUnlockParts(): Promise<void> {
  await Promise.all([askCode.load(), lockedCode.load()]);
}

const FAILED: ViewStyle = { alignItems: 'flex-start', gap: space.x3, paddingVertical: space.x6 };

/** The sheet at the first private chat. If its code did not come it closes and says so. */
export function EncryptedLayer({ vm }: { vm: EncryptedAsk }): JSX.Element | null {
  const t = useUnlockT();
  const { parts, failed, retry } = askCode.useParts(vm.open);
  const { onClose } = vm;
  const text = t('errors:generic');
  useEffect(() => {
    if (!failed) return;
    showToast({ kind: 'error', text });
    onClose();
    retry();
  }, [failed, retry, onClose, text]);
  return parts === null ? null : <parts.EncryptedSheet vm={vm} />;
}

/** What stands in the place of the private chats until this device has opened them. */
export function LockedChatsLayer({ vm }: { vm: LockedChats }): JSX.Element {
  const t = useUnlockT();
  const { parts, failed, retry } = lockedCode.useParts();
  if (parts !== null) return <parts.LockedChatsPart vm={vm} />;
  return failed ? (
    <View style={FAILED} role="status" aria-live="polite">
      <Text role="body">{t('common:states.errorTitle')}</Text>
      <Button
        variant="secondary"
        label={t('common:ui.retry')}
        onPress={retry}
        testID="unlock.retry"
      />
    </View>
  ) : (
    <ChatsOnTheWay />
  );
}
