import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  MS_MSA_DIRECTORY_URL,
  MS_MSA_SHERIFFS,
  msMsaSheriffTitle,
  normalizeMsCountyName,
  parseMsMsaSheriffsHtml,
  readMsMsaSheriffs,
} from './ms-msa-sheriffs.ts';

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

describe('Mississippi MSA sheriffs adapter', () => {
  it('normalizes county names and maps canonical titles', () => {
    expect(normalizeMsCountyName('DeSoto County')).toBe('DeSoto County');
    expect(normalizeMsCountyName('Adams')).toBe('Adams County');
    expect(msMsaSheriffTitle('Adams County', 'Sheriff')).toBe('Adams County Sheriff');
    expect(msMsaSheriffTitle('Adams County', 'Coroner')).toBeNull();
  });

  it('parses sheriff cells, skips non-member/vacant cells, and drops contact data', () => {
    const html = `
      <table><tr>
        <td>Alex Mercer<br/>Adams County<br/>100 Main St.<br/>Phone: 555-555-0100</td>
        <td>NON-MEMBER<br/>Alcorn County<br/>P.O. Box 10</td>
        <td>Jordan Vance<br/>De Soto County<br/>200 Oak Ave.</td>
      </tr></table>
    `;
    const parsed = parseMsMsaSheriffsHtml(
      html,
      { sourceUrl: MS_MSA_DIRECTORY_URL, readOn: '2026-12-22' },
      3,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Adams County', 'Sheriff', 'Alex Mercer'],
      ['DeSoto County', 'Sheriff', 'Jordan Vance'],
    ]);
    expect(parsed?.unread).toEqual([]);
  });

  it('reads via fetcher and reports refused on 403', async () => {
    const refused = await readMsMsaSheriffs(
      mockContext({ [MS_MSA_DIRECTORY_URL]: { status: 403, body: '' } }),
    );
    expect(refused).toEqual({
      kind: 'refused',
      directory: MS_MSA_SHERIFFS.key,
      url: MS_MSA_DIRECTORY_URL,
      status: 403,
    });

    const cells = Array.from({ length: 80 }, (_, i) => {
      const a = String.fromCharCode(65 + Math.floor(i / 26));
      const b = String.fromCharCode(65 + (i % 26));
      return `<td>Taylor Quinn<br/>County${a}${b} County<br/>100 Main St.</td>`;
    }).join('');
    const ok = await readMsMsaSheriffs(
      mockContext({
        [MS_MSA_DIRECTORY_URL]: { status: 200, body: `<table><tr>${cells}</tr></table>` },
      }),
    );
    expect(ok.kind).toBe('ok');
    if (ok.kind === 'ok') {
      expect(ok.counts.holders).toBe(80);
      expect(ok.counts.droppedContact).toBe(0);
    }
  });
});
