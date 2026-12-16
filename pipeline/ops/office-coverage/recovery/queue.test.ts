import { rulesFor } from '@citizenrun/rules';
import { describe, expect, it } from 'vitest';
import type { LocalCycleChecksFile } from '../../../stages/expand/local-cycles.ts';
import type { OfficeRefRow } from '../../../stages/shared/office-ref.ts';
import {
  AS_OF,
  NOW,
  OTHER_UNIT,
  cycleRow,
  groundedChecks,
  supervisorRef,
} from './__fixtures__/zz-recovery.fixtures.ts';
import { BlockedFileSchema, gapQueue } from './queue.ts';
import type { BlockedSource } from './queue.ts';
import { projectCycles } from './replay.ts';

const THIRD = 'census:990003';

function withPopulation(ref: OfficeRefRow, population: number | null): OfficeRefRow {
  return { ...ref, population };
}

const COUNCIL: OfficeRefRow = {
  ...supervisorRef(1, 'census:990010'),
  slug: 'zz-fixture-city-council-ward-1',
  identity: 'census:990010|city-council|ward:census:990010:ward-1',
  office_type_id: 'city-council',
  jurisdiction_kind: 'city',
  district_key: 'ward:census:990010:ward-1',
  population: 9000000,
};

const REFS: OfficeRefRow[] = [
  COUNCIL,
  ...[1, 2, 3].map((n) => withPopulation(supervisorRef(n), 500000)),
  ...[1, 2].map((n) => withPopulation(supervisorRef(n, OTHER_UNIT), 800000)),
  ...[1, 2].map((n) => withPopulation(supervisorRef(n, THIRD), null)),
  // An office on its unit's own district is not a by-district seat.
  {
    ...withPopulation(supervisorRef(9), 500000),
    slug: 'zz-at-large',
    district_key: 'census:990001',
  },
];

const GROUNDED = cycleRow(1, 2024);
const CHALLENGED = cycleRow(1, 2024, {
  unit_key: OTHER_UNIT,
  source_url: 'https://blocked.example.test/p',
});
const ROWS = [
  GROUNDED,
  CHALLENGED,
  cycleRow(2, 2024, { unit_key: OTHER_UNIT, source_url: 'https://blocked.example.test/p' }),
];

function checks(): LocalCycleChecksFile {
  const file = groundedChecks(ROWS);
  for (const [key, mark] of Object.entries(file.rows)) {
    if (key.startsWith(OTHER_UNIT)) {
      file.rows[key] = { ...mark, grounded: false, reason: 'challenge', checked_at: null };
    }
  }
  return file;
}

const RECORDED: BlockedSource = {
  state: 'CA',
  unit_key: THIRD,
  office_type_id: 'county-commission',
  host: 'refused.example.test',
  reason: 'refused',
  observed_on: '2026-12-01',
  retry_trigger: 'the page is saved by hand',
  next_owner: 'owner_queue',
};

function queue(blocked: readonly BlockedSource[] = [RECORDED]) {
  const rowsChecks = checks();
  const projection = projectCycles({
    state: 'CA',
    refs: REFS,
    rows: ROWS,
    checks: rowsChecks,
    rules: rulesFor('CA'),
    today: AS_OF,
    now: NOW,
  });
  return gapQueue({ state: 'CA', refs: REFS, rows: ROWS, checks: rowsChecks, projection, blocked });
}

describe('gapQueue', () => {
  it('ranks county bodies first, then by population, with each gap and its blocker', () => {
    const rows = queue();
    expect(rows.map((row) => [row.rank, row.unit_key, row.status])).toEqual([
      [1, OTHER_UNIT, 'blocked'],
      [2, 'census:990001', 'ready'],
      [3, THIRD, 'blocked'],
      [4, 'census:990010', 'ready'],
    ]);
    // The grounded seat has its elections and drops out; the at-large office is not listed.
    expect(rows[1]?.seats.map((item) => [item.seat, item.gap])).toEqual([
      ['district-2', 'no_row'],
      ['district-3', 'no_row'],
    ]);
    expect(rows[0]?.seats.map((item) => [item.gap, item.reason])).toEqual([
      ['row_ungrounded', 'challenge'],
      ['row_ungrounded', 'challenge'],
    ]);
    expect(rows[0]?.blocker).toMatchObject({ host: 'blocked.example.test', reason: 'challenge' });
    expect(rows[2]?.blocker).toEqual({
      host: 'refused.example.test',
      reason: 'refused',
      observed_on: '2026-12-01',
      retry_trigger: 'the page is saved by hand',
      next_owner: 'owner_queue',
    });
    expect(rows[2]?.population).toBeNull();
  });

  it('is the same queue every time, and a recorded block is per unit and office type', () => {
    expect(queue()).toEqual(queue());
    const unblocked = queue([]);
    expect(unblocked.find((row) => row.unit_key === THIRD)?.status).toBe('ready');
  });

  it('reads a blocked file and refuses an unknown owner or reason', () => {
    const file = { schema_version: 1, sources: [RECORDED] };
    expect(BlockedFileSchema.safeParse(file).success).toBe(true);
    const owner = { ...file, sources: [{ ...RECORDED, next_owner: 'someone' }] };
    expect(BlockedFileSchema.safeParse(owner).success).toBe(false);
    const reason = { ...file, sources: [{ ...RECORDED, reason: 'slow' }] };
    expect(BlockedFileSchema.safeParse(reason).success).toBe(false);
  });
});
