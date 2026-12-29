import type { CardContext } from '@citizenrun/cards';
import { formatNumber } from '@citizenrun/shared';
import type { OfficeDetail, TFunction } from '@citizenrun/shared';
import { createElement } from 'react';

import type { TableProps } from '@/ui/components/table';

import { OfficeResultWords } from './office-result-year';
import { OFFICE_TEST_IDS } from './office-test-ids';
import { NUMBER_WIDTH, absentStates, placesOf, sourcesOf } from './present-office-states';
import type { StateLine } from './present-office-states';

/** The states of one presidential election, as the page draws them. */
export type NextStatesProps = {
  labels: { open: string; close: string };
  /** For a screen with room for its columns. */
  table: TableProps;
  /** The same rows, a line each, for a phone and for larger text. */
  lines: readonly StateLine[];
  /** The states whose electoral votes are not on file; null when every state's are. */
  missing: string | null;
  /** The pages the electoral votes were read from, each once. */
  sources: readonly { text: string; url: string }[];
};

/**
 * How many electoral votes each state has in the presidential election to come, by the name of the
 * state. Nothing is said of who may win one. Null where that election or its states are not on file.
 */
export function presentNextStates(
  office: Pick<OfficeDetail, 'electoral'>,
  contests: OfficeDetail['electorContests'],
  t: TFunction,
  ctx: CardContext,
): NextStatesProps | null {
  const day = office.electoral?.electionDate ?? null;
  // Once a winner is on file the election is no longer the one to come.
  const shown = contests.filter((contest) => contest.electionDate === day);
  if (
    day === null ||
    shown.length === 0 ||
    shown.some(({ candidates }) => candidates?.some(({ winner }) => winner) === true)
  ) {
    return null;
  }
  const year = day.slice(0, 4);
  const rows = placesOf(shown, t, ctx).map(({ contest, place }) => ({
    id: contest.id,
    place,
    votes: contest.electoralVotes,
  }));
  const absent = absentStates(shown, t, ctx);
  return {
    labels: {
      open: t('office:electoral.nextStates.show', { year }),
      close: t('office:electoral.nextStates.hide'),
    },
    table: {
      caption: t('office:electoral.nextStates.caption', { year }),
      columns: [
        { id: 'state', header: t('office:electoral.states.state') },
        {
          id: 'votes',
          header: t('office:electoral.states.votes'),
          numeric: true,
          width: NUMBER_WIDTH,
        },
      ],
      rows: rows.map(({ id, place, votes }) => ({
        id,
        cells: {
          state: createElement(OfficeResultWords, { text: place }),
          votes: { text: formatNumber(votes, ctx.locale), about: false },
        },
      })),
      testID: OFFICE_TEST_IDS.nextStates,
    },
    lines: rows.map(({ id, place, votes }) => ({
      id,
      place,
      votes: t('office:electoral.states.votesOf', { count: votes }),
      winner: null,
    })),
    missing: absent === null ? null : t('office:electoral.nextStates.missing', { states: absent }),
    sources: sourcesOf(
      shown.map(({ fieldMeta }) => ({
        sourceUrl: fieldMeta.electoralVotes?.sourceUrl ?? null,
        checkedAt: fieldMeta.electoralVotes?.checkedAt ?? null,
      })),
      t,
      ctx,
    ),
  };
}
