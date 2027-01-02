import { useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { LostPasskeyViewModel } from '@/features/auth/view-models/reauth.types';
import { Button } from '@/ui/components/button';
import { Text } from '@/ui/components/text';
import { size, space } from '@/ui/tokens';

import { AUTH_NAMESPACES } from './auth-translation';
import { EmailField, isEmailAddress } from './email-field';

// As wide as the ways to sign in, whose place it takes.
const COLUMN: ViewStyle = {
  width: '100%',
  maxWidth: size.authButtonMax,
  alignSelf: 'flex-start',
  gap: space.x3,
};

/** The new ways in a person without their passkey can ask for. */
export function LostPasskeyChoice({ vm }: { vm: LostPasskeyViewModel }): JSX.Element {
  const { t } = useTranslation(AUTH_NAMESPACES);
  return (
    <View style={COLUMN}>
      <Text role="body" tone="secondary">
        {t('auth:lost.when')}
      </Text>
      {vm.onPasskey === null ? null : (
        <Button
          variant="primary"
          fullWidth={true}
          icon="key"
          label={t('auth:lost.passkey')}
          onPress={vm.onPasskey}
          busy={vm.busy}
          testID="auth.lost-new-passkey"
        />
      )}
      {vm.onEmail === null ? null : (
        <Button
          variant="secondary"
          fullWidth={true}
          label={t('auth:lost.email')}
          onPress={vm.onEmail}
          disabled={vm.busy}
          testID="auth.lost-email"
        />
      )}
    </View>
  );
}

/** The address a code is sent to, and the button that sends it; what is typed goes with the stage. */
export function useLostPasskeyAddress(vm: LostPasskeyViewModel | null): {
  field: JSX.Element | null;
  button: JSX.Element | null;
} {
  const { t } = useTranslation(AUTH_NAMESPACES);
  const [address, setAddress] = useState('');
  const isShown = vm?.stage === 'email';
  if (vm === null && address !== '') setAddress('');
  if (vm === null || !isShown) return { field: null, button: null };
  const { email } = vm;
  const isValid = isEmailAddress(address);
  const isSending = email.status === 'sending';
  const submit = (): void => {
    if (isValid && !isSending) email.onSubmit(address.trim());
  };
  return {
    field: (
      <EmailField
        value={address}
        onChangeText={setAddress}
        onSubmit={submit}
        errorCode={email.errorCode}
        retryAfterSeconds={email.retryAfterSeconds}
        testID="auth.email-field"
      />
    ),
    button: (
      <Button
        variant="primary"
        fullWidth={true}
        label={isValid ? t('auth:email.continue') : t('auth:email.needAddress')}
        onPress={submit}
        disabled={!isValid}
        busy={isSending}
        testID="auth.email-continue"
      />
    ),
  };
}
