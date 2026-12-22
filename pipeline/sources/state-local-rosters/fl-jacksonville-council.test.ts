import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  FL_JACKSONVILLE_COUNCIL,
  FL_JACKSONVILLE_COUNCIL_URL,
  parseJacksonvilleCouncilHtml,
  readJacksonvilleCouncil,
} from './fl-jacksonville-council.ts';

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

describe('Jacksonville City Council adapter', () => {
  it('parses district and at-large council members, extracts President/Vice President roles, and drops PII', () => {
    const html = `
      <html><body>
        <div class="contentBox">
          <div class="contentBoxTableCell">Jordan Mercer</div>
          <div class="contentBoxContent">
            <p><strong>President<br>At-Large, Group 3</strong><br>Phone: (904) 555-0100<br>Email: <a href="mailto:jmercer@example.gov">jmercer@example.gov</a><br>Assistant: Pat Staffer</p>
          </div>
        </div>
        <div class="contentBox">
          <div class="contentBoxTableCell">Casey Vance</div>
          <div class="contentBoxContent">
            <p><strong>Vice President</strong><br><strong>District 5</strong><br>Phone: (904) 555-0101<br>Email: <a href="mailto:cvance@example.gov">cvance@example.gov</a></p>
          </div>
        </div>
        <div class="contentBox">
          <div class="contentBoxTableCell">Morgan Quinn, Jr.</div>
          <div class="contentBoxContent">
            <p><strong>District 8</strong><br>Phone: (904) 555-0102</p>
          </div>
        </div>
        <div class="contentBox">
          <div class="contentBoxTableCell">Moné Reyes</div>
          <div class="contentBoxContent">
            <p><strong>At Large, Group 1</strong><br>Phone: (904) 555-0103</p>
          </div>
        </div>
      </body></html>
    `;
    const parsed = parseJacksonvilleCouncilHtml(
      html,
      { sourceUrl: FL_JACKSONVILLE_COUNCIL_URL, readOn: '2026-12-22' },
      4,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.holder?.full, r.seat, r.role, r.selection])).toEqual([
      ['Casey Vance', 'District 5', 'Vice President', 'elected'],
      ['Jordan Mercer', 'At-Large', 'President', 'elected'],
      ['Moné Reyes', 'At-Large', null, 'elected'],
      ['Morgan Quinn, Jr.', 'District 8', null, 'elected'],
    ]);
    for (const row of parsed?.rows ?? []) {
      expect(row.quote).not.toContain('555-');
      expect(row.quote).not.toContain('@');
      expect(row.quote).not.toContain('Staffer');
    }
  });

  it('fails closed when fewer than all 19 Jacksonville council seats are present', async () => {
    const html = `
      <div class="contentBox">
        <div class="contentBoxTableCell">Jordan Mercer</div>
        <div class="contentBoxContent"><p><strong>District 1</strong></p></div>
      </div>
    `;
    const ctx = mockContext({ [FL_JACKSONVILLE_COUNCIL_URL]: { status: 200, body: html } });
    expect(await readJacksonvilleCouncil(ctx)).toEqual({
      kind: 'format',
      directory: FL_JACKSONVILLE_COUNCIL.key,
      url: FL_JACKSONVILLE_COUNCIL_URL,
    });
  });
});
