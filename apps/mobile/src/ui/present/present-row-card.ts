import type { OfficeSummary, TFunction } from '@citizenrun/shared';
import { illustrationFor } from '@citizenrun/cards';
import type { CardContext } from '@citizenrun/cards';
import { createElement } from 'react';

import { OfficeTile } from '@/ui/components/office-tile';
import type { SharedItemCardProps } from '@/ui/components/shared-item-card';

import { officeRowClosing, officeRowLine } from './office-row-parts';

/**
 * An office as a row card (D-521): where a canvas would be too narrow, and inside a message. Its
 * large tile, its title, the row line and the closing text, whose deadline is a date and never a
 * bare day count. A card says what is known: with no deadline and no election on file it has no second
 * line, and the office's page says what is not known yet. The test id is the caller's.
 */
export function presentRowCard(
  office: OfficeSummary,
  t: TFunction,
  ctx: CardContext,
  /** The vote its filing day is for, where the caller says another vote beside it. */
  filedVote: string | null = null,
): Omit<SharedItemCardProps, 'testID'> {
  const { state, text } = officeRowClosing(office, t, ctx);
  const isKnown = state !== 'unknown' && text !== t('common:ui.closingRow.none');
  return {
    kind: 'office',
    // The title is printed beside it.
    leading: createElement(OfficeTile, {
      illustration: illustrationFor(office.officeTypeId),
      size: 'lg',
      decorative: true,
    }),
    title: office.title,
    lines: [
      officeRowLine(office, t, ctx),
      ...(isKnown ? [filedVote === null ? text : `${text} · ${filedVote}`] : []),
    ],
    href: `/office/${office.slug}`,
  };
}
