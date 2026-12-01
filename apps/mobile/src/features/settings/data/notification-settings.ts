import type { NotificationSettings } from '@citizenrun/shared';
import { updateNotificationSettings } from '@citizenrun/shared/api';
import type { UpdateNotificationSettingsBody } from '@citizenrun/shared/api';

import { attempt } from '@/lib/view-models/query';
import type { Outcome } from '@/lib/view-models/query';

// E-ME-16; not optimistic: the answer is the resolved settings
export function saveNotificationSettings(
  body: UpdateNotificationSettingsBody,
): Promise<Outcome<NotificationSettings>> {
  return attempt(() => updateNotificationSettings(body));
}
