import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { writeXlsx } from '../../lib/xlsx.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import { scriptedRun } from '../dataset.fixtures.ts';
import {
  MO_APPOINTED_E911_COUNTIES,
  MO_AUDITOR_AFR_KEY,
  MO_AUDITOR_JSON_SEARCH_URL,
  MO_AUDITOR_REPORT_FILES_URL,
  MO_AUDITOR_SEARCH_URL,
  MO_ELECTED_E911_COUNTIES,
  MO_MUNICIPAL_POLY_TYPE_CODE,
  classifyMoDistrictType,
  classifyMoE911Governance,
  findMissingMoAuditorDistricts,
  isMoMunicipalElectedTitle,
  moAuditorReportUrl,
  moE911LastElectionDate,
  parseMoAuditorReportFilesJson,
  parseMoAuditorSearchHtml,
  parseMoAuditorSearchJson,
  readMoAuditorAfrs,
} from './mo-auditor-afr.ts';
import { classifyIlAfrTitle, classifyIlUnitKind } from './il-comptroller-afr.ts';
import { classifyOhHinkleTitle, classifyOhUnitKind } from './oh-auditor-hinkle.ts';
import { classifyMiF65Title } from './mi-treasury-f65.ts';
import { classifyMnOsaTitle, classifyMnUnitKind } from './mn-osa-local-roster.ts';
import { classifyNyOscTitle, classifyNyUnitKind } from './ny-osc-local-officials.ts';
import { extractOfficersFromPdfPages } from './officer-page-extract.ts';

const TYPE19_FIXTURE = join(import.meta.dirname, '__fixtures__', 'mo-auditor-type19-sample.json');

describe('Missouri State Auditor LocalGov AFR adapter', () => {
  it('classifies MO fire, ambulance, road, water, sewer, nursing-home, and Type 19 911 districts', () => {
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
    expect(classifyMoDistrictType('Cass County EMS Board', '911 Boards', '19')).toEqual({
      unitKind: 'special_district',
      districtSubtype: 'e911',
    });
    expect(classifyMoDistrictType('City of Fulton', 'Municipality')).toEqual({
      unitKind: 'city',
      districtSubtype: null,
    });
  });

  it('parses all 47 live Type 19 MO Auditor AFR entries and enforces the elected-vs-appointed statutory guard', async () => {
    const { bytes } = await readSavedSample(TYPE19_FIXTURE);
    const entries = parseMoAuditorSearchJson(Buffer.from(bytes).toString('utf8'));
    expect(entries).toHaveLength(47);
    expect(entries.every((e) => e.polyTypeCode === '19' && e.districtSubtype === 'e911')).toBe(
      true,
    );
    expect(entries.filter((e) => e.reportId !== null)).toHaveLength(46);

    const elected = entries.filter(
      (e) => classifyMoE911Governance(e.county ?? e.entityName) === 'elected',
    );
    const appointed = entries.filter(
      (e) => classifyMoE911Governance(e.county ?? e.entityName) === 'appointed',
    );
    const unverified = entries.filter(
      (e) => classifyMoE911Governance(e.county ?? e.entityName) === 'unverified',
    );

    expect(elected.map((e) => e.county).sort()).toEqual(
      Object.keys(MO_ELECTED_E911_COUNTIES).sort(),
    );
    expect(elected).toHaveLength(16);
    expect(appointed.map((e) => e.county).sort()).toEqual([
      'Christian County',
      'Greene County',
      'St. Francois County',
      'Stoddard County',
    ]);
    expect(unverified).toHaveLength(27);

    for (const appointedCounty of MO_APPOINTED_E911_COUNTIES) {
      expect(classifyMoE911Governance(appointedCounty)).toBe('appointed');
      expect(moE911LastElectionDate(appointedCounty, '2026-12-27')).toBeNull();
    }
    expect(moE911LastElectionDate('Johnson County', '2026-12-27')).toBe('2026-04-07');
    expect(moE911LastElectionDate('Lawrence County', '2026-12-27')).toBe('2026-04-07');
    expect(moE911LastElectionDate('Cass County', '2026-12-27')).toBe('2025-04-08');
    expect(moE911LastElectionDate('Carroll County', '2026-12-27')).toBe('2025-04-08');
    expect(moE911LastElectionDate('Phelps County', '2026-12-27')).toBe('2025-04-08');
    expect(moE911LastElectionDate('Cass County', '2027-05-01')).toBe('2027-04-06');
  });

  it('parses ViewReportFilesData JSON, skips acknowledgment letters, and enforces auditor.mo.gov host', () => {
    const payload = JSON.stringify({
      files: [
        {
          FileName: '12-31-2025_FINST_AcknowledgmentLetter65630Filed02-13-2026.pdf',
          FileWebUrl: 'https://auditor.mo.gov/LocalGov/ViewReportFile/80969',
          public_flag: true,
        },
        {
          FileName: '12-31-2025_FINST_2026-Budget-Proposal-FINAL.xlsx',
          FileWebUrl: 'https://auditor.mo.gov/LocalGov/ViewReportFile/80815',
          public_flag: true,
        },
        {
          FileName: 'evil.pdf',
          FileWebUrl: 'https://evil.example.test/evil.pdf',
          public_flag: true,
        },
      ],
    });
    expect(parseMoAuditorReportFilesJson(payload)).toEqual({
      reportUrl: 'https://auditor.mo.gov/LocalGov/ViewReportFile/80815',
      reportFormat: 'xlsx',
      fileName: '12-31-2025_FINST_2026-Budget-Proposal-FINAL.xlsx',
    });
  });

  it('skips appointed and unverified Type 19 counties and attaches verified elected boards to parent counties', async () => {
    const indexJson = JSON.stringify({
      data: [
        {
          Polysub: {
            rec_no: 1,
            polysub_key: '19-019-0001',
            polysub_name: 'Cass County EMS Board',
            official: 'John Preparer',
            address: '123 Main St',
            phone: '816-555-0100',
          },
          PolysubType: { poly_type_cd: '19', poly_name_ds: '911 Boards' },
          Report: {
            report_id: 67707,
            filed_date: '2026-06-30T00:00:00',
            report_date: '2025-12-31T00:00:00',
          },
        },
        {
          Polysub: {
            rec_no: 2,
            polysub_key: '19-022-0001',
            polysub_name: 'Christian County EMS Board',
          },
          PolysubType: { poly_type_cd: '19', poly_name_ds: '911 Boards' },
          Report: {
            report_id: 66351,
            filed_date: '2026-04-14T00:00:00',
            report_date: '2025-12-31T00:00:00',
          },
        },
        {
          Polysub: {
            rec_no: 3,
            polysub_key: '19-084-0001',
            polysub_name: 'Polk County 911 Board',
          },
          PolysubType: { poly_type_cd: '19', poly_name_ds: '911 Boards' },
          Report: {
            report_id: 68232,
            filed_date: '2026-08-11T00:00:00',
            report_date: '2025-12-31T00:00:00',
          },
        },
      ],
      numTotalRecords: 3,
    });

    const requestedUrls: string[] = [];
    const { ctx } = scriptedRun((url) => {
      requestedUrls.push(url);
      if (url === MO_AUDITOR_JSON_SEARCH_URL) {
        return { kind: 'body', contentType: 'application/json', body: indexJson };
      }
      if (url === `${MO_AUDITOR_REPORT_FILES_URL}?reportId=67707`) {
        return {
          kind: 'body',
          contentType: 'application/json',
          body: JSON.stringify({
            files: [
              {
                FileName: 'cass-2025-audit.pdf',
                FileWebUrl: 'https://auditor.mo.gov/LocalGov/ViewReportFile/90001',
                public_flag: true,
              },
            ],
          }),
        };
      }
      if (url === 'https://auditor.mo.gov/LocalGov/ViewReportFile/90001') {
        return { kind: 'body', contentType: 'application/pdf', body: 'CASSPDF' };
      }
      return undefined;
    }, new Date('2026-12-20T12:00:00Z'));

    const res = await readMoAuditorAfrs(ctx, {
      districtSubtypes: ['e911'],
      enforceElectedE911Guard: true,
      extractPdf: (_bytes, opts) =>
        Promise.resolve(
          extractOfficersFromPdfPages(
            [
              [
                'BOARD OF DIRECTORS',
                'Chairman                      Alex Vance              2029',
                'Director                      Jordan Ellis            2027',
              ].join('\n'),
            ],
            opts,
          ),
        ),
    });

    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.counts.documents).toBe(1);
    // Appointed Christian County (66351) and unverified Polk County (68232) were never fetched.
    expect(requestedUrls.some((u) => u.includes('66351') || u.includes('68232'))).toBe(false);
    expect(res.rows).toHaveLength(2);
    expect(res.rows.every((r) => r.unit.kind === 'county' && r.unit.name === 'Cass County')).toBe(
      true,
    );
    expect(res.rows.map((r) => r.holder?.full)).toEqual(['Alex Vance', 'Jordan Ellis']);
  });

  it('preserves non-destructive failure reporting when the index read fails or returns empty JSON', async () => {
    const { ctx: errCtx } = scriptedRun(
      () => ({ kind: 'error', status: 503, reason: 'http_status' }),
      new Date('2026-12-20T12:00:00Z'),
    );
    const failed = await readMoAuditorAfrs(errCtx, { districtSubtypes: ['e911'] });
    expect(failed.kind).toBe('fetch_error');

    const { ctx: emptyCtx } = scriptedRun(
      (url) =>
        url === MO_AUDITOR_JSON_SEARCH_URL
          ? {
              kind: 'body',
              contentType: 'application/json',
              body: '{"data":[],"numTotalRecords":0}',
            }
          : undefined,
      new Date('2026-12-20T12:00:00Z'),
    );
    const emptyRes = await readMoAuditorAfrs(emptyCtx, { districtSubtypes: ['e911'] });
    expect(emptyRes.kind).toBe('format');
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

  it('finds missing MO road, sewer, and ambulance districts via two-pass matching while excluding levee/drainage and appointed sewer boards', () => {
    const entries = [
      {
        entityName: 'Pine Creek SRD Sample County',
        rawEntityType: 'Special Road Districts (08)',
        polysubKey: 'mo-road-1',
        unitKind: 'special_district' as const,
        districtSubtype: 'road' as const,
        county: 'Sample County',
        fiscalYear: 2026,
        fyEndDate: '2026-06-30',
        filedDate: '2026-10-01',
        reportFormat: null,
        reportUrl: null,
      },
      {
        entityName: 'Existing Valley Sewer District',
        rawEntityType: 'Sewer Districts (13)',
        polysubKey: 'mo-sewer-existing',
        unitKind: 'special_district' as const,
        districtSubtype: 'sewer' as const,
        county: 'Sample County',
        fiscalYear: 2026,
        fyEndDate: '2026-06-30',
        filedDate: '2026-10-01',
        reportFormat: null,
        reportUrl: null,
      },
      {
        entityName: 'Oak Ridge Ambulance District',
        rawEntityType: 'Ambulance Districts (01)',
        polysubKey: 'mo-amb-1',
        unitKind: 'special_district' as const,
        districtSubtype: 'ambulance' as const,
        county: 'Sample County',
        fiscalYear: 2026,
        fyEndDate: '2026-06-30',
        filedDate: '2026-10-01',
        reportFormat: null,
        reportUrl: null,
      },
      {
        entityName: 'River Bottom Levee District',
        rawEntityType: 'Drainage and Levee Districts (07)',
        polysubKey: 'mo-levee-1',
        unitKind: 'special_district' as const,
        districtSubtype: 'other_special_district' as const,
        county: 'Sample County',
        fiscalYear: 2026,
        fyEndDate: '2026-06-30',
        filedDate: '2026-10-01',
        reportFormat: null,
        reportUrl: null,
      },
      {
        entityName: 'Metropolitan SwrD St. Louis',
        rawEntityType: 'Sewer Districts (13)',
        polysubKey: 'mo-msd-1',
        unitKind: 'special_district' as const,
        districtSubtype: 'sewer' as const,
        county: null,
        fiscalYear: 2026,
        fyEndDate: '2026-06-30',
        filedDate: '2026-10-01',
        reportFormat: null,
        reportUrl: null,
      },
    ];

    const missing = findMissingMoAuditorDistricts(entries, [
      'Existing Valley Common Sewer District',
    ]);
    expect(missing.map((m) => [m.name, m.board_size])).toEqual([
      ['Pine Creek SRD Sample County', 3],
      ['Oak Ridge Ambulance District', 6],
    ]);
  });

  it('supports MO Type 09 municipal AFRs, prefers FINST over MADDM, extracts Mayor/Council/Aldermen, and strictly excludes municipal staff and PII', async () => {
    expect(
      classifyMoDistrictType('City of Park Hills', 'Municipalities', MO_MUNICIPAL_POLY_TYPE_CODE),
    ).toEqual({
      unitKind: 'municipality',
      districtSubtype: null,
    });
    expect(classifyMoDistrictType('City of Water Valley', 'Municipalities', '09')).toEqual({
      unitKind: 'municipality',
      districtSubtype: null,
    });

    // Prefers primary FINST financial statement over 1-page MADDM addendum.
    const filesPayload = JSON.stringify({
      files: [
        {
          FileName: '03-31-2026_MADDM_City-of-Sampleton-(add).pdf',
          FileWebUrl: 'https://auditor.mo.gov/LocalGov/ViewReportFile/95001',
          public_flag: true,
        },
        {
          FileName: '03-31-2026_FINST_City-of-Sampleton-(fs).pdf',
          FileWebUrl: 'https://auditor.mo.gov/LocalGov/ViewReportFile/95002',
          public_flag: true,
        },
      ],
    });
    expect(parseMoAuditorReportFilesJson(filesPayload)?.reportUrl).toBe(
      'https://auditor.mo.gov/LocalGov/ViewReportFile/95002',
    );

    // MO municipal elected-title guard keeps Mayor/Alderperson/Council/Trustee and rejects staff.
    expect(isMoMunicipalElectedTitle('Mayor')).toBe(true);
    expect(isMoMunicipalElectedTitle('Mayor Pro Tem')).toBe(true);
    expect(isMoMunicipalElectedTitle('Alderperson')).toBe(true);
    expect(isMoMunicipalElectedTitle('Council Member')).toBe(true);
    expect(isMoMunicipalElectedTitle('Village Trustee')).toBe(true);
    expect(isMoMunicipalElectedTitle('City Clerk')).toBe(false);
    expect(isMoMunicipalElectedTitle('Finance Director')).toBe(false);
    expect(isMoMunicipalElectedTitle('City Administrator')).toBe(false);
    expect(isMoMunicipalElectedTitle('City Treasurer')).toBe(false);
    expect(isMoMunicipalElectedTitle('City Attorney')).toBe(false);

    const indexJson = JSON.stringify({
      data: [
        {
          Polysub: {
            polysub_key: '09-068-0001',
            polysub_name: 'City of Sampleton',
            official: 'Staff Preparer',
            address: '100 Main St',
            phone: '573-555-0100',
          },
          PolysubType: { poly_type_cd: '09', poly_name_ds: 'Municipalities' },
          Report: {
            report_id: 77001,
            filed_date: '2026-07-15T00:00:00',
            report_date: '2026-03-31T00:00:00',
          },
        },
      ],
      numTotalRecords: 1,
    });

    const { ctx } = scriptedRun((url) => {
      if (url === MO_AUDITOR_JSON_SEARCH_URL) {
        return { kind: 'body', contentType: 'application/json', body: indexJson };
      }
      if (url === `${MO_AUDITOR_REPORT_FILES_URL}?reportId=77001`) {
        return {
          kind: 'body',
          contentType: 'application/json',
          body: JSON.stringify({
            files: [
              {
                FileName: '03-31-2026_FINST_City-of-Sampleton-ACFR.pdf',
                FileWebUrl: 'https://auditor.mo.gov/LocalGov/ViewReportFile/96001',
                public_flag: true,
              },
            ],
          }),
        };
      }
      if (url === 'https://auditor.mo.gov/LocalGov/ViewReportFile/96001') {
        return { kind: 'body', contentType: 'application/pdf', body: 'CITYPDF' };
      }
      return undefined;
    }, new Date('2026-12-30T12:00:00Z'));

    const res = await readMoAuditorAfrs(ctx, {
      districtSubtypes: ['e911'],
      includeMunicipalities: true,
      enforceElectedE911Guard: true,
      extractPdf: (_bytes, opts) =>
        Promise.resolve(
          extractOfficersFromPdfPages(
            [
              [
                'CITY OF SAMPLETON, MISSOURI',
                'Principal Officers',
                'MAYOR',
                'Arthur Bennett',
                'BOARD OF ALDERMEN',
                'Claire Novak   Owen Caldwell',
                'Tessa Graham   Lucas Pierce',
                'City Clerk: Dana Keller (clerk@sampleton.example.gov, 573-555-0199)',
                'Finance Director: Paul Grant',
                'ATTORNEY',
                'Alan Price',
                'ADMINISTRATION',
                'Brenda Sutton   City Clerk',
                'Samuel Ortiz   Chief Financial Officer',
                'INDEPENDENT AUDITORS',
                'Sample CPA Firm LLC',
              ].join('\n'),
            ],
            opts,
          ),
        ),
    });

    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.counts.documents).toBe(1);
    expect(
      res.rows.every((r) => r.unit.kind === 'municipality' && r.unit.name === 'City of Sampleton'),
    ).toBe(true);
    expect(res.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Mayor', 'Arthur Bennett'],
      ['Alderperson', 'Claire Novak'],
      ['Alderperson', 'Owen Caldwell'],
      ['Alderperson', 'Tessa Graham'],
      ['Alderperson', 'Lucas Pierce'],
    ]);
    const serialized = JSON.stringify(res.rows);
    expect(serialized).not.toContain('Dana Keller');
    expect(serialized).not.toContain('Paul Grant');
    expect(serialized).not.toContain('Alan Price');
    expect(serialized).not.toContain('Brenda Sutton');
    expect(serialized).not.toContain('Samuel Ortiz');
    expect(serialized).not.toContain('clerk@sampleton');
    expect(serialized).not.toContain('573-555');
  });

  it('preserves municipal elected officials across sibling IL, OH, MI, MN, and NY AFR classifiers', () => {
    expect(classifyIlUnitKind('Oakridge', 'Municipality')).toBe('municipality');
    expect(classifyIlAfrTitle('Mayor Pro Tem', 'city')?.role).toBe('Mayor Pro Tem');
    expect(classifyIlAfrTitle('Town President', 'town')?.officeTitle).toBe('Town President');
    expect(classifyIlAfrTitle('Councilor', 'municipality')?.officeTitle).toBe('Alderperson');

    expect(classifyOhUnitKind('Mapleview', 'Municipality')).toBe('municipality');
    expect(classifyOhHinkleTitle('Mayor', 'municipality')?.officeTitle).toBe('Mayor');
    expect(classifyOhHinkleTitle('Vice Mayor', 'city')?.role).toBe('Vice Mayor');
    expect(classifyOhHinkleTitle('President Pro Tem', 'village')?.role).toBe('President Pro Tem');

    expect(classifyMiF65Title('President Pro Tem', 'village')?.role).toBe('President Pro Tem');
    expect(classifyMiF65Title('City Commissioner', 'municipality')?.officeTitle).toBe(
      'City Commissioner',
    );
    expect(classifyMiF65Title('Councilor', 'city')?.officeTitle).toBe('Council Member');

    expect(classifyMnUnitKind('Pinehurst', 'Municipality')).toBe('municipality');
    expect(classifyMnOsaTitle('Mayor', 'municipality')?.officeTitle).toBe('Mayor');
    expect(classifyMnOsaTitle('Mayor Pro Tem', 'city')?.role).toBe('Mayor Pro Tem');
    expect(classifyMnOsaTitle('Councilor', 'municipality')?.officeTitle).toBe('Council Member');

    expect(classifyNyUnitKind('Riverdale', 'Municipality')).toBe('municipality');
    expect(classifyNyOscTitle('Mayor', 'municipality')?.officeTitle).toBe('Mayor');
    expect(classifyNyOscTitle('Deputy Mayor', 'village')?.role).toBe('Deputy Mayor');
    expect(classifyNyOscTitle('Common Councilor', 'municipality')?.officeTitle).toBe(
      'Council Member',
    );
  });
});
