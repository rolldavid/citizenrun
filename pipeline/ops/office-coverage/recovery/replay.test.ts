import { rulesFor } from '@citizenrun/rules';
import { describe, expect, it } from 'vitest';
import { parseLocalCycles } from '../../../stages/expand/local-cycles.ts';
import type { LocalCycleRow } from '../../../stages/expand/local-cycles.ts';
import {
  AS_OF,
  NOW,
  OTHER_UNIT,
  capture,
  cycleRow,
  edition,
  groundedChecks,
  seat,
  supervisorRef,
} from './__fixtures__/zz-recovery.fixtures.ts';
import { applyRows, rowText } from './apply.ts';
import { traceCapture } from './derive.ts';
import { opportunityDelta, projectCycles } from './replay.ts';

const REFS = [
  supervisorRef(1),
  supervisorRef(2),
  supervisorRef(3),
  supervisorRef(4),
  supervisorRef(5),
  supervisorRef(1, OTHER_UNIT),
  supervisorRef(2, OTHER_UNIT),
];

// The other unit already has a grounded row; this unit has none.
const OTHER = cycleRow(1, 2024, { unit_key: OTHER_UNIT });
const FILE = `# Other Fixture County\n${rowText(OTHER)}\n`;

const CAPTURE = capture([
  edition('2018-06-05', [seat(2), seat(3)]),
  edition('2020-03-03', [seat(1), seat(4), seat(5)]),
  edition('2022-06-07', [seat(2), seat(3)]),
  edition('2024-03-05', [seat(1), seat(2, 'short'), seat(4), seat(5)]),
  edition('2026-06-02', [seat(2), seat(3)]),
]);

function project(rows: readonly LocalCycleRow[], grounded: readonly LocalCycleRow[]) {
  return projectCycles({
    state: 'CA',
    refs: REFS,
    rows,
    checks: groundedChecks(grounded),
    rules: rulesFor('CA'),
    today: AS_OF,
    now: NOW,
  });
}

function applied(text: string): { text: string; rows: LocalCycleRow[] } {
  const out = applyRows({
    text,
    state: 'CA',
    unitName: 'Fixture County',
    rows: traceCapture(CAPTURE, AS_OF).rows,
  });
  return { text: out.text, rows: parseLocalCycles(out.text, 'CA', 'data/local-cycles/ca.yaml') };
}

describe('the opportunity delta', () => {
  it('gives the five seats their elections and moves nothing else', () => {
    const before = project([OTHER], [OTHER]);
    const { rows } = applied(FILE);
    const after = project(rows, rows);
    const delta = opportunityDelta(before, after);
    expect(delta.offices_added).toEqual([]);
    expect(delta.offices_removed).toEqual([]);
    expect(delta.offices_before).toBe(7);
    expect(delta.offices_after).toBe(7);
    expect(delta.offices_changed).toEqual([]);
    expect(delta.offices_gaining).toEqual([1, 2, 3, 4, 5].map((n) => supervisorRef(n).slug));
    expect(delta.page_cycle_offices_before).toBe(1);
    expect(delta.page_cycle_offices_after).toBe(6);
    expect(delta.years_unknown_after).toBe(delta.years_unknown_before - 5);
    // The other unit's office keeps exactly its elections; its unlisted seat stays unknown.
    const other = supervisorRef(1, OTHER_UNIT).slug;
    expect(after.elections.get(other)).toEqual(before.elections.get(other));
    expect(after.elections.get(supervisorRef(2, OTHER_UNIT).slug)).toBeUndefined();
    // Districts 1, 4 and 5 are on the 2024 cycle (next election 2028) and districts 2 and 3 on
    // the 2026 cycle (2026 in the window plus their next scheduled 2030 election): the vacancy
    // contest of 2024 does not put District 2 on the 2028 ballot.
    const years = (n: number) => [
      ...new Set(
        delta.new_elections
          .filter((item) => item.office === supervisorRef(n).slug)
          .map((item) => item.date.slice(0, 4)),
      ),
    ];
    expect(years(1)).toEqual(['2028']);
    expect(years(4)).toEqual(['2028']);
    expect(years(2)).toEqual(['2026', '2030']);
    expect(years(3)).toEqual(['2026', '2030']);
    expect(delta.new_elections.length).toBe(delta.elections_after - delta.elections_before);
  });

  it('replays the same capture twice without a new office, election or changed id', () => {
    const first = applied(FILE);
    const second = applied(first.text);
    expect(second.text).toBe(first.text);
    const once = project(first.rows, first.rows);
    const twice = project(second.rows, second.rows);
    expect(twice).toEqual(once);
    const delta = opportunityDelta(once, twice);
    expect(delta.offices_added).toEqual([]);
    expect(delta.offices_gaining).toEqual([]);
    expect(delta.offices_changed).toEqual([]);
    expect(delta.elections_after).toBe(delta.elections_before);
    expect(twice.electionRows.map((row) => row.source_key)).toEqual(
      once.electionRows.map((row) => row.source_key),
    );
  });

  it('gains nothing until the new rows are grounded', () => {
    const before = project([OTHER], [OTHER]);
    const { rows } = applied(FILE);
    const ungrounded = project(rows, [OTHER]);
    const delta = opportunityDelta(before, ungrounded);
    expect(delta.offices_gaining).toEqual([]);
    expect(delta.elections_after).toBe(delta.elections_before);
    expect(ungrounded.counts.page_cycle_ungrounded).toBe(5);
  });

  it('creates no office for a seat that a boundary change renumbered', () => {
    const before = project([OTHER], [OTHER]);
    const renumbered = cycleRow(9, 2024);
    const after = project([OTHER, renumbered], [OTHER, renumbered]);
    expect(after.counts.page_cycle_unmatched).toBe(1);
    expect(after.offices).toEqual(before.offices);
    expect(opportunityDelta(before, after).offices_gaining).toEqual([]);
  });

  it('drops a page cycle that a result cycle contradicts, and lists the conflict', () => {
    const { rows } = applied(FILE);
    const result = {
      first: 2022,
      every: 4,
      citation: {
        citation: 'Fixture certified result',
        sourceUrl: 'https://example.test/zz/results/2022',
        quote: 'Fixture result.',
        validFrom: '2022-12-01',
        validTo: null,
      },
      result_key: 'result:fixture-2022-district-1',
      checked_at: NOW.toISOString(),
      basis: 'result' as const,
    };
    const after = projectCycles({
      state: 'CA',
      refs: REFS,
      rows,
      checks: groundedChecks(rows),
      resultCycles: new Map([[supervisorRef(1).slug, result]]),
      rules: rulesFor('CA'),
      today: AS_OF,
      now: NOW,
    });
    expect(after.conflicts.map((row) => row.row_key)).toEqual([supervisorRef(1).slug]);
    expect(after.elections.get(supervisorRef(1).slug)).toBeUndefined();
  });
});
