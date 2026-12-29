import { createI18n } from '@citizenrun/shared';
import type { ElectorContestView, TFunction } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { isValidElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import * as fixtures from '@/features/office/view-models/office.fixtures';
import type { OfficeViewModel } from '@/features/office/view-models/office.types';

import { presentStateResults } from './present-office-states';
import type { StateResultsProps } from './present-office-states';

// The presenter is pure; the parts its imports load draw only on a page or a phone.
vi.mock('@/ui/components/flag', () => ({ Flag: (): null => null }));
vi.mock('@/ui/components/text', () => ({ Text: (): null => null }));
vi.mock('@/ui/components/office-tile', () => ({ OfficeTile: (): null => null }));
vi.mock('./office-result-year', () => ({ OfficeResultWords: (): null => null }));

const t = createI18n().getFixedT('en') as unknown as TFunction;
const ctx = { locale: 'en', now: new FakeClock('2026-11-15T17:00:00.000Z').now() };

function contestsOf(vm: OfficeViewModel): ElectorContestView[] {
  if (vm.status !== 'ready') {
    throw new Error('the fixture is not a ready state');
  }
  return vm.data.office.electorContests;
}

const PRESIDENT = contestsOf(fixtures.officePresident);

function resultsOf(contests: ElectorContestView[]): StateResultsProps {
  const props = presentStateResults(contests, t, ctx);
  if (props === null) {
    throw new Error('no results');
  }
  return props;
}

/** What a cell says, drawn by the table or as given; null for one that says nothing. */
function said(cell: unknown): string | null {
  return isValidElement<{ text: string }>(cell)
    ? cell.props.text
    : ((cell as { text: string | null } | null)?.text ?? null);
}

const lines = (contests: ElectorContestView[]): (string | null)[][] =>
  resultsOf(contests).table.rows.map((row) => Object.values(row.cells).map(said));

describe('the states of a presidential election', () => {
  it('stand by the name of the state, with its electoral votes, winner and margin', () => {
    const { table, labels } = resultsOf(PRESIDENT);
    expect(labels).toEqual({ open: 'How each state voted, 2024', close: 'Hide the states' });
    expect(table.columns.map((column) => column.header)).toEqual([
      'State',
      'Electoral votes',
      'Winner',
      'Margin, in points',
    ]);
    const all = lines(PRESIDENT);
    // 51 rows, and one for each district of Maine and Nebraska.
    expect(all).toHaveLength(56);
    // Alaska's code sorts before Alabama's; its name does not.
    expect(all.slice(0, 2)).toEqual([
      ['Alabama', '9', 'Rowan Fixture-Ames', '0.4'],
      ['Alaska', '3', 'Avery Fixture-Lindqvist', '0.1'],
    ]);
  });

  it('stand in two lines each on a phone: the electoral votes in words, the margin with the winner', () => {
    const { lines: phone } = resultsOf(PRESIDENT);
    expect(phone).toHaveLength(56);
    expect(phone[0]).toMatchObject({
      place: 'Alabama',
      votes: '9 electoral votes',
      winner: 'Rowan Fixture-Ames, by 0.4 points',
    });
    expect(phone.filter(({ place }) => place.startsWith('Maine'))).toMatchObject([
      { place: 'Maine, statewide', votes: '2 electoral votes' },
      {
        place: 'Maine, district 1',
        votes: '1 electoral vote',
        winner: null,
      },
      { place: 'Maine, district 2', winner: null },
    ]);
  });

  it('give Maine and Nebraska a row for each district, whose winner no source names', () => {
    const all = lines(PRESIDENT);
    const at = all.findIndex(([state]) => state === 'Maine, statewide');
    expect(all.slice(at, at + 3)).toEqual([
      ['Maine, statewide', '2', expect.any(String), expect.any(String)],
      ['Maine, district 1', '1', null, null],
      ['Maine, district 2', '1', null, null],
    ]);
    expect(all.filter(([state]) => state?.startsWith('Nebraska'))).toHaveLength(4);
    // Such a row has its electoral votes alone, and no words for the rest.
    const { rows } = resultsOf(PRESIDENT).table;
    expect(rows[at + 1]?.cells['winner']).toBeNull();
    expect(rows[at + 1]?.cells['margin']).toBeNull();
  });

  it.each([
    ['President', PRESIDENT],
    ['Vice President', contestsOf(fixtures.officeVicePresident)],
  ])('add up to the 538 electors of the %s', (_, contests) => {
    const sum = lines(contests).reduce((total, [, votes]) => total + Number(votes), 0);
    expect(sum).toBe(538);
  });

  it('are those of the newest election with a winner, never of the one to come', () => {
    const next = PRESIDENT.map((contest) => ({
      ...contest,
      id: `next-${contest.id}`,
      electionDate: '2028-11-07',
      candidates: null,
      marginPoints: null,
    }));
    const older = PRESIDENT.slice(0, 1).map((contest) => ({
      ...contest,
      id: 'older',
      electionDate: '2020-11-03',
    }));
    const { table, labels } = resultsOf([...next, ...older, ...PRESIDENT]);
    expect(labels.open).toBe('How each state voted, 2024');
    expect(table.rows.map((row) => row.id).sort()).toEqual(PRESIDENT.map(({ id }) => id).sort());
    // The names of a ballot are no result.
    const named = next.map((contest) => ({
      ...contest,
      candidates: (PRESIDENT[0]?.candidates ?? []).map((each) => ({ ...each, winner: false })),
    }));
    expect(resultsOf([...named, ...PRESIDENT]).labels.open).toBe('How each state voted, 2024');
    expect(presentStateResults(next, t, ctx)).toBeNull();
  });

  it('are the states on file, with no word of the others', () => {
    const some = PRESIDENT.filter((contest) => !['OH', 'AK', 'DC'].includes(contest.state));
    const props = resultsOf(some);
    expect(props.lines).toHaveLength(53);
    expect(JSON.stringify(props.lines)).not.toMatch(/Ohio|not known/u);
  });

  it('have no margin for the Vice President, whom the electors alone choose', () => {
    const { table, lines: phone } = resultsOf(contestsOf(fixtures.officeVicePresident));
    expect(table.columns.map((column) => column.id)).toEqual(['state', 'votes', 'winner']);
    expect(phone[0]?.winner).toBe('Casey Fixture-Moss');
  });

  it('say what is not certified and name no winner the sources differ on', () => {
    const [first, second] = PRESIDENT;
    if (first === undefined || second === undefined) {
      throw new Error('no contest');
    }
    expect(lines([{ ...first, certified: false }])[0]?.[2]).toBe(
      'Avery Fixture-Lindqvist, unofficial',
    );
    const meta = {
      sourceUrl: 'https://example.test/one',
      quote: null,
      confidence: 'low',
      checkedAt: null,
      ruleCitation: null,
      asOf: null,
      stale: false,
      secondSourceUrl: 'https://example.test/two',
      conflict: [{ value: 'other', sourceUrl: 'https://example.test/two', checkedAt: null }],
    } as unknown as NonNullable<ElectorContestView['fieldMeta']['candidates']>;
    const differing = { ...first, fieldMeta: { candidates: meta } };
    expect(lines([differing, second]).filter((row) => row[2] === null)).toHaveLength(1);
    // With nobody named at all there is no table of states.
    expect(presentStateResults([differing], t, ctx)).toBeNull();
  });

  it('are rows to read, none of them a stop, with nothing of where they were read', () => {
    const { table, ...rest } = resultsOf(PRESIDENT);
    expect(table.rows.every((row) => row.onPress === undefined && row.href === undefined)).toBe(
      true,
    );
    expect(JSON.stringify(rest)).not.toMatch(/checked|example\.test/iu);
  });
});
