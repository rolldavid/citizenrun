import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  OR_PORTLAND_COUNCIL,
  OR_PORTLAND_COUNCIL_URL,
  OR_PORTLAND_MAYOR_URL,
  parsePortlandCouncilHtml,
  parsePortlandMayorHtml,
  readPortlandCouncil,
} from './or-portland-council.ts';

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
        if (match.status === 403) return Promise.resolve({ kind: 'error', status: 403 });
        const key = `mock:${req.url}`;
        bytesByKey.set(key, new TextEncoder().encode(match.body));
        return Promise.resolve({
          kind: 'ok',
          finalUrl: req.url,
          cacheKey: key,
          contentType: 'text/html; charset=utf-8',
        });
      },
    },
  } as unknown as RunContext;
}

describe('Portland Mayor and City Council adapter', () => {
  it('parses multi-member district councilors and Mayor while skipping vacancies and district index links', () => {
    const councilHtml = `
      <main>
        <a href="/council/districts/1">Learn about District 1.</a>
        <a href="/council/districts/1/alex-mercer">Alex Mercer</a>
        <a href="/council/districts/1/jordan-vance">Jordan Vance</a>
        <a href="/council/districts/2/morgan-reyes">Morgan Reyes</a>
        <a href="/council/districts/3/vacant">Vacant</a>
        <a href="/council/districts/4/taylor-quinn">Taylor Quinn</a>
      </main>
    `;
    const parsed = parsePortlandCouncilHtml(
      councilHtml,
      { sourceUrl: OR_PORTLAND_COUNCIL_URL, readOn: '2026-12-22' },
      3,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.rows.map((r) => [r.seat, r.holder?.full, r.holder?.middle])).toEqual([
      ['District 1', 'Alex Mercer', null],
      ['District 1', 'Jordan Vance', null],
      ['District 2', 'Morgan Reyes', null],
      ['District 4', 'Taylor Quinn', null],
    ]);
    expect(parsed?.unread).toEqual(['District 3 | Vacant']);

    const mayorHtml = `<main><h1>Mayor Casey Brooks</h1></main>`;
    const mayor = parsePortlandMayorHtml(mayorHtml, {
      sourceUrl: OR_PORTLAND_MAYOR_URL,
      readOn: '2026-12-22',
    });
    expect(mayor?.officeTitle).toBe('Mayor');
    expect(mayor?.holder?.full).toBe('Casey Brooks');
    expect(mayor?.holder?.middle).toBeNull();
  });

  it('reads both council and mayor pages via fetcher and handles 403 refusal', async () => {
    const names = [
      ['1', 'Alex Mercer'],
      ['1', 'Jordan Vance'],
      ['1', 'Morgan Reyes'],
      ['2', 'Taylor Quinn'],
      ['2', 'Casey Brooks'],
      ['2', 'Devon Ellis'],
      ['3', 'Avery Patel'],
      ['3', 'Riley Chen'],
      ['3', 'Skyler Morales'],
      ['4', 'Cameron Ortiz'],
      ['4', 'Drew Bennett'],
      ['4', 'Quinn Foster'],
    ] as const;
    const links = names
      .map(
        ([d, n]) =>
          `<a href="/council/districts/${d}/${n.toLowerCase().replace(/\s+/gu, '-')}">${n}</a>`,
      )
      .join('');
    const ctx = mockContext({
      [OR_PORTLAND_COUNCIL_URL]: { status: 200, body: `<main>${links}</main>` },
      [OR_PORTLAND_MAYOR_URL]: { status: 200, body: `<main><h1>Mayor Parker Hayes</h1></main>` },
    });
    const res = await readPortlandCouncil(ctx);
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      expect(res.counts.documents).toBe(2);
      expect(res.counts.holders).toBe(13);
      expect(res.counts.droppedContact).toBe(0);
      expect(res.rows[0]?.officeTitle).toBe('Mayor');
    }

    const refusedCtx = mockContext({ [OR_PORTLAND_COUNCIL_URL]: { status: 403, body: '' } });
    expect(await readPortlandCouncil(refusedCtx)).toEqual({
      kind: 'refused',
      directory: OR_PORTLAND_COUNCIL.key,
      url: OR_PORTLAND_COUNCIL_URL,
      status: 403,
    });
  });
});
