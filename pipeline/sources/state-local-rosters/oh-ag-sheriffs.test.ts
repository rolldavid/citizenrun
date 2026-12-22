import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  OH_AG_SHERIFFS,
  OH_AG_SHERIFFS_URL,
  ohAgSheriffTitle,
  parseOhAgSheriffsHtml,
  readOhAgSheriffs,
} from './oh-ag-sheriffs.ts';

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

describe('Ohio Attorney General county sheriffs adapter', () => {
  it('maps county sheriff titles to the canonical Ohio county template title', () => {
    expect(ohAgSheriffTitle('Adams County', 'Sheriff')).toBe('Adams County Sheriff');
    expect(ohAgSheriffTitle('Van Wert County', 'Sheriff')).toBe('Van Wert County Sheriff');
    expect(ohAgSheriffTitle('Adams County', 'Auditor')).toBeNull();
    expect(ohAgSheriffTitle('Columbus', 'Sheriff')).toBeNull();
  });

  it('parses lePrint entries, skips interim/non-sheriff entries, and drops contact PII', () => {
    const html = `
      <html><body>
        <div class="lePrint">
          <h2>Adams County Sheriff's Office</h2>
          <strong>Jordan K. Mercer - Sheriff</strong>
          <table><tr><td>110 Main Street<br/>West Union, OH 45693</td><td>Phone number: 937-555-0100<br/>mercer@example.gov</td></tr></table>
        </div>
        <div class="lePrint">
          <h2>Pike County Sheriff's Office</h2>
          <strong>Casey R. Vance -  Sheriff</strong>
          <table><tr><td>200 Court Ave<br/>Waverly, OH 45690</td><td>Phone number: 740-555-0101<br/>vance@example.gov</td></tr></table>
        </div>
        <div class="lePrint">
          <h2>Allen County Sheriff's Office</h2>
          <strong>Morgan Quinn - Interim Sheriff</strong>
          <table><tr><td>300 Oak St</td><td>Phone number: 419-555-0102</td></tr></table>
        </div>
        <div class="lePrint">
          <h2>Athens County Sheriff's Office</h2>
          <strong>Vacant - Sheriff</strong>
          <table><tr><td>400 Pine St</td><td>Phone number: 740-555-0103</td></tr></table>
        </div>
      </body></html>
    `;
    const parsed = parseOhAgSheriffsHtml(
      html,
      { sourceUrl: OH_AG_SHERIFFS_URL, readOn: '2026-12-22' },
      4,
    );
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.selection]),
    ).toEqual([
      ['Adams County', 'Sheriff', 'Jordan K. Mercer', 'elected'],
      ['Pike County', 'Sheriff', 'Casey R. Vance', 'elected'],
    ]);
    expect(parsed?.unread).toEqual([
      'Allen County | Morgan Quinn - Interim Sheriff',
      'Athens County | Vacant - Sheriff',
    ]);
    for (const row of parsed?.rows ?? []) {
      expect(row.quote).not.toContain('555-');
      expect(row.quote).not.toContain('@');
      expect(row.quote).not.toContain('Main Street');
    }
  });

  it('fails closed when the directory does not contain all 88 counties', async () => {
    const html = `
      <div class="lePrint">
        <h2>Adams County Sheriff's Office</h2>
        <strong>Jordan K. Mercer - Sheriff</strong>
      </div>
    `;
    const ctx = mockContext({ [OH_AG_SHERIFFS_URL]: { status: 200, body: html } });
    expect(await readOhAgSheriffs(ctx)).toEqual({
      kind: 'format',
      directory: OH_AG_SHERIFFS.key,
      url: OH_AG_SHERIFFS_URL,
    });
  });
});
