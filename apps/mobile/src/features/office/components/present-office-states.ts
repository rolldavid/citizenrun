import type { CardContext } from '@citizenrun/cards';
import { formatNumber } from '@citizenrun/shared';
import type { ElectorContestView, OfficeDetail, TFunction } from '@citizenrun/shared';
import { createElement } from 'react';

import type { TableProps } from '@/ui/components/table';
import type { DisplayValue } from '@/ui/display-value';
import { formatList, sourceDomain } from '@/ui/present';
import { size, space } from '@/ui/tokens';

import { OfficeResultWords } from './office-result-year';
import { OFFICE_TEST_IDS } from './office-test-ids';
import { plainProof } from './present-office';
import type { OfficePageActions } from './present-office';

const UNKNOWN: DisplayValue = { text: null, about: false };
const words = (text: string): DisplayValue => ({ text, about: false });

// The widest word of each column's head fits it. On a phone the names of the states take what is
// left of three columns; with room for a fourth the winners share it with them.
const NUMBER_WIDTH = size.target * 2 + space.x1;
const WINNER_WIDTH = size.target * 2 + space.x1;
/** From this width of the page's column the margin is a column of its own. */
const FOUR_COLUMNS = size.target * 10;

export type StateResultsProps =
  | { kind: 'not_known'; text: string }
  | { kind: 'table'; labels: { open: string; close: string }; table: TableProps };

/** 0 for the whole state, else the number of the congressional district. */
function districtOf(contest: ElectorContestView): number {
  return contest.unit === 'state' ? 0 : Number(contest.unit.slice('cd:'.length));
}

/**
 * How each state voted in the newest presidential election that has results, by the name of the
 * state; a state that chooses electors by district has a row for each under its own. The names
 * carry no party and no color. The margin is a column of its own where `width` has room for it, else
 * it goes with the winner; there is none for the Vice President, whom the electors alone choose. Says once that the results are not known where none is on file.
 */
export function presentStateResults(
  contests: OfficeDetail['electorContests'],
  t: TFunction,
  ctx: CardContext,
  page: Pick<OfficePageActions, 'openProof' | 'proofBind'>,
  width: number,
): StateResultsProps {
  const counted = contests.filter((contest) =>
    (contest.candidates ?? []).some((candidate) => candidate.winner),
  );
  const newest = counted.reduce(
    (day, each) => (each.electionDate > day ? each.electionDate : day),
    '',
  );
  if (newest === '') {
    return { kind: 'not_known', text: t('office:electoral.states.notKnown') };
  }
  const year = newest.slice(0, 4);
  const shown = counted.filter((contest) => contest.electionDate === newest);
  const split = new Set(shown.filter((each) => districtOf(each) > 0).map((each) => each.state));
  const rows = shown
    .map((contest) => ({
      contest,
      state: t(`common:state.${contest.state.toLowerCase()}`, { defaultValue: contest.state }),
      district: districtOf(contest),
    }))
    .sort((a, b) => a.state.localeCompare(b.state, ctx.locale) || a.district - b.district);
  const roomy = width >= FOUR_COLUMNS;
  const withMargin = roomy && shown.some((contest) => contest.marginPoints !== null);
  return {
    kind: 'table',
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
        {
          id: 'winner',
          header: t('office:electoral.states.winner'),
          ...(roomy ? {} : { width: WINNER_WIDTH }),
        },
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
      rows: rows.map(({ contest, state, district }) => {
        const winner = formatList(
          (contest.candidates ?? []).filter((each) => each.winner).map((each) => each.name),
          t,
        );
        const said = contest.certified
          ? winner
          : t('office:electoral.states.winnerUnofficial', { name: winner });
        const points = contest.marginPoints?.toFixed(1) ?? null;
        let place = state;
        if (district > 0) {
          place = t('office:electoral.states.district', { state, number: String(district) });
        } else if (split.has(contest.state)) {
          place = t('office:electoral.states.statewide', { state });
        }
        return {
          id: contest.id,
          cells: {
            state: createElement(OfficeResultWords, { text: place }),
            votes: words(formatNumber(contest.electoralVotes, ctx.locale)),
            winner: createElement(OfficeResultWords, {
              text:
                roomy || points === null
                  ? said
                  : t('office:electoral.states.winnerBy', { name: said, points }),
            }),
            ...(withMargin
              ? {
                  margin: points === null ? UNKNOWN : words(points),
                }
              : {}),
          },
          ...(sourceDomain(contest.sourceUrl) === null
            ? {}
            : {
                onPress: () => {
                  page.openProof(
                    plainProof(
                      {
                        label: t('office:electoral.states.row', { state: place, year }),
                        value:
                          contest.marginVotes === null
                            ? said
                            : t('office:electoral.states.wonBy', {
                                name: said,
                                count: contest.marginVotes,
                              }),
                        sourceUrl: contest.sourceUrl,
                        quote: null,
                        checkedAt: contest.checkedAt,
                        confidence: null,
                      },
                      t,
                      ctx,
                      page.proofBind(null),
                    ),
                  );
                },
              }),
        };
      }),
      testID: OFFICE_TEST_IDS.stateResults,
    },
  };
}
