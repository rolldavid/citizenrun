import { createLogger } from '@citizenrun/shared';
import { civicPhotoKey } from '@citizenrun/shared/storage';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { diskReader } from '../../bundle/reader.ts';
import {
  createTestBoss,
  getTestBucket,
  getTestDb,
  getTestObject,
  listTestKeys,
  resetStorage,
} from '../../testing/index.ts';
import { createEnqueue } from '../../queue/enqueue.ts';
import type { Enqueue } from '../../queue/enqueue.ts';
import type { SeedContext } from '../index.ts';
import {
  SAMPLE_MANIFEST_PATH,
  loadSampleBundle,
  withoutNotifyEvents,
} from './020-sample-bundle.ts';
import { restorePowersAfterEach } from '../../testing/keep-powers.ts';

// The sample bundle holds power_phrases, which write the kept powers table.
restorePowersAfterEach();

// TEST-seed-sample-bundle (int:db): step 020 loads the committed sample through the loader.

const ANCHOR = new Date('2027-03-05T12:00:00.000Z');
// Loading the whole sample takes longer than the default case timeout.
const LOAD_TIMEOUT_MS = 300_000;

async function context(): Promise<SeedContext> {
  return {
    anchor: ANCHOR,
    media: await getTestBucket('media'),
    enqueue: createEnqueue(await createTestBoss()),
    log: createLogger({ service: 'api', level: 'error', sink: () => undefined }),
  };
}

async function one<T extends Record<string, unknown>>(query: ReturnType<typeof sql>): Promise<T> {
  const [row] = await getTestDb().execute<T>(query, 'objects');
  if (row === undefined) {
    throw new Error('Expected a row.');
  }
  return row;
}

async function count(query: ReturnType<typeof sql>): Promise<number> {
  return (await one<{ n: number }>(query)).n;
}

beforeEach(async () => {
  await resetStorage();
});

describe('020-sample-bundle', () => {
  it('loads the sample through the loader', { timeout: LOAD_TIMEOUT_MS }, async () => {
    const manifest = await diskReader(SAMPLE_MANIFEST_PATH).readManifest('manifest.json');
    const result = await loadSampleBundle(getTestDb(), await context());
    expect(result).not.toBe('already_loaded');
    const row = await one<{ status: string; kind: string }>(
      sql`select status, kind from data_bundles where version = ${manifest.version}`,
    );
    expect(row).toEqual({ status: 'loaded', kind: 'full' });
    // From revision 2 the manifest lists form PDFs beside the photos (B-assets).
    const photos = manifest.assets.filter((asset) => asset.kind === 'photo');
    expect(photos.length).toBeGreaterThan(0);
    for (const asset of photos) {
      const key = civicPhotoKey(asset.sha256);
      expect(await getTestObject('media', key), key).not.toBeNull();
    }
    expect((await listTestKeys('media', 'civic/photos/')).length).toBe(photos.length);
    const forms = manifest.assets.filter((asset) => asset.kind === 'form');
    for (const asset of forms) {
      const key = `civic/forms/${asset.sha256}.pdf`;
      expect(await getTestObject('media', key), key).not.toBeNull();
    }
    expect((await listTestKeys('media', 'civic/forms/')).length).toBe(forms.length);
  });

  it('a second run changes nothing', { timeout: LOAD_TIMEOUT_MS }, async () => {
    const db = getTestDb();
    const ctx = await context();
    await loadSampleBundle(db, ctx);
    const changes = await count(sql`select count(*)::int as n from bundle_changes`);
    const jobs = await count(sql`select count(*)::int as n from pgboss.job`);
    const offices = await count(sql`select count(*)::int as n from offices`);
    expect(await loadSampleBundle(db, ctx)).toBe('already_loaded');
    expect(await count(sql`select count(*)::int as n from bundle_changes`)).toBe(changes);
    expect(await count(sql`select count(*)::int as n from pgboss.job`)).toBe(jobs);
    expect(await count(sql`select count(*)::int as n from offices`)).toBe(offices);
    expect(await count(sql`select count(*)::int as n from data_bundles`)).toBe(1);
  });

  it('a row left rejected is loaded again', { timeout: LOAD_TIMEOUT_MS }, async () => {
    const db = getTestDb();
    const ctx = await context();
    const manifest = await diskReader(SAMPLE_MANIFEST_PATH).readManifest('manifest.json');
    await db.execute(
      sql`insert into data_bundles (id, version, kind, status)
          values ('019b76da-a800-7000-8000-000000000001'::uuid, ${manifest.version}, 'full', 'rejected')`,
    );
    const result = await loadSampleBundle(db, ctx);
    expect(result).not.toBe('already_loaded');
    const row = await one<{ id: string; status: string }>(
      sql`select id::text, status from data_bundles where version = ${manifest.version}`,
    );
    expect(row).toEqual({ id: '019b76da-a800-7000-8000-000000000001', status: 'loaded' });
    expect(await count(sql`select count(*)::int as n from offices`)).toBeGreaterThan(0);
  });

  // Milestone 8: the sample's filings become candidacies through the match core. Nothing here names
  // a count, slug or name of the sample: every expectation comes from its manifest.
  describe('filings', () => {
    async function sampleManifest() {
      return diskReader(SAMPLE_MANIFEST_PATH).readManifest('manifest.json');
    }

    async function matchStats(version: string) {
      return one<{
        matched_at: string | null;
        known: number | null;
        matched: number | null;
        created: number | null;
        queued: number | null;
      }>(
        sql`select stats ->> 'matched_at' as matched_at,
                   (stats -> 'match' ->> 'known')::int as known,
                   (stats -> 'match' ->> 'matched')::int as matched,
                   (stats -> 'match' ->> 'created')::int as created,
                   (stats -> 'match' ->> 'queued')::int as queued
            from data_bundles where version = ${version}`,
      );
    }

    it("the sample's filings become candidacies", { timeout: LOAD_TIMEOUT_MS }, async () => {
      const manifest = await sampleManifest();
      await loadSampleBundle(getTestDb(), await context());
      const withRows = manifest.filing_sources.filter((entry) => entry.rows > 0);
      for (const entry of withRows) {
        const n = await count(
          sql`select count(*)::int as n from candidacy_filings where source = ${entry.source}`,
        );
        expect(n, entry.source).toBeGreaterThan(0);
      }
      if (!manifest.files.some((file) => file.name === 'filings')) {
        expect(await count(sql`select count(*)::int as n from candidacy_filings`)).toBe(0);
      }
    });

    it('every staged filing is accounted for', { timeout: LOAD_TIMEOUT_MS }, async () => {
      const manifest = await sampleManifest();
      await loadSampleBundle(getTestDb(), await context());
      const filings = manifest.files.find((file) => file.name === 'filings')?.rows ?? 0;
      const stats = await matchStats(manifest.version);
      const accounted =
        (stats.known ?? 0) + (stats.matched ?? 0) + (stats.created ?? 0) + (stats.queued ?? 0);
      expect(accounted).toBe(filings);
      // The match drops the staged rows it read.
      expect(
        await count(
          sql`select count(*)::int as n from staging.bundle_rows
              where file in ('filings', 'results', 'filing_sources')`,
        ),
      ).toBe(0);
    });

    it('stats.matched_at is set', { timeout: LOAD_TIMEOUT_MS }, async () => {
      const manifest = await sampleManifest();
      await loadSampleBundle(getTestDb(), await context());
      const stats = await matchStats(manifest.version);
      expect(stats.matched_at).toBe(ANCHOR.toISOString());
    });

    it('the seed sends no new_candidacy notice', { timeout: LOAD_TIMEOUT_MS }, async () => {
      await loadSampleBundle(getTestDb(), await context());
      expect(
        await count(
          sql`select count(*)::int as n from pgboss.job
              where name = 'notify.event' and data ->> 'event' = 'new_candidacy'`,
        ),
      ).toBe(0);
      expect(
        await count(sql`select count(*)::int as n from pgboss.job where name = 'notify.event'`),
      ).toBe(0);
    });

    it(
      'a second run changes no candidacy and adds no row',
      { timeout: LOAD_TIMEOUT_MS },
      async () => {
        const db = getTestDb();
        const ctx = await context();
        await loadSampleBundle(db, ctx);
        const snapshot = sql`select
            (select count(*)::int from candidacies) as candidacies,
            (select count(*)::int from candidacy_filings) as filings,
            (select count(*)::int from unmatched_filings) as unmatched,
            (select count(*)::int from people) as people,
            (select count(*)::int from pgboss.job) as jobs,
            (select coalesce(md5(string_agg(c::text, ',' order by c.id)), '') from candidacies c)
              as candidacy_rows,
            (select coalesce(md5(string_agg(f::text, ',' order by f.filing_key)), '')
               from candidacy_filings f) as filing_rows`;
        const before = await one<Record<string, unknown>>(snapshot);
        expect(await loadSampleBundle(db, ctx)).toBe('already_loaded');
        expect(await one<Record<string, unknown>>(snapshot)).toEqual(before);
      },
    );

    it(
      'a loaded sample left unmatched is matched on the next run',
      { timeout: LOAD_TIMEOUT_MS },
      async () => {
        const db = getTestDb();
        const ctx = await context();
        const manifest = await sampleManifest();
        await loadSampleBundle(db, ctx);
        const candidacies = await count(sql`select count(*)::int as n from candidacies`);
        await db.execute(
          sql`update data_bundles set stats = stats - 'matched_at' where version = ${manifest.version}`,
        );
        expect(await loadSampleBundle(db, ctx)).toBe('already_loaded');
        expect((await matchStats(manifest.version)).matched_at).toBe(ANCHOR.toISOString());
        expect(await count(sql`select count(*)::int as n from candidacies`)).toBe(candidacies);
      },
    );
  });

  it('withoutNotifyEvents drops notify.event and forwards every other job', async () => {
    const sent: string[] = [];
    const recording: Enqueue = (name) => {
      sent.push(name);
      return Promise.resolve('job');
    };
    const filtered = withoutNotifyEvents(recording);
    expect(
      await filtered('notify.event', {
        event: 'new_candidacy',
        candidacyId: '019b76da-a800-7000-8000-000000000002',
        bundleId: '019b76da-a800-7000-8000-000000000001',
      } as never),
    ).toBeNull();
    expect(
      await filtered('filings.match', {
        bundleId: '019b76da-a800-7000-8000-000000000001',
        approved: true,
      }),
    ).toBe('job');
    expect(sent).toEqual(['filings.match']);
  });
});
