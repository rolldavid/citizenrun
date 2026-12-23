import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  MN_AMC_CHAIRS,
  MN_AMC_CHAIRS_URL,
  normalizeMnCountyName,
  parseMnAmcChairsHtml,
  readMnAmcChairs,
} from './mn-amc-chairs.ts';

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
        if (match.status === 403) return Promise.resolve({ kind: 'error', status: 403 });
        const key = `mock:${req.url}`;
        bytesByKey.set(key, new TextEncoder().encode(match.body));
        return Promise.resolve({
          kind: 'ok',
          finalUrl: req.url,
          cacheKey: key,
          contentType: 'text/html; charset=utf-8',
        });
      },
    },
  } as unknown as RunContext;
}

describe('Minnesota AMC board chairs adapter', () => {
  it('normalizes special Minnesota county names', () => {
    expect(normalizeMnCountyName('McLeod County')).toBe('McLeod County');
    expect(normalizeMnCountyName('St. Louis')).toBe('St. Louis County');
    expect(normalizeMnCountyName('Lac qui Parle County')).toBe('Lac qui Parle County');
  });

  it('parses County Board Chair rows and skips vacant entries', () => {
    const html = `
      <table>
        <tr><td>Aitkin County</td><td>Alex Mercer</td></tr>
        <tr><td>Anoka County</td><td>Vacant</td></tr>
        <tr><td>McLeod County</td><td>Jordan Vance</td></tr>
      </table>
    `;
    const parsed = parseMnAmcChairsHtml(
      html,
      { sourceUrl: MN_AMC_CHAIRS_URL, readOn: '2026-12-22' },
      3,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.rows.map((r) => [r.unit.name, r.role, r.holder?.full])).toEqual([
      ['Aitkin County', 'Chair', 'Alex Mercer'],
      ['McLeod County', 'Chair', 'Jordan Vance'],
    ]);
  });

  it('reads via fetcher and reports refused on 403', async () => {
    const refused = await readMnAmcChairs(
      mockContext({ [MN_AMC_CHAIRS_URL]: { status: 403, body: '' } }),
    );
    expect(refused).toEqual({
      kind: 'refused',
      directory: MN_AMC_CHAIRS.key,
      url: MN_AMC_CHAIRS_URL,
      status: 403,
    });

    const rowsHtml = Array.from({ length: 85 }, (_, i) => {
      const a = String.fromCharCode(65 + Math.floor(i / 26));
      const b = String.fromCharCode(65 + (i % 26));
      return `<tr><td>County${a}${b} County</td><td>Taylor Quinn</td></tr>`;
    }).join('');
    const ok = await readMnAmcChairs(
      mockContext({ [MN_AMC_CHAIRS_URL]: { status: 200, body: `<table>${rowsHtml}</table>` } }),
    );
    expect(ok.kind).toBe('ok');
    if (ok.kind === 'ok') {
      expect(ok.counts.holders).toBe(85);
      expect(ok.counts.droppedContact).toBe(0);
    }
  });
});
