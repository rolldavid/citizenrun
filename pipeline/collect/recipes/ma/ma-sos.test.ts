import { afterEach, describe, expect, it } from 'vitest';
import { SnapshotSidecarSchema } from '../../../crawlers/archiver.ts';
import { bucketKeys } from '../../../lib/bucket.ts';
import { removeStateDirs } from '../../../lib/fetch/test-fakes.ts';
import { FakePathDriver, allKeys, recipeHarness } from '../ky/browser-list.fixtures.ts';
import { maSosRecipe } from './ma-sos.ts';

const PAGE =
  'https://www.sec.state.ma.us/divisions/elections/research-and-statistics/2026-state-election-candidates.htm';
// A fixture list page: an office heading and one invented entry, no address.
const LIST_PAGE =
  '<html><body><h2>Fixture Office</h2><p>Fixture Person, Fixture Party</p></body></html>';
// The challenge as the host answered the plain client: Incapsula's cookies on a short "Loading" body.
const INCAPSULA_ANSWER = {
  status: 200,
  body: '<html><body>Loading</body></html>',
  setCookies: ['visid_incap_0000000=fixture; path=/', 'incap_ses_000_0000000=fixture; path=/'],
};

afterEach(async () => {
  await removeStateDirs();
});

describe('ma-sos', () => {
  it('is the candidate list page, read into raw/filings', () => {
    expect(maSosRecipe).toMatchObject({
      id: 'ma-sos',
      sourceId: 'ma-sos',
      state: 'MA',
      kind: 'download',
      hosts: ['www.sec.state.ma.us'],
      sink: 'raw_filings',
    });
  });

  it('stores the rendered list page at its raw/filings key only, never in the raw cache', async () => {
    const fake = new FakePathDriver(() => ({ status: 200, body: LIST_PAGE }));
    const h = await recipeHarness({ fake, state: 'MA' });
    const outcome = await maSosRecipe.run(h.ctx);
    const key = bucketKeys.rawFilings('MA', '2026-12-06', 'ma-sos', '093015', 'html');
    expect(outcome).toMatchObject({ result: 'saved', rows: null });
    if (outcome.result !== 'saved') {
      throw new Error('not saved');
    }
    expect(outcome.files).toEqual([
      expect.objectContaining({ key, contentType: 'text/html', via: 'browser', url: PAGE }),
    ]);
    expect(fake.visits).toEqual([PAGE]);
    expect(fake.presses).toEqual([]);
    expect(Buffer.from((await h.bucket.getBytes(key)) ?? []).toString('utf8')).toBe(LIST_PAGE);
    expect((await allKeys(h.bucket)).filter((k) => !k.startsWith('pipeline-state/'))).toEqual([
      'raw/filings/MA/2026-12-06/ma-sos/093015Z.html',
      'raw/filings/MA/2026-12-06/ma-sos/093015Z.json',
    ]);
    expect(
      await h.bucket.getJson(
        bucketKeys.rawFilingsSidecar('MA', '2026-12-06', 'ma-sos', '093015'),
        SnapshotSidecarSchema,
      ),
    ).toMatchObject({ url: PAGE, status: 200, bytes: LIST_PAGE.length });
  });

  it("the host's Incapsula answer is challenge with its marker, and nothing is stored", async () => {
    const fake = new FakePathDriver(() => INCAPSULA_ANSWER);
    const h = await recipeHarness({ fake, state: 'MA' });
    expect(await maSosRecipe.run(h.ctx)).toEqual({
      result: 'challenge',
      host: 'www.sec.state.ma.us',
      marker: 'incapsula',
    });
    expect(
      (await allKeys(h.bucket)).filter((k) => k.startsWith('raw/') || k.startsWith('cache/')),
    ).toEqual([]);
  });

  it('refuses an answer whose table header has a voter-file column, and writes nothing (R5)', async () => {
    const fake = new FakePathDriver(() => ({
      status: 200,
      contentType: 'text/csv',
      body: 'sos voter id,name\n1,Fixture Person\n',
    }));
    const h = await recipeHarness({ fake, state: 'MA' });
    expect(await maSosRecipe.run(h.ctx)).toEqual({ result: 'disallowed', reason: 'blocked_host' });
    expect((await allKeys(h.bucket)).filter((k) => k.startsWith('raw/'))).toEqual([]);
  });

  it('a collect-local run records the copy as browser_local', async () => {
    const fake = new FakePathDriver(() => ({ status: 200, body: LIST_PAGE }));
    const h = await recipeHarness({ fake, state: 'MA' });
    const outcome = await maSosRecipe.run({ ...h.ctx, local: true });
    expect(outcome.result === 'saved' ? outcome.files[0]?.via : null).toBe('browser_local');
  });
});
