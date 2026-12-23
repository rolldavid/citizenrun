import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  NY_NYSSA_SHERIFFS,
  NY_NYSSA_SHERIFFS_URL,
  nyNyssaSheriffTitle,
  parseNyNyssaSheriffsHtml,
  readNyNyssaSheriffs,
} from './ny-nyssa-sheriffs.ts';

function mockContext(
  responses: Readonly<Record<string, { status: number; body: string }>>,
): RunContext {
  const bytesByKey = new Map<string, Uint8Array>();
  return {
    today: '2026-12-22',
    now: new Date('2026-12-22T12:00:00.000Z'),
    bucket: {
      getBytes: (key: string) => Promise.resolve(bytesByKey.get(key) ?? null),
    },
    fetcher: {
      fetch: (req: { url: string }) => {
        const match = responses[req.url];
        if (match === undefined) return Promise.resolve({ kind: 'error', status: 404 });
        const key = `mock:${req.url}`;
        bytesByKey.set(key, new TextEncoder().encode(match.body));
        return Promise.resolve({
          kind: 'ok',
          finalUrl: req.url,
          cacheKey: key,
          contentType: 'text/html',
        });
      },
    },
  } as unknown as RunContext;
}

describe('New York NYSSA county sheriffs adapter', () => {
  it('maps upstate county sheriff titles and rejects NYC appointed boroughs', () => {
    expect(nyNyssaSheriffTitle('Albany County', 'Sheriff')).toBe('Albany County Sheriff');
    expect(nyNyssaSheriffTitle('St. Lawrence County', 'Sheriff')).toBe(
      'St. Lawrence County Sheriff',
    );
    expect(nyNyssaSheriffTitle('Bronx County', 'Sheriff')).toBeNull();
    expect(nyNyssaSheriffTitle('Kings County', 'Sheriff')).toBeNull();
    expect(nyNyssaSheriffTitle('Albany County', 'Clerk')).toBeNull();
  });

  it('parses gallery items, excludes NYC boroughs, and keeps only external official URLs', () => {
    const html = `
      <a class="gallery-item" href="https://www.albanycounty.example.gov/sheriff">
        <div class="overlay">
          <p class="title">Sheriff Jordan K. Mercer</p>
          <p class="caption">Albany County</p>
          <p class="description">Undersheriff Taylor Brooks</p>
        </div>
      </a>
      <a class="gallery-item" href="https://nysheriffs.org/sheriffs/wayne-county/">
        <div class="overlay">
          <p class="title">Sheriff Casey R. Vance</p>
          <p class="caption">Wayne County</p>
        </div>
      </a>
      <a class="gallery-item" href="https://www.nyc.gov/sheriff">
        <div class="overlay">
          <p class="title">Sheriff Morgan Quinn</p>
          <p class="caption">Bronx County</p>
        </div>
      </a>
    `;
    const parsed = parseNyNyssaSheriffsHtml(
      html,
      { sourceUrl: NY_NYSSA_SHERIFFS_URL, readOn: '2026-12-22' },
      2,
    );
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [
        r.unit.name,
        r.officeTitle,
        r.holder?.full,
        r.officePage,
        r.selection,
      ]),
    ).toEqual([
      [
        'Albany County',
        'Sheriff',
        'Jordan K. Mercer',
        'https://www.albanycounty.example.gov/sheriff',
        'elected',
      ],
      ['Wayne County', 'Sheriff', 'Casey R. Vance', null, 'elected'],
    ]);
  });

  it('fails closed when fewer than the minimum elected counties are present', async () => {
    const html = `
      <a class="gallery-item" href="https://www.albanycounty.example.gov/sheriff">
        <div class="overlay">
          <p class="title">Sheriff Jordan K. Mercer</p>
          <p class="caption">Albany County</p>
        </div>
      </a>
    `;
    const ctx = mockContext({ [NY_NYSSA_SHERIFFS_URL]: { status: 200, body: html } });
    expect(await readNyNyssaSheriffs(ctx)).toEqual({
      kind: 'format',
      directory: NY_NYSSA_SHERIFFS.key,
      url: NY_NYSSA_SHERIFFS_URL,
    });
  });
});
