import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  PA_PDAA_ATTORNEYS,
  PA_PDAA_DIRECTORY_URL,
  maxPaPdaaPages,
  paPdaaAttorneyTitle,
  parsePaPdaaPageHtml,
  readPaPdaaAttorneys,
} from './pa-pdaa-attorneys.ts';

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

describe('Pennsylvania PDAA district attorneys adapter', () => {
  it('maps county district attorney titles including Philadelphia', () => {
    expect(paPdaaAttorneyTitle('Adams County', 'District Attorney')).toBe(
      'Adams County District Attorney',
    );
    expect(paPdaaAttorneyTitle('Philadelphia County', 'District Attorney')).toBe(
      'Philadelphia District Attorney',
    );
    expect(paPdaaAttorneyTitle('Adams County', 'Sheriff')).toBeNull();
    expect(paPdaaAttorneyTitle('Harrisburg', 'District Attorney')).toBeNull();
  });

  it('parses districtBox cards, strips honorifics and Esq., and excludes addresses and phones', () => {
    const html = `
      <div class="districtBox">
        <aside class="districtText">
          <h3>Hon. Jordan K. Mercer</h3>
          <div class="desc">
            <p><strong>Adams County</strong><br>117 Main Street, Room 301<br>Gettysburg PA 17325<br>(717) 555-0100</p>
          </div>
        </aside>
      </div>
      <div class="districtBox">
        <aside class="districtText">
          <h3>Hon. Casey R. Vance, Esq.</h3>
          <div class="desc">
            <p><strong>Philadelphia County</strong><br>3 S. Penn Square<br>(215) 555-0101</p>
          </div>
        </aside>
      </div>
      <div class="districtBox">
        <aside class="districtText">
          <h3>Acting DA Taylor Brooks</h3>
          <div class="desc">
            <p><strong>York County</strong><br>45 N. George St</p>
          </div>
        </aside>
      </div>
      <button id="loadmore-directory" data-max-pages="7">Load More</button>
    `;
    expect(maxPaPdaaPages(html)).toBe(7);
    const parsed = parsePaPdaaPageHtml(html, {
      sourceUrl: PA_PDAA_DIRECTORY_URL,
      readOn: '2026-12-22',
    });
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.selection]),
    ).toEqual([
      ['Adams County', 'District Attorney', 'Jordan K. Mercer', 'elected'],
      ['Philadelphia County', 'District Attorney', 'Casey R. Vance', 'elected'],
    ]);
    expect(parsed?.unread).toEqual(['York County | Acting DA Taylor Brooks']);
    for (const row of parsed?.rows ?? []) {
      expect(row.quote).not.toContain('555-');
      expect(row.quote).not.toContain('Main Street');
    }
  });

  it('fails closed when fewer than 67 counties are present', async () => {
    const html = `
      <div class="districtBox">
        <aside class="districtText">
          <h3>Hon. Jordan K. Mercer</h3>
          <div class="desc"><p><strong>Adams County</strong></p></div>
        </aside>
      </div>
    `;
    const ctx = mockContext({ [PA_PDAA_DIRECTORY_URL]: { status: 200, body: html } });
    expect(await readPaPdaaAttorneys(ctx)).toEqual({
      kind: 'format',
      directory: PA_PDAA_ATTORNEYS.key,
      url: PA_PDAA_DIRECTORY_URL,
    });
  });
});
