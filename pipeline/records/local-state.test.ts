import { describe, expect, it } from 'vitest';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { s09Context, scriptFetcher } from '../__fixtures__/s09/zz-s09.ts';
import { votesFixture } from './__fixtures__/local/zz-local.ts';
import {
  LEGISTAR_CLIENTS_STATE_KEY,
  LegistarClientsStateSchema,
  readClientsState,
  writeClientsState,
} from './local-state.ts';
import type { LegistarClientsState } from './local-state.ts';

const STATE: LegistarClientsState = {
  version: 1,
  clients: {
    'fixture-city': {
      main_body_id: '1',
      had_events: true,
      last_event_on: '2025-12-02',
      processed_on: '2025-12-20',
      backfill_before: '2025-10-08',
      backfill_done: false,
      head_marks: [{ event_id: '900', last_modified: '2025-12-10T10:00:00.500Z' }],
    },
  },
};

function context() {
  const bucket = createMemoryBucket();
  return {
    bucket,
    ctx: s09Context(
      bucket,
      scriptFetcher(bucket, () => undefined),
    ),
  };
}

describe('the client state', () => {
  it('the state parses and round-trips', async () => {
    const { ctx, bucket } = context();
    expect(LegistarClientsStateSchema.parse(STATE)).toEqual(STATE);
    await writeClientsState(ctx, STATE);
    expect(LEGISTAR_CLIENTS_STATE_KEY).toBe('pipeline-state/records/legistar-clients.json');
    expect(await bucket.head(LEGISTAR_CLIENTS_STATE_KEY)).not.toBeNull();
    expect(await readClientsState(ctx)).toEqual(STATE);
  });

  it('no name or vote value in it', async () => {
    const { ctx, bucket } = context();
    await writeClientsState(ctx, STATE);
    const bytes = await bucket.getBytes(LEGISTAR_CLIENTS_STATE_KEY);
    const text = Buffer.from(bytes ?? new Uint8Array()).toString('utf8');
    for (const vote of votesFixture('900', ['In Favor', 'Opposed', 'Absent(NV)'])) {
      expect(text).not.toContain(vote.person_name);
      expect(text).not.toContain(vote.value);
    }
    expect(() =>
      LegistarClientsStateSchema.parse({
        ...STATE,
        clients: {
          'fixture-city': { ...STATE.clients['fixture-city'], person_name: 'Fixture Member 1' },
        },
      }),
    ).toThrow();
  });

  it('an absent object reads as an empty state', async () => {
    const { ctx } = context();
    expect(await readClientsState(ctx)).toEqual({ version: 1, clients: {} });
  });
});
