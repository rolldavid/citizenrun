import { filledAt } from '@citizenrun/shared';
import type { OfficeSummary, TFunction } from '@citizenrun/shared';
import { illustrationFor } from '@citizenrun/cards';
import type { CardContext } from '@citizenrun/cards';
import { officeRowClosing, officeRowLine } from '@citizenrun/shared/pages/office-row';

import type { MapSheetProps } from '@/ui/components/map-sheet';

import { issueShortName } from './issue-short-name';
import { officeRowWinLine } from './office-win-line';

/** One office of C-MapSheet's list. */
export type MapSheetOffice = MapSheetProps['offices'][number];

/**
 * An office as a row of the map's sheet: its tile, its lead issue with that issue's short name, the
 * row line every office row shares, the win line (what winning took and takes, or how the last
 * general election went until that is known), and the closing text with its flag. An office with
 * no next election known has no closing line; a party seat says where it is filled. The lead issue is always filled; the screen drops it
 * outside the mode that shows it.
 */
export function presentMapSheetOffice(
  office: OfficeSummary,
  t: TFunction,
  ctx: CardContext,
  /** The vote its filing day is for, where the caller says another vote beside it. */
  filedVote: string | null = null,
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
    win: officeRowWinLine(office, t, ctx),
    deadline:
      office.filingStatus === 'no_election' && filledAt(office) === null
        ? null
        : {
            flagLabel: closing.flagLabel,
            text: filedVote === null ? closing.text : `${closing.text} · ${filedVote}`,
          },
    href: `/office/${office.slug}`,
  };
}
