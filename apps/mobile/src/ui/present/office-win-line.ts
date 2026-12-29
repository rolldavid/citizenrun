import { sentOrNull } from '@citizenrun/shared';
import type { OfficeSummary, TFunction } from '@citizenrun/shared';
import { winLineText } from '@citizenrun/shared/win-path';
import type { CardContext } from '@citizenrun/cards';

import { winLineOf } from '@/lib/view-models/win';

import { presentLastResult } from './present-last-result';

/**
 * The win line of an office as a card or a row draws it (D-943): the last result, its turnout, the votes
 * to win and the filing day, as far as the API sends them, and nothing of the holder's money or record
 * (D-1179). It wraps where its room is short and is never cut. An office with no line yet says how its
 * last general election went, where that is known, and so does one whose government has ended (D-1111).
 */
export function officeWinLine(
  office: OfficeSummary,
  t: TFunction,
  ctx: CardContext,
): string | null {
  // Nobody can win an office whose government has ended: only how its last election went is said.
  const line = sentOrNull(office.endedOn) === null ? winLineOf(office) : null;
  return (
    (line === null ? null : winLineText(line, t, ctx.locale)) ?? presentLastResult(office, t, ctx)
  );
}

/**
 * The win line of a row: without the deadline, which the row's closing line gives with its date, so
 * that no row says one day twice.
 */
export function officeRowWinLine(
  office: OfficeSummary,
  t: TFunction,
  ctx: CardContext,
): string | null {
  const { ballot } = office.winLine;
  const said =
    ballot === null || office.filingDeadline === null
      ? office
      : { ...office, winLine: { ...office.winLine, ballot: { ...ballot, deadline: null } } };
  return officeWinLine(said, t, ctx);
}
