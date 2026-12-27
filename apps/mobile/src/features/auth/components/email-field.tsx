import { StartEmailSignInBodySchema } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import type { JSX, Ref } from 'react';
import { useTranslation } from 'react-i18next';
import type { TextInputInstance } from 'react-native';

import { TextField } from '@/ui/components/text-field';

import { AUTH_NAMESPACES } from './auth-translation';
import { errorSentence } from './notice-text';

export type EmailFieldProps = {
  value: string;
  onChangeText: (value: string) => void;
  /** The keyboard's own key. */
  onSubmit: () => void;
  /** Why the address was refused; null while it was not. */
  errorCode: ErrorCode | null;
  /** The wait a limit asks for. The sentence of a limit names no number, so it is not worded. */
  retryAfterSeconds: number | null;
  /** Default true: the address is all its screen asks for. */
  autoFocus?: boolean;
  /** Default false. True: what was typed and sent on is no address, which the field says. */
  notAnAddress?: boolean;
  ref?: Ref<TextInputInstance>;
  testID: string;
};

/** Whether the text is an address the service takes a code request for. */
export function isEmailAddress(value: string): boolean {
  return StartEmailSignInBodySchema.shape.email.safeParse(value.trim()).success;
}

/** The address a sign-in code is sent to. A refusal is said in the field's own line. */
export function EmailField({
  value,
  onChangeText,
  onSubmit,
  errorCode,
  autoFocus = true,
  notAnAddress = false,
  ref,
  testID,
}: EmailFieldProps): JSX.Element {
  const { t } = useTranslation(AUTH_NAMESPACES);
  const refusal = notAnAddress
    ? t('auth:email.invalid')
    : errorCode === null
      ? null
      : errorCode === 'account_banned'
        ? // The code's own sentence is about making an account, and here the person has one.
          t('auth:email.refused')
        : errorSentence(errorCode, t);
  return (
    <TextField
      kind="email"
      label={t('auth:email.label')}
      value={value}
      onChangeText={onChangeText}
      autoFocus={autoFocus}
      {...(ref === undefined ? {} : { ref })}
      submitLabel="next"
      onSubmit={onSubmit}
      staysOnSubmit={true}
      {...(refusal === null ? {} : { status: 'error' as const, statusText: refusal })}
      testID={testID}
    />
  );
}
