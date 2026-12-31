import { gunzipSync } from 'node:zlib';
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import type { S3Client } from '@aws-sdk/client-s3';
import {
  captureLogs,
  captureStatements,
  getTestBucket,
  getTestDb,
  getTestObject,
  insertCandidacy,
  insertDataBundle,
  insertElection,
  insertMoneySurfaceFixture,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertPost,
  insertUser,
  listTestKeys,
  putTestObject,
  resetStorage,
  statementsNamingFeatureTables,
} from '@citizenrun/db/testing';
import { FakeClock } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Bucket } from '../../lib/storage.ts';
import { runJob } from '../../testing/job.ts';
import type { RunJobOverrides } from '../../testing/job.ts';
import { PermanentJobError } from '../types.ts';
import { sitemapBuild } from './sitemap-build.ts';

// TEST-sitemap and the job cases of J-sitemap.build, over the test `media` bucket.

const PUBLIC_URL = 'https://app.example.test';
const RUN_AT = '2027-03-01T08:20:00.000Z';

class FixtureNetworkError extends Error {
  override readonly name = 'FixtureNetworkError';
}

type Send = (...args: Parameters<S3Client['send']>) => Promise<unknown>;

/** The media bucket with a client that records every write, copy and delete, and can fail one put. */
async function recordingMedia(options: { failFirstPut?: boolean } = {}): Promise<{
  bucket: Bucket;
  events: string[];
}> {
  const media = await getTestBucket('media');
  const real = media.client;
  const events: string[] = [];
  let failPut = options.failFirstPut === true;
  const send: Send = async (...args) => {
    const [command] = args;
    if (command instanceof PutObjectCommand) {
      if (failPut) {
        failPut = false;
        throw new FixtureNetworkError('fixture network failure');
      }
      events.push(`put ${command.input.Key ?? ''} ${command.input.ContentType ?? ''}`);
    } else if (command instanceof DeleteObjectsCommand) {
      for (const object of command.input.Delete?.Objects ?? []) {
        events.push(`delete ${object.Key ?? ''}`);
      }
    } else if (command instanceof DeleteObjectCommand) {
      events.push(`delete ${command.input.Key ?? ''}`);
    } else if (command instanceof CopyObjectCommand) {
      events.push(`copy ${command.input.Key ?? ''}`);
    }
    return (real.send as Send).apply(real, args);
  };
  const client = new Proxy(real, {
    get(target, property): unknown {
      return property === 'send' ? send : (Reflect.get(target, property, target) as unknown);
    },
  });
  return { bucket: { client, bucket: media.bucket }, events };
}

async function run(overrides: RunJobOverrides = {}): ReturnType<typeof runJob> {
  return runJob(sitemapBuild, {}, { clock: new FakeClock(RUN_AT), ...overrides });
}

async function partText(name: string): Promise<string> {
  const bytes = await getTestObject('media', `sitemaps/${name}`);
  expect(bytes, name).not.toBeNull();
  return gunzipSync(bytes ?? new Uint8Array()).toString('utf8');
}

async function indexText(): Promise<string> {
  const bytes = await getTestObject('media', 'sitemaps/sitemap.xml');
  expect(bytes).not.toBeNull();
  return new TextDecoder().decode(bytes ?? new Uint8Array());
}

function locs(xml: string): string[] {
  return [...xml.matchAll(/<loc>([^<]*)<\/loc>/g)].map((match) => match[1] ?? '');
}

function urls(xml: string): { loc: string; lastmod: string }[] {
  return [...xml.matchAll(/<url><loc>([^<]*)<\/loc><lastmod>([^<]*)<\/lastmod><\/url>/g)].map(
    (match) => ({ loc: match[1] ?? '', lastmod: match[2] ?? '' }),
  );
}

/**
 * A placeholder office, never listed, with one election per call, so candidacies and seats add no
 * listed office of their own.
 */
async function hiddenSeat(elections = 1): Promise<{ officeId: string; electionIds: string[] }> {
  const db = getTestDb();
  const office = await insertOffice(db, { placeholder: true });
  const electionIds: string[] = [];
  for (let n = 0; n < elections; n += 1) {
    // One contest per date.
    const electionDate = `2027-1${String(n)}-03`;
    electionIds.push((await insertElection(db, { officeId: office.id, electionDate })).id);
  }
  return { officeId: office.id, electionIds };
}

function byId<T extends { id: string }>(rows: readonly T[]): T[] {
  return [...rows].sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
}

/** Two live offices, a retired and a placeholder one; six people of which two are listed. */
async function seedMixed(): Promise<{
  liveOffices: { id: string; slug: string; changedAt: Date }[];
  listedPeople: { id: string; slug: string }[];
  userHandle: string;
  postId: string;
}> {
  const db = getTestDb();
  const liveOffices = [
    await insertOffice(db, { changedAt: new Date('2027-01-05T23:30:00.000Z') }),
    await insertOffice(db, { changedAt: new Date('2027-02-10T01:00:00.000Z') }),
  ];
  await insertOffice(db, { retiredAt: new Date('2027-01-01T00:00:00.000Z') });
  // The placeholder office holds every election and seat below.
  const seat = await hiddenSeat();
  const officeId = seat.officeId;
  const electionId = seat.electionIds[0] ?? '';

  const candidate = await insertPerson(db);
  await insertCandidacy(db, { personId: candidate.id, electionId });
  const holder = await insertPerson(db);
  await insertOfficeholder(db, { personId: holder.id, officeId, until: null });
  const former = await insertPerson(db);
  await insertOfficeholder(db, { personId: former.id, officeId, until: '2026-01-03' });
  const rosterOnly = await insertPerson(db, { rosterOnly: true });
  await insertCandidacy(db, { personId: rosterOnly.id, electionId });
  const merged = await insertPerson(db, { mergedInto: candidate.id });
  await insertCandidacy(db, { personId: merged.id, electionId });
  const retired = await insertPerson(db, { retiredAt: new Date('2027-01-01T00:00:00.000Z') });
  await insertCandidacy(db, { personId: retired.id, electionId });

  const user = await insertUser(db);
  const post = await insertPost(db, { authorId: user.id });
  return {
    liveOffices,
    listedPeople: [candidate, holder],
    userHandle: user.handle ?? '',
    postId: post.id,
  };
}

beforeEach(async () => {
  await resetStorage();
});

describe('J-sitemap.build', () => {
  it('offices and candidates only', async () => {
    const seeded = await seedMixed();
    const result = await run();
    expect(result.outcome).toBe('completed');

    const offices = urls(await partText('offices-0001.xml.gz'));
    expect(offices).toEqual(
      byId(seeded.liveOffices).map((office) => ({
        loc: `${PUBLIC_URL}/office/${office.slug}`,
        lastmod: office.changedAt.toISOString().slice(0, 10),
      })),
    );
    const people = locs(await partText('people-0001.xml.gz'));
    expect(people).toEqual(
      byId(seeded.listedPeople).map((person) => `${PUBLIC_URL}/c/${person.slug}`),
    );
    for (const loc of [...offices.map((entry) => entry.loc), ...people]) {
      expect(loc).not.toMatch(/\/u\/|\/p\//);
      expect(loc).not.toContain(seeded.postId);
    }
    expect(await listTestKeys('media', 'sitemaps/')).toEqual([
      'sitemaps/offices-0001.xml.gz',
      'sitemaps/pages-0001.xml.gz',
      'sitemaps/people-0001.xml.gz',
      'sitemaps/records-0001.xml.gz',
      'sitemaps/sitemap.xml',
    ]);
    const built = captureLogs().lines.filter((line) => line.parsed.event === 'sitemap.built');
    expect(
      built.map((line) => [
        line.parsed.offices,
        line.parsed.people,
        line.parsed.records,
        line.parsed.parts,
      ]),
    ).toEqual([[2, 2, 2, 4]]);
  });

  it('the landing and Explore have a part of their own, with no date', async () => {
    expect((await run()).outcome).toBe('completed');
    expect(await partText('pages-0001.xml.gz')).toBe(
      '<?xml version="1.0" encoding="UTF-8"?>\n' +
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
        `<url><loc>${PUBLIC_URL}/</loc></url>\n` +
        `<url><loc>${PUBLIC_URL}/explore</loc></url>\n` +
        '</urlset>\n',
    );
  });

  it("a person's lastmod is the newest candidacy", async () => {
    const db = getTestDb();
    const seat = await hiddenSeat(2);
    const candidate = await insertPerson(db, { createdAt: new Date('2026-05-01T12:00:00.000Z') });
    await insertCandidacy(db, {
      personId: candidate.id,
      electionId: seat.electionIds[0] ?? '',
      createdAt: new Date('2026-08-02T12:00:00.000Z'),
    });
    await insertCandidacy(db, {
      personId: candidate.id,
      electionId: seat.electionIds[1] ?? '',
      createdAt: new Date('2026-11-20T23:59:00.000Z'),
    });
    const holder = await insertPerson(db, { createdAt: new Date('2026-04-07T03:00:00.000Z') });
    await insertOfficeholder(db, { personId: holder.id, officeId: seat.officeId, until: null });

    expect((await run()).outcome).toBe('completed');
    const people = urls(await partText('people-0001.xml.gz'));
    const expected = new Map([
      [`${PUBLIC_URL}/c/${candidate.slug}`, '2026-11-20'],
      [`${PUBLIC_URL}/c/${holder.slug}`, '2026-04-07'],
    ]);
    expect(new Map(people.map((entry) => [entry.loc, entry.lastmod]))).toEqual(expected);
  });

  it('the record pages that show have a part of their own, dated by their load', async () => {
    const db = getTestDb();
    const fixture = await insertMoneySurfaceFixture(db);
    await db.execute(sql`delete from data_bundles where kind in ('money', 'records')`);
    const load = (
      kind: 'money' | 'records',
      loadedAt: string,
      status: 'loaded' | 'rejected' = 'loaded',
    ): Promise<unknown> =>
      insertDataBundle(db, {
        kind,
        status,
        version: `${loadedAt.replace(/[-:]/g, '').slice(0, 15)}Z-${kind}`,
        loadedAt: new Date(loadedAt),
      });
    await load('money', '2027-01-02T05:00:00.000Z');
    await load('money', '2027-02-14T23:59:00.000Z');
    await load('money', '2027-02-20T05:00:00.000Z', 'rejected');
    await load('records', '2027-02-16T05:00:00.000Z');

    const { result, statements } = await captureStatements(() => run());
    expect(result.outcome).toBe('completed');
    const listed = urls(await partText('records-0001.xml.gz'));
    expect(listed).toEqual([
      ...fixture.personSlugs.map((slug) => ({
        loc: `${PUBLIC_URL}/c/${slug}/funding`,
        lastmod: '2027-02-14',
      })),
      { loc: `${PUBLIC_URL}/committees/${fixture.fecId}`, lastmod: '2027-02-14' },
      // The two method pages say how both kinds are counted.
      { loc: `${PUBLIC_URL}/how-we-count`, lastmod: '2027-02-16' },
      { loc: `${PUBLIC_URL}/corrections`, lastmod: '2027-02-16' },
    ]);
    expect(locs(await indexText()).at(-1)).toBe(`${PUBLIC_URL}/sitemaps/records-0001.xml.gz`);
    const built = captureLogs().lines.filter((line) => line.parsed.event === 'sitemap.built');
    expect(built.map((line) => line.parsed.records)).toEqual([listed.length]);

    // CTL-109: the job names a money or record table in its one marked read of paths only.
    const feature = statementsNamingFeatureTables(statements);
    expect(feature).toHaveLength(1);
    expect(feature[0]).toMatch(/^\/\* sitemap-record-paths \*\//);
  });

  it('the record part goes when its pages stop showing', async () => {
    const db = getTestDb();
    await insertMoneySurfaceFixture(db);
    expect((await run()).outcome).toBe('completed');
    expect(await listTestKeys('media', 'sitemaps/')).toContain('sitemaps/records-0001.xml.gz');

    await db.execute(
      sql`update app_flags set enabled = false where key in ('funding_on', 'records_on')`,
    );
    expect((await run()).outcome).toBe('completed');
    expect(await listTestKeys('media', 'sitemaps/')).not.toContain('sitemaps/records-0001.xml.gz');
    expect(await indexText()).not.toContain('records-');
  });

  it('the index is written after every part', async () => {
    await seedMixed();
    const recording = await recordingMedia();
    const result = await run({ media: recording.bucket });
    expect(result.outcome).toBe('completed');
    expect(recording.events).toEqual([
      'put sitemaps/pages-0001.xml.gz application/gzip',
      'put sitemaps/offices-0001.xml.gz application/gzip',
      'put sitemaps/people-0001.xml.gz application/gzip',
      'put sitemaps/records-0001.xml.gz application/gzip',
      'put sitemaps/sitemap.xml application/xml',
    ]);
    const index = await indexText();
    expect(index).toBe(
      '<?xml version="1.0" encoding="UTF-8"?>\n' +
        '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
        `<sitemap><loc>${PUBLIC_URL}/sitemaps/pages-0001.xml.gz</loc><lastmod>2027-03-01</lastmod></sitemap>\n` +
        `<sitemap><loc>${PUBLIC_URL}/sitemaps/offices-0001.xml.gz</loc><lastmod>2027-03-01</lastmod></sitemap>\n` +
        `<sitemap><loc>${PUBLIC_URL}/sitemaps/people-0001.xml.gz</loc><lastmod>2027-03-01</lastmod></sitemap>\n` +
        `<sitemap><loc>${PUBLIC_URL}/sitemaps/records-0001.xml.gz</loc><lastmod>2027-03-01</lastmod></sitemap>\n` +
        '</sitemapindex>\n',
    );
  });

  it('a shrink deletes stale parts after the index', async () => {
    await seedMixed();
    const stale = new TextEncoder().encode('stale');
    await putTestObject('media', 'sitemaps/offices-0002.xml.gz', stale, 'application/gzip');
    await putTestObject('media', 'sitemaps/offices-0003.xml.gz', stale, 'application/gzip');
    await putTestObject('media', 'sitemaps/notes.txt', stale, 'text/plain');
    const recording = await recordingMedia();

    expect((await run({ media: recording.bucket })).outcome).toBe('completed');

    const indexAt = recording.events.indexOf('put sitemaps/sitemap.xml application/xml');
    expect(indexAt).toBeGreaterThan(-1);
    for (const key of ['sitemaps/offices-0002.xml.gz', 'sitemaps/offices-0003.xml.gz']) {
      expect(recording.events.indexOf(`delete ${key}`), key).toBeGreaterThan(indexAt);
    }
    expect(recording.events.filter((event) => event.startsWith('delete '))).toHaveLength(2);
    expect(await listTestKeys('media', 'sitemaps/')).toEqual([
      'sitemaps/notes.txt',
      'sitemaps/offices-0001.xml.gz',
      'sitemaps/pages-0001.xml.gz',
      'sitemaps/people-0001.xml.gz',
      'sitemaps/records-0001.xml.gz',
      'sitemaps/sitemap.xml',
    ]);
    expect(await getTestObject('media', 'sitemaps/notes.txt')).toEqual(stale);
  });

  it('an unlisted part moves to the trash after the index is written', async () => {
    // OPS-media-trash: a stale part passes through the media trash.
    await seedMixed();
    const stale = new TextEncoder().encode('stale');
    await putTestObject('media', 'sitemaps/offices-0003.xml.gz', stale, 'application/gzip');
    const recording = await recordingMedia();
    captureLogs().clear();

    expect((await run({ media: recording.bucket })).outcome).toBe('completed');

    const trashKey = `trash/${RUN_AT.slice(0, 10)}/sitemaps/offices-0003.xml.gz`;
    const indexAt = recording.events.indexOf('put sitemaps/sitemap.xml application/xml');
    expect(indexAt).toBeGreaterThan(-1);
    expect(recording.events.indexOf(`copy ${trashKey}`)).toBeGreaterThan(indexAt);
    expect(recording.events.indexOf('delete sitemaps/offices-0003.xml.gz')).toBeGreaterThan(
      recording.events.indexOf(`copy ${trashKey}`),
    );
    expect(await getTestObject('media', 'sitemaps/offices-0003.xml.gz')).toBeNull();
    expect(await listTestKeys('media', 'trash/')).toEqual([trashKey]);
    expect(await getTestObject('media', trashKey)).toEqual(stale);
    expect(
      captureLogs()
        .lines.filter((line) => line.parsed.event === 'media.deleted')
        .map((line) => line.parsed['reason']),
    ).toEqual(['cleanup']);
  });

  it('is idempotent', async () => {
    await seedMixed();
    expect((await run()).outcome).toBe('completed');
    const keys = await listTestKeys('media', 'sitemaps/');
    const first = await Promise.all(keys.map((key) => getTestObject('media', key)));

    expect((await run()).outcome).toBe('completed');
    expect(await listTestKeys('media', 'sitemaps/')).toEqual(keys);
    const second = await Promise.all(keys.map((key) => getTestObject('media', key)));
    expect(second).toEqual(first);
  });

  it('retry path', async () => {
    await seedMixed();
    const failing = await recordingMedia({ failFirstPut: true });
    const failed = await run({ media: failing.bucket });
    expect(failed.outcome).toBe('failed');
    expect(failed.error).toBeInstanceOf(FixtureNetworkError);
    expect(await getTestObject('media', 'sitemaps/sitemap.xml')).toBeNull();

    const retried = await run();
    expect(retried.outcome).toBe('completed');
    expect(locs(await indexText())).toEqual([
      `${PUBLIC_URL}/sitemaps/pages-0001.xml.gz`,
      `${PUBLIC_URL}/sitemaps/offices-0001.xml.gz`,
      `${PUBLIC_URL}/sitemaps/people-0001.xml.gz`,
      `${PUBLIC_URL}/sitemaps/records-0001.xml.gz`,
    ]);
  });

  it('permanent failure path', async () => {
    await seedMixed();
    const extra: Record<string, unknown> = { x: 1 };
    const refused = await runJob(sitemapBuild, extra as Record<string, never>);
    expect(refused.outcome).toBe('permanent');
    expect(refused.error).toBeInstanceOf(PermanentJobError);
    const invalid = captureLogs().lines.filter(
      (line) => line.parsed.event === 'job.payload_invalid',
    );
    expect(invalid).toHaveLength(1);
    expect(invalid[0]?.parsed.level).toBe('warn');
    expect(await listTestKeys('media', 'sitemaps/')).toEqual([]);
  });

  it('no offices still writes an index', async () => {
    const db = getTestDb();
    const seat = await hiddenSeat();
    const person = await insertPerson(db);
    await insertCandidacy(db, { personId: person.id, electionId: seat.electionIds[0] ?? '' });

    expect((await run()).outcome).toBe('completed');
    expect(await listTestKeys('media', 'sitemaps/')).toEqual([
      'sitemaps/pages-0001.xml.gz',
      'sitemaps/people-0001.xml.gz',
      'sitemaps/records-0001.xml.gz',
      'sitemaps/sitemap.xml',
    ]);
    expect(locs(await indexText())).toEqual([
      `${PUBLIC_URL}/sitemaps/pages-0001.xml.gz`,
      `${PUBLIC_URL}/sitemaps/people-0001.xml.gz`,
      `${PUBLIC_URL}/sitemaps/records-0001.xml.gz`,
    ]);
  });

  it('indexing', async () => {
    const db = getTestDb();
    const office = await insertOffice(db);
    const election = await insertElection(db, { officeId: office.id });
    const person = await insertPerson(db);
    await insertCandidacy(db, { personId: person.id, electionId: election.id, status: 'filed' });
    const user = await insertUser(db, { handle: 'test_indexing', status: 'active' });
    const post = await insertPost(db, { authorId: user.id });

    expect((await run()).outcome).toBe('completed');
    const all = [
      ...locs(await partText('offices-0001.xml.gz')),
      ...locs(await partText('people-0001.xml.gz')),
    ];
    expect(all).toEqual([`${PUBLIC_URL}/office/${office.slug}`, `${PUBLIC_URL}/c/${person.slug}`]);
    for (const loc of all) {
      expect(loc).not.toMatch(/\/u\/|\/p\//);
      expect(loc).not.toContain('test_indexing');
      expect(loc).not.toContain(post.id);
    }
  });
});
