import type { BElection } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { fixtureContext } from '../../extract/queue.fixtures.ts';
import { runStage } from '../../lib/runner.ts';
import type { StageId, StageModule } from '../../lib/runner.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { loadStateElections } from './elections-io.ts';

function election(officeKey: string, date: string): BElection {
  return {
    source_key: `${officeKey}|${date}|general|`,
    office_key: officeKey,
    election_date: date,
    kind: 'general',
    party: null,
    turnout_class: 'presidential_general',
    deadline_conflict: null,
    elects_outright: null,
    field_meta: {},
  };
}

/** A stage that writes `rows` as the state's `elections` file. */
function electionsStage(id: StageId, rows: readonly BElection[]): StageModule {
  return {
    id,
    milestone: 2,
    blockingChecks: [],
    states: () => Promise.resolve(['ZZ']),
    async run(_ctx, _state, opts) {
      return { files: [await opts.out.writeRows('elections', rows)], checks: [], datasets: {} };
    },
  };
}

describe('loadStateElections', () => {
  it('reads stage 2 elections, then stage 4 elections', async () => {
    const bucket = createMemoryBucket();
    const ctx = fixtureContext(bucket, { runId: 'elections-io-1' });
    const a = election('zz-fixture-state-u-s-senator-class-1', '2030-11-05');
    const b = election('zz-fixture-county-board-of-commissioners', '2028-11-07');
    await runStage(electionsStage('s04-expand', [b]), ctx, ['ZZ'], { dryRun: false });
    await runStage(electionsStage('s02-known', [a]), ctx, ['ZZ'], { dryRun: false });
    expect(await loadStateElections(ctx, 'ZZ')).toEqual([a, b]);
  });

  it('a state with neither output has no elections', async () => {
    const bucket = createMemoryBucket();
    const ctx = fixtureContext(bucket, { runId: 'elections-io-2' });
    expect(await loadStateElections(ctx, 'ZZ')).toEqual([]);
  });
});
