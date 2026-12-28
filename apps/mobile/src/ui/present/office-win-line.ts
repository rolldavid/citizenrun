import { sentOrNull } from '@citizenrun/shared';
import type { OfficeSummary, TFunction } from '@citizenrun/shared';
import type { CardContext } from '@citizenrun/cards';

import { winLineOf } from '@/lib/view-models/win';

import { presentLastResult } from './present-last-result';
import { presentWinLine } from './present-win';

/**
 * The most characters of a win line where it is drawn: about three lines of a card's meta block
 * and of a row's words on a phone at the default text size. With larger text the line wraps
 * further; it is never cut.
 */
export const WIN_LINE_BUDGET = { card: 150, row: 115 } as const;

type WinClause = 'result' | 'turnout' | 'votes' | 'money' | 'record';

/** The clauses a line too long for its place leaves out, in order: from the end, the ballot clause never. */
const LEFT_OUT_IN_ORDER: readonly WinClause[] = ['record', 'money', 'votes', 'turnout', 'result'];

/** The length of a line in characters as a reader counts them. */
function lengthOf(text: string): number {
  return Array.from(text).length;
}

/**
 * The win line of an office as a card or a row draws it (D-943, D-948): the clauses the API sends,
 * the holder's money and record included, worded by L-win-path. A line over `budget` leaves out
 * whole clauses from the end, the ballot clause last, so no figure is ever cut; a clause the API
 * sends null is never drawn. An office with no win line yet says how its last general election
 * went, where that is known, and so does one whose government has ended (D-1111).
 */
export function officeWinLine(
  office: OfficeSummary,
  t: TFunction,
  ctx: CardContext,
  budget: number,
): string | null {
  // Nobody can win an office whose government has ended: only how its last election went is said.
  const view = sentOrNull(office.endedOn) === null ? winLineOf(office) : null;
  let text = view === null ? null : presentWinLine(view, t, ctx.locale);
  if (view === null || text === null) {
    return presentLastResult(office, t, ctx);
  }
  let { line } = view;
  for (const clause of LEFT_OUT_IN_ORDER) {
    if (lengthOf(text) <= budget) {
      break;
    }
    if (line[clause] === null) {
      continue;
    }
    const shorter = { ...line, [clause]: null };
    const said = presentWinLine({ ...view, line: shorter }, t, ctx.locale);
    if (said === null) {
      // The last clause standing stays, whatever its length.
      break;
    }
    line = shorter;
    text = said;
  }
  return text;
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
  return officeWinLine(said, t, ctx, WIN_LINE_BUDGET.row);
}
