import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  OH_OPAA_PROSECUTORS,
  OH_OPAA_ROSTER_URL,
  ohOpaaProsecutorTitle,
  parseOhOpaaProsecutorsHtml,
  readOhOpaaProsecutors,
} from './oh-opaa-prosecutors.ts';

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

describe('Ohio OPAA prosecuting attorneys adapter', () => {
  it('maps county prosecutor titles to the canonical Ohio county template title', () => {
    expect(ohOpaaProsecutorTitle('Adams County', 'Prosecuting Attorney')).toBe(
      'Adams County Prosecuting Attorney',
    );
    expect(ohOpaaProsecutorTitle('Van Wert County', 'Prosecuting Attorney')).toBe(
      'Van Wert County Prosecuting Attorney',
    );
    expect(ohOpaaProsecutorTitle('Adams County', 'Sheriff')).toBeNull();
    expect(ohOpaaProsecutorTitle('Columbus', 'Prosecuting Attorney')).toBeNull();
  });

  it('parses county cards, skips acting and vacant entries, and drops contact data', () => {
    const html = `
      <div id="countyGrid">
        <div class="county-card">
          <div>
            <div class="border-b">
              <a href="http://www.ohiopa.org/Adams.html">Adams County</a>
              <span>Acting</span>
            </div>
            <div>
              <p class="font-semibold">Hon. Avery L. Sutton</p>
              <p>110 Main St, West Union, OH 45693</p>
              <p>937-555-0100 | sutton@example.gov</p>
            </div>
          </div>
        </div>
        <div class="county-card">
          <div>
            <div class="border-b">
              <a href="http://www.ohiopa.org/Allen.html">Allen County</a>
            </div>
            <div>
              <p class="font-semibold">Hon. Jordan K. Mercer</p>
              <p>204 N. Main St, Lima, OH 45801</p>
              <p>419-555-0101 | mercer@example.gov</p>
            </div>
          </div>
        </div>
        <div class="county-card">
          <div>
            <div class="border-b">
              <a href="http://www.ohiopa.org/Pike.html">Pike County</a>
            </div>
            <div>
              <p class="font-semibold">Hon. Casey R. Vance, Jr.</p>
              <p>100 E. Second St, Waverly, OH 45690</p>
            </div>
          </div>
        </div>
        <div class="county-card">
          <div>
            <div class="border-b">
              <a href="http://www.ohiopa.org/Athens.html">Athens County</a>
            </div>
            <div>
              <p class="font-semibold">Vacant</p>
            </div>
          </div>
        </div>
      </div>
    `;
    const parsed = parseOhOpaaProsecutorsHtml(
      html,
      { sourceUrl: OH_OPAA_ROSTER_URL, readOn: '2026-12-22' },
      4,
    );
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.selection]),
    ).toEqual([
      ['Allen County', 'Prosecuting Attorney', 'Jordan K. Mercer', 'elected'],
      ['Pike County', 'Prosecuting Attorney', 'Casey R. Vance, Jr.', 'elected'],
    ]);
    expect(parsed?.unread).toEqual(['Adams County | Acting', 'Athens County | Vacant']);
    for (const row of parsed?.rows ?? []) {
      expect(row.quote).not.toContain('555-');
      expect(row.quote).not.toContain('@');
      expect(row.quote).not.toContain('Main St');
    }
  });

  it('fails closed when fewer than 88 counties are present', async () => {
    const html = `
      <div id="countyGrid">
        <div class="county-card">
          <div class="border-b"><a href="http://www.ohiopa.org/Allen.html">Allen County</a></div>
          <p class="font-semibold">Hon. Jordan K. Mercer</p>
        </div>
      </div>
    `;
    const ctx = mockContext({ [OH_OPAA_ROSTER_URL]: { status: 200, body: html } });
    expect(await readOhOpaaProsecutors(ctx)).toEqual({
      kind: 'format',
      directory: OH_OPAA_PROSECUTORS.key,
      url: OH_OPAA_ROSTER_URL,
    });
  });
});
