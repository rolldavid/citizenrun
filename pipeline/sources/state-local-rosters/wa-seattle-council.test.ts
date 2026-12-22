import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  WA_SEATTLE_COUNCIL,
  WA_SEATTLE_COUNCIL_URL,
  parseWaSeattleCouncilHtml,
  readWaSeattleCouncil,
} from './wa-seattle-council.ts';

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

describe('Seattle City Council adapter', () => {
  it('parses district and citywide position cards while ignoring bio contact blocks', async () => {
    const html = `
      <div class="row boardMember">
        <div class="boardMemberContent">
          <h2 class="boardMemberName">Alex Mercer</h2>
          <div class="boardMemberProfTitle">District 1 (West Seattle, South Park)</div>
          <div class="memberBio"><ul><li>(206) 555-0101</li><li>alex@example.gov</li></ul></div>
        </div>
      </div>
      <div class="row boardMember">
        <div class="boardMemberContent">
          <h2 class="boardMemberName">Jordan Vance</h2>
          <div class="boardMemberProfTitle">Position 8 (Citywide, Representing All of Seattle)</div>
          <div class="memberBio"><ul><li>(206) 555-0108</li><li>jordan@example.gov</li></ul></div>
        </div>
      </div>
    `;
    const parsed = parseWaSeattleCouncilHtml(html, {
      sourceUrl: WA_SEATTLE_COUNCIL_URL,
      readOn: '2026-12-22',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.unit.name, r.seat, r.holder?.full, r.selection])).toEqual([
      ['Seattle', 'District 1', 'Alex Mercer', 'elected'],
      ['Seattle', 'Position 8', 'Jordan Vance', 'elected'],
    ]);
    for (const row of parsed?.rows ?? []) {
      expect(row.quote).not.toContain('555-');
      expect(row.quote).not.toContain('@');
    }

    const ctx = mockContext({ [WA_SEATTLE_COUNCIL_URL]: { status: 200, body: html } });
    const read = await readWaSeattleCouncil(ctx);
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.directory).toBe(WA_SEATTLE_COUNCIL.key);
      expect(read.counts.holders).toBe(2);
    }
  });

  it('fails closed on duplicate seats', () => {
    const html = `
      <div class="boardMember"><h2 class="boardMemberName">Alex Mercer</h2><div class="boardMemberProfTitle">District 1 (Area)</div></div>
      <div class="boardMember"><h2 class="boardMemberName">Jordan Vance</h2><div class="boardMemberProfTitle">District 1 (Area)</div></div>
    `;
    expect(
      parseWaSeattleCouncilHtml(html, {
        sourceUrl: WA_SEATTLE_COUNCIL_URL,
        readOn: '2026-12-22',
      }),
    ).toBeNull();
  });
});
