import { describe, expect, it } from 'vitest';
import { writeXlsx } from '../../lib/xlsx.ts';
import { scriptedRun } from '../dataset.fixtures.ts';
import {
  MO_AUDITOR_AFR_KEY,
  MO_AUDITOR_SEARCH_URL,
  classifyMoDistrictType,
  moAuditorReportUrl,
  parseMoAuditorSearchHtml,
  readMoAuditorAfrs,
} from './mo-auditor-afr.ts';
import { extractOfficersFromPdfPages } from './officer-page-extract.ts';

describe('Missouri State Auditor LocalGov AFR adapter', () => {
  it('classifies MO fire, ambulance, road, water, sewer, nursing-home, and 911 districts', () => {
    expect(classifyMoDistrictType('Boone County Fire Protection District')).toEqual({
      unitKind: 'special_district',
      districtSubtype: 'fire',
    });
    expect(classifyMoDistrictType('Ozark Ambulance District')).toEqual({
      unitKind: 'special_district',
      districtSubtype: 'ambulance',
    });
    expect(classifyMoDistrictType('Hickory Special Road District #2')).toEqual({
      unitKind: 'special_district',
      districtSubtype: 'road',
    });
    expect(classifyMoDistrictType('Public Water Supply District No. 4 of Clay County')).toEqual({
      unitKind: 'special_district',
      districtSubtype: 'water',
    });
    expect(classifyMoDistrictType('Little Blue Valley Sewer District')).toEqual({
      unitKind: 'special_district',
      districtSubtype: 'sewer',
    });
    expect(classifyMoDistrictType('Cedar County Nursing Home District')).toEqual({
      unitKind: 'special_district',
      districtSubtype: 'nursing_home',
    });
    expect(classifyMoDistrictType('Taney County 911 Emergency Services Board')).toEqual({
      unitKind: 'special_district',
      districtSubtype: 'e911',
    });
    expect(classifyMoDistrictType('City of Fulton', 'Municipality')).toEqual({
      unitKind: 'city',
      districtSubtype: null,
    });
  });

  it('parses SearchLatestFinancialReports HTML, enforces auditor.mo.gov host, and detects PDF/XLSX formats', () => {
    const html = `
      <table>
        <thead>
          <tr>
            <th>Political Subdivision</th>
            <th>Subdivision Type</th>
            <th>County</th>
            <th>Fiscal Year End</th>
            <th>Date Filed</th>
            <th>Report</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>Cedar Creek Fire Protection District</td>
            <td>Fire Protection District</td>
            <td>Boone</td>
            <td>12/31/2025</td>
            <td>06/15/2026</td>
            <td><a href="/LocalGov/Download/fire-2025.pdf">Download PDF</a></td>
          </tr>
          <tr>
            <td>Public Water Supply District No. 3</td>
            <td>Water District</td>
            <td>Callaway</td>
            <td>06/30/2026</td>
            <td>11/20/2026</td>
            <td><a href="/LocalGov/Download/water-2026.xlsx">Download Excel</a></td>
          </tr>
          <tr>
            <td>City of Smalltown</td>
            <td>City</td>
            <td>Cole</td>
            <td>06/30/2026</td>
            <td>11/10/2026</td>
            <td><a href="/LocalGov/Download/city-2026.pdf">PDF</a></td>
          </tr>
          <tr>
            <td>Offhost District</td>
            <td>Fire Protection District</td>
            <td>Cole</td>
            <td>06/30/2026</td>
            <td>11/10/2026</td>
            <td><a href="https://evil.example.test/bad.pdf">PDF</a></td>
          </tr>
        </tbody>
      </table>
    `;

    const entries = parseMoAuditorSearchHtml(html);
    expect(entries).toHaveLength(3);
    expect(entries[0]).toMatchObject({
      entityName: 'Cedar Creek Fire Protection District',
      unitKind: 'special_district',
      districtSubtype: 'fire',
      county: 'Boone',
      fyEndDate: '2025-12-31',
      filedDate: '2026-06-15',
      reportFormat: 'pdf',
      reportUrl: 'https://auditor.mo.gov/LocalGov/Download/fire-2025.pdf',
    });
    expect(entries[1]).toMatchObject({
      entityName: 'Public Water Supply District No. 3',
      districtSubtype: 'water',
      reportFormat: 'xlsx',
      reportUrl: 'https://auditor.mo.gov/LocalGov/Download/water-2026.xlsx',
    });
    expect(moAuditorReportUrl('https://evil.example.test/x.pdf')).toBeNull();
  });

  it('reads MO special-district AFRs across both PDF and XLSX workbooks with PII stripping and freshness gating', async () => {
    const indexHtml = `
      <table>
        <thead>
          <tr><th>Entity</th><th>Type</th><th>County</th><th>FY End</th><th>Filed</th><th>Report</th></tr>
        </thead>
        <tbody>
          <tr>
            <td>Pine Valley Fire Protection District</td>
            <td>Fire Protection District</td>
            <td>Boone</td>
            <td>06/30/2026</td>
            <td>11/15/2026</td>
            <td><a href="/LocalGov/Download/pine-fire.pdf">PDF</a></td>
          </tr>
          <tr>
            <td>Ozark Ambulance District</td>
            <td>Ambulance District</td>
            <td>Ozark</td>
            <td>06/30/2026</td>
            <td>11/20/2026</td>
            <td><a href="/LocalGov/Download/ozark-ems.xlsx">Excel</a></td>
          </tr>
          <tr>
            <td>City of Ignored</td>
            <td>City</td>
            <td>Cole</td>
            <td>06/30/2026</td>
            <td>11/20/2026</td>
            <td><a href="/LocalGov/Download/city.pdf">PDF</a></td>
          </tr>
        </tbody>
      </table>
    `;

    const xlsxBytes = await writeXlsx([
      {
        name: 'Officials',
        rows: [
          ['Fiscal Year Ended June 30, 2026'],
          ['Title', 'Name', 'Term Expires', 'Email', 'Phone'],
          ['President', 'Clara Dawson', '2028-04-30', 'clara@home.net', '417-555-0144'],
          ['Treasurer', 'Henry Brooks', '2029-04-30', 'henry@home.net', '417-555-0145'],
        ],
      },
    ]);

    const { ctx } = scriptedRun((url) => {
      if (url === MO_AUDITOR_SEARCH_URL) {
        return { kind: 'body', contentType: 'text/html', body: indexHtml };
      }
      if (url.endsWith('pine-fire.pdf')) {
        return { kind: 'body', contentType: 'application/pdf', body: 'FIREPDF' };
      }
      if (url.endsWith('ozark-ems.xlsx')) {
        return {
          kind: 'body',
          contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          body: xlsxBytes,
        };
      }
      return undefined;
    }, new Date('2026-12-20T12:00:00Z'));

    const res = await readMoAuditorAfrs(ctx, {
      specialDistrictsOnly: true,
      resolveLastElectionDate: () => '2026-04-07',
      extractPdf: (_bytes, opts) =>
        Promise.resolve(
          extractOfficersFromPdfPages(
            [
              [
                'BOARD OF DIRECTORS',
                'President                     Walter Reed             2028',
                'Director                      Helen Park              2029',
              ].join('\n'),
            ],
            opts,
          ),
        ),
    });

    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.directory).toBe(MO_AUDITOR_AFR_KEY);
    // City of Ignored skipped because specialDistrictsOnly=true; both fire PDF and ambulance XLSX extracted.
    expect(res.counts.documents).toBe(2);
    expect(res.rows.map((r) => r.holder?.full)).toEqual([
      'Walter Reed',
      'Helen Park',
      'Clara Dawson',
      'Henry Brooks',
    ]);
    const serialized = JSON.stringify(res.rows);
    expect(serialized).not.toContain('clara@home.net');
    expect(serialized).not.toContain('417-555');
  });
});
