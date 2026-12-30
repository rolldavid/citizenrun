import type { CardContext } from '@citizenrun/cards';
import { formatNumber } from '@citizenrun/shared';
import type { ElectorContestView, OfficeDetail, TFunction } from '@citizenrun/shared';
import { formatList } from '@citizenrun/shared/pages/words';
import { createElement } from 'react';

import type { TableProps } from '@/ui/components/table';
import type { DisplayValue } from '@/ui/display-value';
import { size, space } from '@/ui/tokens';

import { OfficeResultWords } from './office-result-year';
import { OFFICE_TEST_IDS } from './office-test-ids';

const words = (text: string): DisplayValue => ({ text, about: false });

/** The widest word of the column's head fits it. */
export const NUMBER_WIDTH = size.target * 2 + space.x1;

/** One state, or one district of a state that chooses electors by district, in two lines. */
export type StateLine = {
  id: string;
  place: string;
  votes: string;
  /** Null before the vote and where it is not known: the state then has one line. */
  winner: string | null;
};

export type StateResultsProps = {
  labels: { open: string; close: string };
  /** For a screen with room for its columns. */
  table: TableProps;
  /** The same rows in two lines each, for a phone and for larger text. */
  lines: readonly StateLine[];
};

/** 0 for the whole state, else the number of the congressional district. */
function districtOf(contest: ElectorContestView): number {
  return contest.unit === 'state' ? 0 : Number(contest.unit.slice('cd:'.length));
}

/** Who won, and that the count is not certified; null where no source on file says. */
function winnerOf(contest: ElectorContestView, t: TFunction): string | null {
  const names = (contest.candidates ?? []).filter((each) => each.winner).map((each) => each.name);
  if (names.length === 0) {
    return null;
  }
  // Where the sources name two winners, none is named (D-1175).
  if ((contest.fieldMeta.candidates?.conflict ?? []).length > 0) {
    return null;
  }
  const name = formatList(names, t);
  return contest.certified ? name : t('office:electoral.states.winnerUnofficial', { name });
}

const stateName = (state: string, t: TFunction): string =>
  t(`common:state.${state.toLowerCase()}`, { defaultValue: state });

/**
 * The contests of one election by the name of the state, each with the name of its place: a state that
 * chooses electors by district has one for the whole state and one for each district.
 */
export function placesOf(
  contests: readonly ElectorContestView[],
  t: TFunction,
  { locale }: Pick<CardContext, 'locale'>,
): { contest: ElectorContestView; place: string }[] {
  const split = new Set(contests.filter((each) => districtOf(each) > 0).map((each) => each.state));
  return [...contests]
    .sort(
      (a, b) =>
        stateName(a.state, t).localeCompare(stateName(b.state, t), locale) ||
        districtOf(a) - districtOf(b),
    )
    .map((contest) => {
      const state = stateName(contest.state, t);
      const number = districtOf(contest);
      if (number > 0) {
        return {
          contest,
          place: t('office:electoral.states.district', { state, number: String(number) }),
        };
      }
      return {
        contest,
        place: split.has(contest.state) ? t('office:electoral.states.statewide', { state }) : state,
      };
    });
}

/**
 * How each state voted in the newest presidential election that has a winner on file, by the name of
 * the state. Every contest of that day has its row, so the electoral votes add up: a state that
 * chooses electors by district has one for each under its own, and one whose winner no source names
 * has them alone. The names carry no party and no color. There is no margin for the Vice President, whom the
 * electors alone choose. Null where no result is on file.
 */
export function presentStateResults(
  contests: OfficeDetail['electorContests'],
  t: TFunction,
  ctx: CardContext,
): StateResultsProps | null {
  const newest = contests
    .filter((contest) => winnerOf(contest, t) !== null)
    .reduce((day, each) => (each.electionDate > day ? each.electionDate : day), '');
  if (newest === '') {
    return null;
  }
  const year = newest.slice(0, 4);
  const shown = contests.filter((contest) => contest.electionDate === newest);
  const rows = placesOf(shown, t, ctx).map(({ contest, place }) => ({
    id: contest.id,
    place,
    votes: contest.electoralVotes,
    winner: winnerOf(contest, t),
    points: contest.marginPoints?.toFixed(1) ?? null,
  }));
  const withMargin = rows.some((row) => row.points !== null);
  return {
    labels: {
      open: t('office:electoral.states.show', { year }),
      close: t('office:electoral.states.hide'),
    },
    table: {
      caption: t('office:electoral.states.caption', { year }),
      columns: [
        { id: 'state', header: t('office:electoral.states.state') },
        {
          id: 'votes',
          header: t('office:electoral.states.votes'),
          numeric: true,
          width: NUMBER_WIDTH,
        },
        { id: 'winner', header: t('office:electoral.states.winner') },
        ...(withMargin
          ? [
              {
                id: 'margin',
                header: t('office:electoral.states.margin'),
                numeric: true,
                width: NUMBER_WIDTH,
              },
            ]
          : []),
      ],
      rows: rows.map(({ id, place, votes, winner, points }) => ({
        id,
        cells: {
          state: createElement(OfficeResultWords, { text: place }),
          votes: words(formatNumber(votes, ctx.locale)),
          // A state whose winner is not known shows its electoral votes alone.
          winner: winner === null ? null : createElement(OfficeResultWords, { text: winner }),
          ...(withMargin ? { margin: points === null ? null : words(points) } : {}),
        },
      })),
      testID: OFFICE_TEST_IDS.stateResults,
    },
    lines: rows.map(({ id, place, votes, winner, points }) => ({
      id,
      place,
      votes: t('office:electoral.states.votesOf', { count: votes }),
      winner:
        winner === null
          ? null
          : points === null
            ? winner
            : t('office:electoral.states.winnerBy', { name: winner, points }),
    })),
  };
}
