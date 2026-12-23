import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  RI_EASTPROV_COUNCIL,
  RI_EASTPROV_COUNCIL_URL,
  parseRiEastProvidenceCouncilHtml,
  readRiEastProvidenceCouncil,
} from './ri-eastprovidence-council.ts';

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

describe('East Providence, RI City Council adapter', () => {
  it('parses At-Large and Ward Council members with President and Vice President roles', () => {
    const html = `
      <div class="adminOfficerListing-item">
        <h2 class="adminOfficerListing--fullName"><a href="/p1">Council President Jordan K. Mercer</a></h2>
        <div class="adminOfficerListing--district">At-Large</div>
      </div>
      <div class="adminOfficerListing-item">
        <h2 class="adminOfficerListing--fullName"><a href="/p2">Councilwoman Casey R. Vance</a></h2>
        <div class="adminOfficerListing--district">Ward 1</div>
      </div>
      <div class="adminOfficerListing-item">
        <h2 class="adminOfficerListing--fullName"><a href="/p3">Councilman Vacant</a></h2>
        <div class="adminOfficerListing--district">Ward 2</div>
      </div>
    `;
    const parsed = parseRiEastProvidenceCouncilHtml(
      html,
      { sourceUrl: RI_EASTPROV_COUNCIL_URL, readOn: '2026-12-23' },
      2,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.rows.map((r) => [r.seat, r.holder?.full, r.role])).toEqual([
      ['At-Large', 'Jordan K. Mercer', 'Council President'],
      ['Ward 1', 'Casey R. Vance', null],
    ]);
    expect(parsed?.unread).toEqual(['Ward 2 | Councilman Vacant']);
  });

  it('fails closed when fewer than the minimum expected members parse', async () => {
    const html = `<div class="adminOfficerListing-item"><h2 class="adminOfficerListing--fullName">Councilman Jordan K. Mercer</h2><div class="adminOfficerListing--district">Ward 1</div></div>`;
    const ctx = mockContext({ [RI_EASTPROV_COUNCIL_URL]: { status: 200, body: html } });
    expect(await readRiEastProvidenceCouncil(ctx)).toEqual({
      kind: 'format',
      directory: RI_EASTPROV_COUNCIL.key,
      url: RI_EASTPROV_COUNCIL_URL,
    });
  });
});
