import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  CO_AURORA_COUNCIL,
  CO_AURORA_COUNCIL_URL,
  parseAuroraCouncilHtml,
  readAuroraCouncil,
} from './co-aurora-council.ts';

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

describe('Aurora Mayor and City Council adapter', () => {
  it('parses Mayor, Roman-numeral Wards, and At-Large seats with Mayor Pro Tem role', () => {
    const html = `
      <h2>Mayor</h2>
      <a class="imageButton" title="Jordan Mercer"><span>Jordan Mercer</span></a>
      <h2>Wards</h2>
      <a class="imageButton" title="Casey Vance - Ward I"><span>Casey Vance - Ward I</span></a>
      <a class="imageButton" title="Françoise Ellis - Ward VI"><span>Françoise Ellis - Ward VI</span></a>
      <h2>At Large</h2>
      <a class="imageButton" title="Morgan Quinn-Reyes - Mayor Pro Tem"><span>Morgan Quinn-Reyes - Mayor Pro Tem</span></a>
      <a class="imageButton" title="Taylor Parker"><span>Taylor Parker</span></a>
    `;
    const parsed = parseAuroraCouncilHtml(
      html,
      { sourceUrl: CO_AURORA_COUNCIL_URL, readOn: '2026-12-22' },
      5,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.officeTitle, r.seat, r.role, r.holder?.full])).toEqual([
      ['City Council Member', 'At-Large', 'Mayor Pro Tem', 'Morgan Quinn-Reyes'],
      ['City Council Member', 'At-Large', null, 'Taylor Parker'],
      ['City Council Member', 'Ward 1', null, 'Casey Vance'],
      ['City Council Member', 'Ward 6', null, 'Françoise Ellis'],
      ['Mayor', null, null, 'Jordan Mercer'],
    ]);
  });

  it('fails closed when fewer than all 11 Aurora seats are present', async () => {
    const html = `<h2>Mayor</h2><a class="imageButton" title="Jordan Mercer"></a>`;
    const ctx = mockContext({ [CO_AURORA_COUNCIL_URL]: { status: 200, body: html } });
    expect(await readAuroraCouncil(ctx)).toEqual({
      kind: 'format',
      directory: CO_AURORA_COUNCIL.key,
      url: CO_AURORA_COUNCIL_URL,
    });
  });
});
