import { createHash } from 'node:crypto';
import {
  captureLogs,
  getTestBucket,
  getTestDb,
  getTestObject,
  insertDataBundle,
  listTestKeys,
  putTestObject,
  resetStorage,
} from '@citizenrun/db/testing';
import { FakeClock } from '@citizenrun/shared/testing';
import { CopyObjectCommand } from '@aws-sdk/client-s3';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { runJob } from '../../testing/job.ts';
import { cleanupRetention } from '../cleanup/retention.ts';
import { KEPT_EDITIONS_PREFIX, bundleKeep } from './keep-editions.ts';

const NOW = '2027-01-02T06:40:00.000Z';
const FILES = {
  'offices.ndjson.gz': 'the offices',
  'people.ndjson.gz': 'the people of it',
  'parts/terms.ndjson.gz': 'the terms',
};
const OUTLINES = { 'geometry/ZZ.ndjson.gz': 'the outlines' };

const bytesOf = (text: string): Uint8Array => new TextEncoder().encode(text);
const put = (key: string, text: string): Promise<void> =>
  putTestObject('data', key, bytesOf(text), 'application/octet-stream');
const hashOf = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const kept = (version: string): string => `${KEPT_EDITIONS_PREFIX}${version}/`;

/** An edition in its folder, and its row. */
async function edition(
  version: string,
  { status = 'loaded' }: { status?: 'loaded' | 'rejected' | 'held' } = {},
): Promise<void> {
  const all = Object.entries({ ...FILES, ...OUTLINES });
  for (const [name, text] of all) {
    await put(`bundles/${version}/${name}`, `${text} ${version}`);
  }
  const files = all.map(([path, text]) => {
    const bytes = bytesOf(`${text} ${version}`);
    return { path, bytes: bytes.byteLength, sha256: hashOf(bytes) };
  });
  await put(`bundles/${version}/manifest.json`, JSON.stringify({ version, files }));
  await insertDataBundle(getTestDb(), {
    ...{ version, status },
    loadedAt: status === 'loaded' ? new Date(NOW) : null,
  });
}
const run = (now = NOW) => runJob(bundleKeep, {}, { clock: new FakeClock(now) });
/** The versions whose copy is whole. */
async function keptVersions(): Promise<string[]> {
  const keys = await listTestKeys('data', KEPT_EDITIONS_PREFIX);
  return keys.filter((key) => key.endsWith('/manifest.json')).map((key) => key.split('/')[2] ?? '');
}
async function copies(during: () => Promise<unknown>): Promise<number> {
  const { client } = await getTestBucket('data');
  const sent = vi.spyOn(client, 'send');
  await during();
  const count = sent.mock.calls.filter(([command]) => command instanceof CopyObjectCommand).length;
  sent.mockRestore();
  return count;
}

describe('J-bundle.keep', () => {
  beforeEach(async () => {
    await resetStorage();
  });

  it('keeps the last edition of each day that is over, without the outlines', async () => {
    const [early, late] = ['20261220T093000Z-full', '20261220T181500Z-full'];
    await edition(early);
    await edition(late);
    await edition('20261221T093000Z-full');
    await edition('20261221T200000Z-full', { status: 'rejected' });
    await edition('20261219T093000Z-full');
    await edition('20270102T010000Z-full');
    await edition('20261222T093000Z-filings');
    expect((await run()).outcome).toBe('completed');
    expect(await keptVersions()).toEqual([late, '20261221T093000Z-full']);

    const names = [...Object.keys(FILES), 'KEPT.json', 'manifest.json'];
    expect(await listTestKeys('data', kept(late))).toEqual(
      names.map((name) => `${kept(late)}${name}`).sort(),
    );
    const read = async (name: string): Promise<Uint8Array> =>
      (await getTestObject('data', `${kept(late)}${name}`)) ?? new Uint8Array();
    const json = async (name: string): Promise<unknown> =>
      JSON.parse(new TextDecoder().decode(await read(name)));
    const { files } = (await json('manifest.json')) as {
      files: { path: string; sha256: string }[];
    };
    for (const { path, sha256 } of files.filter((file) => !file.path.startsWith('geometry/'))) {
      expect(hashOf(await read(path)), path).toBe(sha256);
    }
    const sizes = (from: Record<string, string>): number =>
      Object.values(from).reduce((sum, text) => sum + bytesOf(`${text} ${late}`).byteLength, 0);
    expect(await json('KEPT.json')).toEqual({
      version: late,
      kept: { objects: 3, bytes: sizes(FILES) },
      left_out: { folder: 'geometry/', objects: 1, bytes: sizes(OUTLINES) },
    });
  });

  it('is idempotent', async () => {
    await edition('20261220T093000Z-full');
    expect(await copies(() => run())).toBe(4);
    expect(await copies(() => run())).toBe(0);
  });

  it('gives a broken copy no manifest, goes on with the others, and mends it the next time', async () => {
    const [broken, whole] = ['20261220T093000Z-full', '20261221T093000Z-full'];
    await edition(broken);
    await edition(whole);
    const { client } = await getTestBucket('data');
    const send = client.send.bind(client) as (...args: unknown[]) => Promise<unknown>;
    const failing = vi.spyOn(client, 'send').mockImplementation(((...args: unknown[]) => {
      const [command] = args;
      return command instanceof CopyObjectCommand &&
        command.input.Key === `${kept(broken)}people.ndjson.gz`
        ? Promise.reject(new Error('The store is busy.'))
        : send(...args);
    }) as never);
    expect((await run()).outcome).toBe('failed');
    expect(await keptVersions()).toEqual([whole]);
    failing.mockRestore();

    // Half of a file counts as none. What the first run has copied whole is not copied again.
    await put(`${kept(broken)}offices.ndjson.gz`, 'half');
    expect(await copies(run)).toBe(3);
    expect(await keptVersions()).toEqual([broken, whole]);
    const mended = await getTestObject('data', `${kept(broken)}offices.ndjson.gz`);
    expect(new TextDecoder().decode(mended ?? undefined)).toBe(`the offices ${broken}`);
  });

  it('keeps no edition that lacks a file its manifest names', async () => {
    const version = '20261220T093000Z-full';
    await edition(version);
    await put(`bundles/${version}/people.ndjson.gz`, 'cut');
    expect((await run()).outcome).toBe('failed');
    expect(await listTestKeys('data', KEPT_EDITIONS_PREFIX)).toEqual([]);
  });

  it('says of an edition whose folder is gone that it is, and does not fail for it', async () => {
    const version = '20261220T093000Z-full';
    await insertDataBundle(getTestDb(), { version, status: 'loaded', loadedAt: new Date(NOW) });
    expect((await run()).outcome).toBe('completed');
    const gone = captureLogs().lines.filter((line) => line.parsed.event === 'bundle.edition_gone');
    expect(gone.map((line) => line.parsed['version'])).toEqual([version]);
  });

  it('stays whole when the editions themselves are cleaned up', async () => {
    const versions = ['20261220T093000Z-full', '20261221T093000Z-full', '20261222T093000Z-full'];
    for (const version of versions) {
      await edition(version);
    }
    await run();
    const before = await listTestKeys('data', 'history/');
    expect(before).toHaveLength(15);
    const clock = new FakeClock('2027-02-20T07:15:00.000Z');
    await runJob(cleanupRetention, { scope: 'nightly' }, { clock });
    // The two newest keep their folders.
    expect(await listTestKeys('data', `bundles/${versions[0] ?? ''}/`)).toEqual([]);
    expect(await listTestKeys('data', 'history/')).toEqual(before);
  });
});
