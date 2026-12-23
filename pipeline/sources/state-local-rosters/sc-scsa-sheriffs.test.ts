import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  SC_SCSA_SHERIFFS,
  SC_SCSA_SHERIFFS_URL,
  parseScScsaSheriffsHtml,
  readScScsaSheriffs,
  scScsaSheriffTitle,
} from './sc-scsa-sheriffs.ts';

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

describe('South Carolina SCSA county sheriffs adapter', () => {
  it('maps county sheriff titles to the canonical South Carolina county template title', () => {
    expect(scScsaSheriffTitle('Abbeville County', 'Sheriff')).toBe('Abbeville County Sheriff');
    expect(scScsaSheriffTitle('Abbeville County', 'Auditor')).toBeNull();
    expect(scScsaSheriffTitle('Columbia', 'Sheriff')).toBeNull();
  });

  it('parses SVG county path aria-label entries and skips interim/vacant entries', () => {
    const html = `
      <svg>
        <path class="scsa-c" data-county="Abbeville" aria-label="Abbeville County, Sheriff Jordan K. Mercer"></path>
        <path class="scsa-c" data-county="Calhoun" aria-label="Calhoun County, Sheriff Casey R. Vance, Jr."></path>
        <path class="scsa-c" data-county="Richland" aria-label="Richland County, Sheriff Interim Taylor Brooks"></path>
      </svg>
    `;
    const parsed = parseScScsaSheriffsHtml(
      html,
      { sourceUrl: SC_SCSA_SHERIFFS_URL, readOn: '2026-12-22' },
      2,
    );
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.selection]),
    ).toEqual([
      ['Abbeville County', 'Sheriff', 'Jordan K. Mercer', 'elected'],
      ['Calhoun County', 'Sheriff', 'Casey R. Vance, Jr.', 'elected'],
    ]);
    expect(parsed?.unread).toEqual([
      'Richland County | Richland County, Sheriff Interim Taylor Brooks',
    ]);
  });

  it('fails closed when fewer than the minimum expected counties are present', async () => {
    const html = `
      <svg>
        <path class="scsa-c" data-county="Abbeville" aria-label="Abbeville County, Sheriff Jordan K. Mercer"></path>
      </svg>
    `;
    const ctx = mockContext({ [SC_SCSA_SHERIFFS_URL]: { status: 200, body: html } });
    expect(await readScScsaSheriffs(ctx)).toEqual({
      kind: 'format',
      directory: SC_SCSA_SHERIFFS.key,
      url: SC_SCSA_SHERIFFS_URL,
    });
  });
});
