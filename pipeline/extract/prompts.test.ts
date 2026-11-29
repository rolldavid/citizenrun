import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  EXTRACT_V1_INSTRUCTIONS,
  NATIVE_PDF_TOKENS_PER_PAGE,
  SECOND_PASS_V1_INSTRUCTIONS,
} from '@citizenrun/ai';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { writeFindings } from './findings-file.ts';
import {
  PassANothingKept,
  TextMissing,
  customIdFor,
  pageForEntry,
  requestForEntry,
} from './prompts.ts';
import { fixtureEntry, fixtureFindingsFile, fixtureSha, storedEntry } from './queue.fixtures.ts';

// A hand-written one-page statute section PDF of the ZZ fixture world.
const FIXTURE_PDF = join(
  import.meta.dirname,
  '..',
  '__fixtures__',
  's03',
  'zz-statute-section.pdf',
);

describe('requests for queue entries', () => {
  it("the custom id is the hash's first 40 characters and the pass", () => {
    const sha = fixtureSha('custom');
    expect(customIdFor({ text_sha256: sha, pass: 'A' })).toBe(`${sha.slice(0, 40)}A`);
    expect(customIdFor({ text_sha256: sha, pass: 'B' })).toBe(`${sha.slice(0, 40)}B`);
    expect(customIdFor({ text_sha256: sha, pass: 'A' })).toMatch(/^[0-9a-f]{40}[AB]$/);
  });

  it('a text entry sends the stored text unchanged', async () => {
    const bucket = createMemoryBucket();
    const text = '  Fixture City Council\r\n\tMembers are paid $5,000 a year.  \n\n';
    const entry = await storedEntry(bucket, text);
    const page = await pageForEntry(bucket, entry);
    expect(page.content).toEqual({ kind: 'text', text });
    expect(page.retrievedOn).toBe('2026-11-19');
    expect(page.refs).toEqual([
      { ref: 'o1', kind: 'office', label: 'Council member, Fixture City, 5 seats' },
    ]);
    const { request, estimatedTokens } = await requestForEntry(bucket, entry);
    expect(request.system).toBe(EXTRACT_V1_INSTRUCTIONS);
    const user = request.content.find((block) => block.type === 'text');
    expect(user?.type === 'text' && user.text.includes(`>\n${text}\n</page>`)).toBe(true);
    expect(estimatedTokens).toBe(request.estimatedPromptTokens);
  });

  it('a PDF entry sends the cached PDF as a document', async () => {
    const bucket = createMemoryBucket();
    const bytes = new Uint8Array(await readFile(FIXTURE_PDF));
    const sha = createHash('sha256').update(bytes).digest('hex');
    await bucket.putBytes(bucketKeys.rawCache(sha, 'pdf'), bytes, 'application/pdf');
    const entry = fixtureEntry({ text_sha256: sha, content: 'pdf' });
    const { request, estimatedTokens } = await requestForEntry(bucket, entry);
    expect(request.content[0]).toEqual({
      type: 'document_pdf',
      base64: Buffer.from(bytes).toString('base64'),
      title: entry.url,
    });
    // The one page counts as a native PDF page on top of the prompt's characters.
    expect(estimatedTokens).toBeGreaterThan(NATIVE_PDF_TOKENS_PER_PAGE);
    expect(estimatedTokens).toBeLessThan(2 * NATIVE_PDF_TOKENS_PER_PAGE);
  });

  it('pass B lines are the act-on pairs of the entry that pass A kept', async () => {
    const bucket = createMemoryBucket();
    const text =
      'Fixture City Council. Members are paid $5,000 a year. The council has five seats.';
    const passA = await storedEntry(bucket, text, {
      refs: [
        {
          ref: 'o1',
          kind: 'office',
          key: 'fixture-council',
          label: 'Council member, Fixture City, 5 seats',
        },
        { ref: 'o2', kind: 'office', key: 'fixture-mayor', label: 'Mayor, Fixture City, 1 seat' },
      ],
    });
    await writeFindings(
      bucket,
      fixtureFindingsFile(passA, [
        {
          ref: 'o1',
          field: 'pay_period',
          value: 'year',
          quote: 'paid $5,000 a year',
          scanned: false,
        },
        {
          ref: 'o1',
          field: 'pay_amount',
          value: 500000,
          quote: 'paid $5,000 a year',
          scanned: false,
        },
        { ref: 'o1', field: 'seats', value: 5, quote: 'five seats', scanned: false },
        {
          ref: 'o2',
          field: 'pay_amount',
          value: 500000,
          quote: 'paid $5,000 a year',
          scanned: false,
        },
      ]),
    );
    const passB = {
      ...passA,
      pass: 'B' as const,
      refs: passA.refs.slice(0, 1),
      fields: ['pay_amount' as const, 'pay_period' as const],
    };
    const { request } = await requestForEntry(bucket, passB);
    expect(request.system).toBe(SECOND_PASS_V1_INSTRUCTIONS);
    expect(request.content[0]).toEqual({
      type: 'document_text',
      text,
      title: passA.url,
      citations: true,
    });
    const ask = request.content[1];
    const lines =
      ask?.type === 'text' ? ask.text.split('\n').filter((line) => /^[oc]\d+\./.test(line)) : [];
    expect(lines).toEqual(['o1.pay_amount:', 'o1.pay_period:']);
  });

  it('a pass B entry whose pass A kept nothing is refused before a request', async () => {
    const bucket = createMemoryBucket();
    const passA = await storedEntry(bucket, 'Fixture text.');
    await expect(requestForEntry(bucket, { ...passA, pass: 'B' })).rejects.toThrow(
      PassANothingKept,
    );
  });

  it('a missing text throws TextMissing', async () => {
    const bucket = createMemoryBucket();
    const sha = fixtureSha('missing');
    const error: unknown = await requestForEntry(bucket, fixtureEntry({ text_sha256: sha })).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(TextMissing);
    expect((error as TextMissing).textSha256).toBe(sha);
    expect((error as Error).message).toContain(sha);
    await expect(
      requestForEntry(bucket, fixtureEntry({ text_sha256: sha, content: 'pdf' })),
    ).rejects.toThrow(TextMissing);
  });
});
