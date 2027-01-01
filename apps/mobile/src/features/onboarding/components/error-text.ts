import type { ErrorCode } from '@citizenrun/shared';

import type { StepT } from './step-translation';

/**
 * The sentence of an error code. A code whose sentence holds a date reads the generic sentence here:
 * the step that knows the date words it itself.
 */
export function errorText(code: ErrorCode, t: StepT): string {
  return code === 'handle_change_too_soon' ||
    code === 'way_in_too_new' ||
    code === 'way_in_waiting' ||
    code === 'older_way_in_required'
    ? t('errors:generic')
    : t(`errors:${code}`);
}
