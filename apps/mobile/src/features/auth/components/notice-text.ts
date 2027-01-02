import type { ErrorCode } from '@citizenrun/shared';

import type { SignInViewModel } from '@/features/auth/view-models/sign-in.types';
import { dayAfter } from '@/lib/day-after';

import type { AuthT } from './auth-translation';

/** What a sign-in notice says, and whether it is a refusal or a plain fact. */
export type SignInNoticeText = { kind: 'error' | 'info'; text: string };

/**
 * The sentence of an error code. One whose sentence names a day reads the generic one where the
 * refusal came without its wait, or cannot arise while signing in.
 */
export function errorSentence(
  code: ErrorCode,
  t: AuthT,
  after: { seconds: number | null; locale: string } | null = null,
): string {
  if (code === 'way_in_too_new' || code === 'way_in_waiting' || code === 'older_way_in_required') {
    return after === null || after.seconds === null
      ? t('errors:generic')
      : t(`errors:${code}`, { date: dayAfter(after.seconds, after.locale) });
  }
  return code === 'handle_change_too_soon' ? t('errors:generic') : t(`errors:${code}`);
}

/** The words of the notice the sign-in options stand under (D-530). */
export function signInNoticeText(
  notice: NonNullable<SignInViewModel['notice']>,
  t: AuthT,
  locale: string,
): SignInNoticeText {
  const { code, retryAfterSeconds: seconds } = notice;
  if (code === 'provider_unavailable') {
    return { kind: 'error', text: t('common:device.auth.providerUnavailable') };
  }
  if (code === 'age_signal_required') {
    // Something to do in the phone app, not a refusal.
    return { kind: 'info', text: t('errors:age_signal_required') };
  }
  if (code === 'generic') {
    return { kind: 'error', text: t('errors:generic') };
  }
  return { kind: 'error', text: errorSentence(code, t, { seconds, locale }) };
}
