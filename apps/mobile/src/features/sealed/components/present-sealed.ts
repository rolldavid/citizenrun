import type { TFunction } from '@citizenrun/shared';

import { dayText } from '@/lib/private-chats';

import type { DetailsViewModel } from '../view-models/sealed.types';

export type SealedCtx = { t: TFunction; locale: string; now: Date; zone: string };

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
