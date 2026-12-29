import type { TFunction, WinPath, WinRecordTopic } from '@citizenrun/shared';
import { winLineText, winPathSentences } from '@citizenrun/shared/win-path';

import type { WinLineView } from '@/lib/view-models/win.types';

// Sentences of L-win-path (D-943, D-948): the shared templates render the facts the API sends, and
// nothing here words a value of its own.

/** The win path with only its record part, so L-win-path renders that part's sentences alone. */
function recordOnly(name: string | null, topic: WinRecordTopic): WinPath {
  const none = { sourceUrl: null, checkedAt: null };
  return {
    result: {
      status: 'not_shown',
      general: null,
      retention: null,
      turnout: null,
      conflict: false,
      checkUrl: null,
    },
    votes: {
      status: 'not_shown',
      votesToWin: null,
      votesLow: null,
      votesHigh: null,
      estimated: null,
      basis: null,
      ease: null,
      easeConfidence: null,
      decidedIn: null,
      openSeat: null,
      electionDate: null,
      electionKind: null,
      proof: none,
      checkUrl: null,
    },
    money: { status: 'not_shown', holders: [], benchmark: null, checkUrl: null },
    record: {
      status: 'known',
      personId: null,
      name,
      topics: [topic],
      recordHref: null,
      checkUrl: null,
    },
    ballot: {
      status: 'not_shown',
      electionDate: null,
      electionKind: null,
      deadline: null,
      filingStatus: 'dates_not_known',
      feeCents: null,
      signatures: null,
      whereToFile: null,
      conflict: false,
      proof: none,
      runPlanHref: null,
      obligations: [],
      support: [],
      checkUrl: null,
    },
  };
}

/**
 * L-win-path's record sentences for one person on one topic: how many items are listed (with a name to say it of), the newest ones, and the person's
 * own words.
 */
export function recordSentences(
  name: string | null,
  topic: WinRecordTopic,
  t: TFunction,
  locale: string,
): string[] {
  return winPathSentences(
    recordOnly(name, topic),
    { seats: 1, seatsKnown: true, title: '' },
    t,
    locale,
  ).record;
}

/**
 * The one line of a card or a row (L-win-path), of the office alone (D-1179); null for an office
 * whose line says nothing.
 */
export function presentWinLine(
  view: WinLineView | null,
  t: TFunction,
  locale: string,
): string | null {
  return view === null ? null : winLineText(view.line, view.seats, t, locale);
}
