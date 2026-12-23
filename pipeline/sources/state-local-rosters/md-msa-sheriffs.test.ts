import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  MD_MSA_DIRECTORY_URL,
  MD_MSA_SHERIFFS,
  mdMsaSheriffTitle,
  normalizeMdJurisdiction,
  parseMdMsaSheriffsHtml,
  readMdMsaSheriffs,
} from './md-msa-sheriffs.ts';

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

describe('Maryland MSA sheriffs adapter', () => {
  it('normalizes county names and Baltimore City and maps canonical titles', () => {
    expect(normalizeMdJurisdiction('Baltimore City')).toEqual({ name: 'Baltimore', kind: 'city' });
    expect(normalizeMdJurisdiction("Prince George's County")).toEqual({
      name: "Prince George's County",
      kind: 'county',
    });
    expect(mdMsaSheriffTitle('Baltimore', 'Sheriff')).toBe('Sheriff of Baltimore City');
    expect(mdMsaSheriffTitle('Allegany County', 'Sheriff')).toBe('Sheriff of Allegany County');
    expect(mdMsaSheriffTitle('Allegany County', 'Coroner')).toBeNull();
  });

  it('parses Sheriff profile blocks with office websites and skips vacant entries', () => {
    const html = `
      <p><strong>Sheriff Alex Mercer</strong><br />Allegany County<br /><a href="http://allegany.example.gov/sheriff">Website</a></p>
      <p><strong>Sheriff Jordan Vance</strong><br />Baltimore City<br /><a href="https://baltimore.example.gov/">Website</a></p>
      <p><strong>Sheriff Vacant</strong><br />Calvert County</p>
    `;
    const parsed = parseMdMsaSheriffsHtml(
      html,
      { sourceUrl: MD_MSA_DIRECTORY_URL, readOn: '2026-12-22' },
      3,
    );
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [r.unit.name, r.unit.kind, r.holder?.full, r.officePage]),
    ).toEqual([
      ['Allegany County', 'county', 'Alex Mercer', 'https://allegany.example.gov/sheriff'],
      ['Baltimore', 'city', 'Jordan Vance', 'https://baltimore.example.gov/'],
    ]);
  });

  it('reads via fetcher and reports refused on 403', async () => {
    const refused = await readMdMsaSheriffs(
      mockContext({ [MD_MSA_DIRECTORY_URL]: { status: 403, body: '' } }),
    );
    expect(refused).toEqual({
      kind: 'refused',
      directory: MD_MSA_SHERIFFS.key,
      url: MD_MSA_DIRECTORY_URL,
      status: 403,
    });

    const blocks = Array.from({ length: 24 }, (_, i) => {
      const label = i === 0 ? 'Baltimore City' : `County${String.fromCharCode(65 + i)} County`;
      return `<p><strong>Sheriff Taylor Quinn</strong><br />${label}<br /><a href="https://office${String(i)}.example.gov/">Website</a></p>`;
    }).join('');
    const ok = await readMdMsaSheriffs(
      mockContext({ [MD_MSA_DIRECTORY_URL]: { status: 200, body: blocks } }),
    );
    expect(ok.kind).toBe('ok');
    if (ok.kind === 'ok') {
      expect(ok.counts.holders).toBe(24);
      expect(ok.counts.droppedContact).toBe(0);
    }
  });
});
