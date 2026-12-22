import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  WI_MILWAUKEE_COUNCIL,
  WI_MILWAUKEE_COUNCIL_URL,
  parseMilwaukeeCouncilHtml,
  readMilwaukeeCouncil,
} from './wi-milwaukee-council.ts';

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

describe('Milwaukee Common Council adapter', () => {
  it('parses district alderpersons, preserves Council President role, and skips non-member links and vacancies', () => {
    const html = `
      <ul>
        <li><a href="/commoncouncil/council-members/district1">1st District - Alex Mercer</a></li>
        <li><a href="/commoncouncil/council-members/district2">2nd District - Jordan Vance, Jr.</a></li>
        <li><a href="/commoncouncil/council-members/councilmembers/district4">4th District - Morgan Reyes</a></li>
        <li><a href="/commoncouncil/council-members/district12">12th District - Taylor Quinn, Council President</a></li>
        <li><a href="/commoncouncil/council-members/district12">Presidential Appointments</a></li>
        <li><a href="/commoncouncil/council-members/district15">15th District - Vacant</a></li>
      </ul>
    `;

    const parsed = parseMilwaukeeCouncilHtml(
      html,
      { sourceUrl: WI_MILWAUKEE_COUNCIL_URL, readOn: '2026-12-22' },
      3,
    );
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [
        r.unit.name,
        r.seat,
        r.holder?.full,
        r.holder?.middle,
        r.role,
        r.termYears,
      ]),
    ).toEqual([
      ['Milwaukee', 'District 1', 'Alex Mercer', null, null, 4],
      ['Milwaukee', 'District 2', 'Jordan Vance, Jr.', null, null, 4],
      ['Milwaukee', 'District 4', 'Morgan Reyes', null, null, 4],
      ['Milwaukee', 'District 12', 'Taylor Quinn', null, 'Council President', 4],
    ]);
    expect(parsed?.unread).toEqual(['District 15 | Vacant']);
  });

  it('reads via fetcher and fails closed on sparse page or 403', async () => {
    const refusedCtx = mockContext({ [WI_MILWAUKEE_COUNCIL_URL]: { status: 403, body: '' } });
    expect(await readMilwaukeeCouncil(refusedCtx)).toEqual({
      kind: 'refused',
      directory: WI_MILWAUKEE_COUNCIL.key,
      url: WI_MILWAUKEE_COUNCIL_URL,
      status: 403,
    });

    const links = Array.from({ length: 15 }, (_, i) => {
      const n = i + 1;
      const ord = n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : `${String(n)}th`;
      return `<a href="/commoncouncil/council-members/district${String(n)}">${ord} District - Alex Mercer</a>`;
    }).join('');
    const okCtx = mockContext({
      [WI_MILWAUKEE_COUNCIL_URL]: { status: 200, body: `<main>${links}</main>` },
    });
    const ok = await readMilwaukeeCouncil(okCtx);
    expect(ok.kind).toBe('ok');
    if (ok.kind === 'ok') {
      expect(ok.counts.holders).toBe(15);
      expect(ok.counts.droppedContact).toBe(0);
    }
  });
});
