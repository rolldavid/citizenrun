import { OpsSnapshotSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import { HostModesFileSchema } from '../lib/fetch/host-modes.ts';
import { loadSources } from '../lib/data-files.ts';
import { readSources } from '../lib/freshness.ts';
import { repoRoot } from '../lib/paths.ts';
import { fixtureContext } from '../owner-saves/__fixtures__/zz-fixtures.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  DOWN_HOST,
  QUEUED_HOST,
  WATCHED_PATH,
  writeCrawlAndFreshness,
} from './__fixtures__/zz-home.ts';
import { NEXT_CRAWL, NOW } from './__fixtures__/zz-inputs.ts';
import { buildOpsSnapshot, classifySourceRegister, opsStamp, snapshotLines } from './snapshot.ts';

describe('the ops snapshot', () => {
  it('opsStamp is the UTC second of the instant', () => {
    expect(opsStamp(new Date('2026-12-07T10:43:05.123Z'))).toBe('20261207T104305Z');
  });

  it('reads the newest freshness report, counts the crawl index by host and never keeps a page', async () => {
    const bucket = createMemoryBucket();
    await writeCrawlAndFreshness(bucket);
    const { snapshot, bytes } = await buildOpsSnapshot(fixtureContext(bucket, { now: NOW }), {
      repoRoot: repoRoot(),
    });
    expect(OpsSnapshotSchema.parse(snapshot)).toEqual(snapshot);
    expect(bytes).toBe(Buffer.byteLength(JSON.stringify(snapshot)));
    // The newest report only; a fresh or unscheduled source is not listed.
    expect(snapshot.sources).toEqual([
      {
        id: 'new-a',
        status: 'never_fetched',
        last_fetch: null,
        schedule_key: 'pipeline-filings.yml#filings',
      },
      { id: 'new-b', status: 'stale', last_fetch: '2026-12-06T01:00:00.000Z', schedule_key: null },
    ]);
    const unreachable = snapshot.blockers.find((row) => row.key === `unreachable:${DOWN_HOST}`);
    expect(unreachable).toMatchObject({
      evidence: { from: 'crawl_index', count: 2 },
      next_retry_at: NEXT_CRAWL,
      state: 'TN',
    });
    expect(snapshot.blockers.some((row) => row.key === 'unreachable:up.example.gov')).toBe(false);
    expect(
      snapshot.blockers.find((row) => row.key === `technical:${QUEUED_HOST}`)?.evidence,
    ).toEqual({
      from: 'fetch_queue',
      since: '2026-12-01T00:00:00.000Z',
      count: 1,
    });
    expect(JSON.stringify(snapshot)).not.toContain(WATCHED_PATH);
    // Nothing else in the home: not known yet.
    expect(snapshot.coverage).toBeNull();
    expect(snapshot.owner_saves).toBeNull();
    expect(snapshot.schedules.some((row) => row.workflow === 'pipeline-ops.yml')).toBe(true);
    // Every item of data/owner-saves.yaml is an owner-file blocker.
    expect(snapshot.blockers.filter((row) => row.kind === 'owner_file').length).toBeGreaterThan(0);
    const lines = snapshotLines({
      snapshot,
      bytes,
      keys: { dated: '', latest: '' },
      skippedBlockers: 0,
    });
    expect(lines[1]).toBe('sources not fresh: 2');
    expect(lines[3]).toBe('coverage states: not known yet');
  });

  it('reads the host modes into the blockers: a host flipped to browser-local is a follow-up', async () => {
    const bucket = createMemoryBucket();
    await bucket.putJson(
      bucketKeys.browserHostModes(),
      {
        'flipped.example.gov': {
          mode: 'browser-local',
          consecutive_challenges: 2,
          last_result: 'challenge',
          last_checked_at: '2026-12-06T02:37:00.000Z',
          since: '2026-12-06T02:37:00.000Z',
          strike_basis: 'challenge_page',
        },
        'struck-once.example.gov': {
          mode: 'browser',
          consecutive_challenges: 1,
          last_result: 'challenge',
          last_checked_at: '2026-12-06T02:37:00.000Z',
          since: '2026-12-06T02:37:00.000Z',
          strike_basis: 'challenge_page',
        },
      },
      HostModesFileSchema,
    );
    const { snapshot } = await buildOpsSnapshot(fixtureContext(bucket, { now: NOW }), {
      repoRoot: repoRoot(),
    });
    expect(
      snapshot.blockers.find((row) => row.key === 'technical:flipped.example.gov'),
    ).toMatchObject({
      kind: 'technical',
      action: 'follow_up_package',
      reason: 'flipped_browser_local',
      evidence: { from: 'host_registry', since: '2026-12-06T02:37:00.000Z', count: null },
    });
    expect(snapshot.blockers.some((row) => row.host === 'struck-once.example.gov')).toBe(false);
  });

  it('an invalid host-modes file is logged and read as none', async () => {
    const bucket = createMemoryBucket();
    await bucket.putBytes(
      bucketKeys.browserHostModes(),
      Buffer.from('{"flipped.example.gov":{"mode":"sideways"}}'),
      'application/json',
    );
    const { log, lines } = captureLogger();
    const { snapshot } = await buildOpsSnapshot(fixtureContext(bucket, { now: NOW, log }), {
      repoRoot: repoRoot(),
    });
    expect(snapshot.blockers.some((row) => row.host === 'flipped.example.gov')).toBe(false);
    expect(
      lines.some(
        (line) =>
          line.parsed.event === 'ops_snapshot.input_invalid' && line.parsed.input === 'host_modes',
      ),
    ).toBe(true);
  });

  it('an empty home gives null parts and still lists the schedules', async () => {
    const bucket = createMemoryBucket();
    const { snapshot } = await buildOpsSnapshot(fixtureContext(bucket), { repoRoot: repoRoot() });
    expect(snapshot.sources).toBeNull();
    expect(snapshot.coverage).toBeNull();
    expect(snapshot.owner_saves).toBeNull();
    expect(snapshot.schedules.length).toBeGreaterThan(20);
    expect(snapshot.source_dispositions?.length).toBeGreaterThan(300);
  });

  it('classifies every non-cron and filtered source register row including the 6 unscheduled hourly entries without counting forbidden sources as failed fetches', async () => {
    const allSources = await loadSources();
    const readEligible = await readSources();
    const cronCount = readEligible.filter((entry) => 'cron' in entry.schedule).length;

    const dispositions = classifySourceRegister({ allSources });
    // Every row outside active cron sources (non-cron read rows + filtered rows) is accounted for.
    expect(dispositions.length).toBe(allSources.length - cronCount);

    const byId = new Map(dispositions.map((row) => [row.id, row]));

    // Explicitly verify all 6 unscheduled hourly entries.
    for (const manualId of ['tx-sos', 'tx-2027-05-01', 'nh-sos', 'tn-sos']) {
      expect(byId.get(manualId), manualId).toMatchObject({
        id: manualId,
        cadence: 'hourly_in_filing_window',
        category: 'manual',
        automated_fetch_allowed: false,
      });
    }
    expect(byId.get('co-sos-primary')).toMatchObject({
      id: 'co-sos-primary',
      cadence: 'hourly_in_filing_window',
      category: 'delegated_to_parent',
      parent_source_id: 'co-sos',
      automated_fetch_allowed: false,
    });
    expect(byId.get('in-sos')).toMatchObject({
      id: 'in-sos',
      cadence: 'hourly_in_filing_window',
      category: 'missing_route',
      restricted: true,
      automated_fetch_allowed: false,
    });

    // Filtered rows (forbidden, link_only, adapter_none) carry explicit filter_reason and never allow automated fetches.
    const filtered = dispositions.filter((row) => row.category === 'filtered');
    expect(filtered.length).toBe(allSources.length - readEligible.length);
    for (const row of filtered) {
      expect(row.filter_reason).not.toBeNull();
      expect(row.automated_fetch_allowed).toBe(false);
    }

    // No restricted or manual entry is ever marked automated_fetch_allowed.
    for (const row of dispositions) {
      if (row.restricted || row.category === 'manual' || row.category === 'restricted') {
        expect(row.automated_fetch_allowed, row.id).toBe(false);
      }
    }
  });
});
