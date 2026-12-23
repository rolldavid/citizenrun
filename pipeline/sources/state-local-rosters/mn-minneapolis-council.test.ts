import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  MN_MINNEAPOLIS_COUNCIL,
  MN_MINNEAPOLIS_COUNCIL_URL,
  MN_MINNEAPOLIS_MAYOR_URL,
  mnMinneapolisTitle,
  parseMinneapolisCouncilHtml,
  parseMinneapolisMayorHtml,
  readMinneapolisCouncil,
} from './mn-minneapolis-council.ts';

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

describe('Minneapolis Mayor and City Council adapter', () => {
  it('maps exact template titles for Mayor and Wards 1-13', () => {
    expect(mnMinneapolisTitle('Minneapolis', 'Mayor', null)).toBe('Minneapolis Mayor');
    expect(mnMinneapolisTitle('Minneapolis city', 'Mayor', null)).toBe('Minneapolis city Mayor');
    expect(mnMinneapolisTitle('Minneapolis', 'Council Member', 'Ward 1')).toBe(
      'Minneapolis Council Member, Ward 1',
    );
    expect(mnMinneapolisTitle('Minneapolis city', 'Council Member', 'Ward 13')).toBe(
      'Minneapolis city Council Member, Ward 13',
    );
    expect(mnMinneapolisTitle('Minneapolis', 'Council Member', 'Ward 14')).toBeNull();
    expect(mnMinneapolisTitle('St. Paul', 'Mayor', null)).toBeNull();
  });

  it('parses Ward council members and Mayor while skipping vacant seats', () => {
    const councilHtml = `
      <main>
        <a href="/government/city-council/members/ward-1/">Ward 1 - Alex Mercer</a>
        <a href="/government/city-council/members/ward-2/">Ward 2 - Jordan Vance</a>
        <a href="/government/city-council/members/ward-3/">Ward 3 - Vacant</a>
        <a href="/government/city-council/members/ward-13/">Ward 13 - Morgan Reyes</a>
      </main>
    `;
    const parsed = parseMinneapolisCouncilHtml(
      councilHtml,
      { sourceUrl: MN_MINNEAPOLIS_COUNCIL_URL, readOn: '2026-12-22' },
      3,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.rows.map((r) => [r.seat, r.holder?.full, r.holder?.middle])).toEqual([
      ['Ward 1', 'Alex Mercer', null],
      ['Ward 2', 'Jordan Vance', null],
      ['Ward 13', 'Morgan Reyes', null],
    ]);
    expect(parsed?.unread).toEqual(['Ward 3 | Vacant']);

    const mayorHtml = `<main><h2>Mayor Taylor Quinn</h2><p>Contact the Mayor</p></main>`;
    const mayor = parseMinneapolisMayorHtml(mayorHtml, {
      sourceUrl: MN_MINNEAPOLIS_MAYOR_URL,
      readOn: '2026-12-22',
    });
    expect(mayor?.officeTitle).toBe('Mayor');
    expect(mayor?.holder?.full).toBe('Taylor Quinn');
    expect(mayor?.holder?.middle).toBeNull();
  });

  it('reads both council and mayor pages via fetcher', async () => {
    const wardLinks = Array.from(
      { length: 13 },
      (_, i) =>
        `<a href="/government/city-council/members/ward-${String(i + 1)}/">Ward ${String(i + 1)} - Alex Mercer</a>`,
    ).join('');
    const ctx = mockContext({
      [MN_MINNEAPOLIS_COUNCIL_URL]: { status: 200, body: `<main>${wardLinks}</main>` },
      [MN_MINNEAPOLIS_MAYOR_URL]: { status: 200, body: `<main><h2>Mayor Casey Brooks</h2></main>` },
    });
    const res = await readMinneapolisCouncil(ctx);
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      expect(res.counts.documents).toBe(2);
      expect(res.counts.holders).toBe(14);
      expect(res.counts.droppedContact).toBe(0);
      expect(res.rows[0]?.officeTitle).toBe('Mayor');
    }

    const refusedCtx = mockContext({ [MN_MINNEAPOLIS_COUNCIL_URL]: { status: 403, body: '' } });
    expect(await readMinneapolisCouncil(refusedCtx)).toEqual({
      kind: 'refused',
      directory: MN_MINNEAPOLIS_COUNCIL.key,
      url: MN_MINNEAPOLIS_COUNCIL_URL,
      status: 403,
    });
  });
});
