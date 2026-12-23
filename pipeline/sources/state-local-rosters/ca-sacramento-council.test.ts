import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  CA_SACRAMENTO_COUNCIL,
  CA_SACRAMENTO_COUNCIL_URL,
  caSacramentoOfficeTitle,
  parseSacramentoCouncilHtml,
  readSacramentoCouncil,
} from './ca-sacramento-council.ts';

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

describe('Sacramento Mayor and City Council adapter', () => {
  it('parses Mayor and District 1-8 links while ignoring non-member calendar links', () => {
    const html = `
      <a href="https://www.cityofsacramento.gov/mayor-council/mayor">Mayor Jordan Mercer</a>
      <a href="https://www.cityofsacramento.gov/mayor-council/district-1">District 1 - Casey Vance</a>
      <a href="https://www.cityofsacramento.gov/mayor-council/district-2">District 2 - Events Calendar</a>
      <a href="https://www.cityofsacramento.gov/mayor-council/district-2">District 2 - Morgan Ellis</a>
      <a href="https://www.cityofsacramento.gov/mayor-council/district-8">District 8 - Taylor Quinn-Reyes</a>
    `;
    const parsed = parseSacramentoCouncilHtml(
      html,
      { sourceUrl: CA_SACRAMENTO_COUNCIL_URL, readOn: '2026-12-22' },
      4,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.officeTitle, r.seat, r.holder?.full])).toEqual([
      ['City Council Member', 'District 1', 'Casey Vance'],
      ['City Council Member', 'District 2', 'Morgan Ellis'],
      ['City Council Member', 'District 8', 'Taylor Quinn-Reyes'],
      ['Mayor', null, 'Jordan Mercer'],
    ]);
    expect(caSacramentoOfficeTitle('Sacramento', 'Mayor')).toBe('Mayor of Sacramento');
  });

  it('fails closed when fewer than all 9 Sacramento seats are present', async () => {
    const html = `<a href="/mayor-council/mayor">Mayor Jordan Mercer</a>`;
    const ctx = mockContext({ [CA_SACRAMENTO_COUNCIL_URL]: { status: 200, body: html } });
    expect(await readSacramentoCouncil(ctx)).toEqual({
      kind: 'format',
      directory: CA_SACRAMENTO_COUNCIL.key,
      url: CA_SACRAMENTO_COUNCIL_URL,
    });
  });
});
