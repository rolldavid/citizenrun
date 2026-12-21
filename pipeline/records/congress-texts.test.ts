import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import type { Fetcher } from '../lib/fetch/types.ts';
import { storedZip } from '../lib/zip.fixtures.ts';
import type { DatasetUse } from '../sources/dataset.ts';
import { billsArchiveUrl, readBillsArchive } from '../sources/govinfo-archives.ts';
import type { BillRequest } from '../sources/govinfo-archives.ts';
import { billTextUrl } from '../sources/govinfo-text.ts';
import type { BillText } from '../sources/govinfo-text.ts';
import { fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { congressFetcher } from './congress.fixtures.ts';
import {
  collectBillTexts,
  individualBatch,
  MAX_DIRECT_TEXTS,
  orderedTexts,
} from './congress-texts.ts';

function version(number: number, code = 'ih'): BillRequest {
  return {
    versionKey: `v${String(number)}:${code}`,
    congress: 119,
    type: 'hr',
    number,
    session: 1,
    versionDate: '2025-05-03',
    code,
  };
}
const versions = Array.from({ length: 12 }, (_, i) => version(i + 1));
function url(r: BillRequest) {
  return billTextUrl(r.congress, r.session, r.type, r.number, r.code);
}
function member(r: BillRequest, root = 'bill') {
  const file = url(r).split('/').at(-1) ?? '';
  const xml = `<?xml version="1.0"?><${root}><legis-body><section>Version ${String(r.number)}</section></legis-body></${root}>`;
  return { name: file, data: Buffer.from(xml) };
}
function archiveFixture(payload: Buffer | 403 | 404) {
  const bucket = createMemoryBucket();
  const bare = congressFetcher(bucket, new Map());
  const archives: string[] = [];
  const fetcher: Fetcher = {
    ...bare,
    async download(req, key) {
      archives.push(req.url);
      if (typeof payload === 'number')
        return { kind: 'error', reason: 'http_status', status: payload };
      if (req.conditional !== undefined) return { kind: 'not_modified', finalUrl: req.url };
      const file = await bucket.putBytes(key, payload, 'application/zip');
      return {
        kind: 'ok',
        finalUrl: req.url,
        status: 200,
        contentType: 'application/zip',
        etag: 'etag-v1',
        lastModified: 'Mon, 01 Dec 2025 00:00:00 GMT',
        cacheKey: key,
        sha256: file.sha256,
        bytes: file.bytes,
      };
    },
  };
  const context = () => fixtureContext({ bucket, fetcher, now: new Date('2026-12-21T09:15:00Z') });
  const missing: [string, string][] = [];
  const received = new Map<string, BillText>();
  const datasets: Record<string, DatasetUse> = {};
  const receive = async (r: BillRequest, t: BillText) => {
    received.set(r.versionKey, t);
    await Promise.resolve();
  };
  const collect = (work: BillRequest[] = versions, expired = () => false) =>
    collectBillTexts(
      context(),
      work,
      datasets,
      receive,
      (r, why) => {
        missing.push([r.versionKey, why]);
      },
      expired,
    );
  return { bare, bucket, archives, received, missing, collect, context, receive, datasets };
}
describe('GovInfo selected version transport', () => {
  it('reads one conditional archive, preserves exact raw and text cache identities and never substitutes a related version', async () => {
    const requests = versions.slice(0, 10);
    const first = version(1);
    const last = version(10);
    const entries = requests.slice(0, 9).map((r) => member(r));
    entries.push(member(version(10, 'eh')), member(version(11)));
    const f = archiveFixture(storedZip(entries));
    const direct = member(last).data.toString('utf8');
    f.bare.answers.set(url(last), { body: direct, contentType: 'application/xml' });
    await f.collect(requests);
    expect(f.archives).toEqual([billsArchiveUrl(first)]);
    expect(f.datasets['govinfo-bills:119-1-hr']).toMatchObject({
      edition: '2025-12-01',
      source_url: billsArchiveUrl(first),
    });
    expect(f.bare.requests.map((r) => r.url)).toEqual([url(last)]);
    expect(f.missing).toEqual([]);
    expect(f.received.size).toBe(10);
    const sample = f.received.get(first.versionKey);
    if (sample === undefined) throw new Error('missing first text');
    const bytes = member(first).data;
    expect(sample.rawSha256).toBe(createHash('sha256').update(bytes).digest('hex'));
    expect(sample.url).toBe(url(first));
    expect(
      Buffer.from((await f.bucket.getBytes(bucketKeys.rawCache(sample.rawSha256, 'xml'))) ?? []),
    ).toEqual(bytes);
    expect(
      gunzipSync(
        (await f.bucket.getBytes(bucketKeys.textCache(sample.textSha256))) ?? new Uint8Array(),
      ).toString('utf8'),
    ).toBe(sample.text);
    expect(sample.text).toContain('Version 1');
    f.received.clear();
    await f.collect(requests);
    expect(f.received.size).toBe(10);
    expect(f.archives.length).toBe(2);
  });
  it('keeps exactly coded amendments while declining an amendment in place of a bill, a nested name and a wrong root', async () => {
    const work = [version(1, 'eah'), version(2, 'eas'), version(3), version(4), version(5)];
    const entries = work.map((r) => member(r, 'amendment-doc'));
    entries.push({ ...member(version(5)), name: 'other/' + member(version(5)).name });
    const f = archiveFixture(storedZip(entries));
    const result = await readBillsArchive(f.context(), work, f.receive, () => false);
    expect(result?.matched).toBe(2);
    expect([...f.received.keys()].sort()).toEqual(['v1:eah', 'v2:eas']);
  });
  it('holds a wrong document even when the individual endpoint returns HTTP 200', async () => {
    const f = archiveFixture(404);
    const request = version(9);
    f.bare.answers.set(url(request), {
      body: member(request, 'amendment-doc').data.toString(),
      contentType: 'application/xml',
    });
    await f.collect([request]);
    expect(f.received.size).toBe(0);
    expect(f.missing).toEqual([[request.versionKey, 'missing']]);
  });
  it('rejects duplicate names before binding a text and catches corrupt member bytes', async () => {
    const entry = member(version(1));
    const dup = archiveFixture(storedZip([entry, entry]));
    await expect(dup.collect()).rejects.toThrow('govinfo_duplicate_version');
    expect(dup.received.size).toBe(0);
    const damaged = storedZip([entry]);
    damaged[damaged.indexOf(entry.data)] = 0;
    const crc = archiveFixture(damaged);
    await expect(crc.collect()).rejects.toThrow('govinfo_archive_checksum');
    expect(crc.received.size).toBe(0);
  });
  it('does not trigger individual reads or a second group after a refusal', async () => {
    const f = archiveFixture(403);
    const previous = versions.map((r) => ({
      ...r,
      versionKey: 'old-' + r.versionKey,
      congress: 118,
    }));
    await f.collect([...previous, ...versions]);
    expect(f.archives).toEqual([billsArchiveUrl(version(1))]);
    expect(f.bare.requests).toHaveLength(0);
    expect(f.missing).toHaveLength(24);
    expect(f.missing.every(([, why]) => why === 'deferred')).toBe(true);
  });
  it('skips a large archive for one member, tries the second session on 404 and stops on a host refusal', async () => {
    const f = archiveFixture(404);
    const request = version(8);
    const other = { ...request, session: 2 as const };
    f.bare.answers.set(url(other), {
      body: member(request).data.toString('utf8'),
      contentType: 'application/xml',
    });
    await f.collect([request]);
    expect(f.archives).toEqual([]);
    expect(f.bare.requests.map((r) => r.url)).toEqual([url(request), url(other)]);
    expect(f.received.get(request.versionKey)?.url).toBe(url(other));
    const blocked = archiveFixture(404);
    blocked.bare.answers.set(url(version(1)), {
      kind: 'error',
      status: 403,
      reason: 'http_status',
    });
    await blocked.collect([version(1), version(2)]);
    expect(blocked.bare.requests).toHaveLength(1);
    expect(blocked.missing).toEqual([
      ['v1:ih', 'missing'],
      ['v2:ih', 'deferred'],
    ]);
  });
  it('makes bounded 404 progress, respects cutoff and rotates the older group', async () => {
    const work = Array.from({ length: 410 }, (_, i) => version(i + 1));
    const f = archiveFixture(404);
    await f.collect(work);
    expect(f.archives).toHaveLength(1);
    expect(f.bare.requests).toHaveLength(2 * MAX_DIRECT_TEXTS);
    expect(f.missing.filter(([, why]) => why === 'deferred')).toHaveLength(410 - MAX_DIRECT_TEXTS);
    const first = individualBatch(orderedTexts(work), '2026-12-21');
    const second = individualBatch(orderedTexts(work), '2026-12-22');
    expect(new Set([...first, ...second]).size).toBe(MAX_DIRECT_TEXTS * 1.5);
    const stopped = archiveFixture(storedZip([member(version(1))]));
    await stopped.collect(versions, () => true);
    expect(stopped.archives).toEqual([]);
    expect(stopped.bare.requests).toEqual([]);
    expect(stopped.missing).toHaveLength(versions.length);
  });
});
