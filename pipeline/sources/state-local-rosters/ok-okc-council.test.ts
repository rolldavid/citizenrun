import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  OK_OKC_COUNCIL,
  OK_OKC_COUNCIL_URL,
  okOkcTitle,
  parseOkcCouncilHtml,
  readOkcCouncil,
} from './ok-okc-council.ts';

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

describe('Oklahoma City Mayor and City Council adapter', () => {
  it('maps exact template titles for Mayor and Wards 1-8', () => {
    expect(okOkcTitle('Oklahoma City', 'Mayor', null)).toBe('Oklahoma City Mayor');
    expect(okOkcTitle('Oklahoma City city', 'Mayor', null)).toBe('Oklahoma City city Mayor');
    expect(okOkcTitle('Oklahoma City', 'City Council', 'Ward 1')).toBe(
      'Oklahoma City Council, Ward 1',
    );
    expect(okOkcTitle('Oklahoma City city', 'City Council', 'Ward 8')).toBe(
      'Oklahoma City city Council, Ward 8',
    );
    expect(okOkcTitle('Oklahoma City', 'City Council', 'Ward 9')).toBeNull();
    expect(okOkcTitle('Tulsa', 'Mayor', null)).toBeNull();
  });

  it('parses Mayor and Ward Councilmembers, drops phone/email contact fields, and skips vacancies', () => {
    const html = `
      <main>
        <article>
          <h2 class="list-item-title">Alex Mercer</h2>
          <p>Mayor Telephone (555) 555-0100 Email mayor@example.gov</p>
        </article>
        <article>
          <h2 class="list-item-title">Jordan Vance</h2>
          <p>Ward 1 Councilman Telephone (555) 555-0101 Email ward1@example.gov</p>
        </article>
        <article>
          <h2 class="list-item-title">Morgan Reyes</h2>
          <p>Ward 3 Councilwoman Telephone (555) 555-0103 Email ward3@example.gov</p>
        </article>
        <article>
          <h2 class="list-item-title">Vacant</h2>
          <p>Ward 4 Councilman</p>
        </article>
      </main>
    `;

    const parsed = parseOkcCouncilHtml(
      html,
      { sourceUrl: OK_OKC_COUNCIL_URL, readOn: '2026-12-22' },
      3,
    );
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [
        r.officeTitle,
        r.seat,
        r.holder?.full,
        r.holder?.middle,
        r.termYears,
      ]),
    ).toEqual([
      ['Mayor', null, 'Alex Mercer', null, 4],
      ['City Council', 'Ward 1', 'Jordan Vance', null, 4],
      ['City Council', 'Ward 3', 'Morgan Reyes', null, 4],
    ]);
    expect(parsed?.unread).toEqual(['Ward 4 | Vacant']);
  });

  it('reads via fetcher and fails closed on duplicate ward or 403', async () => {
    const dupHtml = `
      <article><h2 class="list-item-title">Alex Mercer</h2><p>Ward 1 Councilman</p></article>
      <article><h2 class="list-item-title">Jordan Vance</h2><p>Ward 1 Councilman</p></article>
    `;
    expect(
      parseOkcCouncilHtml(dupHtml, { sourceUrl: OK_OKC_COUNCIL_URL, readOn: '2026-12-22' }, 1),
    ).toBeNull();

    const cards = [
      '<article><h2 class="list-item-title">Alex Mercer</h2><p>Mayor</p></article>',
      ...Array.from(
        { length: 8 },
        (_, i) =>
          `<article><h2 class="list-item-title">Jordan Vance</h2><p>Ward ${String(i + 1)} Councilman</p></article>`,
      ),
    ].join('');

    const okCtx = mockContext({
      [OK_OKC_COUNCIL_URL]: { status: 200, body: `<main>${cards}</main>` },
    });
    const ok = await readOkcCouncil(okCtx);
    expect(ok.kind).toBe('ok');
    if (ok.kind === 'ok') {
      expect(ok.counts.holders).toBe(9);
      expect(ok.counts.droppedContact).toBe(0);
    }

    const refusedCtx = mockContext({ [OK_OKC_COUNCIL_URL]: { status: 403, body: '' } });
    expect(await readOkcCouncil(refusedCtx)).toEqual({
      kind: 'refused',
      directory: OK_OKC_COUNCIL.key,
      url: OK_OKC_COUNCIL_URL,
      status: 403,
    });
  });
});
