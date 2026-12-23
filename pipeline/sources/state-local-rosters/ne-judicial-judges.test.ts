import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  NE_JUDICIAL_JUDGES,
  NE_JUDICIAL_PAGES,
  parseNeJudicialPageHtml,
  readNeJudicialJudges,
} from './ne-judicial-judges.ts';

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

describe('Nebraska Judicial Branch judges adapter', () => {
  it('parses Supreme Court Justices and District Court Judges with canonical template titles', () => {
    const supremeHtml = `
      <div class="views-row">
        <div class="views-field-title"><span class="field-content">Hon. Jordan K. Mercer, Chief Justice</span></div>
        <div class="views-field-field-phone">(402) 555-0100</div>
      </div>
      <div class="views-row">
        <div class="views-field-title"><span class="field-content">Hon. Casey R. Vance</span></div>
        <div class="views-field-field-district">District: 1</div>
      </div>
    `;
    const supremePage = NE_JUDICIAL_PAGES[0];
    expect(supremePage).toBeDefined();
    if (supremePage === undefined) return;
    const parsedSup = parseNeJudicialPageHtml(supremeHtml, supremePage, {
      sourceUrl: supremePage.url,
      readOn: '2026-12-23',
    });
    expect(parsedSup.rows.map((r) => [r.officeTitle, r.holder?.full, r.role])).toEqual([
      ['Chief Justice of the Nebraska Supreme Court', 'Jordan K. Mercer', 'Chief Justice'],
      [
        'Judge of the Nebraska Supreme Court, Supreme Court Judicial District 1',
        'Casey R. Vance',
        'Justice',
      ],
    ]);

    const distHtml = `
      <div class="views-grouping">
        <div class="views-grouping-header">District: 2</div>
        <div class="views-row">
          <div class="views-field-title"><span class="field-content">Hon. Morgan T. Ellis</span></div>
          <div class="views-field-field-county"><span class="field-content">Sarpy</span></div>
          <div class="views-field-field-address-1">100 Civic Way</div>
        </div>
        <div class="views-row">
          <div class="views-field-title"><span class="field-content">Senior Judge Taylor Brooks</span></div>
        </div>
      </div>
    `;
    const distPage = NE_JUDICIAL_PAGES[2];
    expect(distPage).toBeDefined();
    if (distPage === undefined) return;
    const parsedDist = parseNeJudicialPageHtml(distHtml, distPage, {
      sourceUrl: distPage.url,
      readOn: '2026-12-23',
    });
    expect(parsedDist.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Judge of the District Court, Judicial District No. 2', 'Morgan T. Ellis'],
    ]);
    expect(parsedDist.unread).toEqual(['Nebraska District Court | Senior Judge Taylor Brooks']);
  });

  it('fails closed when fewer than the minimum expected judges parse across directories', async () => {
    const first = NE_JUDICIAL_PAGES[0];
    const ctx = mockContext({
      [first?.url ?? '']: {
        status: 200,
        body: '<div class="views-row"><div class="views-field-title"><span class="field-content">Hon. Jordan K. Mercer, Chief Justice</span></div></div>',
      },
    });
    expect(await readNeJudicialJudges(ctx)).toEqual({
      kind: 'format',
      directory: NE_JUDICIAL_JUDGES.key,
      url: NE_JUDICIAL_JUDGES.url,
    });
  });
});
