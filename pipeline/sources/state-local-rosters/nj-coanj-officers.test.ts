import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  NJ_COANJ_OFFICERS,
  NJ_COANJ_REGISTERS_URL,
  NJ_COANJ_SHERIFFS_URL,
  NJ_COANJ_SURROGATES_URL,
  parseNjCoanjPageHtml,
  readNjCoanjOfficers,
} from './nj-coanj-officers.ts';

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

describe('New Jersey COANJ constitutional officers adapter', () => {
  it('parses table-layout sheriffs and paragraph-layout registers while dropping contact info', () => {
    const sheriffsHtml = `
      <div class="td-page-content">
        <table><tbody><tr>
          <td><strong>Jordan K. Mercer</strong><br><a href="http://www.atlanticsheriff.example/">Atlantic County Sheriff</a><br>100 Main St.<br>555-010-1000</td>
          <td><strong>Casey R. Vance, Sr.</strong><br><a href="https://bergen.example/sheriff">Bergen County Sheriff</a><br>200 Oak Ave.</td>
          <td><strong>Acting Taylor Brooks</strong><br><a href="https://camden.example/sheriff">Camden County Sheriff</a></td>
        </tr></tbody></table>
      </div>
    `;
    const parsedSheriffs = parseNjCoanjPageHtml(
      sheriffsHtml,
      {
        officeTitle: 'Sheriff',
        termYears: 3,
        sourceUrl: NJ_COANJ_SHERIFFS_URL,
        readOn: '2026-12-23',
      },
      2,
    );
    expect(parsedSheriffs).not.toBeNull();
    expect(
      parsedSheriffs?.rows.map((r) => [
        r.unit.name,
        r.officeTitle,
        r.holder?.full,
        r.termYears,
        r.officePage,
      ]),
    ).toEqual([
      ['Atlantic County', 'Sheriff', 'Jordan K. Mercer', 3, 'https://www.atlanticsheriff.example/'],
      ['Bergen County', 'Sheriff', 'Casey R. Vance, Sr.', 3, 'https://bergen.example/sheriff'],
    ]);
    expect(parsedSheriffs?.unread).toEqual(['Camden County | Acting Taylor Brooks']);

    const registersHtml = `
      <div class="td-page-content">
        <p><strong>Morgan L. Ellis</strong><br>Essex County Register<br>300 Broad St.</p>
        <p><strong>Avery T. Quinn</strong><br>Hudson County Register<br>400 Plaza Way</p>
      </div>
    `;
    const parsedRegisters = parseNjCoanjPageHtml(
      registersHtml,
      {
        officeTitle: 'Register of Deeds and Mortgages',
        termYears: 5,
        sourceUrl: NJ_COANJ_REGISTERS_URL,
        readOn: '2026-12-23',
      },
      2,
    );
    expect(parsedRegisters?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Essex County', 'Register of Deeds and Mortgages', 'Morgan L. Ellis'],
      ['Hudson County', 'Register of Deeds and Mortgages', 'Avery T. Quinn'],
    ]);
  });

  it('fails closed when fewer than the minimum expected officers are present', async () => {
    const html = `<div class="td-page-content"><table><tr><td><strong>Jordan Mercer</strong><br>Atlantic County Sheriff</td></tr></table></div>`;
    const ctx = mockContext({
      [NJ_COANJ_SHERIFFS_URL]: { status: 200, body: html },
      [NJ_COANJ_SURROGATES_URL]: { status: 200, body: html },
      [NJ_COANJ_REGISTERS_URL]: { status: 200, body: html },
    });
    expect(await readNjCoanjOfficers(ctx)).toEqual({
      kind: 'format',
      directory: NJ_COANJ_OFFICERS.key,
      url: NJ_COANJ_SHERIFFS_URL,
    });
  });
});
