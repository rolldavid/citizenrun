import { formatNumber } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';

const KB = 1000;
const MB = 1000 * KB;

/** The size of a file as a phone writes it: whole kilobytes, then megabytes with one decimal. */
export function fileSizeText(bytes: number, locale: string, t: TFunction): string {
  // What rounds up to a whole megabyte is written as one.
  if (Math.round(bytes / KB) < KB) {
    return t('messages:attachment.kilobytes', {
      n: formatNumber(Math.max(1, Math.round(bytes / KB)), locale),
    });
  }
  return t('messages:attachment.megabytes', { n: formatNumber(bytes / MB, locale, 1) });
}
