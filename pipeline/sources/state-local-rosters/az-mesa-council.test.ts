import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  AZ_MESA_COUNCIL,
  AZ_MESA_COUNCIL_URL,
  parseAzMesaCouncilHtml,
  readAzMesaCouncil,
} from './az-mesa-council.ts';

function mockContext(body: string): RunContext {
  const bytes = new TextEncoder().encode(body);
  return {
    today: '2026-12-23',
    now: new Date('2026-12-23T12:00:00.000Z'),
    bucket: { getBytes: () => Promise.resolve(bytes) },
    fetcher: {
      fetch: (req: { url: string }) =>
        Promise.resolve({
          kind: 'ok',
          finalUrl: req.url,
          cacheKey: 'mock:az-mesa',
          contentType: 'text/html',
        }),
    },
  } as unknown as RunContext;
}

describe('Mesa Arizona Mayor and City Council adapter', () => {
  it('parses Mayor and District Councilmembers with Vice Mayor role', () => {
    const html = `
      <ul>
        <li><a href="/Government/Mayor-City-Council/Mayor-Jordan-Mercer">Mayor Jordan Mercer Mayor of Mesa</a></li>
        <li><a href="/Government/Mayor-City-Council/Councilmember-Taylor-Brooks">Councilmember Taylor Brooks District 1 Councilmember</a></li>
        <li><a href="/Government/Mayor-City-Council/Vice-Mayor-Casey-Quinn">Vice Mayor Casey Quinn District 6 Councilmember</a></li>
      </ul>
    `;
    const parsed = parseAzMesaCouncilHtml(
      html,
      { sourceUrl: AZ_MESA_COUNCIL_URL, readOn: '2026-12-23' },
      null,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.droppedContact).toBe(0);
    expect(
      parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.seat, r.holder?.full, r.role]),
    ).toEqual([
      ['Mesa', 'Mayor', null, 'Jordan Mercer', null],
      ['Mesa', 'City Council', 'District 1', 'Taylor Brooks', null],
      ['Mesa', 'City Council', 'District 6', 'Casey Quinn', 'Vice Mayor'],
    ]);
  });

  it('fails closed when fewer than minimum expected seats are returned', async () => {
    const html = `<a href="/Government/Mayor-City-Council/Mayor-Jordan-Mercer">Mayor Jordan Mercer Mayor of Mesa</a>`;
    const res = await readAzMesaCouncil(mockContext(html));
    expect(res).toEqual({
      kind: 'format',
      directory: AZ_MESA_COUNCIL.key,
      url: AZ_MESA_COUNCIL_URL,
    });
  });
});
