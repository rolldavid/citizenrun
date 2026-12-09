import { afterEach, describe, expect, it } from 'vitest';
import { SnapshotSidecarSchema } from '../../../crawlers/archiver.ts';
import { bucketKeys } from '../../../lib/bucket.ts';
import { removeStateDirs } from '../../../lib/fetch/test-fakes.ts';
import { createMemoryBucket } from '../../../testing/memory-bucket.ts';
import { FakePathDriver, allKeys, recipeHarness } from './browser-list.fixtures.ts';
import { kySosRecipe } from './ky-sos.ts';

const PAGE = 'https://web.sos.ky.gov/CandidateFilings/countyfilings.aspx';
const CONTROL = 'Excel spreadsheet of All Candidates';
const SEARCH_PAGE =
  '<html><body><form><input type="submit" value="Excel spreadsheet of All Candidates"></form></body></html>';
// A fixture export: two invented rows under office and name columns, no contact column.
const EXPORT = 'Office,Candidate\nFixture Office,Fixture Person\n';

afterEach(async () => {
  await removeStateDirs();
});

function exportOf(text: string) {
  return () => ({
    bytes: new Uint8Array(Buffer.from(text, 'utf8')),
    suggestedName: '../../candidates.xls',
    finalUrl: PAGE,
    status: 200,
  });
}

describe('ky-sos', () => {
  it('is the county filings export, read into raw/filings', () => {
    expect(kySosRecipe).toMatchObject({
      id: 'ky-sos',
      sourceId: 'ky-sos',
      state: 'KY',
      kind: 'postback',
      hosts: ['web.sos.ky.gov'],
      sink: 'raw_filings',
    });
  });

  it('presses the export control and stores the file at its raw/filings key with the sidecar', async () => {
    const fake = new FakePathDriver(() => ({ status: 200, body: SEARCH_PAGE }), exportOf(EXPORT));
    const h = await recipeHarness({ fake, state: 'KY' });
    const outcome = await kySosRecipe.run(h.ctx);
    const key = bucketKeys.rawFilings('KY', '2026-12-06', 'ky-sos', '093015', 'bin');
    expect(outcome).toMatchObject({ result: 'saved', rows: null });
    if (outcome.result !== 'saved') {
      throw new Error('not saved');
    }
    expect(outcome.files).toEqual([
      expect.objectContaining({
        key,
        bytes: EXPORT.length,
        url: PAGE,
        finalUrl: PAGE,
        fetchedAt: '2026-12-06T09:30:15.000Z',
        via: 'browser',
        capture: null,
      }),
    ]);
    expect(fake.visits).toEqual([PAGE]);
    expect(fake.presses).toEqual([CONTROL]);
    expect(Buffer.from((await h.bucket.getBytes(key)) ?? []).toString('utf8')).toBe(EXPORT);
    const sidecar = await h.bucket.getJson(
      bucketKeys.rawFilingsSidecar('KY', '2026-12-06', 'ky-sos', '093015'),
      SnapshotSidecarSchema,
    );
    expect(sidecar).toMatchObject({ url: PAGE, status: 200, bytes: EXPORT.length });
    expect(sidecar?.unchanged).toBeUndefined();
  });

  it('writes only its raw/filings key: nothing in the raw cache or collected/, and no suggested name', async () => {
    const fake = new FakePathDriver(() => ({ status: 200, body: SEARCH_PAGE }), exportOf(EXPORT));
    const h = await recipeHarness({ fake, state: 'KY' });
    await kySosRecipe.run(h.ctx);
    await h.manifest.flush();
    const keys = await allKeys(h.bucket);
    const written = keys.filter((key) => !key.startsWith('pipeline-state/'));
    expect(written).toEqual([
      'raw/filings/KY/2026-12-06/ky-sos/093015Z.bin',
      'raw/filings/KY/2026-12-06/ky-sos/093015Z.json',
    ]);
    expect(keys.some((key) => key.includes('candidates'))).toBe(false);
  });

  it('a challenged first document gives challenge and stores nothing', async () => {
    const fake = new FakePathDriver(() => ({ status: 403, body: 'Forbidden' }), exportOf(EXPORT));
    const h = await recipeHarness({ fake, state: 'KY' });
    expect(await kySosRecipe.run(h.ctx)).toEqual({
      result: 'challenge',
      host: 'web.sos.ky.gov',
      marker: 'forbidden_first',
    });
    expect(fake.presses).toEqual([]);
    expect((await allKeys(h.bucket)).filter((key) => key.startsWith('raw/'))).toEqual([]);
  });

  it('refuses an export whose header has a voter-file column, and writes nothing (R5)', async () => {
    const fake = new FakePathDriver(
      () => ({ status: 200, body: SEARCH_PAGE }),
      exportOf('Voter ID,Name\n1,Fixture Person\n'),
    );
    const h = await recipeHarness({ fake, state: 'KY' });
    expect(await kySosRecipe.run(h.ctx)).toEqual({ result: 'disallowed', reason: 'blocked_host' });
    expect((await allKeys(h.bucket)).filter((key) => key.startsWith('raw/'))).toEqual([]);
    expect(h.lines.some((line) => line.parsed['event'] === 'browser.voter_file_refused')).toBe(
      true,
    );
  });

  it('the same bytes as the previous copy are unchanged: the body is deleted and the sidecar marked', async () => {
    const bucket = createMemoryBucket();
    const first = await recipeHarness({
      fake: new FakePathDriver(() => ({ status: 200, body: SEARCH_PAGE }), exportOf(EXPORT)),
      state: 'KY',
      bucket,
    });
    expect((await kySosRecipe.run(first.ctx)).result).toBe('saved');
    const second = await recipeHarness({
      fake: new FakePathDriver(() => ({ status: 200, body: SEARCH_PAGE }), exportOf(EXPORT)),
      state: 'KY',
      bucket,
      now: '2026-12-13T09:30:20.000Z',
    });
    expect(await kySosRecipe.run(second.ctx)).toEqual({
      result: 'unchanged',
      files: [],
      rows: null,
    });
    expect(
      await bucket.getBytes(bucketKeys.rawFilings('KY', '2026-12-13', 'ky-sos', '093020', 'bin')),
    ).toBeNull();
    const sidecar = await bucket.getJson(
      bucketKeys.rawFilingsSidecar('KY', '2026-12-13', 'ky-sos', '093020'),
      SnapshotSidecarSchema,
    );
    expect(sidecar?.unchanged).toBe(true);
  });

  it('a page without the control is an error, and its log line holds no path', async () => {
    const fake = new FakePathDriver(() => ({ status: 200, body: '<html></html>' }));
    const h = await recipeHarness({ fake, state: 'KY' });
    expect(await kySosRecipe.run(h.ctx)).toEqual({ result: 'error', reason: 'network' });
    const raw = h.lines.map((line) => line.raw).join('\n');
    expect(raw).not.toContain('CandidateFilings');
    expect(h.lines.find((line) => line.parsed['event'] === 'collect.list')?.parsed).toMatchObject({
      source: 'ky-sos',
      host: 'web.sos.ky.gov',
      result: 'error',
    });
  });
});
