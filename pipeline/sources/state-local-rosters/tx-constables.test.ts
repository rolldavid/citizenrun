import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  TX_CONSTABLES,
  TX_TCOLE_REPORTS_URL,
  findNewestTcoleXlsxUrl,
  parseTxConstableAgency,
  parseTxConstablesWorkbook,
  readTexasConstables,
} from './tx-constables.ts';

async function buildTcoleXlsx(rows: readonly (readonly string[])[]): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Racial Profiling');
  for (const row of rows) {
    ws.addRow([...row]);
  }
  const buf = await wb.xlsx.writeBuffer();
  return new Uint8Array(buf);
}

describe('Texas Constables TCOLE XLSX reader', () => {
  it('discovers the newest XLSX workbook link on the TCOLE reports page', () => {
    const html = `
      <html><body>
        <a href="/sites/default/files/2024-racial-profiling.xlsx">2024 Report</a>
        <a href="/sites/default/files/2026-racial-profiling.xlsx">2026 Report</a>
        <a href="/sites/default/files/2025-racial-profiling.xlsx">2025 Report</a>
      </body></html>
    `;
    expect(findNewestTcoleXlsxUrl(html, TX_TCOLE_REPORTS_URL)).toBe(
      'https://www.tcole.texas.gov/sites/default/files/2026-racial-profiling.xlsx',
    );
  });

  it('parses county and precinct from CONST agency names and skips abolished counties', () => {
    expect(parseTxConstableAgency('HARRIS CO CONST PCT 1')).toEqual({
      county: 'Harris County',
      seat: 'Precinct 1',
    });
    expect(parseTxConstableAgency('FORT BEND COUNTY CONSTABLE PRECINCT 3')).toEqual({
      county: 'Fort Bend County',
      seat: 'Precinct 3',
    });
    expect(parseTxConstableAgency('DEWITT CO. CONSTABLE PCT. 2')).toEqual({
      county: 'DeWitt County',
      seat: 'Precinct 2',
    });
    expect(parseTxConstableAgency('BREWSTER CO CONST PCT 1 & 2')).toEqual({
      county: 'Brewster County',
      seat: 'Precincts 1 & 2',
    });
    expect(parseTxConstableAgency('KINNEY COUNTY CONSTABLE')).toEqual({
      county: 'Kinney County',
      seat: 'Countywide',
    });
    // Abolished counties: Mills, Reagan, Roberts.
    expect(parseTxConstableAgency('MILLS CO CONST PCT 1')).toBeNull();
    expect(parseTxConstableAgency('REAGAN COUNTY CONSTABLE PCT 1')).toBeNull();
    expect(parseTxConstableAgency('ROBERTS CO CONST PCT 1')).toBeNull();
    // Non-constable agencies.
    expect(parseTxConstableAgency('HARRIS CO SHERIFF OFFICE')).toBeNull();
    expect(parseTxConstableAgency('AUSTIN POLICE DEPARTMENT')).toBeNull();
  });

  it('finds Chief Administrator header, keeps CONST agencies, skips abolished counties, and drops contact columns', async () => {
    const xlsx = await buildTcoleXlsx([
      ['Texas Commission on Law Enforcement — Annual Racial Profiling Report'],
      ['Agency Name', 'Chief Administrator', 'Email', 'Phone', 'Street Address'],
      [
        'HARRIS CO CONST PCT 1',
        'Constable Jordan Mercer',
        'private@example.org',
        '555-0100',
        '100 Main St',
      ],
      [
        'TRAVIS COUNTY CONSTABLE PCT 5',
        'Avery Vance',
        'private2@example.org',
        '555-0101',
        '200 Oak Ave',
      ],
      ['EL PASO CO CONST PCT 4', 'Quinn, Casey', 'private3@example.org', '555-0102', '300 Pine St'],
      ['MILLS CO CONST PCT 1', 'Morgan Reyes', 'x@example.org', '555-0103', '400 Elm St'],
      ['REAGAN CO CONST PCT 1', 'Taylor Brooks', 'y@example.org', '555-0104', '500 Ash St'],
      ['ROBERTS CO CONST PCT 1', 'Riley Ellis', 'z@example.org', '555-0105', '600 Oak St'],
      ['HARRIS CO SHERIFF OFFICE', 'Devon Patel', 's@example.org', '555-0106', '700 Cedar St'],
      ['TRAVIS COUNTY CONSTABLE PCT 2', 'Vacant', 'v@example.org', '555-0107', '800 Main St'],
    ]);

    const parsed = await parseTxConstablesWorkbook(xlsx, {
      sourceUrl: 'https://www.tcole.texas.gov/sites/default/files/2026-rp.xlsx',
      readOn: '2026-12-24',
    });
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.seat, r.holder?.full, r.selection]),
    ).toEqual([
      ['El Paso County', 'Constable', 'Precinct 4', 'Casey Quinn', 'elected'],
      ['Harris County', 'Constable', 'Precinct 1', 'Jordan Mercer', 'elected'],
      ['Travis County', 'Constable', 'Precinct 5', 'Avery Vance', 'elected'],
    ]);
    expect(JSON.stringify(parsed?.rows)).not.toMatch(
      /example\.org|555-|Main St|Mills|Reagan|Roberts|Devon Patel/,
    );
  });

  it('fetches the newest workbook via fetcher and returns ok rows', async () => {
    const xlsxUrl = 'https://www.tcole.texas.gov/sites/default/files/2026-rp.xlsx';
    const xlsxBytes = await buildTcoleXlsx([
      ['Agency Name', 'Chief Administrator', 'Phone'],
      ['HARRIS CO CONST PCT 1', 'Jordan Mercer', '555-0100'],
      ['TRAVIS CO CONST PCT 2', 'Avery Vance', '555-0101'],
    ]);
    const indexHtml = `<html><body><a href="${xlsxUrl}">2026 Racial Profiling</a></body></html>`;

    const bytesByKey = new Map<string, Uint8Array>([
      ['index', new TextEncoder().encode(indexHtml)],
      ['xlsx', xlsxBytes],
    ]);
    const ctx = {
      today: '2026-12-24',
      bucket: {
        getBytes: (key: string) => Promise.resolve(bytesByKey.get(key) ?? null),
      },
      fetcher: {
        fetch: (req: { url: string }) => {
          if (req.url === TX_TCOLE_REPORTS_URL) {
            return Promise.resolve({
              kind: 'ok',
              finalUrl: req.url,
              cacheKey: 'index',
              contentType: 'text/html',
            });
          }
          if (req.url === xlsxUrl) {
            return Promise.resolve({
              kind: 'ok',
              finalUrl: req.url,
              cacheKey: 'xlsx',
              contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            });
          }
          return Promise.resolve({ kind: 'error', status: 404 });
        },
      },
    } as unknown as RunContext;

    const result = await readTexasConstables(ctx, 2);
    expect(result.kind).toBe('ok');
    if (result.kind === 'ok') {
      expect(result.directory).toBe(TX_CONSTABLES.key);
      expect(result.rows).toHaveLength(2);
    }
  });
});
