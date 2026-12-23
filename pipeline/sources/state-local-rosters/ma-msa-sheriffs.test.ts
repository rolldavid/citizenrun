import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  MA_MSA_BASE_URL,
  MA_MSA_COUNTY_PAGES,
  MA_MSA_SHERIFFS,
  maMsaSheriffTitle,
  parseMaMsaCountyHtml,
  readMaMsaSheriffs,
} from './ma-msa-sheriffs.ts';

function mockContext(
  responses: Readonly<Record<string, { status: number; body: string }>>,
): RunContext {
  const bytesByKey = new Map<string, Uint8Array>();
  return {
    today: '2026-12-23',
    now: new Date('2026-12-23T12:00:00.000Z'),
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

describe('Massachusetts MSA county sheriffs adapter', () => {
  it('maps county sheriff titles to the canonical MA county template title', () => {
    expect(maMsaSheriffTitle('Barnstable County', 'Sheriff')).toBe('Barnstable County Sheriff');
    expect(maMsaSheriffTitle('Barnstable County', 'Treasurer')).toBeNull();
  });

  it('extracts sitting county sheriffs and rejects interim entries', () => {
    const html = `
      <main>
        <h1>BARNSTABLE COUNTY SHERIFF'S OFFICE</h1>
        <h2>Sheriff Jordan K. Mercer</h2>
        <p>100 Civic Place, Buzzards Bay, MA 02532 (508) 555-0100</p>
      </main>
    `;
    const parsed = parseMaMsaCountyHtml(html, 'Barnstable County', {
      sourceUrl: 'https://www.masssheriffs.org/barnstable-county-sheriffs-office',
      readOn: '2026-12-23',
    });
    expect(parsed.unread).toBeNull();
    expect(parsed.row?.unit.name).toBe('Barnstable County');
    expect(parsed.row?.holder?.full).toBe('Jordan K. Mercer');
    expect(parsed.row?.quote).toBe('Barnstable County | Sheriff Jordan K. Mercer');

    const interim = parseMaMsaCountyHtml(
      '<main><h2>Sheriff Interim Taylor Brooks</h2></main>',
      'Berkshire County',
      {
        sourceUrl: 'https://www.masssheriffs.org/berkshire-county-sheriffs-office',
        readOn: '2026-12-23',
      },
    );
    expect(interim.row).toBeNull();
    expect(interim.unread).toBe('Berkshire County | Sheriff Interim Taylor Brooks');
  });

  it('fails closed when fewer than the minimum expected counties parse', async () => {
    const first = MA_MSA_COUNTY_PAGES[0];
    const ctx = mockContext({
      [first?.url ?? '']: { status: 200, body: '<main><h2>Sheriff Jordan K. Mercer</h2></main>' },
    });
    expect(await readMaMsaSheriffs(ctx)).toEqual({
      kind: 'format',
      directory: MA_MSA_SHERIFFS.key,
      url: MA_MSA_BASE_URL,
    });
  });
});
