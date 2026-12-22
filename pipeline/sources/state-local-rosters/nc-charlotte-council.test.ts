import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  NC_CHARLOTTE_COUNCIL,
  NC_CHARLOTTE_COUNCIL_URL,
  parseCharlotteCouncilHtml,
  readCharlotteCouncil,
} from './nc-charlotte-council.ts';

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

describe('Charlotte Mayor and City Council adapter', () => {
  it('parses Mayor, At-Large (including Mayor Pro Tem), and District tiles while skipping vacancies', () => {
    const html = `
      <div>
        <a class="tile-menu-item" href="/mayor">Alex Mercer Mayor</a>
        <a class="tile-menu-item" href="/at-large-1">Jordan Vance At Large</a>
        <a class="tile-menu-item" href="/at-large-2">Morgan Reyes Mayor Pro Tem At Large</a>
        <a class="tile-menu-item" href="/district-1">Taylor Quinn District 1</a>
        <a class="tile-menu-item" href="/district-2">Vacant District 2</a>
        <a class="tile-menu-item" href="/district-7">Casey Brooks District 7</a>
      </div>
    `;

    const parsed = parseCharlotteCouncilHtml(
      html,
      { sourceUrl: NC_CHARLOTTE_COUNCIL_URL, readOn: '2026-12-22' },
      4,
    );
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [
        r.officeTitle,
        r.seat,
        r.holder?.full,
        r.holder?.middle,
        r.role,
        r.termYears,
      ]),
    ).toEqual([
      ['Mayor', null, 'Alex Mercer', null, null, 2],
      ['City Council', 'At Large', 'Jordan Vance', null, null, 2],
      ['City Council', 'At Large', 'Morgan Reyes', null, 'Mayor Pro Tem', 2],
      ['City Council', 'District 1', 'Taylor Quinn', null, null, 2],
      ['City Council', 'District 7', 'Casey Brooks', null, null, 2],
    ]);
    expect(parsed?.unread).toEqual(['District 2 | Vacant']);
  });

  it('fails closed on duplicate single-member district and handles fetcher responses', async () => {
    const dupHtml = `
      <a class="tile-menu-item" href="/d1a">Alex Mercer District 1</a>
      <a class="tile-menu-item" href="/d1b">Jordan Vance District 1</a>
    `;
    expect(
      parseCharlotteCouncilHtml(
        dupHtml,
        { sourceUrl: NC_CHARLOTTE_COUNCIL_URL, readOn: '2026-12-22' },
        1,
      ),
    ).toBeNull();

    const tiles = [
      '<a class="tile-menu-item" href="/m">Alex Mercer Mayor</a>',
      '<a class="tile-menu-item" href="/al1">Jordan Vance At Large</a>',
      '<a class="tile-menu-item" href="/al2">Morgan Reyes Mayor Pro Tem At Large</a>',
      '<a class="tile-menu-item" href="/al3">Taylor Quinn At Large</a>',
      '<a class="tile-menu-item" href="/al4">Casey Brooks At Large</a>',
      '<a class="tile-menu-item" href="/d1">Devon Ellis District 1</a>',
      '<a class="tile-menu-item" href="/d2">Avery Patel District 2</a>',
      '<a class="tile-menu-item" href="/d3">Riley Chen District 3</a>',
      '<a class="tile-menu-item" href="/d4">Skyler Morales District 4</a>',
      '<a class="tile-menu-item" href="/d5">Cameron Ortiz District 5</a>',
      '<a class="tile-menu-item" href="/d6">Drew Bennett District 6</a>',
      '<a class="tile-menu-item" href="/d7">Quinn Foster District 7</a>',
    ].join('');

    const okCtx = mockContext({
      [NC_CHARLOTTE_COUNCIL_URL]: { status: 200, body: `<main>${tiles}</main>` },
    });
    const ok = await readCharlotteCouncil(okCtx);
    expect(ok.kind).toBe('ok');
    if (ok.kind === 'ok') {
      expect(ok.counts.holders).toBe(12);
      expect(ok.counts.droppedContact).toBe(0);
    }

    const refusedCtx = mockContext({ [NC_CHARLOTTE_COUNCIL_URL]: { status: 403, body: '' } });
    expect(await readCharlotteCouncil(refusedCtx)).toEqual({
      kind: 'refused',
      directory: NC_CHARLOTTE_COUNCIL.key,
      url: NC_CHARLOTTE_COUNCIL_URL,
      status: 403,
    });
  });
});
