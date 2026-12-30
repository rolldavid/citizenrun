import { describe, expect, it } from 'vitest';
import type { StageMeta } from '../lib/runner.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { freezeCutoffManifest, writeCutoffManifest } from './cutoff-manifest.ts';
import {
  arrivalFromStageMeta,
  emptyEditionGuardState,
  evaluateEditionPromotion,
  reconcileLateArrivals,
  writeEditionGuardState,
  writeLateArrivalReport,
} from './late-arrival.ts';

function stageMeta(
  stage: StageMeta['stage'],
  state: string,
  finishedAt: string,
  sha: string,
  runId = 'run-1',
): StageMeta {
  return {
    stage,
    state,
    run_id: runId,
    started_at: finishedAt,
    finished_at: finishedAt,
    git_sha: null,
    files: [{ name: 'units', sha256: sha, rows: 42 }],
    checks: [{ name: stage, passed: true, detail: 'ok' }],
    datasets: {},
  };
}

describe('post-cutoff late arrival recovery and monotonic edition guard', () => {
  it('recovers a state finishing two hours after cutoff with a dropped trigger and prevents an older full bundle from overwriting a newer narrow update', async () => {
    const bucket = createMemoryBucket();
    const cutoffTime = new Date('2026-12-29T09:07:00.000Z');
    const cutoffEdition = '20261229T090700Z-full';

    // 1. Freeze cutoff manifest at 09:07Z: CA is complete, NJ missed cutoff and fell back to prior.
    const caMeta = stageMeta('s06-crawl', 'CA', '2026-12-29T08:40:00.000Z', 'a'.repeat(64));
    const njPriorMeta = stageMeta('s06-crawl', 'NJ', '2026-12-28T08:40:00.000Z', 'b'.repeat(64));
    const cutoff = freezeCutoffManifest({
      editionVersion: cutoffEdition,
      day: '2026-12-29',
      cutoffAt: cutoffTime,
      schemaVersion: 1,
      schemaRevision: 36,
      geometryVersion: '20261229T090700Z-geometry',
      districtMapVintage: '2026',
      scope: { kind: 'full' },
      expectedStates: ['CA', 'NJ'],
      previousValidRevision: '20261228T090700Z-full',
      stateInputs: [
        {
          state: 'CA',
          stageMetas: { 's06-crawl': caMeta },
          completeness: 'complete',
          reuseAgeDays: 0,
          previousValidRevision: '20261228T090700Z-full',
          reason: 'fresh',
        },
        {
          state: 'NJ',
          stageMetas: { 's06-crawl': njPriorMeta },
          completeness: 'reused',
          reuseAgeDays: 1,
          previousValidRevision: '20261228T090700Z-full',
          reason: 'late_after_cutoff',
        },
      ],
    });
    await writeCutoffManifest(bucket, cutoff);

    // Promote the 09:07Z full edition into the monotonic guard.
    const caCutoffSha = cutoff.states['CA']?.stage_digests['s06-crawl']?.sha256 ?? '';
    const njCutoffSha = cutoff.states['NJ']?.stage_digests['s06-crawl']?.sha256 ?? '';
    let guard = emptyEditionGuardState(cutoffTime);
    const fullPromote = evaluateEditionPromotion(
      guard,
      {
        kind: 'full',
        version: cutoffEdition,
        cutoffAt: cutoff.cutoff_at,
        publishedAt: '2026-12-29T09:30:00.000Z',
        cutoffManifestDigest: cutoff.manifest_digest,
        includedDigests: new Map([
          ['CA|s06-crawl', caCutoffSha],
          ['NJ|s06-crawl', njCutoffSha],
        ]),
      },
      new Date('2026-12-29T09:30:00.000Z'),
    );
    expect(fullPromote.allowed).toBe(true);
    if (!fullPromote.allowed) throw new Error('expected promotion');
    guard = fullPromote.nextState;

    // 2. Two hours after cutoff (11:07Z), NJ finishes its crawl, and its trigger is dropped.
    //    An intermediate older NJ arrival (10:15Z) is superseded by the final 11:07Z arrival,
    //    and CA's unchanged 08:40Z digest is recorded as already_in_cutoff.
    const checkTime = new Date('2026-12-29T11:10:00.000Z');
    const njIntermediate = stageMeta(
      's06-crawl',
      'NJ',
      '2026-12-29T10:15:00.000Z',
      'c'.repeat(64),
      'run-nj-mid',
    );
    const njLateFinal = stageMeta(
      's06-crawl',
      'NJ',
      '2026-12-29T11:07:00.000Z',
      'd'.repeat(64),
      'run-nj-final',
    );
    const lateReport = reconcileLateArrivals({
      cutoff,
      now: checkTime,
      arrivals: [
        arrivalFromStageMeta(caMeta, checkTime, false),
        arrivalFromStageMeta(njIntermediate, checkTime, true),
        arrivalFromStageMeta(njLateFinal, checkTime, true),
      ],
    });
    await writeLateArrivalReport(bucket, lateReport);

    expect(lateReport.scopes).toHaveLength(1);
    expect(lateReport.scopes[0]).toMatchObject({
      state: 'NJ',
      arrived_stages: ['s06-crawl'],
      rerun_stages: ['s10-derive'],
      affected_families: ['contests', 'fields', 'offices'],
      delivery_path: 'scoped_update',
      trigger_recovered: true,
    });
    expect(lateReport.superseded).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ state: 'CA', stage: 's06-crawl', reason: 'already_in_cutoff' }),
        expect.objectContaining({
          state: 'NJ',
          stage: 's06-crawl',
          reason: 'superseded_by_newer_arrival',
        }),
      ]),
    );

    // 3. Deliver NJ's missing work in a narrowly scoped update at 11:15Z.
    const njLateDigest = lateReport.scopes[0]?.digests['s06-crawl'] ?? '';
    expect(njLateDigest).toMatch(/^[0-9a-f]{64}$/);
    const scopedPromote = evaluateEditionPromotion(
      guard,
      {
        kind: 'scoped',
        version: '20261229T111500Z-scoped',
        states: ['NJ'],
        families: ['contests', 'fields', 'offices'],
        parentEdition: cutoffEdition,
        publishedAt: '2026-12-29T11:15:00.000Z',
        stageDigests: new Map([['NJ|s06-crawl', njLateDigest]]),
      },
      new Date('2026-12-29T11:15:00.000Z'),
    );
    expect(scopedPromote.allowed).toBe(true);
    if (!scopedPromote.allowed) throw new Error('expected scoped promotion');
    guard = scopedPromote.nextState;
    await writeEditionGuardState(bucket, guard);

    // 4. An older full bundle (cutoff 09:07Z or missing NJ's late digest) arrives later and tries
    //    to promote -> REFUSED by the monotonic guard so it NEVER undoes the narrow update!
    const staleFullReplay = evaluateEditionPromotion(
      guard,
      {
        kind: 'full',
        version: '20261229T112000Z-full',
        cutoffAt: '2026-12-29T10:00:00.000Z',
        publishedAt: '2026-12-29T11:20:00.000Z',
        cutoffManifestDigest: 'e'.repeat(64),
        includedDigests: new Map([
          ['CA|s06-crawl', caCutoffSha],
          ['NJ|s06-crawl', njCutoffSha],
        ]),
      },
      new Date('2026-12-29T11:20:00.000Z'),
    );
    expect(staleFullReplay).toEqual({
      allowed: false,
      reason: 'older_full_would_undo_scoped_update',
      conflictingVersions: ['20261229T111500Z-scoped'],
    });

    // 5. Next full edition that DOES incorporate NJ's late digest promotes cleanly and supersedes
    //    the narrow scoped update!
    const nextFullPromote = evaluateEditionPromotion(
      guard,
      {
        kind: 'full',
        version: '20261230T090700Z-full',
        cutoffAt: '2026-12-30T09:07:00.000Z',
        publishedAt: '2026-12-30T09:30:00.000Z',
        cutoffManifestDigest: 'f'.repeat(64),
        includedDigests: new Map([
          ['CA|s06-crawl', caCutoffSha],
          ['NJ|s06-crawl', njLateDigest],
        ]),
      },
      new Date('2026-12-30T09:30:00.000Z'),
    );
    expect(nextFullPromote.allowed).toBe(true);
    if (nextFullPromote.allowed) {
      expect(nextFullPromote.supersededScopedVersions).toEqual(['20261229T111500Z-scoped']);
      expect(nextFullPromote.nextState.active_full?.version).toBe('20261230T090700Z-full');
    }
  });
});
