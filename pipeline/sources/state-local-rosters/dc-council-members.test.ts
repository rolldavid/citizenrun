import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  DC_COUNCIL_MEMBERS,
  DC_COUNCIL_MEMBERS_URL,
  parseDcCouncilMembersHtml,
  readDcCouncilMembers,
} from './dc-council-members.ts';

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

describe('DC Council members adapter', () => {
  it('parses Chairman, At-Large (deduping Chairperson Pro Tempore), and Ward seats', () => {
    const html = `
      <div class="menu-section">
        <ul>
          <li><h3>Chairman</h3><div class="menu-list__item"><a href="https://dccouncil.gov/council/jordan-mercer/" class="button-text-link">Chairman Jordan Mercer</a></div></li>
          <li><h3>Chairperson Pro Tempore</h3><div class="menu-list__item"><a href="https://dccouncil.gov/council/casey-vance/" class="button-text-link">At-Large Councilmember Casey Vance</a></div></li>
        </ul>
      </div>
      <div class="menu-section">
        <h3>At-Large</h3>
        <ul>
          <li><div class="menu-list__item"><a href="https://dccouncil.gov/council/casey-vance/" class="button-text-link">At-Large Councilmember Casey Vance</a></div></li>
          <li><div class="menu-list__item"><a href="https://dccouncil.gov/council/morgan-ellis/" class="button-text-link">At-Large Councilmember Morgan Ellis</a></div></li>
        </ul>
      </div>
      <div class="menu-section">
        <h3>Ward Members</h3>
        <ul>
          <li><div class="menu-list__item"><a href="https://dccouncil.gov/council/avery-quinn/" class="button-text-link">Ward 1 Councilmember Avery Quinn, Sr.</a></div></li>
          <li><div class="menu-list__item"><a href="https://dccouncil.gov/council/vacant/" class="button-text-link">Ward 2 Councilmember Vacant</a></div></li>
        </ul>
      </div>
    `;
    const parsed = parseDcCouncilMembersHtml(
      html,
      { sourceUrl: DC_COUNCIL_MEMBERS_URL, readOn: '2026-12-23' },
      4,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.rows.map((r) => [r.officeTitle, r.seat, r.role, r.holder?.full])).toEqual([
      ['Chairman', 'At-Large', 'Chairman', 'Jordan Mercer'],
      ['Councilmember', 'At-Large', 'Chairperson Pro Tempore', 'Casey Vance'],
      ['Councilmember', 'At-Large', null, 'Morgan Ellis'],
      ['Councilmember', 'Ward 1', null, 'Avery Quinn, Sr.'],
    ]);
    expect(parsed?.unread).toEqual(['Ward 2 | Ward 2 Councilmember Vacant']);
  });

  it('fails closed when fewer than the minimum expected members are present', async () => {
    const html = `<div class="menu-list__item"><a class="button-text-link" href="https://dccouncil.gov/council/jordan-mercer/">Chairman Jordan Mercer</a></div>`;
    const ctx = mockContext({ [DC_COUNCIL_MEMBERS_URL]: { status: 200, body: html } });
    expect(await readDcCouncilMembers(ctx)).toEqual({
      kind: 'format',
      directory: DC_COUNCIL_MEMBERS.key,
      url: DC_COUNCIL_MEMBERS_URL,
    });
  });

  it('marks the interim At-Large appointee as appointed and omits outgoing Ward 4 holder from January 2, 2027 until certification', () => {
    const html = `
      <div class="menu-section">
        <ul>
          <li><h3>Chairman</h3><div class="menu-list__item"><a href="https://dccouncil.gov/council/phil-mendelson/" class="button-text-link">Chairman Phil Mendelson</a></div></li>
          <li><div class="menu-list__item"><a href="https://dccouncil.gov/council/at-large-councilmember-jamal-holt/" class="button-text-link">At-Large Councilmember Jamal Holtz</a></div></li>
          <li><div class="menu-list__item"><a href="https://dccouncil.gov/council/ward-4-councilmember-janeese-lewis-george/" class="button-text-link">Ward 4 Councilmember Janeese Lewis George</a></div></li>
          <li><div class="menu-list__item"><a href="https://dccouncil.gov/council/ward-5-councilmember-zachary-parker/" class="button-text-link">Ward 5 Councilmember Zachary Parker</a></div></li>
        </ul>
      </div>
    `;
    const dec27 = parseDcCouncilMembersHtml(
      html,
      { sourceUrl: DC_COUNCIL_MEMBERS_URL, readOn: '2026-12-27' },
      3,
    );
    expect(dec27?.rows.map((r) => [r.seat, r.holder?.full, r.selection])).toEqual([
      ['At-Large', 'Phil Mendelson', 'elected'],
      ['At-Large', 'Jamal Holtz', 'appointed'],
      ['Ward 4', 'Janeese Lewis George', 'elected'],
      ['Ward 5', 'Zachary Parker', 'elected'],
    ]);

    const jan2 = parseDcCouncilMembersHtml(
      html,
      { sourceUrl: DC_COUNCIL_MEMBERS_URL, readOn: '2027-01-02' },
      3,
    );
    expect(jan2?.rows.map((r) => [r.seat, r.holder?.full, r.selection])).toEqual([
      ['At-Large', 'Phil Mendelson', 'elected'],
      ['At-Large', 'Jamal Holtz', 'appointed'],
      ['Ward 5', 'Zachary Parker', 'elected'],
    ]);
    expect(jan2?.unread).toEqual(['vacant:Ward 4 | Ward 4 Councilmember Janeese Lewis George']);
  });
});
