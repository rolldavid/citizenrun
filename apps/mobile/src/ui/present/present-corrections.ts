import type { CorrectionItem } from '@citizenrun/shared';
import type { TFunction } from 'i18next';

import type { LabelChangeRowProps } from '@/ui/components/label-change-row';

import type { PresentCtx } from './present-funding';
import { presentLine } from './present-line';

/**
 * One entry of a change log as its row: the day, what changed with its page, and the sentence as
 * it was sent. Null when this build has no words for the sentence; the caller then leaves the
 * entry out. Nothing of who reported it is read, because nothing of it is sent.
 */
export function presentCorrection(
  item: CorrectionItem,
  t: TFunction,
  ctx: PresentCtx,
): Omit<LabelChangeRowProps, 'testID'> | null {
  const line = presentLine(item.line, t);
  if (line === null) {
    return null;
  }
  return {
    // The day's format is the common catalog's, whichever catalog the screen's words start in.
    date: t('date', { ns: 'common', date: item.date }),
    subject: { label: item.subject.name, href: item.subject.href },
    line,
  };
}
