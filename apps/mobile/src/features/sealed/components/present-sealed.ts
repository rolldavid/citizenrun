import { localDateTimeIn } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';

import { dayText } from '@/lib/private-chats';

import type {
  DeviceName,
  DetailsViewModel,
  LinkProblem,
  OwnDevice,
} from '../view-models/sealed.types';

export type SealedCtx = { t: TFunction; locale: string; now: Date; zone: string };

export function deviceText(name: DeviceName, t: TFunction): string {
  switch (name.kind) {
    case 'named':
      return name.name;
    case 'apple':
      return t('sealed:device.apple');
    case 'web':
      return t('sealed:device.web');
    case 'android':
      return t('sealed:device.android');
    case 'recovery':
      return t('sealed:device.recovery');
  }
}

/** The line under a device in the list: which it is, or when it was last used. */
export function deviceLine(device: OwnDevice, ctx: SealedCtx): string {
  const { t, now, zone } = ctx;
  const date = dayText(device.addedAt, ctx);
  if (device.leaving) return t('sealed:settings.leaving');
  if (device.isThis) return t('sealed:settings.thisDevice', { date });
  if (device.name.kind === 'recovery') return t('sealed:settings.recoveryDevice', { date });
  if (device.seenAt === null) return t('sealed:settings.added', { date });
  const isToday =
    localDateTimeIn(zone, new Date(device.seenAt)).date === localDateTimeIn(zone, now).date;
  return isToday
    ? t('sealed:settings.usedToday', { date })
    : t('sealed:settings.lastUsed', { seen: dayText(device.seenAt, ctx), date });
}

export function comparedText(
  compared: NonNullable<DetailsViewModel['compared']>,
  ctx: SealedCtx,
): string {
  const { t } = ctx;
  switch (compared.state) {
    case 'never':
      return t('sealed:details.never');
    case 'same':
      return t('sealed:details.same', { date: dayText(compared.at, ctx) });
    case 'changed':
      return t('sealed:details.changed');
  }
}

/** Why the last try linked nothing. */
export function problemText(problem: LinkProblem, t: TFunction): string {
  switch (problem) {
    case 'refused':
      return t('sealed:link.refused');
    case 'broken':
      return t('sealed:link.broken');
  }
}
