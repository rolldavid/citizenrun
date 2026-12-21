import { describe, expect, it, vi } from 'vitest';
import { textSha256 } from '../crawlers/text-store.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { NO_FETCHER } from '../lib/runner.ts';
import { fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { groundCited } from '../templates/ground.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  HI_EXECUTIVES,
  HI_LEGISLATURE,
  HI_LEGISLATURE_2027,
  HI_SALARY_REPORT,
} from './appropriations.ts';
import * as hawaii from './hawaii-salaries.ts';

const file = {
  name: 'hi-cos-2025.pdf',
  url: HI_SALARY_REPORT,
  bytes: 10_522_937,
  sha256: '24fb53c1d002deee2b6a0ea76eec14106b7d2aff263e29f243a37f4dc085292e',
  etag: null,
  last_modified: null,
};
const edition = {
  dataset: 'hi-salary-commissions',
  edition: '2025',
  seeded: true,
  downloaded_on: '2026-12-15',
  source_url: 'https://example.test/other-document.pdf',
  files: [file],
};
const key = (name: string) => bucketKeys.dataset(edition.dataset, edition.edition, name);
function setup() {
  return fixtureContext({
    bucket: createMemoryBucket(),
    fetcher: NO_FETCHER,
    now: new Date('2027-01-01T12:00:00Z'),
  });
}

const current = 'MEMBERS HSE/SEN $74,160';
const future = 'Representative/Senator 74 97,896 101,808 105,876 114,348';
function item(path: string, source_url: string, quote: string) {
  return { path, node: { source_url, quote, citation: 'Hawaii Commission on Salaries 2025' } };
}

describe('Hawaii manual commission report', () => {
  it('requires one matching seeded file, its exact provenance and actual bytes', async () => {
    const ctx = setup();
    const head = vi.spyOn(ctx.bucket, 'head');
    for (const bad of [
      {},
      { ...edition, seeded: false },
      { ...edition, dataset: 'other' },
      { ...edition, edition: '2026' },
      { ...edition, downloaded_on: '2027-01-02' },
      { ...edition, downloaded_on: '2026-12-13' },
      { ...edition, files: [file, file] },
      { ...edition, files: [{ ...file, url: edition.source_url }] },
      { ...edition, files: [{ ...file, bytes: file.bytes - 1 }] },
      { ...edition, files: [{ ...file, sha256: '0'.repeat(64) }] },
    ]) {
      await ctx.bucket.putBytes(
        key('_edition.json'),
        Buffer.from(JSON.stringify(bad)),
        'application/json',
      );
      expect(await hawaii.readHawaiiSalaryPages(ctx)).toBeNull();
    }
    expect(head).not.toHaveBeenCalled();
    await ctx.bucket.putBytes(
      key('_edition.json'),
      Buffer.from(JSON.stringify(edition)),
      'application/json',
    );
    expect(await hawaii.readHawaiiSalaryPages(ctx)).toBeNull();
    expect(head).toHaveBeenCalledWith(key(file.name));
    await ctx.bucket.putBytes(key(file.name), new Uint8Array(file.bytes), 'application/pdf');
    expect(await hawaii.readHawaiiSalaryPages(ctx)).toBeNull();
  });

  it('cannot carry a prior match, use the report outside HI or request it online', async () => {
    const ctx = setup();
    const row = item('pay', HI_LEGISLATURE, current);
    const previous = {
      pay: {
        ...row.node,
        grounded: true,
        checked_at: hawaii.HI_SAVED_AT,
        text_sha256: 'a'.repeat(64),
        reason: 'grounded' as const,
      },
    };
    for (const state of ['HI', 'CA']) {
      const marks = await groundCited(ctx, [row], { state, previous });
      expect(marks['pay']).toMatchObject({ grounded: false, reason: 'refused', checked_at: null });
    }
  });

  it('preserves the exact pages and capture date and requires the two years without increases', async () => {
    const pages: string[] = [];
    pages[17] =
      'Figure 1 - Executive Salary Recommendations Position No. of Pos 7/1/2025 7/1/2026 7/1/2027';
    pages[22] =
      'Figure 3 - Legislative Salary Recommendations Position No. of Pos 1/1/2027 1/1/2028 1/1/2029 1/1/2030 ' +
      future;
    pages[100] = 'LEGISLATIVE BRANCH 1/1/24 ' + current;
    expect(hawaii.salaryPages(pages).has(HI_LEGISLATURE)).toBe(false);
    pages[22] +=
      ' Effective January 1, 2025, and January 1, 2026, legislators will have “0” increase in salary.';
    const approved = hawaii.salaryPages(pages);
    expect(approved.get(HI_EXECUTIVES)).toBe(pages[17]);
    const read = vi.spyOn(hawaii, 'readHawaiiSalaryPages').mockResolvedValue(approved);
    try {
      const marks = await groundCited(
        setup(),
        [
          item('pay', HI_LEGISLATURE, current),
          item('next', HI_LEGISLATURE_2027, future),
          item('wrong', HI_LEGISLATURE, future),
          item('unknown', HI_SALARY_REPORT + '#page=2', current),
        ],
        { state: 'HI', previous: null },
      );
      expect(read).toHaveBeenCalledTimes(1);
      expect(marks['pay']).toMatchObject({
        grounded: true,
        checked_at: '2026-12-14T22:57:49.490Z',
        text_sha256: textSha256(pages[100]),
      });
      expect(marks['next']).toMatchObject({
        grounded: true,
        checked_at: hawaii.HI_SAVED_AT,
        text_sha256: textSha256(pages[22]),
      });
      expect(marks['wrong']?.reason).toBe('not_found');
      expect(marks['unknown']?.reason).toBe('refused');
    } finally {
      read.mockRestore();
    }
  });
});
