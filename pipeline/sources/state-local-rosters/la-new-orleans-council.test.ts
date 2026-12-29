import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  LA_NEW_ORLEANS_COUNCIL,
  LA_NOLA_COUNCIL_URL,
  LA_NOLA_HOME_URL,
  discoverNewOrleansCouncilMembersUrl,
  parseLaNewOrleansCouncilHtml,
  readLaNewOrleansCouncil,
} from './la-new-orleans-council.ts';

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

describe('New Orleans City Council adapter', () => {
  it('parses At-Large and District A–E cards while ignoring email, phone, fax, and address blocks', async () => {
    const html = `
      <div class="card-group card-group-council">
        <div class="card">
          <div class="card-body">
            <h5 class="card-title">At-Large</h5>
            <h4 class="card-title">Jean-Paul "JP" Mercer</h4>
            <ul class="list-unstyled"><li>Phone: (504) 555-0100</li><li>Fax: (504) 555-0101</li></ul>
            <address><p>City Hall, Room 2W50<br />1300 Perdido Street<br />New Orleans, LA 70112</p></address>
          </div>
        </div>
        <div class="card">
          <div class="card-body">
            <h5 class="card-title">District A</h5>
            <h4 class="card-title">Jordan Vance</h4>
            <ul class="list-unstyled"><li>Phone: (504) 555-0102</li></ul>
          </div>
        </div>
        <div class="card">
          <div class="card-body">
            <h5 class="card-title">District C</h5>
            <h4 class="card-title">Morgan Ellis III</h4>
          </div>
        </div>
      </div>
    `;
    const parsed = parseLaNewOrleansCouncilHtml(html, {
      sourceUrl: LA_NOLA_COUNCIL_URL,
      readOn: '2026-12-22',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.unit.name, r.seat, r.holder?.full, r.selection])).toEqual([
      ['New Orleans', 'At Large', 'Jean-Paul "JP" Mercer', 'elected'],
      ['New Orleans', 'District A', 'Jordan Vance', 'elected'],
      ['New Orleans', 'District C', 'Morgan Ellis III', 'elected'],
    ]);
    for (const row of parsed?.rows ?? []) {
      expect(row.quote).not.toContain('555-');
      expect(row.quote).not.toContain('Perdido');
    }

    const ctx = mockContext({ [LA_NOLA_COUNCIL_URL]: { status: 200, body: html } });
    const read = await readLaNewOrleansCouncil(ctx);
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.directory).toBe(LA_NEW_ORLEANS_COUNCIL.key);
      expect(read.counts.holders).toBe(3);
    }
  });

  it('discovers the current councilmembers link from the front page when the default path fails', async () => {
    const homeHtml = `
      <html><body>
        <nav>
          <a href="/meetings/">Meetings</a>
          <a href="/councilmembers">Councilmembers</a>
        </nav>
      </body></html>
    `;
    const membersHtml = `
      <div class="card-group card-group-council">
        <div class="card">
          <div class="card-body">
            <h5 class="card-title">At-Large</h5>
            <h4 class="card-title">Avery Brooks</h4>
          </div>
        </div>
        <div class="card">
          <div class="card-body">
            <h5 class="card-title">District B</h5>
            <h4 class="card-title">Casey Reid</h4>
          </div>
        </div>
      </div>
    `;
    expect(discoverNewOrleansCouncilMembersUrl(homeHtml, LA_NOLA_HOME_URL)).toBe(
      'https://council.nola.gov/councilmembers',
    );
    expect(
      discoverNewOrleansCouncilMembersUrl(
        '<a href="https://evil.example/councilmembers">Councilmembers</a>',
        LA_NOLA_HOME_URL,
      ),
    ).toBeNull();

    const ctx = mockContext({
      [LA_NOLA_HOME_URL]: { status: 200, body: homeHtml },
      'https://council.nola.gov/councilmembers': { status: 200, body: membersHtml },
    });
    const read = await readLaNewOrleansCouncil(ctx);
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.rows[0]?.sourceUrl).toBe('https://council.nola.gov/councilmembers');
      expect(read.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
        ['At Large', 'Avery Brooks'],
        ['District B', 'Casey Reid'],
      ]);
    }
  });

  it('fails closed when more than 2 at-large seats or duplicate districts appear', () => {
    const html = `
      <div class="card-group-council">
        <div class="card"><h5 class="card-title">District A</h5><h4 class="card-title">Alex Mercer</h4></div>
        <div class="card"><h5 class="card-title">District A</h5><h4 class="card-title">Jordan Vance</h4></div>
      </div>
    `;
    expect(
      parseLaNewOrleansCouncilHtml(html, {
        sourceUrl: LA_NOLA_COUNCIL_URL,
        readOn: '2026-12-22',
      }),
    ).toBeNull();
  });
});
