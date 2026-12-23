import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  IN_CARMEL_COUNCIL,
  IN_CARMEL_COUNCIL_URL,
  parseInCarmelCouncilHtml,
  readInCarmelCouncil,
} from './in-carmel-council.ts';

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

describe('Carmel, IN City Council adapter', () => {
  it('parses At-Large and District Council members with officer roles', () => {
    const html = `
      <ol>
        <li class="widgetItem h-card">
          <h3 class="p-name">Jordan K. Mercer</h3>
          <div class="p-job-title">President / At-Large</div>
        </li>
        <li class="widgetItem h-card">
          <h3 class="p-name">Casey R. Vance</h3>
          <div class="p-job-title">Vice President / Northwest District - District 4</div>
        </li>
        <li class="widgetItem h-card">
          <h3 class="p-name">Vacant</h3>
          <div class="p-job-title">Member / Northeast District - District 2</div>
        </li>
      </ol>
    `;
    const parsed = parseInCarmelCouncilHtml(
      html,
      { sourceUrl: IN_CARMEL_COUNCIL_URL, readOn: '2026-12-23' },
      2,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.rows.map((r) => [r.seat, r.holder?.full, r.role])).toEqual([
      ['At-Large', 'Jordan K. Mercer', 'President'],
      ['District 4', 'Casey R. Vance', 'Vice President'],
    ]);
    expect(parsed?.unread).toEqual(['District 2 | Vacant']);
  });

  it('fails closed when fewer than the minimum expected seats parse', async () => {
    const html = `<li class="widgetItem h-card"><h3 class="p-name">Jordan K. Mercer</h3><div class="p-job-title">Member / At-Large</div></li>`;
    const ctx = mockContext({ [IN_CARMEL_COUNCIL_URL]: { status: 200, body: html } });
    expect(await readInCarmelCouncil(ctx)).toEqual({
      kind: 'format',
      directory: IN_CARMEL_COUNCIL.key,
      url: IN_CARMEL_COUNCIL_URL,
    });
  });
});
