import { getI18n } from '@/lib/i18n';
import type { PrivateParts } from '@/platform/private-core';

/** What the person's other devices call this one. The words go to them alone, encrypted. */
export function deviceNameOf(runsIn: PrivateParts['runsIn']): string {
  const { t } = getI18n();
  if (runsIn === null) return t('sealed:device.web');
  switch (runsIn.system) {
    case 'Mac':
    case 'Chromebook':
      return t('sealed:device.browserOnA', runsIn);
    case 'iPhone':
    case 'iPad':
      return t('sealed:device.browserOnAn', runsIn);
    default:
      return t('sealed:device.browserOn', runsIn);
  }
}
