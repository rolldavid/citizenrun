import type { OfficeSummary, TFunction } from '@citizenrun/shared';
import { illustrationFor } from '@citizenrun/cards';
import type { CardContext } from '@citizenrun/cards';

import type { MapSheetProps } from '@/ui/components/map-sheet';

import { issueShortName } from './issue-short-name';
import { officeRowClosing, officeRowLine } from './office-row-parts';
import { officeWinLine, WIN_LINE_BUDGET } from './office-win-line';

/** One office of C-MapSheet's list. */
export type MapSheetOffice = MapSheetProps['offices'][number];

/**
 * An office as a row of the map's sheet: its tile, its lead issue with that issue's short name, the
 * row line every office row shares, the win line (what winning took and takes, or how the last
 * general election went until that is known), and the closing text with its flag. An office with
 * no next election known has no closing line. The lead issue is always filled; the screen drops it
 * outside the mode that shows it.
 */
export function presentMapSheetOffice(
  office: OfficeSummary,
  t: TFunction,
  ctx: CardContext,
): MapSheetOffice {
  const issueId = office.headlineIssueId ?? office.issues[0]?.issueId ?? null;
  const closing = officeRowClosing(office, t, ctx);
  return {
    id: office.id,
    illustration: illustrationFor(office.officeTypeId),
    issueId,
    issueName: issueId === null ? null : issueShortName(issueId, t),
    title: office.title,
    line: officeRowLine(office, t, ctx),
    win: officeWinLine(office, t, ctx, WIN_LINE_BUDGET.row),
    deadline:
      office.filingStatus === 'no_election'
        ? null
        : { flagLabel: closing.flagLabel, text: closing.text },
    href: `/office/${office.slug}`,
  };
}
