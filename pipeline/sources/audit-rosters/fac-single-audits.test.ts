import { describe, expect, it } from 'vitest';
import { scriptedRun } from '../dataset.fixtures.ts';
import {
  FAC_GENERAL_API_URL,
  FAC_REPORT_PDF_BASE_URL,
  FAC_SINGLE_AUDITS_KEY,
  facLocalApiUrl,
  facReportPdfUrl,
  inferFacUnitKind,
  isFacFollowCell,
  isFacLocalEntity,
  parseFacGeneralApiJson,
  parseFacGeneralCsv,
  readFacSingleAudits,
} from './fac-single-audits.ts';
import { extractOfficersFromPdfPages } from './officer-page-extract.ts';

describe('FAC Single Audits local-government adapter', () => {
  it('builds FAC API local-entity query URLs and validated PDF URLs', () => {
    const apiUrl = facLocalApiUrl({ auditYear: 2026, state: 'mo', limit: 50, offset: 100 });
    expect(apiUrl.startsWith(`${FAC_GENERAL_API_URL}?`)).toBe(true);
    expect(apiUrl).toContain('entity_type=eq.Local');
    expect(apiUrl).toContain('audit_year=eq.2026');
    expect(apiUrl).toContain('auditee_state=eq.MO');
    expect(apiUrl).toContain('limit=50');
    expect(apiUrl).toContain('offset=100');

    expect(facReportPdfUrl('2026-06-GSAFAC-0000123456')).toBe(
      `${FAC_REPORT_PDF_BASE_URL}/2026-06-GSAFAC-0000123456`,
    );
    expect(facReportPdfUrl('../bad/path')).toBeNull();
    expect(isFacLocalEntity('Local')).toBe(true);
    expect(isFacLocalEntity('Non-Profit')).toBe(false);
    expect(inferFacUnitKind('Cedar Creek Fire Protection District')).toBe('special_district');
    expect(inferFacUnitKind('Township of Maple')).toBe('township');
  });

  it('parses FAC General CSV (2026-ay-general.csv), keeps Local entities only, and drops all contact PII', async () => {
    const csv = [
      'report_id,audit_year,fy_end_date,fac_accepted_date,auditee_name,auditee_state,auditee_city,auditee_ein,auditee_uei,entity_type,auditee_contact_name,auditee_email,auditee_phone,auditee_address_line_1',
      '2026-06-GSAFAC-0000100001,2026,2026-06-30,2026-11-20,Village of Willow Creek,IL,Willow Creek,123456789,ABCD1234EFGH,Local,Clerk Jane Doe,clerk@willowcreek.gov,217-555-0100,100 Main St',
      '2026-06-GSAFAC-0000100002,2026,2026-06-30,2026-11-21,Private Charity Inc,IL,Springfield,987654321,WXYZ1234EFGH,Non-Profit,Bob Smith,bob@charity.org,217-555-0199,200 Elm St',
      '2026-06-GSAFAC-0000100003,2026,2026-06-30,2026-11-22,Oak Ridge Water District,MO,Columbia,456123789,MNPQ1234RSTU,Local,Admin Pat Lee,admin@oakridgewater.org,573-555-0155,300 Oak Ave',
    ].join('\n');

    const entries = await parseFacGeneralCsv(csv);
    expect(entries).toHaveLength(2);
    expect(entries[0]).toEqual({
      reportId: '2026-06-GSAFAC-0000100001',
      auditYear: 2026,
      fyEndDate: '2026-06-30',
      facAcceptedDate: '2026-11-20',
      auditeeName: 'Village of Willow Creek',
      auditeeState: 'IL',
      auditeeCity: 'Willow Creek',
      auditeeCounty: null,
      unitKind: 'village',
      auditeeEin: '123456789',
      auditeeUei: 'ABCD1234EFGH',
      reportPdfUrl: 'https://app.fac.gov/dissemination/report/pdf/2026-06-GSAFAC-0000100001',
    });
    expect(entries[1]?.unitKind).toBe('special_district');

    const serialized = JSON.stringify(entries);
    expect(serialized).not.toContain('clerk@willowcreek.gov');
    expect(serialized).not.toContain('217-555-0100');
    expect(serialized).not.toContain('100 Main St');
    expect(serialized).not.toContain('Clerk Jane Doe');
  });

  it('parses FAC API JSON and runs end-to-end officer extraction with freshness and appointed-board guards', async () => {
    const apiPayload = [
      {
        report_id: '2026-06-GSAFAC-0000200001',
        audit_year: 2026,
        fy_end_date: '2026-06-30',
        fac_accepted_date: '2026-11-15',
        auditee_name: 'Town of Cedar Grove',
        auditee_state: 'NC',
        auditee_city: 'Cedar Grove',
        auditee_ein: '112233445',
        auditee_uei: 'UEI123456789',
        entity_type: 'Local',
        auditee_email: 'personal@cedargrove.gov',
      },
      {
        report_id: '2026-06-GSAFAC-0000200002',
        audit_year: 2026,
        fy_end_date: '2026-06-30',
        fac_accepted_date: '2026-11-16',
        auditee_name: 'Tri-County Housing Authority',
        auditee_state: 'NC',
        auditee_city: 'Raleigh',
        auditee_ein: '998877665',
        auditee_uei: 'UEI987654321',
        entity_type: 'Local',
      },
    ];

    expect(parseFacGeneralApiJson(apiPayload)).toHaveLength(2);

    const pdfPagesByReport: Readonly<Record<string, readonly string[]>> = {
      '2026-06-GSAFAC-0000200001': [
        'TOWN OF CEDAR GROVE\nFor the Fiscal Year Ended June 30, 2026',
        [
          'ELECTED OFFICIALS',
          'Mayor                         Martha Collins          2027',
          'Commissioner                  David Brooks            2029',
        ].join('\n'),
      ],
      '2026-06-GSAFAC-0000200002': [
        [
          'TRI-COUNTY HOUSING AUTHORITY',
          'BOARD OF COMMISSIONERS',
          'Members are appointed by the County Board.',
          'Chair                         Victor Hall             2028',
        ].join('\n'),
      ],
    };

    const { ctx } = scriptedRun((url) => {
      if (url.startsWith(FAC_GENERAL_API_URL)) {
        return { kind: 'body', contentType: 'application/json', body: JSON.stringify(apiPayload) };
      }
      if (url.startsWith(`${FAC_REPORT_PDF_BASE_URL}/`)) {
        const id = url.slice(`${FAC_REPORT_PDF_BASE_URL}/`.length);
        return { kind: 'body', contentType: 'application/pdf', body: `MOCKPDF:${id}` };
      }
      return undefined;
    }, new Date('2026-12-20T12:00:00Z'));

    const result = await readFacSingleAudits(ctx, {
      auditYear: 2026,
      state: 'NC',
      allowUnfollowedCells: true,
      resolveLastElectionDate: () => '2025-11-04',
      extractPdf: (bytes, opts) => {
        const id = Buffer.from(bytes).toString('utf8').replace('MOCKPDF:', '');
        return Promise.resolve(extractOfficersFromPdfPages(pdfPagesByReport[id] ?? [], opts));
      },
    });

    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.directory).toBe(FAC_SINGLE_AUDITS_KEY);
    expect(result.counts.documents).toBe(2);
    // Appointed Housing Authority rejected; only Town of Cedar Grove's 2 elected officials survive.
    expect(result.rows).toHaveLength(2);
    expect(result.rows.map((r) => r.holder?.full)).toEqual(['Martha Collins', 'David Brooks']);
  });

  it('honors follow-only state-and-kind cells by default and enforces boardSize when resolved', async () => {
    expect(isFacFollowCell('CA', 'school_district')).toBe(true);
    expect(isFacFollowCell('OR', 'school_district')).toBe(true);
    expect(isFacFollowCell('NC', 'town')).toBe(true);
    expect(isFacFollowCell('IN', 'city')).toBe(false);
    expect(isFacFollowCell('CO', 'school_district')).toBe(false);
    expect(isFacFollowCell('NC', 'special_district')).toBe(false);

    const fetchedIds: string[] = [];
    const { ctx } = scriptedRun((url) => {
      if (url.startsWith(`${FAC_REPORT_PDF_BASE_URL}/`)) {
        const id = url.slice(`${FAC_REPORT_PDF_BASE_URL}/`.length);
        fetchedIds.push(id);
        return { kind: 'body', contentType: 'application/pdf', body: `PDF:${id}` };
      }
      return undefined;
    }, new Date('2026-12-29T12:00:00Z'));

    const res = await readFacSingleAudits(ctx, {
      entries: [
        {
          reportId: '2026-06-GSAFAC-0000300001',
          auditYear: 2026,
          fyEndDate: '2026-06-30',
          facAcceptedDate: '2026-11-15',
          auditeeName: 'Valley Unified School District',
          auditeeState: 'CA',
          auditeeCity: 'Valley',
          auditeeCounty: null,
          unitKind: 'school_district',
          auditeeEin: '111111111',
          auditeeUei: 'UEI111111111',
          reportPdfUrl: `${FAC_REPORT_PDF_BASE_URL}/2026-06-GSAFAC-0000300001`,
        },
        {
          reportId: '2026-06-GSAFAC-0000300002',
          auditYear: 2026,
          fyEndDate: '2026-06-30',
          facAcceptedDate: '2026-11-15',
          auditeeName: 'City of Sampleton',
          auditeeState: 'IN',
          auditeeCity: 'Sampleton',
          auditeeCounty: null,
          unitKind: 'city',
          auditeeEin: '222222222',
          auditeeUei: 'UEI222222222',
          reportPdfUrl: `${FAC_REPORT_PDF_BASE_URL}/2026-06-GSAFAC-0000300002`,
        },
      ],
      resolveLastElectionDate: () => '2024-11-05',
      resolveBoardSize: () => 5,
      extractPdf: (_bytes, opts) => {
        expect(opts.boardSize).toBe(5);
        expect(opts.scanTailPages).toBe(true);
        return Promise.resolve(
          extractOfficersFromPdfPages(
            [
              'VALLEY UNIFIED SCHOOL DISTRICT\nCALIFORNIA\nFor the Fiscal Year Ended June 30, 2026',
              'ORGANIZATION\nName\tOffice\tTerm Expires\nAlice Example\tPresident\tDecember 2028',
            ],
            opts,
          ),
        );
      },
    });

    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(fetchedIds).toEqual(['2026-06-GSAFAC-0000300001']);
    expect(res.rows.map((r) => r.holder?.full)).toEqual(['Alice Example']);
  });
});
