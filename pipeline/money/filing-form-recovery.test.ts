import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import { fecLine, filingBytes, hdrLine } from '../sources/fec-raw/__fixtures__/zz-build-filing.ts';
import { readFilingHeader, readReportHeader } from '../sources/fec-raw/header.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { moneyFilingsFrom } from './bundle-write.ts';
import { ensureFilingHeaders, loadFilingHeaders } from './coverage.ts';
import { MANUAL_FORM_LIMIT, recoverFilingForms } from './filing-form-recovery.ts';
import { FIXTURE_FILER, FIXTURE_RECIPIENT, MAPPING, rawContext } from './raw-testing.ts';
import type { FilingFact } from './types.ts';

function posted(code = 'F3N', filer = FIXTURE_FILER) {
  return filingBytes([
    hdrLine('8.5', code.endsWith('A') ? 'FEC-87110' : ''),
    fecLine(MAPPING, code, {
      filer_committee_id_number: filer,
      report_code: '12G',
      coverage_from_date: '20261001',
      coverage_through_date: '20261014',
    }),
    'IGNORED',
  ]);
}
const legacy: FilingFact = {
  fileNumber: 88771,
  filerCommitteeId: FIXTURE_FILER,
  form: 'other',
  reportType: '12G',
  coverageFrom: '2026-10-01',
  coverageThrough: '2026-10-14',
  amends: null,
  source: 'header',
};
const n = legacy.fileNumber;
const cited = new Set([n]);
const only = new Map([[n, posted()]]);

describe('report identity recovery', () => {
  it('bounds cached lookups separately from the public request budget and preserves evidence order', async () => {
    const bucket = createMemoryBucket();
    const facts = Array.from({ length: 19 }, (_, i) => ({ ...legacy, fileNumber: n + i }));
    const all = new Set(facts.map((f) => f.fileNumber));
    const { ctx, requests } = await rawContext(
      bucket,
      new Map(facts.map((f) => [f.fileNumber, posted()])),
    );
    const result = await recoverFilingForms(ctx, facts, all, 19);
    expect(result.counts).toMatchObject({ requests: 19, read: 19 });
    let active = 0,
      peak = 0;
    const get = bucket.getJson.bind(bucket);
    const observed: typeof bucket.getJson = async (key, schema) => {
      active++;
      peak = Math.max(peak, active);
      await Promise.resolve();
      try {
        return await get(key, schema);
      } finally {
        active--;
      }
    };
    const before = requests().length;
    const again = await recoverFilingForms(
      { ...ctx, bucket: { ...ctx.bucket, getJson: observed } },
      facts,
      all,
      0,
    );
    expect(again.rows).toEqual(result.rows);
    expect(again.counts).toMatchObject({ cached: 19, requests: 0, conflicts: 0, pending: 0 });
    expect(requests()).toHaveLength(before);
    expect(peak).toBe(8);
  });
  it.each(['F3N', 'F3A', 'F3T', 'F3PN', 'F3PA', 'F3PT'])(
    'keeps the exact %s code without expanding transaction support',
    (code) => {
      expect(readFilingHeader(posted(code), MAPPING)).toMatchObject({ form: 'other' });
      expect(readReportHeader(posted(code), MAPPING, FIXTURE_FILER)).toMatchObject({ form: code });
      expect(readReportHeader(posted(code), MAPPING, FIXTURE_RECIPIENT)).toHaveProperty('error');
    },
  );

  it('writes new header caches with the actual form, with no supplemental file required', async () => {
    const bucket = createMemoryBucket();
    const { ctx } = await rawContext(bucket, only);
    await ensureFilingHeaders(ctx, [{ fileNumber: n, committeeId: FIXTURE_FILER, filedOn: null }], {
      maxFetches: 1,
    });
    const entries = await loadFilingHeaders(ctx, [n]);
    expect(entries.get(n)?.form).toBe('F3N');
    expect(bucket.keys()).not.toContain(bucketKeys.filingFormProofKey(n));
    expect(bucket.keys().some((k) => k.startsWith('raw/'))).toBe(false);
  });

  it('binds each correction to the source file and resumes from that proof without overwriting the old cache', async () => {
    const bucket = createMemoryBucket();
    const amendment = { ...legacy, fileNumber: n + 1, amends: 87110 };
    const facts = [legacy, amendment],
      numbers = new Set([n, n + 1]);
    const { ctx, requests } = await rawContext(
      bucket,
      new Map([
        [n, posted()],
        [n + 1, posted('F3A')],
      ]),
    );
    const key = bucketKeys.filingHeaderKey(n);
    const before = Buffer.from('old');
    await bucket.putBytes(key, before, 'text/plain');
    const part = await recoverFilingForms(ctx, facts, numbers, 1);
    expect(part.complete).toBe(false);
    expect(part.rows).toBe(facts);
    expect(part.counts).toMatchObject({ read: 1, pending: 1 });
    const all = await recoverFilingForms(ctx, facts, numbers, 1);
    expect(all.complete).toBe(true);
    expect(all.counts).toMatchObject({ cached: 1, read: 1, requests: 1 });
    const output = moneyFilingsFrom(all.rows, numbers, ctx.now.toISOString());
    expect(output.map((f) => [f.form, f.amends])).toEqual([
      ['F3N', null],
      ['F3A', 87110],
    ]);
    const reuse = await recoverFilingForms(ctx, facts, numbers, 0);
    expect(reuse.complete).toBe(true);
    expect(reuse.counts.cached).toBe(2);
    expect(requests().filter((u) => u.includes('posted/'))).toHaveLength(2);
    expect(bucket.keys().some((k) => k.startsWith('raw/'))).toBe(false);
    expect(Buffer.from((await bucket.getBytes(key)) ?? [])).toEqual(before);
    const changed = await recoverFilingForms(ctx, [{ ...legacy, reportType: '30G' }], numbers);
    expect(changed.complete).toBe(false);
    expect(changed.counts.conflicts).toBe(1);
  });

  it.each([
    { ...legacy, coverageFrom: null },
    { ...legacy, coverageThrough: '2026-10-20' },
    { ...legacy, amends: 1 },
    { ...legacy, reportType: '30G' },
    { ...legacy, filerCommitteeId: FIXTURE_RECIPIENT },
  ])('refuses to attach a form to incompatible metadata', async (fact) => {
    const bucket = createMemoryBucket(),
      { ctx } = await rawContext(bucket, only);
    const result = await recoverFilingForms(ctx, [fact], cited);
    expect(result.complete).toBe(false);
    expect(result.counts.conflicts).toBe(1);
    expect(bucket.keys().some((k) => k.startsWith('raw/'))).toBe(false);
    expect(bucket.keys()).not.toContain(bucketKeys.filingFormProofKey(n));
  });

  it('stops at an access refusal and leaves unattempted filings pending', async () => {
    const { ctx, requests } = await rawContext(createMemoryBucket(), only, {
      refused: new Set([n]),
    });
    const result = await recoverFilingForms(
      ctx,
      [legacy, { ...legacy, fileNumber: n + 1 }],
      new Set([n, n + 1]),
    );
    expect(result.complete).toBe(false);
    expect(result.counts.pending).toBe(2);
    expect(requests().filter((u) => u.includes('posted/'))).toHaveLength(1);
  });

  it('never requests valid or uncited reports and rejects an invalid limit', async () => {
    const { ctx, requests } = await rawContext(createMemoryBucket(), only);
    const facts = [
      { ...legacy, form: 'F3X' },
      { ...legacy, fileNumber: n + 1 },
    ];
    const result = await recoverFilingForms(ctx, facts, cited);
    expect(result.rows).toBe(facts);
    expect(result.complete).toBe(true);
    expect(requests()).toEqual([]);
    await expect(recoverFilingForms(ctx, [legacy], cited, MANUAL_FORM_LIMIT + 1)).rejects.toThrow();
  });
});
