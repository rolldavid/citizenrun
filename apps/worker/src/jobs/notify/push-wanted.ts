import { resolveNotificationSetting } from '@citizenrun/shared';
import type { NotificationSettingKey } from '@citizenrun/shared';

// What becomes of the ways in of an account: nobody can turn these pushes off, so that whoever adds a way
// cannot do it unseen (D-1257).
const ALWAYS_PUSHED: ReadonlySet<unknown> = new Set([
  'way_in_added',
  'way_in_requested',
  'way_in_removed',
  'way_in_not_added',
]);

/** Whether a notice of `type` is pushed to an account with these settings. */
export function pushWanted(
  settings: unknown,
  type: NotificationSettingKey,
  target: unknown,
): boolean {
  const notice: unknown =
    type === 'account_notice' && typeof target === 'object' && target !== null
      ? Reflect.get(target, 'notice')
      : null;
  return ALWAYS_PUSHED.has(notice) || resolveNotificationSetting(settings, type, 'push');
}
