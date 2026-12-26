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
vi.mock('@/ui/components/mini-map-still', () => ({ miniMapText: (): null => null }));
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

/** The page's column on a wide window, and on the narrowest phone. */
const WIDE = 640;
const PHONE = 328;

function tableOf(contests: ElectorContestView[], openProof = vi.fn(), width = WIDE) {
  const bind = { onReport: null, onClose: () => undefined };
  const props: StateResultsProps = presentStateResults(
    contests,
    t,
    ctx,
    { openProof, proofBind: () => bind },
    width,
  );
  if (props.kind !== 'table') {
    throw new Error('no table');
  }
  return props;
}

/** What a cell says, drawn by the table or as given. */
function said(cell: unknown): string | null {
  return isValidElement<{ text: string }>(cell)
    ? cell.props.text
    : (cell as { text: string | null }).text;
}

const lines = (contests: ElectorContestView[]): (string | null)[][] =>
  tableOf(contests).table.rows.map((row) => Object.values(row.cells).map(said));

describe('the states of a presidential election', () => {
  it('stand by the name of the state, with its electoral votes, winner and margin', () => {
    const { table, labels } = tableOf(PRESIDENT);
    expect(labels).toEqual({ open: 'State by state, 2024', close: 'Hide the states' });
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

  it('say the margin with the winner on a phone, where a fourth column has no room', () => {
    const { table } = tableOf(PRESIDENT, vi.fn(), PHONE);
    expect(table.columns.map((column) => column.id)).toEqual(['state', 'votes', 'winner']);
    expect(Object.values(table.rows[0]?.cells ?? {}).map(said)).toEqual([
      'Alabama',
      '9',
      'Rowan Fixture-Ames, by 0.4 points',
    ]);
    // A district with no margin on file names its winner alone.
    const district = table.rows.find((row) => said(row.cells['state']) === 'Maine, district 1');
    expect(said(district?.cells['winner'])).not.toContain(', by');
  });

  it('give Maine and Nebraska a row for each district, under the state', () => {
    const all = lines(PRESIDENT);
    const at = all.findIndex(([state]) => state === 'Maine, statewide');
    expect(all.slice(at, at + 3).map(([state, votes]) => [state, votes])).toEqual([
      ['Maine, statewide', '2'],
      ['Maine, district 1', '1'],
      ['Maine, district 2', '1'],
    ]);
    expect(all[at + 1]?.[3]).toBeNull();
    expect(all.filter(([state]) => state?.startsWith('Nebraska'))).toHaveLength(4);
  });

  it('are those of the newest election with results, never of the one to come', () => {
    const next = PRESIDENT.slice(0, 1).map((contest) => ({
      ...contest,
      id: 'next',
      electionDate: '2028-11-07',
      candidates: null,
      marginPoints: null,
    }));
    const older = PRESIDENT.slice(0, 1).map((contest) => ({
      ...contest,
      id: 'older',
      electionDate: '2020-11-03',
    }));
    expect(tableOf([...next, ...older, ...PRESIDENT]).table.rows).toHaveLength(56);
    // The names of a ballot are no result.
    const named = next.map((contest) => ({
      ...contest,
      candidates: (PRESIDENT[0]?.candidates ?? []).map((each) => ({ ...each, winner: false })),
    }));
    expect(tableOf([...named, ...PRESIDENT]).table.rows).toHaveLength(56);
    const page = { openProof: vi.fn(), proofBind: vi.fn() };
    expect(presentStateResults(next, t, ctx, page, WIDE)).toEqual({
      kind: 'not_known',
      text: 'State results are not known yet.',
    });
  });

  it('have no margin for the Vice President, whom the electors alone choose', () => {
    const { table } = tableOf(contestsOf(fixtures.officeVicePresident));
    expect(table.columns.map((column) => column.id)).toEqual(['state', 'votes', 'winner']);
  });

  it('open the source of a state, and say what is not certified', () => {
    const openProof = vi.fn();
    const [first] = PRESIDENT;
    if (first === undefined) {
      throw new Error('no contest');
    }
    const [row] = tableOf([{ ...first, certified: false }], openProof).table.rows;
    row?.onPress?.();
    expect(openProof.mock.calls[0]?.[0]).toMatchObject({
      label: 'Alaska, 2024',
      value: 'Avery Fixture-Lindqvist, unofficial, by 1,200 votes',
      sources: [{ publisher: 'example.test' }],
    });
    expect(tableOf([{ ...first, sourceUrl: null }]).table.rows[0]?.onPress).toBeUndefined();
  });
});
