import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  FL_FSA_SHERIFFS,
  FL_FSA_SHERIFFS_URL,
  flFsaSheriffTitle,
  parseFlFsaSheriffsHtml,
  readFlFsaSheriffs,
} from './fl-fsa-sheriffs.ts';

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

describe('Florida FSA county sheriffs adapter', () => {
  it('maps county sheriff titles to the canonical Florida county template title', () => {
    expect(flFsaSheriffTitle('Alachua County', 'Sheriff')).toBe('Alachua County Sheriff');
    expect(flFsaSheriffTitle('Miami-Dade County', 'Sheriff')).toBe('Miami-Dade County Sheriff');
    expect(flFsaSheriffTitle('Alachua County', 'Clerk')).toBeNull();
    expect(flFsaSheriffTitle('Miami', 'Sheriff')).toBeNull();
  });

  it('parses sheriff cards including nicknames and suffixes, and skips interim entries', () => {
    const html = `
      <a class="card:post">
        <div class="card:post::header">
          <h2 class="card:post::heading">Sheriff Jordan K. Mercer</h2>
          <div class="card:post::role">Alachua</div>
        </div>
      </a>
      <a class="card:post">
        <div class="card:post::header">
          <h2 class="card:post::heading">Sheriff Casey “Ace” Vance, Jr.</h2>
          <div class="card:post::role">St. Johns</div>
        </div>
      </a>
      <a class="card:post">
        <div class="card:post::header">
          <h2 class="card:post::heading">Interim Sheriff Taylor Brooks</h2>
          <div class="card:post::role">Baker</div>
        </div>
      </a>
    `;
    const parsed = parseFlFsaSheriffsHtml(
      html,
      { sourceUrl: FL_FSA_SHERIFFS_URL, readOn: '2026-12-22' },
      3,
    );
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.selection]),
    ).toEqual([
      ['Alachua County', 'Sheriff', 'Jordan K. Mercer', 'elected'],
      ['St. Johns County', 'Sheriff', 'Casey “Ace” Vance, Jr.', 'elected'],
    ]);
    expect(parsed?.unread).toEqual(['Baker County | Interim Sheriff Taylor Brooks']);
  });

  it('fails closed when fewer than 67 counties are present', async () => {
    const html = `
      <div class="card:post::header">
        <h2 class="card:post::heading">Sheriff Jordan K. Mercer</h2>
        <div class="card:post::role">Alachua</div>
      </div>
    `;
    const ctx = mockContext({ [FL_FSA_SHERIFFS_URL]: { status: 200, body: html } });
    expect(await readFlFsaSheriffs(ctx)).toEqual({
      kind: 'format',
      directory: FL_FSA_SHERIFFS.key,
      url: FL_FSA_SHERIFFS_URL,
    });
  });
});
