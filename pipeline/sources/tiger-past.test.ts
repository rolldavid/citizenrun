import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readSavedSample } from '../testing/saved-sample.ts';
import { scriptedRun } from './dataset.fixtures.ts';
import { congressForElectionYear, loadPastLayer, pickPastFile } from './tiger-past.ts';

const FIXTURES = join(import.meta.dirname, '..', '__fixtures__', 's07');

async function listing(name: string): Promise<string> {
  return Buffer.from((await readSavedSample(join(FIXTURES, name))).bytes).toString('latin1');
}

function page(names: readonly string[]): string {
  return `<html><body>${names.map((name) => `<a href="${name}">${name}</a>`).join('\n')}</body></html>`;
}

describe('past TIGER layers', () => {
  it('congressForElectionYear gives 116, 117, 118 and 119 for 2018 to 2024', () => {
    expect([2018, 2020, 2022, 2024].map(congressForElectionYear)).toEqual([116, 117, 118, 119]);
  });

  it('pickPastFile takes the largest cd number not above the elected Congress from the saved 2018 listing', async () => {
    const html = await listing('tiger2018-cd-listing.html');
    expect(pickPastFile(html, 2018, 'cd', '37')).toBe('tl_2018_us_cd116.zip');
    expect(
      pickPastFile(page(['tl_2020_us_cd116.zip', 'tl_2020_us_cd118.zip']), 2020, 'cd', '37'),
    ).toBe('tl_2020_us_cd116.zip');
  });

  it('pickPastFile takes the state cd file from a listing of per-state files', () => {
    const html = page(['tl_2024_37_cd119.zip', 'tl_2024_53_cd119.zip', 'tl_2024_us_cd119.zip']);
    expect(pickPastFile(html, 2024, 'cd', '37')).toBe('tl_2024_37_cd119.zip');
    expect(pickPastFile(html, 2024, 'cd', '53')).toBe('tl_2024_53_cd119.zip');
    expect(pickPastFile(html, 2024, 'cd', '06')).toBe('tl_2024_us_cd119.zip');
  });

  it("pickPastFile finds the state's sldl file in the saved 2022 listing and null for a state without one", async () => {
    const html = await listing('tiger2022-sldl-listing.html');
    expect(pickPastFile(html, 2022, 'sldl', '37')).toBe('tl_2022_37_sldl.zip');
    expect(pickPastFile(html, 2022, 'sldl', '31')).toBeNull();
    expect(pickPastFile(html, 2022, 'sldu', '37')).toBeNull();
  });

  it('a listing with no file for the state is missing and a refused listing is failed', async () => {
    const empty = scriptedRun(() => ({ kind: 'body', contentType: 'text/html', body: page([]) }));
    await expect(loadPastLayer(empty.ctx, 2022, 'sldl', '31')).resolves.toEqual({
      status: 'missing',
      detail: 'no_file',
    });
    const refused = scriptedRun(() => ({ kind: 'disallowed', reason: 'robots' }));
    await expect(loadPastLayer(refused.ctx, 2022, 'sldl', '37')).resolves.toEqual({
      status: 'failed',
      detail: 'listing:robots',
    });
  });
});
