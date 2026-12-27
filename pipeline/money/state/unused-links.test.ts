import { describe, expect, it } from 'vitest';
import { createRunContext, NO_FETCHER } from '../../lib/runner.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { BUILD_ENV } from '../build-testing.ts';
import { fakeEntries, fakeRepo } from './__fixtures__/fake/zz-fake-adapter.ts';
import { writeFakeNicknames, writeFakeStageInputs } from './__fixtures__/fake/zz-fake-stage.ts';
import { REVIEWED_LINKS_UNUSED_CHECK, runMoneyState } from './run.ts';

const NOW = '2026-06-01T12:00:00.000Z';

function makeCtx() {
  const bucket = createMemoryBucket();
  const { log, lines } = captureLogger();
  const ctx = createRunContext({
    env: { ...BUILD_ENV, PIPELINE_RUN_ID: 'unused-links-test' },
    now: new Date(NOW),
    bucket,
    fetcher: NO_FETCHER,
    log,
  });
  return {
    ctx,
    bucket,
    lines,
    events: (name: string) =>
      lines.map((line) => line.parsed).filter((entry) => entry['event'] === name),
  };
}

describe('unused reviewed state links audit', () => {
  it('logs every unused reviewed link without PII, emits summary metrics, and flags unused ratio above 5%', async () => {
    const { ctx, events } = makeCtx();
    await writeFakeStageInputs(ctx, 'ZZ');
    await writeFakeNicknames(ctx);

    const result = await runMoneyState(ctx, 'ZZ', {
      repoRoot: fakeRepo(),
      adapters: fakeEntries(),
    });
    expect(result.outcome).toBe('written');

    const unusedLogs = events('money_state.reviewed_link_unused');
    expect(unusedLogs).toEqual([
      expect.objectContaining({
        state: 'ZZ',
        filerId: 'ZZ-F-999',
        cycle: 2026,
        reason: 'filer_absent',
        personNamespace: 'openstates',
      }),
    ]);
    expect(JSON.stringify(unusedLogs)).not.toContain('Carl');
    expect(JSON.stringify(unusedLogs)).not.toContain('Fixtureman');

    const summaryLogs = events('money_state.reviewed_links');
    expect(summaryLogs).toEqual([
      expect.objectContaining({
        state: 'ZZ',
        reviewed: 4,
        used: 3,
        unused: 1,
        unusedRatio: 0.25,
        recoveredWithoutOffice: 0,
        filerAbsent: 1,
        personAbsent: 0,
        cycleInvalid: 0,
        noLinkRemoved: 0,
      }),
    ]);

    const check = result.result?.checks.find((c) => c.name === REVIEWED_LINKS_UNUSED_CHECK);
    expect(check).toMatchObject({
      name: REVIEWED_LINKS_UNUSED_CHECK,
      passed: false,
      detail: expect.stringContaining('unused=1/4 (25.0%)'),
    });
  });

  it('fails the state run when failOnUnusedLinks is configured and unused ratio exceeds 5%', async () => {
    const { ctx } = makeCtx();
    await writeFakeStageInputs(ctx, 'ZZ');
    await writeFakeNicknames(ctx);

    const result = await runMoneyState(ctx, 'ZZ', {
      repoRoot: fakeRepo(),
      adapters: fakeEntries(),
      failOnUnusedLinks: true,
    });
    expect(result.outcome).toBe('failed');
    expect(result.result?.checks).toContainEqual(
      expect.objectContaining({
        name: REVIEWED_LINKS_UNUSED_CHECK,
        passed: false,
      }),
    );
  });
});
