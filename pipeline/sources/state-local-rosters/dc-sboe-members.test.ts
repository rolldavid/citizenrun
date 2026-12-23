import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  DC_SBOE_MEMBERS,
  DC_SBOE_MEMBERS_URL,
  parseDcSboeMembersHtml,
  readDcSboeMembers,
} from './dc-sboe-members.ts';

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

describe('DC State Board of Education members adapter', () => {
  it('parses elected voting board members with roles and term years while skipping vacant rows', () => {
    const html = `
      <div class="member">
        <p><img alt="Jordan Mercer" src="/img1.jpg"></p>
        <p>Jordan Mercer<br>President, At-Large<br>Term: 2025-2029<br><a href="/bio/1">Bio</a></p>
      </div>
      <div class="member">
        <p>Casey R. Vance<br>Vice President, Ward 3<br>Term: 2023-2027<br><a href="/bio/2">Bio</a></p>
      </div>
      <div class="member">
        <p>Morgan Ellis<br>Ward 1<br>Term: 2023-2027</p>
      </div>
      <div class="member">
        <p>Vacant<br>Ward 2<br>Term: 2025-2029</p>
      </div>
    `;
    const parsed = parseDcSboeMembersHtml(
      html,
      { sourceUrl: DC_SBOE_MEMBERS_URL, readOn: '2026-12-23' },
      3,
    );
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [r.seat, r.role, r.holder?.full, r.termStart, r.termEnd]),
    ).toEqual([
      ['At-Large', 'President', 'Jordan Mercer', '2025', '2029'],
      ['Ward 1', null, 'Morgan Ellis', '2023', '2027'],
      ['Ward 3', 'Vice President', 'Casey R. Vance', '2023', '2027'],
    ]);
    expect(parsed?.unread).toEqual(['Ward 2 | Vacant']);
  });

  it('fails closed when fewer than the minimum expected members are present', async () => {
    const html = `<div class="member"><p>Jordan Mercer<br>President, At-Large<br>Term: 2025-2029</p></div>`;
    const ctx = mockContext({ [DC_SBOE_MEMBERS_URL]: { status: 200, body: html } });
    expect(await readDcSboeMembers(ctx)).toEqual({
      kind: 'format',
      directory: DC_SBOE_MEMBERS.key,
      url: DC_SBOE_MEMBERS_URL,
    });
  });
});
