import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../../../lib/bucket.ts';
import { storedZip } from '../../../lib/zip.fixtures.ts';
import { scriptedFetcher, scriptedRun, testContext } from '../../../sources/dataset.fixtures.ts';
import type { Answer, ScriptedFetcher } from '../../../sources/dataset.fixtures.ts';
import type { RunContext } from '../../../lib/runner.ts';
import { createMemoryBucket } from '../../../testing/memory-bucket.ts';
import type { MemoryBucket } from '../../../testing/memory-bucket.ts';
import { readSavedSample } from '../../../testing/saved-sample.ts';
import { FilingFormatError } from '../../types.ts';
import {
  FEC_COMMITTEES_FILE,
  FecCommitteeSchema,
  mergeCommittees,
  readCommitteeMaster,
  readPrincipalLinkages,
  updateFecCommittees,
} from './committees.ts';
import type { FecCommittee } from './committees.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');
const CCL26 = 'https://www.fec.gov/files/bulk-downloads/2026/ccl26.zip';
const CM26 = 'https://www.fec.gov/files/bulk-downloads/2026/cm26.zip';
const OUTPUT = bucketKeys.stageOut('s08-filings', 'US', FEC_COMMITTEES_FILE);

async function fixture(name: string): Promise<Buffer> {
  return Buffer.from((await readSavedSample(join(FIXTURES, name))).bytes);
}

/** A run on `bucket` whose fetcher answers by `script`. */
function dayOn(
  bucket: MemoryBucket,
  script: (url: string) => Answer | undefined,
  now: string,
): { ctx: RunContext; fetcher: ScriptedFetcher } {
  const fetcher = scriptedFetcher(bucket, script);
  return { ctx: testContext(bucket, fetcher, new Date(now)), fetcher };
}

async function output(bucket: MemoryBucket): Promise<FecCommittee[]> {
  const bytes = await bucket.getBytes(OUTPUT);
  if (bytes === null) {
    throw new Error('no output');
  }
  return gunzipSync(bytes)
    .toString('utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => FecCommitteeSchema.parse(JSON.parse(line)));
}

describe('the principal committees', () => {
  it('reads the principal linkages of House and Senate candidates', async () => {
    const linkages = readPrincipalLinkages(await fixture('ccl26-excerpt.txt'));
    // 16 lines: two joint fundraisers (J) are not principal; 14 principal linkages remain.
    expect(linkages).toHaveLength(14);
    expect(linkages.find((linkage) => linkage.candidateId === 'H2NC06114')).toEqual({
      committeeId: 'C00794727',
      candidateId: 'H2NC06114',
      committeeType: 'H',
    });
    expect(linkages.some((linkage) => linkage.committeeId === 'C00548818')).toBe(false);
  });

  it('never reads the treasurer or an address of the committee master', async () => {
    const master = readCommitteeMaster(await fixture('cm26-excerpt.txt'));
    expect(master.size).toBe(14);
    expect(master.get('C00794727')).toEqual({
      designation: 'P',
      type: 'H',
      candidateId: 'H2NC06114',
    });
    const text = JSON.stringify([...master.entries()]);
    for (const value of ['Fixture Person', '123 Fixture St', 'Testville', '00000']) {
      expect(text).not.toContain(value);
    }
  });

  it('a linkage line with another field count fails the file', () => {
    expect(() => readPrincipalLinkages(Buffer.from('H2NC06114|2026|2026|C00794727|H|P\n'))).toThrow(
      FilingFormatError,
    );
  });

  it('a new principal committee is written once; a committee seen yesterday is not', async () => {
    const linkages = readPrincipalLinkages(await fixture('ccl26-excerpt.txt'));
    const master = readCommitteeMaster(await fixture('cm26-excerpt.txt'));
    const yesterday = mergeCommittees([], linkages.slice(1), master, '2026-12-06T09:29:00.000Z');
    expect(yesterday.added).toBe(13);
    const today = mergeCommittees(
      yesterday.committees,
      linkages,
      master,
      '2026-12-07T09:29:00.000Z',
    );
    expect(today.added).toBe(1);
    const [first] = linkages;
    const isFirst = (row: FecCommittee) =>
      row.committee_id === first?.committeeId && row.candidate_id === first.candidateId;
    expect(today.committees.filter(isFirst)).toEqual([
      expect.objectContaining({ first_seen_at: '2026-12-07T09:29:00.000Z', designation: 'P' }),
    ]);
    expect(
      today.committees
        .filter((row) => !isFirst(row))
        .every((row) => row.first_seen_at === '2026-12-06T09:29:00.000Z'),
    ).toBe(true);
    const again = mergeCommittees(today.committees, linkages, master, '2026-12-08T09:29:00.000Z');
    expect(again.added).toBe(0);
    expect(again.committees).toEqual(today.committees);
  });

  it('the run downloads both files, writes the output, and skips an unchanged day', async () => {
    const ccl = await fixture('ccl26-excerpt.txt');
    const cm = await fixture('cm26-excerpt.txt');
    const cclLines = ccl
      .toString('utf8')
      .split('\n')
      .filter((line) => line !== '');
    const answers: Record<string, Answer> = {
      [CCL26]: {
        kind: 'body',
        contentType: 'application/zip',
        body: storedZip([
          { name: 'ccl.txt', data: Buffer.from(`${cclLines.slice(1).join('\n')}\n`) },
        ]),
        etag: '"ccl-1"',
      },
      [CM26]: {
        kind: 'body',
        contentType: 'application/zip',
        body: storedZip([{ name: 'cm.txt', data: cm }]),
        etag: '"cm-1"',
      },
    };
    const bucket = createMemoryBucket();
    const day1 = dayOn(bucket, (url) => answers[url], '2026-06-01T09:29:00.000Z');
    expect(await updateFecCommittees(day1.ctx, 2026)).toEqual({
      status: 'written',
      committees: 13,
      added: 13,
    });
    expect(day1.fetcher.requests.map((request) => request.key)).toEqual([
      'raw/filings/US/2026-06-01/fec-ccl/092900Z.zip',
      'raw/filings/US/2026-06-01/fec-cm/092900Z.zip',
    ]);
    const first = await output(bucket);
    expect(first).toHaveLength(13);
    expect(JSON.stringify(first)).not.toContain('Fixture Person');

    // Day 2, both files unchanged: the stored validators are sent and nothing is rewritten.
    const day2 = dayOn(
      bucket,
      (url) => ({ kind: 'not_modified', finalUrl: url }),
      '2026-06-02T09:29:00.000Z',
    );
    expect(await updateFecCommittees(day2.ctx, 2026)).toEqual({
      status: 'not_modified',
      committees: 13,
    });
    expect(day2.fetcher.requests.map((request) => request.req.conditional)).toEqual([
      { etag: '"ccl-1"', lastModified: null },
      { etag: '"cm-1"', lastModified: null },
    ]);

    // Day 3, the linkages add one committee; the committee master is unchanged and read from its copy.
    const day3 = dayOn(
      bucket,
      (url) =>
        url === CCL26
          ? {
              kind: 'body',
              contentType: 'application/zip',
              body: storedZip([{ name: 'ccl.txt', data: ccl }]),
              etag: '"ccl-2"',
            }
          : { kind: 'not_modified', finalUrl: url },
      '2026-06-03T09:29:00.000Z',
    );
    expect(await updateFecCommittees(day3.ctx, 2026)).toEqual({
      status: 'written',
      committees: 14,
      added: 1,
    });
    const third = await output(bucket);
    expect(third.filter((row) => row.first_seen_at === '2026-06-03T09:29:00.000Z')).toHaveLength(1);
    expect(third.filter((row) => row.first_seen_at === '2026-06-01T09:29:00.000Z')).toHaveLength(
      13,
    );
    // The committee type comes from the committee master.
    expect(third.find((row) => row.committee_id === 'C00794727')?.committee_type).toBe('H');
  });

  it('reads the current period files while the next cycle files are not posted', async () => {
    const ccl = await fixture('ccl26-excerpt.txt');
    const cm = await fixture('cm26-excerpt.txt');
    const answers: Record<string, Answer> = {
      [CCL26]: {
        kind: 'body',
        contentType: 'application/zip',
        body: storedZip([{ name: 'ccl.txt', data: ccl }]),
      },
      [CM26]: {
        kind: 'body',
        contentType: 'application/zip',
        body: storedZip([{ name: 'cm.txt', data: cm }]),
      },
    };
    const bucket = createMemoryBucket();
    const day = dayOn(bucket, (url) => answers[url], '2026-12-07T09:29:00.000Z');
    expect(await updateFecCommittees(day.ctx, 2028)).toMatchObject({
      status: 'written',
      committees: 14,
    });
    expect(day.fetcher.requests.map((request) => request.url)).toEqual([
      'https://www.fec.gov/files/bulk-downloads/2028/ccl28.zip',
      CCL26,
      'https://www.fec.gov/files/bulk-downloads/2028/cm28.zip',
      CM26,
    ]);
  });

  it('a refused file leaves the output as it was and says why', async () => {
    const { ctx, bucket } = scriptedRun(
      () => ({ kind: 'challenge', status: 403 }),
      new Date('2026-06-01T09:29:00.000Z'),
    );
    expect(await updateFecCommittees(ctx, 2026)).toEqual({ status: 'failed', reason: 'challenge' });
    expect(await bucket.getBytes(OUTPUT)).toBeNull();
  });

  it('preserves all 6,149 stored principal links when an early new-cycle linkage file is empty', () => {
    const stored: FecCommittee[] = Array.from({ length: 6149 }, (_, i) => ({
      committee_id: `C${String(10_000_000 + i)}`,
      candidate_id: `H8ZZ${String(10_000 + i)}`,
      designation: 'P' as const,
      committee_type: 'H',
      first_seen_at: '2026-12-01T09:29:00.000Z',
    }));
    const emptyNew = mergeCommittees(stored, [], new Map(), '2027-01-02T09:29:00.000Z');
    expect(emptyNew.added).toBe(0);
    expect(emptyNew.committees).toHaveLength(6149);
    expect(emptyNew.committees[0]?.first_seen_at).toBe('2026-12-01T09:29:00.000Z');

    // Keeping only a subset of active candidates drops links for unkept candidates unless newly linked.
    const keep = new Set(stored.slice(0, 100).map((row) => row.candidate_id));
    const pruned = mergeCommittees(stored, [], new Map(), '2027-01-02T09:29:00.000Z', {
      keepCandidates: keep,
    });
    expect(pruned.committees).toHaveLength(100);
  });

  it('updateFecCommittees keeps stored links when switching from 2026 to an empty early 2028 file', async () => {
    const ccl26 = await fixture('ccl26-excerpt.txt');
    const cm26 = await fixture('cm26-excerpt.txt');
    const CCL28 = 'https://www.fec.gov/files/bulk-downloads/2028/ccl28.zip';
    const CM28 = 'https://www.fec.gov/files/bulk-downloads/2028/cm28.zip';
    const bucket = createMemoryBucket();

    // Day 1: 2028 files not posted yet, reads 2026 files with 14 principal committee links.
    const day1 = dayOn(
      bucket,
      (url) =>
        url === CCL26
          ? {
              kind: 'body',
              contentType: 'application/zip',
              body: storedZip([{ name: 'ccl.txt', data: ccl26 }]),
            }
          : url === CM26
            ? {
                kind: 'body',
                contentType: 'application/zip',
                body: storedZip([{ name: 'cm.txt', data: cm26 }]),
              }
            : undefined,
      '2026-12-28T09:29:00.000Z',
    );
    expect(await updateFecCommittees(day1.ctx, 2028)).toEqual({
      status: 'written',
      committees: 14,
      added: 14,
    });

    // Day 2: 2028 files appear completely empty; all 14 stored links remain intact.
    const day2 = dayOn(
      bucket,
      (url) =>
        url === CCL28
          ? {
              kind: 'body',
              contentType: 'application/zip',
              body: storedZip([{ name: 'ccl.txt', data: Buffer.from('') }]),
            }
          : url === CM28
            ? {
                kind: 'body',
                contentType: 'application/zip',
                body: storedZip([{ name: 'cm.txt', data: Buffer.from('') }]),
              }
            : undefined,
      '2027-01-03T09:29:00.000Z',
    );
    expect(await updateFecCommittees(day2.ctx, 2028)).toEqual({
      status: 'written',
      committees: 14,
      added: 0,
    });
    expect(await output(bucket)).toHaveLength(14);
  });
});
