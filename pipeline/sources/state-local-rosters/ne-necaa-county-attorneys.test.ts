import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  NE_NECAA_ATTORNEYS_URL,
  NE_NECAA_COUNTY_ATTORNEYS,
  parseNeNecaaHtml,
  readNeNecaaCountyAttorneys,
} from './ne-necaa-county-attorneys.ts';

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

describe('Nebraska NECAA county attorneys adapter', () => {
  it('parses County Attorney names while ignoring contact info, emails, and deputies', () => {
    const html = `
      <div id="board">
        <div id="board-member">
          <h3>Adams</h3>
          <p>PO Box 71<br />Hastings, NE 68901<br />555-010-1000</p>
          <p><strong>County Attorney</strong><br />Jordan K. Mercer<br /><a href="mailto:example@example.invalid">example@example.invalid</a></p>
          <p><strong>Deputies</strong><br />Morgan Avery<br /></p>
        </div>
        <div id="board-member">
          <h3>Box Butte</h3>
          <p><strong>County Attorney</strong><br />Casey R. Vance, Jr.</p>
        </div>
        <div id="board-member">
          <h3>Hamilton</h3>
          <p><strong>County Attorney</strong><br />Vacant</p>
        </div>
      </div>
    `;
    const parsed = parseNeNecaaHtml(
      html,
      { sourceUrl: NE_NECAA_ATTORNEYS_URL, readOn: '2026-12-23' },
      2,
    );
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.selection]),
    ).toEqual([
      ['Adams County', 'County Attorney', 'Jordan K. Mercer', 'elected'],
      ['Box Butte County', 'County Attorney', 'Casey R. Vance, Jr.', 'elected'],
    ]);
    expect(parsed?.unread).toEqual(['Hamilton County | Vacant']);
  });

  it('fails closed when fewer than the minimum expected counties are present', async () => {
    const html = `<div id="board"><div id="board-member"><h3>Adams</h3><p><strong>County Attorney</strong><br />Jordan Mercer</p></div></div>`;
    const ctx = mockContext({ [NE_NECAA_ATTORNEYS_URL]: { status: 200, body: html } });
    expect(await readNeNecaaCountyAttorneys(ctx)).toEqual({
      kind: 'format',
      directory: NE_NECAA_COUNTY_ATTORNEYS.key,
      url: NE_NECAA_ATTORNEYS_URL,
    });
  });
});
