import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  NE_NSA_SHERIFFS,
  NE_NSA_SHERIFFS_URL,
  parseNeNsaSheriffsHtml,
  readNeNsaSheriffs,
} from './ne-nsa-sheriffs.ts';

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

describe('Nebraska NSA county sheriffs adapter', () => {
  it('parses h3 county sheriff entries, normalizes all-caps/lowercase tokens, and skips interim rows', () => {
    const html = `
      <div>
        <h3>Adams&nbsp;Sheriff BOB Mercer</h3>
        <p>500 Main St., Hastings, NE 68901</p>
        <p>Phone: 555-010-1000 Email: example@example.invalid</p>
        <h3>Wheeler&nbsp;Sheriff casey vance</h3>
        <h3>York&nbsp;Sheriff Interim Taylor Brooks</h3>
      </div>
    `;
    const parsed = parseNeNsaSheriffsHtml(
      html,
      { sourceUrl: NE_NSA_SHERIFFS_URL, readOn: '2026-12-23' },
      2,
    );
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.selection]),
    ).toEqual([
      ['Adams County', 'Sheriff', 'Bob Mercer', 'elected'],
      ['Wheeler County', 'Sheriff', 'Casey Vance', 'elected'],
    ]);
    expect(parsed?.unread).toEqual(['York County | Interim Taylor Brooks']);
  });

  it('fails closed when fewer than the minimum expected counties are present', async () => {
    const html = `<h3>Adams Sheriff Jordan Mercer</h3>`;
    const ctx = mockContext({ [NE_NSA_SHERIFFS_URL]: { status: 200, body: html } });
    expect(await readNeNsaSheriffs(ctx)).toEqual({
      kind: 'format',
      directory: NE_NSA_SHERIFFS.key,
      url: NE_NSA_SHERIFFS_URL,
    });
  });
});
