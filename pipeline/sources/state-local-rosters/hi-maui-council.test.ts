import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  HI_MAUI_COUNCIL,
  HI_MAUI_COUNCIL_URL,
  parseHiMauiCouncilHtml,
  readHiMauiCouncil,
} from './hi-maui-council.ts';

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

describe('Hawaii Maui County Council adapter', () => {
  it('parses sitting councilmembers with Chair/Vice-Chair roles and skips In Memoriam entries', () => {
    const html = `
      <div id="content">
        <ul>
          <li><a href="https://mauicounty.us/mercer/">Jordan Mercer, Council Chair</a></li>
          <li><a href="https://mauicounty.us/vance/">Casey Vance, Vice-Chair</a></li>
          <li><a href="https://mauicounty.us/brooks/">Taylor Brooks (In Memoriam)</a></li>
          <li><a href="https://mauicounty.us/quinn/">Avery Uʻu-Quinn, Councilmember</a></li>
        </ul>
      </div>
    `;
    const parsed = parseHiMauiCouncilHtml(
      html,
      { sourceUrl: HI_MAUI_COUNCIL_URL, readOn: '2026-12-23' },
      3,
    );
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.role, r.holder?.full, r.termYears]),
    ).toEqual([
      ['Maui County', 'Councilmember', null, 'Avery Uʻu-Quinn', 2],
      ['Maui County', 'Councilmember', 'Vice-Chair', 'Casey Vance', 2],
      ['Maui County', 'Councilmember', 'Chair', 'Jordan Mercer', 2],
    ]);
    expect(parsed?.unread).toEqual(['Taylor Brooks (In Memoriam)']);
  });

  it('fails closed when fewer than the minimum expected members are present', async () => {
    const html = `<div id="content"><a href="https://mauicounty.us/mercer/">Jordan Mercer, Council Chair</a></div>`;
    const ctx = mockContext({ [HI_MAUI_COUNCIL_URL]: { status: 200, body: html } });
    expect(await readHiMauiCouncil(ctx)).toEqual({
      kind: 'format',
      directory: HI_MAUI_COUNCIL.key,
      url: HI_MAUI_COUNCIL_URL,
    });
  });
});
