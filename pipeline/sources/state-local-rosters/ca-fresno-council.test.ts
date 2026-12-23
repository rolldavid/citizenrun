import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  CA_FRESNO_COUNCIL,
  CA_FRESNO_COUNCIL_URL,
  caFresnoCouncilTitle,
  parseFresnoCouncilHtml,
  readFresnoCouncil,
} from './ca-fresno-council.ts';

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

describe('Fresno City Council adapter', () => {
  it('maps District 1-7 rows to canonical CA municipal template titles', () => {
    expect(caFresnoCouncilTitle('Fresno', 'City Council Member', 'District 1')).toBe(
      'Fresno City Council Member, District 1',
    );
    expect(caFresnoCouncilTitle('Fresno', 'City Council Member', 'District 7')).toBe(
      'Fresno City Council Member, District 7',
    );
    expect(caFresnoCouncilTitle('Fresno', 'City Council Member', 'District 8')).toBeNull();
  });

  it('parses council cards with President role, drops phone/fax PII, and skips vacant seats', () => {
    const html = `
      <html><body>
        <div class="cof-staff__body">
          <h2 class="cof-staff__name"><a href="/citycouncil/district-1/">Jordan K. Mercer</a></h2>
          <p class="cof-staff__details">Councilmember<br>District 1<br><br>P: <a href="tel:15595550100">559.555.0100</a><br>F: 559.555.0101</p>
        </div>
        <div class="cof-staff__body">
          <h2 class="cof-staff__name"><a href="/citycouncil/district-7/">Casey R. Vance</a></h2>
          <p class="cof-staff__details">President<br>District 7<br>P: 559.555.0102</p>
        </div>
        <div class="cof-staff__body">
          <h2 class="cof-staff__name">Vacant</h2>
          <p class="cof-staff__details">Councilmember<br>District 3</p>
        </div>
      </body></html>
    `;

    const parsed = parseFresnoCouncilHtml(
      html,
      { sourceUrl: CA_FRESNO_COUNCIL_URL, readOn: '2026-12-22' },
      3,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.rows.map((r) => [r.seat, r.holder?.full, r.role, r.selection])).toEqual([
      ['District 1', 'Jordan K. Mercer', null, 'elected'],
      ['District 7', 'Casey R. Vance', 'President', 'elected'],
    ]);
    expect(parsed?.unread).toEqual(['District 3 | Vacant']);
    for (const row of parsed?.rows ?? []) {
      expect(row.quote).not.toContain('555');
    }
  });

  it('fails closed when the page does not contain all 7 districts', async () => {
    const html = `
      <div class="cof-staff__body">
        <h2 class="cof-staff__name">Jordan K. Mercer</h2>
        <p class="cof-staff__details">Councilmember<br>District 1</p>
      </div>
    `;
    const ctx = mockContext({ [CA_FRESNO_COUNCIL_URL]: { status: 200, body: html } });
    expect(await readFresnoCouncil(ctx)).toEqual({
      kind: 'format',
      directory: CA_FRESNO_COUNCIL.key,
      url: CA_FRESNO_COUNCIL_URL,
    });
  });
});
