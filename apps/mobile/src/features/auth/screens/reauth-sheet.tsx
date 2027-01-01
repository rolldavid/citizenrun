import { useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { AUTH_NAMESPACES } from '@/features/auth/components/auth-translation';
import { CodeControl, verifyButton } from '@/features/auth/components/code-control';
import { LostPasskeyChoice, useLostPasskeyAddress } from '@/features/auth/components/lost-passkey';
import { signInNoticeText } from '@/features/auth/components/notice-text';
import { ProviderOptions } from '@/features/auth/components/provider-options';
import type { ReauthViewModel } from '@/features/auth/view-models/reauth.types';
import { Button } from '@/ui/components/button';
import { Notice } from '@/ui/components/notice';
import { Sheet } from '@/ui/components/sheet';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

type Code = NonNullable<ReauthViewModel['code']>;

// The sheet's title has as much room under it already.
const CONTROL: ViewStyle = { marginTop: space.x2 };
const NOTICE: ViewStyle = { marginBottom: space.x4 };
const LOST: ViewStyle = { marginTop: space.x3, alignItems: 'flex-start' };

/**
 * The digits typed so far. A code that turned out wrong is typed again from the first box, and
 * nothing typed outlives the code it was typed for.
 */
function useDigits(status: Code['status'] | null): [string, (value: string) => void] {
  const [value, setValue] = useState('');
  const [answered, setAnswered] = useState(status);
  if (answered !== status) {
    setAnswered(status);
    if (status === 'wrong' || status === null) {
      setValue('');
    }
  }
  return [value, setValue];
}

/**
 * The re-authentication sheet: a fresh sign-in before what needs one, by the ways the account itself
 * signs in; `title` says what for. The email option sends a code to the account's own address, so the
 * sheet never asks for one. Once a code was sent, the six boxes stand in place of the options. Whoever
 * has lost the passkey that is their only way in asks for a new one here (D-1235).
 */
export function ReauthSheet({ vm, title }: { vm: ReauthViewModel; title?: string }): JSX.Element {
  const { t, i18n } = useTranslation(AUTH_NAMESPACES);
  const { lost, onLost, onLogoutOthers = null, lostDevice = null } = vm;
  const { code, notice: said } = lost ?? vm;
  const [digits, setDigits] = useDigits(vm.open && code !== null ? code.status : null);
  const address = useLostPasskeyAddress(lost);
  const notice = said === null ? null : signInNoticeText(said, t, i18n.language);

  const appleButton = vm.methods.includes('apple') ? vm.appleButton : null;
  const googleButton = vm.methods.includes('google') ? vm.googleButton : null;

  return (
    <Sheet
      open={vm.open}
      onClose={vm.onClose}
      title={lost === null ? (title ?? t('auth:reauth.title')) : t('auth:lost.title')}
      footer={
        code === null ? (
          (address.button ?? undefined)
        ) : (
          <Button
            variant="primary"
            fullWidth={true}
            {...verifyButton(code, digits, t)}
            testID="auth.code-verify"
          />
        )
      }
      testID="auth.reauth-sheet"
    >
      <View style={CONTROL}>
        {notice === null ? null : (
          <View style={NOTICE}>
            <Notice kind={notice.kind} text={notice.text} />
          </View>
        )}
        {code !== null ? (
          <CodeControl
            code={code}
            value={digits}
            onChangeText={setDigits}
            testIDs={{ field: 'auth.code-field' }}
          />
        ) : lost !== null ? (
          (address.field ?? <LostPasskeyChoice vm={lost} />)
        ) : (
          <ProviderOptions
            appleButton={appleButton}
            googleButton={googleButton}
            onPasskey={vm.onPasskey}
            email={
              vm.methods.includes('email')
                ? {
                    label: t('auth:reauth.sendCode'),
                    onPress: vm.onSendCode,
                    busy: vm.emailStatus === 'sending',
                    testID: 'auth.reauth-email',
                  }
                : null
            }
            busy={vm.providersBusy}
          />
        )}
        {lost !== null || (onLost === null && onLogoutOthers === null) ? null : (
          <View style={LOST}>
            {lostDevice === null || onLogoutOthers === null ? null : (
              <Text role="body" tone="secondary">
                {lostDevice === 'plain'
                  ? t('auth:reauth.lostDevice')
                  : lostDevice === 'removed'
                    ? t('auth:reauth.lostDeviceChats')
                    : t('auth:reauth.lostDevicePasskey')}
              </Text>
            )}
            {onLogoutOthers === null ? null : (
              <Button
                variant="quiet"
                label={t('auth:reauth.logoutOthers')}
                onPress={onLogoutOthers}
                disabled={vm.providersBusy}
                testID="auth.reauth-logout-others"
              />
            )}
            {onLost === null ? null : (
              <Button
                variant="quiet"
                label={t('auth:reauth.lost')}
                onPress={onLost}
                disabled={vm.providersBusy}
                testID="auth.reauth-lost"
              />
            )}
          </View>
        )}
      </View>
    </Sheet>
  );
}
