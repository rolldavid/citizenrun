import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  MD_PRINCEGEORGES_COUNCIL,
  MD_PRINCEGEORGES_COUNCIL_URL,
  parseMdPrinceGeorgesCouncilHtml,
  readMdPrinceGeorgesCouncil,
} from './md-princegeorges-council.ts';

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
          cacheKey: 'mock:md-pg',
          contentType: 'text/html',
        }),
    },
  } as unknown as RunContext;
}

describe("Prince George's County Maryland Council adapter", () => {
  it('parses district and at-large council headings with Chair and Vice Chair roles', () => {
    const html = `
      <h3 class="subhead2"><strong>Jordan Mercer, Chair</strong><br>District 3</h3>
      <h3 class="subhead2"><strong>Taylor Brooks, Vice Chair</strong><br>District 5</h3>
      <h3 class="subhead2"><strong>Casey Quinn</strong><br>At-Large</h3>
    `;
    const parsed = parseMdPrinceGeorgesCouncilHtml(
      html,
      { sourceUrl: MD_PRINCEGEORGES_COUNCIL_URL, readOn: '2026-12-23' },
      null,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.droppedContact).toBe(0);
    expect(parsed?.rows.map((r) => [r.unit.name, r.seat, r.holder?.full, r.role])).toEqual([
      ["Prince George's County", 'At Large', 'Casey Quinn', null],
      ["Prince George's County", 'District 3', 'Jordan Mercer', 'Chair'],
      ["Prince George's County", 'District 5', 'Taylor Brooks', 'Vice Chair'],
    ]);
  });

  it('fails closed when fewer than minimum expected seats are returned', async () => {
    const html = `<h3 class="subhead2"><strong>Jordan Mercer</strong><br>District 1</h3>`;
    const res = await readMdPrinceGeorgesCouncil(mockContext(html));
    expect(res).toEqual({
      kind: 'format',
      directory: MD_PRINCEGEORGES_COUNCIL.key,
      url: MD_PRINCEGEORGES_COUNCIL_URL,
    });
  });
});
