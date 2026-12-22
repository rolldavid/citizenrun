import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  OH_COLUMBUS_COUNCIL,
  OH_COLUMBUS_COUNCIL_URL,
  parseOhColumbusCouncilHtml,
  readOhColumbusCouncil,
} from './oh-columbus-council.ts';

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

describe('Columbus City Council adapter', () => {
  it('parses councilmember profile links with districts and roles while excluding staff and PII', async () => {
    const html = `
      <div>
        <p><strong><a href="https://www.columbus.gov/Government/City-Council/Councilmembers/Alex-Mercer">Alex Mercer</a></strong><br />
        Council President - District 9</p>
        <p><strong>Sam Staffer</strong><br />Legislative Aide<br />(614) 555-0100<br /><a href="mailto:staff@example.gov">staff@example.gov</a></p>
        <p><strong><a href="https://www.columbus.gov/Government/City-Council/Councilmembers/Jordan-Vance">Jordan Vance</a></strong><br />
        President Pro Tem - District 3<br />
        <a href="mailto:jvance@example.gov">jvance@example.gov</a></p>
        <p><strong><a href="https://www.columbus.gov/Government/City-Council/Councilmembers/Morgan-Ellis">Morgan Ellis</a></strong><br />
        Councilmember - District 1</p>
        <p><strong>Taylor Clerk</strong><br />City Clerk<br />(614) 555-0199</p>
      </div>
    `;
    const parsed = parseOhColumbusCouncilHtml(html, {
      sourceUrl: OH_COLUMBUS_COUNCIL_URL,
      readOn: '2026-12-22',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(
      parsed?.rows.map((r) => [r.unit.name, r.seat, r.holder?.full, r.role, r.selection]),
    ).toEqual([
      ['Columbus', 'District 1', 'Morgan Ellis', null, 'elected'],
      ['Columbus', 'District 3', 'Jordan Vance', 'President Pro Tem', 'elected'],
      ['Columbus', 'District 9', 'Alex Mercer', 'Council President', 'elected'],
    ]);
    for (const row of parsed?.rows ?? []) {
      expect(row.quote).not.toContain('555-');
      expect(row.quote).not.toContain('@');
      expect(row.quote).not.toContain('Staffer');
    }

    const ctx = mockContext({ [OH_COLUMBUS_COUNCIL_URL]: { status: 200, body: html } });
    const read = await readOhColumbusCouncil(ctx);
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.directory).toBe(OH_COLUMBUS_COUNCIL.key);
      expect(read.counts.holders).toBe(3);
    }
  });

  it('fails closed on duplicate districts', () => {
    const html = `
      <p><strong><a href="/Government/City-Council/Councilmembers/A">Alex Mercer</a></strong><br />Councilmember - District 1</p>
      <p><strong><a href="/Government/City-Council/Councilmembers/B">Jordan Vance</a></strong><br />Councilmember - District 1</p>
    `;
    expect(
      parseOhColumbusCouncilHtml(html, {
        sourceUrl: OH_COLUMBUS_COUNCIL_URL,
        readOn: '2026-12-22',
      }),
    ).toBeNull();
  });
});
