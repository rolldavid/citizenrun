import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  PA_PHILADELPHIA_COUNCIL,
  PA_PHL_COUNCIL_URL,
  parsePaPhiladelphiaCouncilHtml,
  readPaPhiladelphiaCouncil,
} from './pa-philadelphia-council.ts';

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

describe('Philadelphia City Council adapter', () => {
  it('parses front-face district and at-large cards while ignoring card-back contact details', async () => {
    const html = `
      <nav><ul><li>Councilmember Archived Former | District 3</li></ul></nav>
      <article>
        <h4 class="h-custom-headline"><span>District Council Members</span></h4>
        <div class="x-face-outer front">
          <h4 class="x-face-title"><strong>Alex Mercer</strong></h4>
          <p class="x-face-text"><strong>DISTRICT 2<br><big>COUNCIL PRESIDENT</big></strong></p>
        </div>
        <div class="x-face-outer back">
          <h4 class="x-face-title">Alex Mercer</h4>
          <p class="x-face-text">City Hall, Room 494<br>215-555-0100<br>FAX: (215) 555-0101</p>
        </div>
        <div class="x-face-outer front">
          <h4 class="x-face-title"><strong>Jordan Vance, Jr.</strong></h4>
          <p class="x-face-text"><strong>DISTRICT 4</strong></p>
        </div>
        <h4 class="h-custom-headline"><span>Council Members At-Large</span></h4>
        <div class="x-face-outer front">
          <h4 class="x-face-title"><strong>Morgan Ellis</strong></h4>
          <p class="x-face-text"><strong><big>MAJORITY LEADER</big></strong></p>
        </div>
        <div class="x-face-outer front">
          <h4 class="x-face-title"><strong>Taylor Quinn</strong></h4>
          <p class="x-face-text"></p>
        </div>
      </article>
    `;
    const parsed = parsePaPhiladelphiaCouncilHtml(html, {
      sourceUrl: PA_PHL_COUNCIL_URL,
      readOn: '2026-12-22',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(
      parsed?.rows.map((r) => [r.unit.name, r.seat, r.holder?.full, r.role, r.selection]),
    ).toEqual([
      ['Philadelphia', 'At Large', 'Morgan Ellis', 'Majority Leader', 'elected'],
      ['Philadelphia', 'At Large', 'Taylor Quinn', null, 'elected'],
      ['Philadelphia', 'District 2', 'Alex Mercer', 'Council President', 'elected'],
      ['Philadelphia', 'District 4', 'Jordan Vance, Jr.', null, 'elected'],
    ]);
    for (const row of parsed?.rows ?? []) {
      expect(row.quote).not.toContain('555-');
      expect(row.quote).not.toContain('Room 494');
    }

    const ctx = mockContext({ [PA_PHL_COUNCIL_URL]: { status: 200, body: html } });
    const read = await readPaPhiladelphiaCouncil(ctx);
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.directory).toBe(PA_PHILADELPHIA_COUNCIL.key);
      expect(read.counts.holders).toBe(4);
    }
  });

  it('fails closed on duplicate districts', () => {
    const html = `
      <article>
        <h4 class="h-custom-headline"><span>District Council Members</span></h4>
        <div class="x-face-outer front"><h4 class="x-face-title">Alex Mercer</h4><p class="x-face-text">DISTRICT 1</p></div>
        <div class="x-face-outer front"><h4 class="x-face-title">Jordan Vance</h4><p class="x-face-text">DISTRICT 1</p></div>
      </article>
    `;
    expect(
      parsePaPhiladelphiaCouncilHtml(html, {
        sourceUrl: PA_PHL_COUNCIL_URL,
        readOn: '2026-12-22',
      }),
    ).toBeNull();
  });
});
