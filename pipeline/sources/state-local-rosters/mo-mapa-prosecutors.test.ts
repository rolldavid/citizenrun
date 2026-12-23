import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  MO_MAPA_DIRECTORY_URL,
  MO_MAPA_PROSECUTORS,
  moMapaProsecutorTitle,
  normalizeMoProsecutorJurisdiction,
  parseMoMapaProsecutorsHtml,
  readMoMapaProsecutors,
} from './mo-mapa-prosecutors.ts';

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

describe('Missouri MAPA prosecutors adapter', () => {
  it('normalizes county names and the independent City of St. Louis', () => {
    expect(normalizeMoProsecutorJurisdiction('Adair County')).toEqual({
      name: 'Adair County',
      kind: 'county',
      role: 'Prosecuting Attorney',
    });
    expect(normalizeMoProsecutorJurisdiction('DeKalb')).toEqual({
      name: 'DeKalb County',
      kind: 'county',
      role: 'Prosecuting Attorney',
    });
    expect(normalizeMoProsecutorJurisdiction('McDonald')).toEqual({
      name: 'McDonald County',
      kind: 'county',
      role: 'Prosecuting Attorney',
    });
    expect(normalizeMoProsecutorJurisdiction('Ste. Genevieve')).toEqual({
      name: 'Ste. Genevieve County',
      kind: 'county',
      role: 'Prosecuting Attorney',
    });
    expect(normalizeMoProsecutorJurisdiction('St. Louis City')).toEqual({
      name: 'St. Louis',
      kind: 'city',
      role: 'Circuit Attorney',
    });

    expect(moMapaProsecutorTitle('Adair County', 'Prosecuting Attorney')).toBe(
      'Adair County Prosecuting Attorney',
    );
    expect(moMapaProsecutorTitle('St. Louis', 'Circuit Attorney')).toBe(
      'St. Louis Circuit Attorney',
    );
    expect(moMapaProsecutorTitle('Adair County', 'Sheriff')).toBeNull();
  });

  it('parses county prosecutors, skips blank/vacant/interim entries, and drops contact data', () => {
    const html = `
      <table>
        <tr>
          <td><font class="CountyName">Adair County</font><br/>Alex Mercer<br/>P.O. Box 100<br/>Phone: (555) 555-0100</td>
          <td><font class="CountyName">Boone</font><br/>Jordan Vance, Jr.<br/>100 Main St.<br/>Fax: (555) 555-0101</td>
          <td><font class="CountyName">Ray</font><strong> County</strong><br/><br/>200 North Main<br/>Phone: (555) 555-0102</td>
        </tr>
        <tr>
          <td><font class="CountyName">Cole County</font><br/>Vacant<br/>P.O. Box 200</td>
          <td><font class="CountyName">Clay County</font><br/>Morgan Reyes Interim<br/>1 Courthouse Sq.</td>
          <td><font class="CountyName">St. Louis City</font><br/>Taylor Quinn<br/>1114 Market St.</td>
        </tr>
      </table>
    `;

    const parsed = parseMoMapaProsecutorsHtml(
      html,
      { sourceUrl: MO_MAPA_DIRECTORY_URL, readOn: '2026-12-22' },
      3,
    );
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [
        r.unit.name,
        r.unit.kind,
        r.officeTitle,
        r.holder?.full,
        r.holder?.middle,
        r.selection,
      ]),
    ).toEqual([
      ['Adair County', 'county', 'Prosecuting Attorney', 'Alex Mercer', null, 'elected'],
      ['Boone County', 'county', 'Prosecuting Attorney', 'Jordan Vance, Jr.', null, 'elected'],
      ['St. Louis', 'city', 'Circuit Attorney', 'Taylor Quinn', null, 'elected'],
    ]);
    expect(parsed?.unread).toEqual(['Cole County | Vacant', 'Clay County | Morgan Reyes Interim']);
  });

  it('returns null on duplicate county or invalid date', () => {
    const dupHtml = `
      <table><tr>
        <td><font class="CountyName">Adair County</font><br/>Alex Mercer</td>
        <td><font class="CountyName">Adair</font><br/>Casey Brooks</td>
      </tr></table>
    `;
    expect(
      parseMoMapaProsecutorsHtml(
        dupHtml,
        { sourceUrl: MO_MAPA_DIRECTORY_URL, readOn: '2026-12-22' },
        1,
      ),
    ).toBeNull();
    expect(
      parseMoMapaProsecutorsHtml(
        dupHtml,
        { sourceUrl: MO_MAPA_DIRECTORY_URL, readOn: 'not-a-date' },
        1,
      ),
    ).toBeNull();
  });

  it('reads via fetcher and reports refused on 403', async () => {
    const refusedCtx = mockContext({ [MO_MAPA_DIRECTORY_URL]: { status: 403, body: '' } });
    const refused = await readMoMapaProsecutors(refusedCtx);
    expect(refused).toEqual({
      kind: 'refused',
      directory: MO_MAPA_PROSECUTORS.key,
      url: MO_MAPA_DIRECTORY_URL,
      status: 403,
    });

    const cells = Array.from({ length: 105 }, (_, idx) => {
      const letterA = String.fromCharCode(65 + Math.floor(idx / 26));
      const letterB = String.fromCharCode(65 + (idx % 26));
      return `<td><font class="CountyName">County${letterA}${letterB}</font><br/>Alex Mercer<br/>100 Main St.</td>`;
    }).join('');
    const okCtx = mockContext({
      [MO_MAPA_DIRECTORY_URL]: { status: 200, body: `<table><tr>${cells}</tr></table>` },
    });
    const ok = await readMoMapaProsecutors(okCtx);
    expect(ok.kind).toBe('ok');
    if (ok.kind === 'ok') {
      expect(ok.counts.documents).toBe(1);
      expect(ok.counts.holders).toBe(105);
      expect(ok.counts.droppedContact).toBe(0);
    }
  });
});
