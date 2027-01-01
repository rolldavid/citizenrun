import type { JSX } from 'react';
import { ScrollView, View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { keepTogether } from '@/ui/components/keep-together';
import { Notice } from '@/ui/components/notice';
import { ROW_ROOM } from '@/ui/components/row-room';
import { Sheet } from '@/ui/components/sheet';
import { Text } from '@/ui/components/text';
import { size, space } from '@/ui/tokens';

import type { EncryptedAsk } from '../view-models/unlock.types';

import { LockMark } from './lock-mark';
import { NoSecretNotice } from './no-secret-notice';
import { useFocusBack } from './use-focus-back';
import { useUnlockT } from './use-unlock-t';

const SCROLLS: ViewStyle = { flexGrow: 0, flexShrink: 1, ...ROW_ROOM.area };
const WORDS: ViewStyle = { alignItems: 'center', ...ROW_ROOM.content, paddingTop: space.x4 };
const TITLE: ViewStyle = { marginTop: space.x4 };
// Short lines, so that the sentence reads as one thing with the lock and the title.
const SENTENCE: ViewStyle = { marginTop: space.x2, maxWidth: size.emptyLine };
const FOOT: ViewStyle = { gap: space.x2 };

/**
 * The sheet at the first private chat: that nobody else can see it, and the one press that makes it
 * so. While the system's own window is up the button waits and nothing here moves; closed again,
 * everything is as before.
 */
export function EncryptedSheet({ vm }: { vm: EncryptedAsk }): JSX.Element {
  const t = useUnlockT();
  const isBusy = vm.state === 'busy';
  const button = useFocusBack(isBusy);
  const title = t('sealed:encrypted');
  return (
    <Sheet
      open={vm.open}
      onClose={vm.onClose}
      label={title}
      dismissible={!isBusy}
      footer={
        <View style={FOOT}>
          {vm.state === 'failed' ? (
            <Notice kind="error" text={t('errors:generic')} testID="unlock.ask-failed" />
          ) : null}
          <NoSecretNotice of={vm.state} />
          <Button
            ref={button}
            variant="primary"
            size="lg"
            fullWidth={true}
            label={t('unlock:continue')}
            busy={isBusy}
            onPress={vm.onContinue}
            testID="unlock.continue"
          />
          <Button
            variant="quiet"
            size="lg"
            fullWidth={true}
            label={t('unlock:notNow')}
            onPress={() => {
              if (!isBusy) vm.onClose();
            }}
            testID="unlock.not-now"
          />
        </View>
      }
      testID="unlock.ask"
    >
      <ScrollView style={SCROLLS} showsVerticalScrollIndicator={false}>
        <View style={WORDS}>
          <LockMark />
          <View style={TITLE}>
            <Text role="title" heading={2} align="center">
              {title}
            </Text>
          </View>
          <View style={SENTENCE}>
            <Text role="body" tone="secondary" align="center">
              {keepTogether(
                vm.name === null ? t('unlock:group') : t('unlock:person', { name: vm.name }),
              )}
            </Text>
          </View>
        </View>
      </ScrollView>
    </Sheet>
  );
}
