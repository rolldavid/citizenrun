import type { OfficeSummary, TFunction } from '@citizenrun/shared';
import { illustrationFor } from '@citizenrun/cards';
import type { CardContext } from '@citizenrun/cards';

import type { OfficeRowProps } from '@/ui/components/office-row';

import { officeRowClosing, officeRowLine } from './office-row-parts';
import { officeWinLine, WIN_LINE_BUDGET } from './office-win-line';

/**
 * An office as one row of a list: its tile, its title, the row line every office row shares, the
 * win line (what winning took and takes, or how the last general election went until that is
 * known), and the closing text in every state, after a flag at seven days or fewer. A row never
 * shows a blank: a deadline nobody knows, or no election, is said in words. The action, the tag
 * and the test id are the caller's.
 */
export function presentOfficeRow(
  office: OfficeSummary,
  t: TFunction,
  ctx: CardContext,
): Omit<OfficeRowProps, 'action' | 'tag' | 'testID'> {
  const closing = officeRowClosing(office, t, ctx);
  return {
    illustration: illustrationFor(office.officeTypeId),
    title: office.title,
    line: officeRowLine(office, t, ctx),
    win: officeWinLine(office, t, ctx, WIN_LINE_BUDGET.row),
    deadline: closing.text,
    flag: closing.flagLabel,
    href: `/office/${office.slug}`,
  };
}
