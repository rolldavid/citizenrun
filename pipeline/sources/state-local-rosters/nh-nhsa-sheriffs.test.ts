import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  NH_NHSA_SHERIFFS,
  NH_NHSA_SHERIFFS_URL,
  nhNhsaSheriffTitle,
  parseNhNhsaSheriffsHtml,
  readNhNhsaSheriffs,
} from './nh-nhsa-sheriffs.ts';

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

describe('New Hampshire NHSA county sheriffs adapter', () => {
  it('maps county sheriff titles to the canonical NH county template title', () => {
    expect(nhNhsaSheriffTitle('Belknap County', 'Sheriff')).toBe('Belknap County Sheriff');
    expect(nhNhsaSheriffTitle('Belknap County', 'Treasurer')).toBeNull();
    expect(nhNhsaSheriffTitle('Concord', 'Sheriff')).toBeNull();
  });

  it('parses sheriff list items, strips association officer titles, and skips interim entries', () => {
    const html = `
      <ul>
        <li><a href="https://www.belknapcounty.gov/sheriff">Jordan K. Mercer, President - Belknap County</a></li>
        <li><u>Casey R. Vance, Secretary</u><a href="https://straffordsheriff.org/">- Strafford County</a></li>
        <li>Interim Taylor Brooks - Cheshire County</li>
      </ul>
    `;
    const parsed = parseNhNhsaSheriffsHtml(
      html,
      { sourceUrl: NH_NHSA_SHERIFFS_URL, readOn: '2026-12-23' },
      2,
    );
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.officePage]),
    ).toEqual([
      ['Belknap County', 'Sheriff', 'Jordan K. Mercer', 'https://www.belknapcounty.gov/sheriff'],
      ['Strafford County', 'Sheriff', 'Casey R. Vance', 'https://straffordsheriff.org/'],
    ]);
    expect(parsed?.unread).toEqual(['Cheshire County | Interim Taylor Brooks - Cheshire County']);
  });

  it('fails closed when fewer than the minimum expected counties are present', async () => {
    const html = `<ul><li>Jordan K. Mercer - Belknap County</li></ul>`;
    const ctx = mockContext({ [NH_NHSA_SHERIFFS_URL]: { status: 200, body: html } });
    expect(await readNhNhsaSheriffs(ctx)).toEqual({
      kind: 'format',
      directory: NH_NHSA_SHERIFFS.key,
      url: NH_NHSA_SHERIFFS_URL,
    });
  });
});
