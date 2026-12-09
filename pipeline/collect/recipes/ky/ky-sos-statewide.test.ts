import { afterEach, describe, expect, it } from 'vitest';
import { removeStateDirs } from '../../../lib/fetch/test-fakes.ts';
import { FakePathDriver, allKeys, recipeHarness } from './browser-list.fixtures.ts';
import { kySosStatewideRecipe } from './ky-sos-statewide.ts';

const PAGE = 'https://web.sos.ky.gov/CandidateFilings/Default.aspx';
const SEARCH_PAGE = '<html><body><a>Excel spreadsheet of All Candidates</a></body></html>';
// A fixture export: one invented row under office and name columns, no contact column.
const EXPORT = 'Office,Candidate\nFixture Office,Fixture Person\n';

afterEach(async () => {
  await removeStateDirs();
});

function exportOf(text: string) {
  return () => ({
    bytes: new Uint8Array(Buffer.from(text, 'utf8')),
    suggestedName: 'statewide.xls',
    finalUrl: PAGE,
    status: 200,
  });
}

describe('ky-sos-statewide', () => {
  it('is the statewide filings export, read into raw/filings', () => {
    expect(kySosStatewideRecipe).toMatchObject({
      id: 'ky-sos-statewide',
      sourceId: 'ky-sos-statewide',
      state: 'KY',
      kind: 'postback',
      hosts: ['web.sos.ky.gov'],
      sink: 'raw_filings',
    });
  });

  it('stores the export at its own raw/filings key and nowhere else', async () => {
    const fake = new FakePathDriver(() => ({ status: 200, body: SEARCH_PAGE }), exportOf(EXPORT));
    const h = await recipeHarness({ fake, state: 'KY' });
    const outcome = await kySosStatewideRecipe.run(h.ctx);
    expect(outcome).toMatchObject({ result: 'saved', rows: null });
    expect(fake.visits).toEqual([PAGE]);
    expect(fake.presses).toEqual(['Excel spreadsheet of All Candidates']);
    expect((await allKeys(h.bucket)).filter((key) => !key.startsWith('pipeline-state/'))).toEqual([
      'raw/filings/KY/2026-12-06/ky-sos-statewide/093015Z.bin',
      'raw/filings/KY/2026-12-06/ky-sos-statewide/093015Z.json',
    ]);
  });

  it('a challenged first document gives challenge', async () => {
    const fake = new FakePathDriver(() => ({ status: 403, body: 'Forbidden' }), exportOf(EXPORT));
    const h = await recipeHarness({ fake, state: 'KY' });
    expect(await kySosStatewideRecipe.run(h.ctx)).toEqual({
      result: 'challenge',
      host: 'web.sos.ky.gov',
      marker: 'forbidden_first',
    });
  });

  it('refuses a voter-file header and writes nothing (R5)', async () => {
    const fake = new FakePathDriver(
      () => ({ status: 200, body: SEARCH_PAGE }),
      exportOf('Name,Date of Birth\nFixture Person,2000-01-01\n'),
    );
    const h = await recipeHarness({ fake, state: 'KY' });
    expect(await kySosStatewideRecipe.run(h.ctx)).toEqual({
      result: 'disallowed',
      reason: 'blocked_host',
    });
    expect((await allKeys(h.bucket)).filter((key) => key.startsWith('raw/'))).toEqual([]);
  });
});
