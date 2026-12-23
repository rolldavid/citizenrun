import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  KS_KRODA_DIRECTORY_URL,
  KS_KRODA_REGISTERS_OF_DEEDS,
  parseKsKrodaHtml,
  readKsKrodaRegistersOfDeeds,
} from './ks-kroda-registers-of-deeds.ts';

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

describe('Kansas KRODA registers of deeds adapter', () => {
  it('parses County and Name columns, normalizes middle initials, ignores phones/emails, and skips interim rows', () => {
    const html = `
      <table>
        <tr><th>COUNTY</th><th>NAME</th><th>PHONE #</th><th>E-MAIL</th></tr>
        <tr><td>Allen</td><td>Jordan K Mercer</td><td>555-010-1000</td><td>example@example.invalid</td></tr>
        <tr><td>Wyandotte</td><td>Casey R. Vance, Jr.</td><td>555-010-1001</td><td>example2@example.invalid</td></tr>
        <tr><td>Barton</td><td>Interim Taylor Brooks</td><td>555-010-1002</td><td>example3@example.invalid</td></tr>
      </table>
    `;
    const parsed = parseKsKrodaHtml(
      html,
      { sourceUrl: KS_KRODA_DIRECTORY_URL, readOn: '2026-12-23' },
      2,
    );
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.termYears]),
    ).toEqual([
      ['Allen County', 'Register of Deeds', 'Jordan K. Mercer', 4],
      ['Wyandotte County', 'Register of Deeds', 'Casey R. Vance, Jr.', 4],
    ]);
    expect(parsed?.unread).toEqual(['Barton County | Interim Taylor Brooks']);
  });

  it('fails closed when fewer than the minimum expected counties are present', async () => {
    const html = `<table><tr><td>Allen</td><td>Jordan Mercer</td></tr></table>`;
    const ctx = mockContext({ [KS_KRODA_DIRECTORY_URL]: { status: 200, body: html } });
    expect(await readKsKrodaRegistersOfDeeds(ctx)).toEqual({
      kind: 'format',
      directory: KS_KRODA_REGISTERS_OF_DEEDS.key,
      url: KS_KRODA_DIRECTORY_URL,
    });
  });
});
