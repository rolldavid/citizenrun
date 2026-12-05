import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { s09Context, scriptFetcher } from '../__fixtures__/s09/zz-s09.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import {
  ARCHIVES_ELECTORAL_DATASET,
  archivesElectoralUrl,
  loadArchivesElectoral,
  parseElectoralResults,
} from './archives-electoral.ts';
import type { ElectoralResults } from './archives-electoral.ts';
import { DatasetUnavailableError } from './dataset.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'archives-electoral');

async function page(year: number): Promise<string> {
  const { bytes, meta } = await readSavedSample(join(FIXTURES, `${String(year)}.html`));
  expect(meta.url).toBe(archivesElectoralUrl(year));
  return new TextDecoder('utf-8').decode(bytes);
}

async function results(year: number): Promise<ElectoralResults> {
  const parsed = parseElectoralResults(await page(year), year);
  if (!parsed.ok) {
    throw new Error(`the saved ${String(year)} page does not parse: ${parsed.detail}`);
  }
  return parsed.results;
}

describe('parseElectoralResults', () => {
  it('reads the 50 States and the District, whose electoral votes total 538', async () => {
    const r = await results(2004);
    expect(r.year).toBe(2004);
    expect(r.states).toHaveLength(51);
    expect(new Set(r.states.map((row) => row.state)).size).toBe(51);
    expect(r.states.reduce((sum, row) => sum + row.electoralVotes, 0)).toBe(538);
    expect(r.total.electoralVotes).toBe(538);
    expect(r.states.find((row) => row.state === 'DC')).toEqual({
      state: 'DC',
      electoralVotes: 3,
      president: [{ name: 'John F. Kerry', votes: 3 }],
      vicePresident: [{ name: 'John Edwards', votes: 3 }],
    });
  });

  it("keeps a faithless elector's vote under its own name", async () => {
    const r = await results(2004);
    expect(r.states.find((row) => row.state === 'MN')).toEqual({
      state: 'MN',
      electoralVotes: 10,
      president: [
        { name: 'John F. Kerry', votes: 9 },
        { name: 'John Edwards', votes: 1 },
      ],
      vicePresident: [{ name: 'John Edwards', votes: 10 }],
    });
    expect(r.total.president).toEqual([
      { name: 'George W. Bush', votes: 286 },
      { name: 'John F. Kerry', votes: 251 },
      { name: 'John Edwards', votes: 1 },
    ]);
    expect(r.total.vicePresident).toEqual([
      { name: 'Richard B. Cheney', votes: 286 },
      { name: 'John Edwards', votes: 252 },
    ]);
  });

  it('reads footnoted State names and the split States of 2024', async () => {
    const r = await results(2024);
    expect(r.states).toHaveLength(51);
    expect(r.total).toEqual({
      electoralVotes: 538,
      president: [
        { name: 'Kamala D. Harris', votes: 226 },
        { name: 'Donald J. Trump', votes: 312 },
      ],
      vicePresident: [
        { name: 'Tim Walz', votes: 226 },
        { name: 'JD Vance', votes: 312 },
      ],
    });
    const byState = new Map(r.states.map((row) => [row.state, row]));
    expect(byState.get('IN')?.electoralVotes).toBe(11);
    expect(byState.get('OR')?.president).toEqual([{ name: 'Kamala D. Harris', votes: 8 }]);
    expect(byState.get('ME')).toEqual({
      state: 'ME',
      electoralVotes: 4,
      president: [
        { name: 'Kamala D. Harris', votes: 3 },
        { name: 'Donald J. Trump', votes: 1 },
      ],
      vicePresident: [
        { name: 'Tim Walz', votes: 3 },
        { name: 'JD Vance', votes: 1 },
      ],
    });
    expect(byState.get('NE')?.president).toEqual([
      { name: 'Kamala D. Harris', votes: 1 },
      { name: 'Donald J. Trump', votes: 4 },
    ]);
  });

  it('a page missing a State fails with archives_shape', async () => {
    const html = await page(2004);
    const wyoming = /<tr>\s*<td>Wyoming<\/td>[\s\S]*?<\/tr>/.exec(html);
    expect(wyoming).not.toBeNull();
    const parsed = parseElectoralResults(html.replace(wyoming?.[0] ?? '', ''), 2004);
    expect(parsed).toMatchObject({ ok: false, reason: 'archives_shape' });
    expect(!parsed.ok && parsed.detail).toContain('WY');
  });

  it('a page whose Total disagrees with its States, or with no table, fails with archives_shape', async () => {
    const html = await page(2004);
    const changed = html.replace(/(<td>Alabama<\/td>\s*<td align="right">)9</, '$110<');
    expect(changed).not.toBe(html);
    expect(parseElectoralResults(changed, 2004)).toMatchObject({
      ok: false,
      reason: 'archives_shape',
    });
    expect(parseElectoralResults('<html><body><p>Results</p></body></html>', 2004)).toEqual({
      ok: false,
      reason: 'archives_shape',
      detail: 'no table of electoral votes by State',
    });
  });
});

describe('loadArchivesElectoral', () => {
  it("downloads a year's page once per run as that year's edition", async () => {
    const bucket = createMemoryBucket();
    const html = await page(2024);
    const fetcher = scriptFetcher(bucket, (req) =>
      req.url === archivesElectoralUrl(2024)
        ? { body: html, contentType: 'text/html; charset=utf-8' }
        : undefined,
    );
    const ctx = s09Context(bucket, fetcher);
    const loaded = await loadArchivesElectoral(ctx, 2024);
    expect(loaded.key).toBe(
      `datasets/${ARCHIVES_ELECTORAL_DATASET}/2024/electoral-college-2024.html`,
    );
    expect(parseElectoralResults(loaded.html, 2024).ok).toBe(true);
    await loadArchivesElectoral(ctx, 2024);
    expect(fetcher.requests.map((r) => r.req.url)).toEqual([archivesElectoralUrl(2024)]);
  });

  it('a refused page is unavailable', async () => {
    const bucket = createMemoryBucket();
    await expect(
      loadArchivesElectoral(
        s09Context(
          bucket,
          scriptFetcher(bucket, () => ({ kind: 'challenge', status: 403 })),
        ),
        2020,
      ),
    ).rejects.toBeInstanceOf(DatasetUnavailableError);
  });
});
