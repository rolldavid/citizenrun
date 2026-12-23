import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  NC_NCSA_SHERIFFS,
  NC_NCSA_SHERIFFS_URL,
  ncNcsaSheriffTitle,
  parseNcNcsaSheriffsHtml,
  readNcNcsaSheriffs,
} from './nc-ncsa-sheriffs.ts';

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

describe('North Carolina NCSA county sheriffs adapter', () => {
  it('maps county sheriff titles to the canonical North Carolina county template title', () => {
    expect(ncNcsaSheriffTitle('Alamance County', 'Sheriff')).toBe('Alamance County Sheriff');
    expect(ncNcsaSheriffTitle('New Hanover County', 'Sheriff')).toBe('New Hanover County Sheriff');
    expect(ncNcsaSheriffTitle('Alamance County', 'Register of Deeds')).toBeNull();
    expect(ncNcsaSheriffTitle('Raleigh', 'Sheriff')).toBeNull();
  });

  it('parses sheriff cards and skips vacant or interim designations', () => {
    const html = `
      <div id="filter-list">
        <div class="partial -sheriff">
          <p class="county">Alamance</p>
          <h2 class="title"><a href="https://ncsheriffs.org/people/jordan-mercer">Sheriff Jordan K. Mercer</a></h2>
        </div>
        <div class="partial -sheriff">
          <p class="county">New Hanover</p>
          <h2 class="title"><a href="https://ncsheriffs.org/people/casey-vance">Sheriff Casey R. Vance, Jr.</a></h2>
        </div>
        <div class="partial -sheriff">
          <p class="county">Wake</p>
          <h2 class="title"><a href="https://ncsheriffs.org/people/vacant">Sheriff Vacant</a></h2>
        </div>
      </div>
    `;
    const parsed = parseNcNcsaSheriffsHtml(
      html,
      { sourceUrl: NC_NCSA_SHERIFFS_URL, readOn: '2026-12-22' },
      3,
    );
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.selection]),
    ).toEqual([
      ['Alamance County', 'Sheriff', 'Jordan K. Mercer', 'elected'],
      ['New Hanover County', 'Sheriff', 'Casey R. Vance, Jr.', 'elected'],
    ]);
    expect(parsed?.unread).toEqual(['Wake County | Sheriff Vacant']);
  });

  it('fails closed when fewer than 100 counties are present', async () => {
    const html = `
      <div class="partial -sheriff">
        <p class="county">Alamance</p>
        <h2 class="title">Sheriff Jordan K. Mercer</h2>
      </div>
    `;
    const ctx = mockContext({ [NC_NCSA_SHERIFFS_URL]: { status: 200, body: html } });
    expect(await readNcNcsaSheriffs(ctx)).toEqual({
      kind: 'format',
      directory: NC_NCSA_SHERIFFS.key,
      url: NC_NCSA_SHERIFFS_URL,
    });
  });
});
