import { assertNever } from '@citizenrun/shared';
import { useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { SignInViewModel } from '@/features/auth/view-models/sign-in.types';
import { Button, QUIET_INSET } from '@/ui/components/button';
import { CodeField } from '@/ui/components/code-field';
import type { CodeFieldProps } from '@/ui/components/code-field';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

import { AUTH_NAMESPACES } from './auth-translation';
import type { AuthT } from './auth-translation';
import { useSecondsUntil } from './use-seconds-until';

type Code = NonNullable<SignInViewModel['code']>;

export type CodeControlProps = {
  code: Code;
  /** The digits typed so far; the caller empties them when a code turns out wrong. */
  value: string;
  onChangeText: (value: string) => void;
  testIDs: { field: string };
};

const SENT_TO: ViewStyle = { marginTop: space.x2 };
const NO_EMAIL: ViewStyle = { marginTop: space.x3 };
// The words stand on the edge the field and the line above them stand on.
const ACTIONS: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  columnGap: space.x2,
  marginTop: space.x3,
  marginHorizontal: -QUIET_INSET,
};

const SECONDS_PER_MINUTE = 60;
export const RESEND_TEST_ID = 'auth.code-resend-live';

/** How the field looks for each answer to a code; an expired code locks the field as a spent one does. */
function fieldStatus(status: Code['status']): CodeFieldProps['status'] {
  switch (status) {
    case 'idle':
    case 'checking':
    case 'wrong':
      return status;
    case 'locked':
    case 'expired':
      return 'locked';
    default:
      return assertNever(status);
  }
}

function statusText(status: Code['status'], t: AuthT): string | null {
  switch (status) {
    case 'idle':
    case 'checking':
      return null;
    case 'wrong':
      return t('auth:code.wrong');
    case 'locked':
      return t('auth:code.locked');
    case 'expired':
      return t('auth:code.expired');
    default:
      return assertNever(status);
  }
}

/** A whole sign-in code. */
const WHOLE_CODE = /^[0-9]{6}$/;

type Verify = { label: string; onPress: () => void; disabled: boolean; busy: boolean };

/** The button that sends the code. While it takes no press its label says why (D-1132). */
export function verifyButton(code: Code, digits: string, t: AuthT): Verify {
  const whole = WHOLE_CODE.test(digits);
  const label =
    code.status === 'locked'
      ? t('auth:code.lockedShort')
      : code.status === 'expired'
        ? t('auth:code.expiredShort')
        : whole
          ? t('auth:code.verify')
          : t('auth:code.needCode');
  return {
    label,
    onPress: () => {
      code.onSubmit(digits);
    },
    disabled: !whole || fieldStatus(code.status) === 'locked',
    busy: code.status === 'checking',
  };
}

type Resend = { label: string; onPress?: () => void; disabled?: boolean; busy?: boolean };

/** "Send a new code": it waits out the gap between two codes, and says how long the wait is. */
export function useResend(code: Code): Resend {
  const { t } = useTranslation(AUTH_NAMESPACES);
  const seconds = useSecondsUntil(code.resendAvailableAt);
  if (code.resendStatus === 'limited') {
    return {
      label:
        code.resendRetryAfterSeconds === null
          ? // A limit that names no wait.
            t('errors:rate_limited')
          : t('auth:code.resendLimited', {
              minutes: Math.ceil(code.resendRetryAfterSeconds / SECONDS_PER_MINUTE),
            }),
      disabled: true,
    };
  }
  if (seconds > 0) {
    return { label: t('auth:code.resendIn', { count: seconds }), disabled: true };
  }
  return {
    label: t('auth:code.resend'),
    onPress: code.onResend,
    busy: code.resendStatus === 'sending',
  };
}

export type CodeBoxesProps = CodeControlProps & Pick<CodeFieldProps, 'autoFocus' | 'fills'>;

/** The six boxes with their answer under them. The field sends the code itself when its sixth digit lands. */
export function CodeBoxes({
  code,
  value,
  onChangeText,
  autoFocus = false,
  fills = false,
  testIDs,
}: CodeBoxesProps): JSX.Element {
  const { t } = useTranslation(AUTH_NAMESPACES);
  return (
    <CodeField
      label={t('auth:code.label')}
      value={value}
      onChangeText={onChangeText}
      onComplete={code.onSubmit}
      status={fieldStatus(code.status)}
      statusText={statusText(code.status, t)}
      autoFocus={autoFocus}
      fills={fills}
      testID={testIDs.field}
    />
  );
}

export type NoEmailLineProps = {
  code: Code;
  /** The other ways to sign in that a step back leads to; none in a sheet. */
  ways?: { apple: boolean; google: boolean };
  align?: 'start' | 'center';
};

/**
 * What to do when no email comes. It comes with the first moment a new code can be asked for and
 * stays, in the same words whoever asked: the app is never told whether an email went out.
 */
export function NoEmailLine({
  code,
  ways = { apple: false, google: false },
  align = 'start',
}: NoEmailLineProps): JSX.Element | null {
  const { t } = useTranslation(AUTH_NAMESPACES);
  const isDue = useSecondsUntil(code.resendAvailableAt) === 0 || code.resendStatus === 'limited';
  const [shown, setShown] = useState(isDue);
  if (isDue && !shown) {
    setShown(true);
  }
  if (!shown) {
    return null;
  }
  const text = ways.apple
    ? ways.google
      ? t('auth:code.noEmail.appleOrGoogle')
      : t('auth:code.noEmail.apple')
    : ways.google
      ? t('auth:code.noEmail.google')
      : t('auth:code.noEmail.emailOnly');
  return (
    <View style={NO_EMAIL}>
      <Text role="caption" tone="secondary" align={align} testID="auth.code-no-email">
        {text}
      </Text>
    </View>
  );
}

/**
 * The sign-in code in a sheet: the six boxes, the address the code went to, and the two ways on when
 * no code arrives.
 */
export function CodeControl({ code, value, onChangeText, testIDs }: CodeControlProps): JSX.Element {
  const { t } = useTranslation(AUTH_NAMESPACES);
  const resend = useResend(code);
  return (
    <View>
      <CodeBoxes code={code} value={value} onChangeText={onChangeText} testIDs={testIDs} />
      <View style={SENT_TO}>
        <Text role="caption">{t('auth:code.sentTo', { email: code.sentTo })}</Text>
      </View>
      <View style={ACTIONS}>
        <Button variant="quiet" {...resend} testID={RESEND_TEST_ID} />
        <Button
          variant="quiet"
          label={t('auth:code.changeEmail')}
          onPress={code.onChangeEmail}
          testID="auth.code-change-email"
        />
      </View>
      <NoEmailLine code={code} />
    </View>
  );
}
