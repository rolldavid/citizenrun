import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  HI_APPEALS_API_URL,
  HI_JUDICIARY_JUDGES,
  HI_SUPREME_API_URL,
  parseHiCourtTableHtml,
  parseHiTermRange,
  readHiJudiciaryJudges,
} from './hi-judiciary-judges.ts';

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
          contentType: 'application/json',
        });
      },
    },
  } as unknown as RunContext;
}

describe('Hawaii Judiciary appellate judges adapter', () => {
  it('parses two-digit and four-digit term date ranges into strict ISO dates', () => {
    expect(parseHiTermRange('07/01/25 – 06/30/35')).toEqual({
      termStart: '2025-07-01',
      termEnd: '2035-06-30',
    });
    expect(parseHiTermRange('4/16/2026 – 4/15/2036')).toEqual({
      termStart: '2026-04-16',
      termEnd: '2036-04-15',
    });
  });

  it('parses sitting justices while skipping phone numbers and vacant rows', () => {
    const html = `
      <table class="data_table">
        <tr><th>Name</th><th>Title</th><th>Phone Number</th><th>Term</th></tr>
        <tr><td><a href="/j1">Jordan K. Mercer</a></td><td>Chief Justice</td><td>808-555-0100</td><td>01/12/2024 – 01/11/2034</td></tr>
        <tr><td>Casey R. Vance</td><td>Associate Justice</td><td>808-555-0101</td><td>03/03/21 – 03/02/31</td></tr>
        <tr><td>Vacant</td><td>Associate Justice</td><td></td><td></td></tr>
      </table>
    `;
    const parsed = parseHiCourtTableHtml(
      html,
      {
        officeTitle: 'Hawaii Supreme Court Justice',
        bodyName: 'Hawaii Supreme Court',
        allowedRoleRe: /^(?:Chief|Associate)\s+Justice$/iu,
      },
      { sourceUrl: 'https://www.courts.state.hi.us/courts/supreme/justices', readOn: '2026-12-23' },
    );
    expect(
      parsed.rows.map((r) => [r.holder?.full, r.role, r.termStart, r.termEnd, r.quote]),
    ).toEqual([
      [
        'Casey R. Vance',
        'Associate Justice',
        '2021-03-03',
        '2031-03-02',
        'Hawaii Supreme Court | Casey R. Vance | Associate Justice | 2021-03-03 to 2031-03-02',
      ],
      [
        'Jordan K. Mercer',
        'Chief Justice',
        '2024-01-12',
        '2034-01-11',
        'Hawaii Supreme Court | Jordan K. Mercer | Chief Justice | 2024-01-12 to 2034-01-11',
      ],
    ]);
    expect(parsed.unread).toEqual(['Hawaii Supreme Court | Vacant | Associate Justice']);
  });

  it('fails closed when fewer than the minimum expected judges parse', async () => {
    const empty = JSON.stringify([
      {
        link: 'https://www.courts.state.hi.us/courts/supreme/justices/justices',
        content: {
          rendered:
            '<table class="data_table"><tr><td>Jordan K. Mercer</td><td>Chief Justice</td></tr></table>',
        },
      },
    ]);
    const ctx = mockContext({
      [HI_SUPREME_API_URL]: { status: 200, body: empty },
      [HI_APPEALS_API_URL]: { status: 200, body: '[]' },
    });
    expect(await readHiJudiciaryJudges(ctx)).toEqual({
      kind: 'format',
      directory: HI_JUDICIARY_JUDGES.key,
      url: HI_JUDICIARY_JUDGES.url,
    });
  });
});
