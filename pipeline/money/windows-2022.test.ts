// The 2021-22 period loaded (PIPE-money-windows; L-45): the links of a `ccl22` row and the
// person cycles `buildWindows` writes from them, with the window rules unchanged.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseMoneyLegislators } from './inputs.ts';
import { buildLinks } from './links.ts';
import { LegislatorSchema } from './types.ts';
import type { CclRow, CmRow, Legislator } from './types.ts';
import { buildWindows } from './windows.ts';
import type { WindowInputs } from './windows.ts';
import { FIXTURE_NOW } from './windows.fixtures.ts';

const DIR = join(import.meta.dirname, '__fixtures__', 'windows');
const SENATORS = await parseMoneyLegislators(
  readFileSync(join(DIR, 'legislators-current-senators.csv'), 'utf8'),
);
const HOUSE_MEMBER = LegislatorSchema.parse(
  (JSON.parse(readFileSync(join(DIR, 'zz-race.json'), 'utf8')) as { incumbent: unknown }).incumbent,
);
const WITH_2022 = [2022, 2024, 2026];
const WITHOUT_2022 = [2024, 2026];

function class3Senator(): Legislator {
  const found = SENATORS.find((s) => s.bioguideId === 'B001267');
  if (found === undefined || found.senateClass !== 3) {
    throw new Error('the fixture class 3 senator is missing');
  }
  return found;
}

/** A fixture committee of the person's candidate id in each cycle, linked by `ccl` with `designation`. */
function committee(
  candidateId: string,
  committeeId: string,
  cycles: readonly number[],
  designation: 'P' | 'D',
): { ccl: CclRow[]; cm: CmRow[] } {
  const type = designation === 'D' ? 'Q' : candidateId.startsWith('S') ? 'S' : 'H';
  return {
    ccl: cycles.map((cycle, i) => ({
      cycle,
      candidateId,
      candidateElectionYear: cycle,
      fecElectionYear: cycle,
      committeeId,
      committeeType: type,
      designation,
      linkageId: `99${String(cycle)}${String(i)}`,
    })),
    cm: cycles.map((cycle) => ({
      cycle,
      committeeId,
      name: `FIXTURE COMMITTEE ${committeeId}`,
      designation,
      type,
      filingFrequency: 'Q',
      orgType: null,
      connectedOrgName: null,
      candidateId: designation === 'D' ? null : candidateId,
    })),
  };
}

/** The person cycles of `legislators` on a build whose loaded cycles are `cycles`. */
function personCycles(
  legislators: Legislator[],
  committees: { ccl: CclRow[]; cm: CmRow[] }[],
  cycles: readonly number[],
) {
  const ccl = committees.flatMap((c) => c.ccl);
  const cm = committees.flatMap((c) => c.cm);
  const links = buildLinks(
    {
      legislators,
      filedCandidates: [],
      cn: [],
      ccl,
      cm,
      links: [],
      loadedCycles: cycles,
      previous: [],
    },
    FIXTURE_NOW,
  );
  const loaded = new Set(cycles);
  const inputs: WindowInputs = {
    cycles,
    currentCycle: 2026,
    today: '2026-11-15',
    legislators,
    officeholders: [],
    filedCandidates: [],
    elections: [],
    certifiedSenate: new Set(),
    specials: [],
    links: links.rows,
    unregistered: new Set(),
    checked: new Map(),
    candidateSummaries: new Map(),
    ccl: ccl.filter((row) => loaded.has(row.cycle)),
    cm: new Map(
      cm
        .filter((row) => loaded.has(row.cycle))
        .map((row) => [`${String(row.cycle)}|${row.committeeId}`, row]),
    ),
    rows: [],
    now: FIXTURE_NOW,
  };
  return buildWindows(inputs).personCycles;
}

describe('the 2021-22 period in the windows', () => {
  it('a class 3 senator on a build with cycles 2022, 2024 and 2026 has no window_gap for 2022', () => {
    const senator = class3Senator();
    const id = senator.fecIds[0] ?? '';
    const rows = personCycles(
      [senator],
      [committee(id, 'C99220001', [2022, 2024, 2026], 'P')],
      WITH_2022,
    );
    expect(rows.map((p) => [p.cycle, p.coverage, p.window_first_cycle, p.seat_class])).toEqual([
      [2022, 'covered', 2022, 3],
      [2024, 'covered', 2022, 3],
      [2026, 'covered', 2022, 3],
    ]);
    expect(rows.some((p) => p.coverage === 'window_gap')).toBe(false);
    // The 2022 period's campaign is its P link in ccl22.
    expect(rows[0]?.linked_committees).toEqual([
      { committee_id: 'C99220001', designation: 'P', link_kind: 'campaign' },
    ]);
    expect(rows[0]?.candidate_ids).toEqual([id]);
  });

  it('the same senator on a build without 2022 gets window_gap for 2022', () => {
    const senator = class3Senator();
    const id = senator.fecIds[0] ?? '';
    const rows = personCycles(
      [senator],
      [committee(id, 'C99220001', [2022, 2024, 2026], 'P')],
      WITHOUT_2022,
    );
    expect(rows.map((p) => [p.cycle, p.coverage, p.window_first_cycle])).toEqual([
      [2022, 'window_gap', 2022],
      [2024, 'covered', 2022],
      [2026, 'covered', 2022],
    ]);
  });

  it("a House member's window stays the current period when 2022 is loaded", () => {
    const id = HOUSE_MEMBER.fecIds[0] ?? '';
    const rows = personCycles(
      [HOUSE_MEMBER],
      [committee(id, 'C99220002', [2022, 2024, 2026], 'P')],
      WITH_2022,
    );
    // Loading 2022 adds the member's 2022 person cycle; the current window does not reach back.
    expect(rows.map((p) => p.cycle)).toEqual([2022, 2024, 2026]);
    const current = rows.find((p) => p.cycle === 2026);
    expect(current?.window_first_cycle).toBe(2026);
    expect(current?.coverage).toBe('covered');
    expect(rows.find((p) => p.cycle === 2022)?.coverage).toBe('covered');
    // On a build without 2022 the current row is the same.
    const before = personCycles(
      [HOUSE_MEMBER],
      [committee(id, 'C99220002', [2022, 2024, 2026], 'P')],
      WITHOUT_2022,
    );
    expect(before.map((p) => p.cycle)).toEqual([2024, 2026]);
    expect(before.find((p) => p.cycle === 2026)).toEqual(current);
  });

  it('a class 3 senator with no P or A link in 2022 reads no_committee_link for 2022, not window_gap', () => {
    const senator = class3Senator();
    const id = senator.fecIds[0] ?? '';
    const rows = personCycles(
      [senator],
      [
        committee(id, 'C99220001', [2024, 2026], 'P'),
        // A leadership PAC linked in 2022 is not a campaign link.
        committee(id, 'C99220003', [2022], 'D'),
      ],
      WITH_2022,
    );
    expect(rows.map((p) => [p.cycle, p.coverage])).toEqual([
      [2022, 'no_committee_link'],
      [2024, 'covered'],
      [2026, 'covered'],
    ]);
    expect(rows[0]?.linked_committees).toEqual([
      { committee_id: 'C99220003', designation: 'D', link_kind: 'leadership_pac' },
    ]);
  });
});
