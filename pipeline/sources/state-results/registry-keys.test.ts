// Every registered results source stores its exports under a dataset id of the state it reads
// (storeIdOf), so a source that serves several states (Clarity, Enhanced Voting) keeps each state's
// exports apart and no state's run lists, reads or caches another state's. The exports are
// made-up bytes, one per registered source of every state.
import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../../env.ts';
import { NO_FETCHER, createRunContext } from '../../lib/runner.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { STATE_RESULTS_SOURCES } from './index.ts';
import { ExportSidecarSchema, exportKey, listStoredExports, storeIdOf } from './store.ts';
import type { StateResultsSource } from './types.ts';

const ENV: PipelineEnv = Object.freeze({
  DATA_BUCKET: 'fixture',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'fixture',
  DATA_SECRET_ACCESS_KEY: 'fixture',
  S3_FORCE_PATH_STYLE: true,
  LOG_LEVEL: 'error',
  PIPELINE_RUN_ID: 'fixture-run',
  FEC_API_KEY: null,
  PIPELINE_SCRATCH_URL: null,
  ANTHROPIC_API_KEY: null,
  AI_BUDGET_USD: null,
  AI_LABELS_BUDGET_USD: null,
  isCi: false,
});

const REGISTERED: readonly { readonly state: string; readonly source: StateResultsSource }[] =
  Object.entries(STATE_RESULTS_SOURCES).flatMap(([state, list]) =>
    list.map((source) => ({ state, source })),
  );

/** The states each source id is registered for. */
function statesBySourceId(): ReadonlyMap<string, readonly string[]> {
  const states = new Map<string, string[]>();
  for (const { state, source } of REGISTERED) {
    states.set(source.id, [...(states.get(source.id) ?? []), state]);
  }
  return states;
}

describe('the stored exports of the registered results sources', () => {
  it("every source's dataset id is its own state's, and no two sources of the register share one", () => {
    expect(REGISTERED.length).toBeGreaterThan(40);
    for (const { state, source } of REGISTERED) {
      // A source registered for a state reads that state.
      expect(source.state, `${state} ${source.id}`).toBe(state);
      expect(storeIdOf(source).startsWith(`${state.toLowerCase()}-`), `${state} ${source.id}`).toBe(
        true,
      );
    }
    const ids = REGISTERED.map(({ source }) => storeIdOf(source));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('a source registered for several states never stores under its id alone', () => {
    const several = [...statesBySourceId()]
      .filter(([, states]) => states.length > 1)
      .map(([id]) => id)
      .sort();
    expect(several).toEqual(expect.arrayContaining(['clarity-enr', 'enhanced-voting']));
    for (const { state, source } of REGISTERED) {
      if (!several.includes(source.id)) continue;
      expect(storeIdOf(source), `${state} ${source.id}`).toBe(
        `${state.toLowerCase()}-${source.id}`,
      );
    }
  });

  it("no source's listing returns another state's or another source's export", async () => {
    const bucket = createMemoryBucket();
    const ctx = createRunContext({
      env: ENV,
      now: new Date('2026-12-14T12:00:00.000Z'),
      bucket,
      fetcher: NO_FETCHER,
      log: captureLogger().log,
    });
    // One export per registered source, all of one election date, download date and file name.
    const keys = new Map<StateResultsSource, string>();
    for (const { state, source } of REGISTERED) {
      const key = exportKey(source, '2024-11-05', '2024-11-20', 'fixture.bin');
      const written = await bucket.putBytes(
        key,
        Buffer.from(`${state} ${source.id}`, 'utf8'),
        'application/octet-stream',
      );
      await bucket.putJson(
        `${key}.json`,
        {
          url: `https://example.test/${state}/${source.id}`,
          fetched_at: '2024-11-20T12:00:00.000Z',
          sha256: written.sha256,
          etag: null,
          last_modified: null,
          bytes: written.bytes,
        },
        ExportSidecarSchema,
      );
      keys.set(source, key);
    }
    expect(new Set(keys.values()).size).toBe(REGISTERED.length);
    for (const { state, source } of REGISTERED) {
      const listed = await listStoredExports(ctx, source);
      expect(
        listed.map((stored) => stored.objectKey),
        `${state} ${source.id}`,
      ).toEqual([keys.get(source)]);
    }
  });
});
