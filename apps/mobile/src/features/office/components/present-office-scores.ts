import type { CardContext } from '@citizenrun/cards';
import {
  assertNever,
  formatDate,
  formatNumber,
  leanLabel,
  nobodyElseRan,
  partyLabel,
  resultPeople,
  resultSeatOf,
  seatsNotKnown,
  voteKindText,
} from '@citizenrun/shared';
import type { OfficeDetail, ResultSeat, ResultView, TFunction } from '@citizenrun/shared';
import { createElement } from 'react';

import { DEPTH_TEST_IDS, officeDepthOf } from '@/lib/view-models/depth';
import type { OfficeDepth, ResultDepth } from '@/lib/view-models/depth.types';
import type { LeanBarProps } from '@/ui/components/lean-bar';
import type { TableProps } from '@/ui/components/table';
import type { DisplayValue } from '@/ui/display-value';
import { formatList } from '@/ui/present';
import { size, space } from '@/ui/tokens';

import type { OfficeResultPeopleProps, ResultPersonRow } from './office-result-people';
import { OfficeResultWords, OfficeResultYear } from './office-result-year';
import { OFFICE_TEST_IDS } from './office-test-ids';
import { noVoteOf, presentNoVote } from './present-no-vote';

// SCR-office-slug: the wording of the past results and of how the district votes. Each turns the
// office into the props its block lays out; none reads a clock or a hook.

/** Words drawn as written: "about" stands before a number, never before a name or a sentence. */
function words(text: string): DisplayValue {
  return { text, about: false };
}

// ---------------------------------------------------------------------------------------------------
// Block 8: past results

// The columns whose words stand whole: a year with its kind, then a name and a margin said in
// words. The votes take the room that is left. Narrow screens stack the fields under each year.
const YEAR_WIDTH = size.target * 3 + space.x3;
const WORDS_WIDTH = size.target * 3 + space.x6;

/** "2024 general": the year of the election and what kind it was. */
export function resultYear(result: ResultView, t: TFunction): string {
  const year = result.electionDate.slice(0, 4);
  switch (result.kind) {
    case 'primary':
      return t('office:results.yearPrimary', { year });
    case 'primary_runoff':
      return t('office:results.yearPrimaryRunoff', { year });
    case 'general':
      return t('office:results.yearGeneral', { year });
    case 'general_runoff':
      return t('office:results.yearGeneralRunoff', { year });
    case 'special':
      return t('office:results.yearSpecial', { year });
    case 'retention':
      return t('office:results.yearRetention', { year });
    default:
      return assertNever(result.kind);
  }
}

/**
 * The seat a result is of, in plain words: "Ward 1", "Seat 2, short term". Null where the board voted
 * in one contest that day, and for a name nobody has words for.
 */
export function seatWords(result: ResultView, t: TFunction): string | null {
  const seat = resultSeatOf(result.seat);
  if (seat === null) {
    return null;
  }
  const words = seat.part === null ? null : seatPartWords(seat.part, t);
  if (words === null) {
    return t('office:results.seat.shortTerm');
  }
  return seat.shortTerm ? t('office:results.seat.partShortTerm', { seat: words }) : words;
}

function seatPartWords(part: NonNullable<ResultSeat['part']>, t: TFunction): string {
  if (part === 'at_large') {
    return t('office:results.seat.atLarge');
  }
  const { kind, label } = part;
  switch (kind) {
    case 'ward':
      return t('office:results.seat.ward', { label });
    case 'district':
      return t('office:results.seat.district', { label });
    case 'seat':
      return t('office:results.seat.seat', { label });
    case 'position':
      return t('office:results.seat.position', { label });
    case 'place':
      return t('office:results.seat.place', { label });
    case 'post':
      return t('office:results.seat.post', { label });
    default:
      return assertNever(kind);
  }
}

/** The names of who won, as the result was sent: a name is data and is never translated. */
export function winnerNames(result: ResultView, t: TFunction): string | null {
  const winners = (result.candidates ?? []).filter((candidate) => candidate.winner);
  return winners.length === 0
    ? null
    : formatList(
        winners.map((candidate) => candidate.name),
        t,
      );
}

/**
 * How a vote to keep the holder came out: the yes and the no votes, and whether the holder was
 * kept. Never "won" or "lost": nobody ran against anybody. Null where the counts are not known.
 */
function retentionWords(
  retention: NonNullable<ResultDepth['retention']>,
  t: TFunction,
  ctx: CardContext,
): string | null {
  if (retention.yes === null || retention.no === null) {
    return null;
  }
  const counts = {
    yes: formatNumber(retention.yes, ctx.locale),
    no: formatNumber(retention.no, ctx.locale),
  };
  if (retention.retained === null) {
    return t('office:results.retentionCounts', counts);
  }
  return retention.retained
    ? t('office:results.retained', counts)
    : t('office:results.notRetained', counts);
}

/** Turnout as a rate with what it is a rate of, in words: never a bare percentage (D-942 O-G). */
function turnoutWords(turnout: ResultTurnout, t: TFunction): string {
  switch (turnout.basis) {
    case 'registered':
      return t('office:results.turnoutRegistered', { rateBp: turnout.rateBp });
    case 'adults':
      return t('office:results.turnoutAdults', { rateBp: turnout.rateBp });
    default:
      return assertNever(turnout.basis);
  }
}

/** "General election, November 5, 2024"; a primary of one party names it: "Primary, Republican, ...". */
export function resultName(result: ResultView, t: TFunction, ctx: CardContext): string {
  const kind = voteKindText(result.kind, t);
  const date = formatDate(result.electionDate, ctx.locale, 'long');
  return result.party === null
    ? t('office:results.election', { kind, date })
    : t('office:results.electionParty', { kind, party: partyLabel(result.party, t), date });
}

/**
 * Everyone who ran in a past election, by votes: the name as the count wrote it, the party on a
 * ballot that named parties, the votes, and the share where the votes of all are known. Whoever won
 * is marked; of the others nothing is said. The lines of a count that name nobody are one last row.
 */
export function presentResultPeople(
  office: OfficeDetail,
  result: ResultView,
  t: TFunction,
  ctx: CardContext,
): OfficeResultPeopleProps {
  const { people, otherVotes, gap } = resultPeople(result);
  const figures = (
    votes: number | null,
    shareBp: number | null,
  ): Pick<ResultPersonRow, 'votes' | 'share'> => ({
    votes:
      votes === null
        ? null
        : t('office:results.personVotes', {
            count: votes,
            number: formatNumber(votes, ctx.locale),
          }),
    share: shareBp === null ? null : t('office:results.share', { shareBp }),
  });
  const won = seatsNotKnown(office) ? t('office:results.elected') : t('office:results.won');
  // The sheet says over the names that no vote was held. Of a list that is not the whole of the race
  // only that others ran is said, so the one person on it is not taken for the only one.
  let note: string | null = null;
  if (noVoteOf(result) === null) {
    if (gap === 'no_votes' && nobodyElseRan(result)) {
      note = t('office:results.uncontested');
    } else if (people.length === 1 && result.contested === true) {
      note = t('office:results.othersRan');
    }
  }
  return {
    unofficial: result.certified ? null : t('office:results.unofficial'),
    rows: [
      ...people.map(({ name, party, votes, winner, shareBp }, index) => ({
        key: `${String(index)}:${name}`,
        name,
        party: party === null || office.partisan === false ? null : partyLabel(party, t),
        outcome: winner ? won : null,
        ...figures(votes, shareBp),
      })),
      ...(otherVotes === null
        ? []
        : [
            {
              key: 'other',
              name: t('office:results.otherVotes'),
              party: null,
              outcome: null,
              ...figures(otherVotes.votes, otherVotes.shareBp),
            },
          ]),
    ],
    note,
    testID: OFFICE_TEST_IDS.resultPeople,
  };
}

/** The depth facts of one result. */
function resultDepthOf(depth: OfficeDepth, result: ResultView): ResultDepth | undefined {
  return depth.results.find((each) => each.resultId === result.id);
}

type ResultTurnout = Extract<NonNullable<ResultDepth['turnout']>, { disputed: null }>;

/** The turnout of a result; null where it is not known, and where two counts of the voters differ. */
function turnoutOf(depth: OfficeDepth, result: ResultView): ResultTurnout | null {
  const turnout = resultDepthOf(depth, result)?.turnout ?? null;
  return turnout === null || turnout.disputed !== null ? null : turnout;
}

/** Words of a result that stand whole in their cell: they wrap, and are never cut. */
function whole(text: string, testID?: string): ReturnType<typeof createElement> {
  return createElement(OfficeResultWords, testID === undefined ? { text } : { text, testID });
}

/**
 * The past results as a table, newest first as sent: the year, who won, by how many votes and how
 * many were cast. A result that is not certified says so beside its year (D-322). In a partisan
 * contest the winner's party stands after the name, as a word. A vote to keep the holder states
 * its yes and no votes in the margin's place. Where a result's turnout is known the table gains a
 * last column that states it with its basis; a row whose turnout is not known leaves it out. A row
 * opens everyone who ran.
 * Null for an office with no result loaded.
 */
export function presentResults(
  office: OfficeDetail,
  t: TFunction,
  ctx: CardContext,
  onOpen: (result: ResultView) => void,
  depth: OfficeDepth = officeDepthOf(office),
): TableProps | null {
  if (office.results.length === 0) {
    return null;
  }
  // A value that is not known leaves its cell empty, and a column of nothing else is not drawn.
  const count = (value: number | null): DisplayValue | null =>
    value === null ? null : words(formatNumber(value, ctx.locale));
  const withTurnout = office.results.some((result) => turnoutOf(depth, result) !== null);
  // A vote to keep the holder states its margin in words, so the column reads as words do.
  const marginInWords = office.results.some((result) => result.kind === 'retention');
  const columns: TableProps['columns'] = [
    { id: 'year', header: t('office:results.colYear'), width: YEAR_WIDTH },
    {
      id: 'winner',
      // With the number of seats not known, nobody is said to have won alone (D-1111).
      header: seatsNotKnown(office)
        ? t('office:results.colElected')
        : t('office:results.colWinner'),
      width: WORDS_WIDTH,
    },
    {
      id: 'margin',
      header: t('office:results.colMargin'),
      numeric: !marginInWords,
      width: WORDS_WIDTH,
    },
    { id: 'votes', header: t('office:results.colVotes'), numeric: true },
    ...(withTurnout
      ? [{ id: 'turnout', header: t('office:results.turnout'), width: WORDS_WIDTH }]
      : []),
  ];
  const rows: TableProps['rows'] = office.results.map((result) => {
    const year = resultYear(result, t);
    const seat = seatWords(result, t);
    const noVote = presentNoVote(result, t);
    const each = resultDepthOf(depth, result);
    const retention = result.kind === 'retention' ? (each?.retention ?? null) : null;
    const kept = retention === null ? null : retentionWords(retention, t, ctx);
    const names = winnerNames(result, t);
    const party = each?.winnerParty ?? null;
    // The party is a word after the name, and only where the ballot named parties.
    const winner =
      names !== null && party !== null && office.partisan === true
        ? t('office:results.winnerParty', { name: names, party: partyLabel(party, t) })
        : names;
    let winnerCell: TableProps['rows'][number]['cells'][string];
    if (result.kind === 'retention') {
      // Nobody wins a vote to keep the holder: the cell says what kind of vote it was.
      winnerCell = words(t('office:results.retentionVote'));
    } else if (winner === null) {
      winnerCell = null;
    } else {
      winnerCell = winner === names ? words(winner) : whole(winner);
    }
    let marginCell: TableProps['rows'][number]['cells'][string];
    if (result.kind === 'retention') {
      marginCell = kept === null ? null : whole(kept, DEPTH_TEST_IDS.officeResultRetention);
    } else {
      marginCell =
        result.contested === false
          ? words(
              nobodyElseRan(result)
                ? t('office:results.uncontested')
                : t('office:results.noneListed'),
            )
          : // A total of none is no count, so nothing is known of a margin.
            count(result.totalVotes === 0 ? null : result.marginVotes);
    }
    const turnout = turnoutOf(depth, result);
    return {
      id: result.id,
      cells: {
        year:
          result.certified && seat === null
            ? words(year)
            : createElement(OfficeResultYear, {
                year,
                ...(seat === null ? {} : { seat }),
                unofficial: result.certified ? null : t('office:results.unofficial'),
              }),
        winner: winnerCell,
        margin: marginCell,
        votes:
          noVote === null
            ? count(result.totalVotes === 0 ? null : result.totalVotes)
            : words(t('office:results.noVote.votes')),
        ...(withTurnout
          ? {
              turnout:
                turnout === null
                  ? null
                  : whole(turnoutWords(turnout, t), DEPTH_TEST_IDS.officeResultTurnout),
            }
          : {}),
      },
      // With nobody named there is nothing to open.
      ...(resultPeople(result).people.length === 0 || result.kind === 'retention'
        ? {}
        : {
            onPress: () => {
              onOpen(result);
            },
          }),
    };
  });
  return {
    columns: columns.filter(({ id }) => rows.some(({ cells }) => cells[id] !== null)),
    rows,
    caption: t('office:results.caption'),
    testID: OFFICE_TEST_IDS.results,
  };
}

// ---------------------------------------------------------------------------------------------------
// Block 9: how the district votes

export type LeanProps = {
  bar: LeanBarProps;
  /** The sentence a screen reader hears for the bar. */
  label: string;
  /** The seat is decided in the primary, not in November. */
  primaryDecides: boolean;
};

/**
 * How the district votes (L-lean-label): the bar, its label and whether the primary decides. The
 * two sides keep their ends, and the disc stands between them where the district votes (C-LeanBar).
 * Null for a nonpartisan office with no lean to show.
 */
export function presentLean(office: OfficeDetail, t: TFunction): LeanProps | null {
  const { lean } = office;
  if (office.partisan === false && lean.points === null) {
    return null;
  }
  const worded = leanLabel(lean.points, lean.basis, t);
  const label =
    worded === null ? t('office:lean.a11yUnknown') : t('office:lean.a11y', { lean: worded.text });
  return {
    bar: {
      points: lean.points,
      text: worded?.text ?? null,
      approximate: false,
      // Positive points lean Democratic: that word stands at the start end.
      leadingLabel: t('office:lean.moreDemocratic'),
      trailingLabel: t('office:lean.moreRepublican'),
      accessibilityLabel: label,
      testID: OFFICE_TEST_IDS.lean,
    },
    label,
    primaryDecides: office.decidedIn === 'primary',
  };
}

/** The newest past result in one line: "2024 general: Dana Cole"; null where it names no winner. */
export function presentNewestResult(office: OfficeDetail, t: TFunction): string | null {
  const [newest] = office.results;
  const name = newest === undefined || newest.kind === 'retention' ? null : winnerNames(newest, t);
  return newest === undefined || name === null
    ? null
    : t('common:ui.factRow.label', { label: resultYear(newest, t), value: name });
}
