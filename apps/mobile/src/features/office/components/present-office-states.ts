import type { CardContext } from '@citizenrun/cards';
import { STATE_CODES, formatNumber } from '@citizenrun/shared';
import type { ElectorContestView, OfficeDetail, TFunction } from '@citizenrun/shared';
import { createElement } from 'react';

import type { TableProps } from '@/ui/components/table';
import type { DisplayValue } from '@/ui/display-value';
import { formatList, sourceDomain, sourceLine } from '@/ui/present';
import { size, space } from '@/ui/tokens';

import { OfficeResultWords } from './office-result-year';
import { OFFICE_TEST_IDS } from './office-test-ids';

const UNKNOWN: DisplayValue = { text: null, about: false };
const words = (text: string): DisplayValue => ({ text, about: false });

/** The widest word of the column's head fits it. */
export const NUMBER_WIDTH = size.target * 2 + space.x1;

/** The states that choose electors: the fifty and the District of Columbia, which STATE_CODES lists first. */
const ELECTOR_STATES: readonly string[] = STATE_CODES.slice(0, 51);

/** One state, or one district of a state that chooses electors by district, in two lines. */
export type StateLine = {
  id: string;
  place: string;
  votes: string;
  /** Null before the vote: the state then has one line. */
  winner: string | null;
};

export type StateResultsProps =
  | { kind: 'not_known'; text: string }
  | {
      kind: 'known';
      labels: { open: string; close: string };
      /** For a screen with room for its columns. */
      table: TableProps;
      /** The same rows in two lines each, for a phone and for larger text. */
      lines: readonly StateLine[];
      /** The states with no result on file, said under the rows; null when every state has one. */
      missing: string | null;
      /** The pages the results were read from, each once. */
      sources: readonly { text: string; url: string }[];
    };

/** 0 for the whole state, else the number of the congressional district. */
function districtOf(contest: ElectorContestView): number {
  return contest.unit === 'state' ? 0 : Number(contest.unit.slice('cd:'.length));
}

/** Who won, with what is not settled about it; null where no source on file says. */
function winnerOf(contest: ElectorContestView, t: TFunction): string | null {
  const names = (contest.candidates ?? []).filter((each) => each.winner).map((each) => each.name);
  if (names.length === 0) {
    return null;
  }
  const name = formatList(names, t);
  if ((contest.fieldMeta.candidates?.conflict ?? []).length > 0) {
    return t('office:electoral.states.winnerDisputed', { name });
  }
  return contest.certified ? name : t('office:electoral.states.winnerUnofficial', { name });
}

/** Each page the contests cite once, with the earliest day one of them was checked at it. */
export function sourcesOf(
  contests: readonly Pick<ElectorContestView, 'sourceUrl' | 'checkedAt'>[],
  t: TFunction,
  ctx: CardContext,
): { text: string; url: string }[] {
  const checked = new Map<string, string | null>();
  for (const { sourceUrl, checkedAt } of contests) {
    if (sourceUrl === null || sourceDomain(sourceUrl) === null) {
      continue;
    }
    const known = checked.get(sourceUrl);
    checked.set(
      sourceUrl,
      known === undefined || (known !== null && checkedAt !== null && checkedAt < known)
        ? checkedAt
        : checkedAt === null
          ? null
          : known,
    );
  }
  return [...checked].map(([url, checkedAt]) => ({
    url,
    text:
      checkedAt === null
        ? (sourceDomain(url) ?? url)
        : sourceLine({ sourceUrl: url, checkedAt, ruleCitation: null }, t, ctx),
  }));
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

/** The names of the states that no contest stands for, as one list; null when each has one. */
export function absentStates(
  contests: readonly ElectorContestView[],
  t: TFunction,
  { locale }: Pick<CardContext, 'locale'>,
): string | null {
  const absent = ELECTOR_STATES.filter((state) => !contests.some((each) => each.state === state));
  return absent.length === 0
    ? null
    : formatList(
        absent.map((state) => stateName(state, t)).sort((a, b) => a.localeCompare(b, locale)),
        t,
      );
}

/**
 * How each state voted in the newest presidential election that has a winner on file, by the name of
 * the state. Every contest of that day has its row, so the electoral votes add up: a state that
 * chooses electors by district has one for each under its own, and one whose winner no source names
 * says so. The names carry no party and no color. There is no margin for the Vice President, whom the
 * electors alone choose. Says once that the results are not known where none is on file.
 */
export function presentStateResults(
  contests: OfficeDetail['electorContests'],
  t: TFunction,
  ctx: CardContext,
): StateResultsProps {
  const newest = contests
    .filter((contest) => winnerOf(contest, t) !== null)
    .reduce((day, each) => (each.electionDate > day ? each.electionDate : day), '');
  if (newest === '') {
    return { kind: 'not_known', text: t('office:electoral.states.notKnown') };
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
  const absent = absentStates(shown, t, ctx);
  return {
    kind: 'known',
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
          winner: winner === null ? UNKNOWN : createElement(OfficeResultWords, { text: winner }),
          // Where the winner is not known the row says so once.
          ...(withMargin
            ? { margin: points !== null ? words(points) : winner === null ? null : UNKNOWN }
            : {}),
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
          ? t('office:electoral.states.winnerNotKnown')
          : points === null
            ? winner
            : t('office:electoral.states.winnerBy', { name: winner, points }),
    })),
    missing: absent === null ? null : t('office:electoral.states.missing', { states: absent }),
    sources: sourcesOf(shown, t, ctx),
  };
}
