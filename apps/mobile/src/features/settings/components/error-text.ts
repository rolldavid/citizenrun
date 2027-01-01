import type { ErrorCode } from '@citizenrun/shared';

import { dayAfter } from '@/lib/day-after';

import type { SettingsT } from './settings-translation';

/**
 * The sentence of an error code. A failure with no code of its own, and a code whose sentence names a
 * day that did not come with it, read the generic sentence.
 */
export function errorText(
  code: ErrorCode | 'generic',
  t: SettingsT,
  after: { seconds: number | null; locale: string } | null = null,
): string {
  if (code === 'way_in_too_new' || code === 'way_in_waiting' || code === 'older_way_in_required') {
    return after === null || after.seconds === null
      ? t('errors:generic')
      : t(`errors:${code}`, { date: dayAfter(after.seconds, after.locale) });
  }
  return code === 'generic' || code === 'handle_change_too_soon'
    ? t('errors:generic')
    : t(`errors:${code}`);
}
