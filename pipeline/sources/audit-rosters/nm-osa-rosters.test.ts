import { describe, expect, it } from 'vitest';
import type { Fetcher, FetchRequest, FetchResult } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { directoryRow, holderName } from '../state-local-rosters/types.ts';
import {
  MAX_NM_OSA_PDF_BYTES,
  NM_OSA_ROSTERS_KEY,
  SOURCE_IDS,
  buildNmOsaDetailUrl,
  buildNmOsaListUrl,
  buildNmOsaSignedLinkUrl,
  diffNmOsaPendingToReported,
  filterNmCountyCommissionTurnover,
  guardNmSwcdAppointedSlots,
  isNmOsaFinancialAuditType,
  parseNmOsaDetailResponse,
  parseNmOsaListResponse,
  parseNmOsaSignedFileUrl,
  readNmOsaRosters,
} from './nm-osa-rosters.ts';
import { extractOfficersFromPdfPages } from './officer-page-extract.ts';

function mockRunContext(
  responses: ReadonlyMap<string, { readonly status: number; readonly body: Uint8Array }>,
  today = '2026-12-29',
): { readonly ctx: RunContext; readonly requestedUrls: string[] } {
  const bucket = createMemoryBucket();
  const requestedUrls: string[] = [];
  let seq = 0;

  const fetcher: Fetcher = {
    async fetch(req: FetchRequest): Promise<FetchResult> {
      requestedUrls.push(req.url);
      const hit = responses.get(req.url);
      if (hit === undefined) {
        return { kind: 'error', status: 404, reason: 'http_status' };
      }
      if (hit.status >= 400) {
        return { kind: 'error', status: hit.status, reason: 'http_status' };
      }
      if (req.maxBytes !== undefined && hit.body.byteLength > req.maxBytes) {
        return { kind: 'error', status: null, reason: 'too_large' };
      }
      seq += 1;
      const cacheKey = `nm-osa-test/${String(seq)}`;
      const written = await bucket.putBytes(cacheKey, hit.body, 'application/json');
      return {
        kind: 'ok',
        cacheKey,
        status: hit.status,
        finalUrl: req.url,
        contentType: 'application/json',
        sha256: written.sha256,
        bytes: hit.body.byteLength,
        etag: null,
        lastModified: null,
      };
    },
    download: () => Promise.reject(new Error('unexpected download')),
    stream: () => Promise.reject(new Error('unexpected stream')),
  };

  return {
    ctx: {
      bucket,
      fetcher,
      today,
      now: new Date(`${today}T12:00:00.000Z`),
      runId: 'test-nm-osa',
      logger: { info() {}, warn() {}, error() {} },
    } as unknown as RunContext,
    requestedUrls,
  };
}

describe('New Mexico Office of the State Auditor financial audit rosters', () => {
  it('builds the 7-parameter list URL and filters strictly to Financial Audit reports', () => {
    expect(SOURCE_IDS).toEqual(['nm-osa-rosters']);
    const url = buildNmOsaListUrl(2026);
    expect(url).toBe(
      'https://4re1892e77.execute-api.us-west-2.amazonaws.com/prod/GetAuditReportList?searchTerm=&financialStatementOpinion=&opinionForMajorFederalPrograms=&fyInit=2026&fyEnd=2026&summary=1',
    );

    expect(isNmOsaFinancialAuditType('Financial Audit')).toBe(true);
    expect(isNmOsaFinancialAuditType('Financial Audit/Agreed-Upon Procedures')).toBe(true);
    expect(isNmOsaFinancialAuditType('Special Report')).toBe(false);
    expect(isNmOsaFinancialAuditType('Tier Certification')).toBe(false);
    expect(isNmOsaFinancialAuditType('Separate Cover Single Audit')).toBe(false);
    expect(isNmOsaFinancialAuditType('')).toBe(false);
  });

  it('diffs pending-to-reported transitions without trusting placeholder 2000-01-01 dates', () => {
    const yesterday = parseNmOsaListResponse([
      {
        type: 'n',
        FirmWorkFlowID: '11111111-1111-4111-8111-111111111111',
        CompleteName: 'Village of Pine Mesa',
        Number: '6001',
        FiscalYear: 2026,
        DateSubmitted: '2000-01-01',
        ReportType: '',
      },
      {
        type: 'n',
        FirmWorkFlowID: '22222222-2222-4222-8222-222222222222',
        CompleteName: 'City of Cedar Flats',
        Number: '6002',
        FiscalYear: 2026,
        DateSubmitted: '2000-01-01',
        ReportType: 'Financial Audit/Agreed-Upon Procedures',
      },
      {
        type: 'n',
        FirmWorkFlowID: '33333333-3333-4333-8333-333333333333',
        CompleteName: 'City of Arroyo Special',
        Number: '6003',
        FiscalYear: 2026,
        DateSubmitted: '2000-01-01',
        ReportType: '',
      },
    ]);
    const today = parseNmOsaListResponse([
      {
        type: 'n',
        FirmWorkFlowID: '11111111-1111-4111-8111-111111111111',
        CompleteName: 'Village of Pine Mesa',
        Number: '6001',
        FiscalYear: 2026,
        DateSubmitted: '2000-01-01',
        ReportType: 'Financial Audit/Agreed-Upon Procedures',
      },
      {
        type: 'n',
        FirmWorkFlowID: '22222222-2222-4222-8222-222222222222',
        CompleteName: 'City of Cedar Flats',
        Number: '6002',
        FiscalYear: 2026,
        DateSubmitted: '2000-01-01',
        ReportType: 'Financial Audit/Agreed-Upon Procedures',
      },
      {
        type: 'n',
        FirmWorkFlowID: '33333333-3333-4333-8333-333333333333',
        CompleteName: 'City of Arroyo Special',
        Number: '6003',
        FiscalYear: 2026,
        DateSubmitted: '2000-01-01',
        ReportType: 'Special Report',
      },
    ]);

    expect(yesterday).not.toBeNull();
    expect(today).not.toBeNull();
    const newlyReported = diffNmOsaPendingToReported(yesterday ?? [], today ?? []);
    expect(newlyReported.map((e) => e.entityName)).toEqual(['Village of Pine Mesa']);
  });

  it('keeps only FinalReportFileGUID and DateOfWebRelease from details and drops staff PII', () => {
    const detail = parseNmOsaDetailResponse({
      FirmWorkflowID: '11111111-1111-4111-8111-111111111111',
      FiscalYear: 2026,
      FinalReportFileGUID: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      DateOfWebRelease: '2026-12-23 11:26:43',
      Reviewer1Name: 'Staff Reviewer One',
      Reviewer2Name: 'Staff Reviewer Two',
      OKToPrintName: 'Staff Approver',
      OKToPrintEmail: 'approver@example.invalid',
    });

    expect(detail).toEqual({
      finalReportFileGuid: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      dateOfWebRelease: '2026-12-23',
      fiscalYear: 2026,
    });
    expect(JSON.stringify(detail)).not.toContain('Staff');
    expect(JSON.stringify(detail)).not.toContain('example.invalid');

    expect(
      parseNmOsaSignedFileUrl(
        '"https://realfiletest.s3.us-west-2.amazonaws.com/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee?X-Amz-Signature=abc"',
      ),
    ).toBe(
      'https://realfiletest.s3.us-west-2.amazonaws.com/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee?X-Amz-Signature=abc',
    );
    expect(parseNmOsaSignedFileUrl('"https://evil.example.invalid/report.pdf"')).toBeNull();
  });

  it('drops county commission rows from pre-2027 audits and guards 7-member soil conservation boards', () => {
    const countyRows = [
      directoryRow({
        directory: NM_OSA_ROSTERS_KEY,
        unit: { state: 'NM', name: 'Mesa', kind: 'county', county: null },
        officeTitle: 'County Commissioner',
        bodyName: 'Board of County Commissioners',
        seat: 'District 1',
        holder: holderName('Alex Rivera'),
        selection: 'elected',
        asOf: '2026-06-30',
        readOn: '2026-12-29',
        sourceUrl: 'https://osaconnect.osa.nm.gov/auditReportSearch.html',
        quote: 'County Commissioner — District 1 — Alex Rivera',
      }),
      directoryRow({
        directory: NM_OSA_ROSTERS_KEY,
        unit: { state: 'NM', name: 'Mesa', kind: 'county', county: null },
        officeTitle: 'County Assessor',
        holder: holderName('Jordan Brooks'),
        selection: 'elected',
        asOf: '2026-06-30',
        readOn: '2026-12-29',
        sourceUrl: 'https://osaconnect.osa.nm.gov/auditReportSearch.html',
        quote: 'County Assessor — Jordan Brooks',
      }),
    ];

    const filteredCounty = filterNmCountyCommissionTurnover(countyRows, '2026-06-30');
    expect(filteredCounty.droppedCountyCommission).toBe(1);
    expect(filteredCounty.rows.map((r) => r.officeTitle)).toEqual(['County Assessor']);

    const makeSwcdRow = (name: string, seat: string | null = null) =>
      directoryRow({
        directory: NM_OSA_ROSTERS_KEY,
        unit: {
          state: 'NM',
          name: 'Canyon Soil & Water Conservation District',
          kind: 'special_district',
          county: null,
        },
        officeTitle: 'Supervisor',
        bodyName: 'Board of Supervisors',
        seat,
        holder: holderName(name),
        selection: 'elected',
        asOf: '2026-06-30',
        readOn: '2026-12-29',
        sourceUrl: 'https://osaconnect.osa.nm.gov/auditReportSearch.html',
        quote: `Supervisor${seat ? ` ${seat}` : ''} — ${name}`,
      });

    // 5 supervisors (all elected) pass cleanly.
    const fiveBoard = guardNmSwcdAppointedSlots(
      [
        makeSwcdRow('Alex One'),
        makeSwcdRow('Blair Two'),
        makeSwcdRow('Casey Three'),
        makeSwcdRow('Devon Four'),
        makeSwcdRow('Elena Five'),
      ],
      'Canyon Soil & Water Conservation District',
    );
    expect(fiveBoard.rows).toHaveLength(5);
    expect(fiveBoard.heldAmbiguousCount).toBe(0);

    // 7 unmarked supervisors are NEVER stamped all elected.
    const sevenUnmarked = guardNmSwcdAppointedSlots(
      [
        makeSwcdRow('Alex One'),
        makeSwcdRow('Blair Two'),
        makeSwcdRow('Casey Three'),
        makeSwcdRow('Devon Four'),
        makeSwcdRow('Elena Five'),
        makeSwcdRow('Frank Six'),
        makeSwcdRow('Grace Seven'),
      ],
      'Canyon Soil & Water Conservation District',
    );
    expect(sevenUnmarked.rows).toHaveLength(0);
    expect(sevenUnmarked.heldAmbiguousCount).toBe(7);
    expect(sevenUnmarked.unverifiedRows.every((r) => r.selection === null)).toBe(true);

    // 7 supervisors with explicit Position 1-5 vs Position 6-7 keep only Positions 1-5.
    const sevenLabeled = guardNmSwcdAppointedSlots(
      [
        makeSwcdRow('Alex One', 'Position 1'),
        makeSwcdRow('Blair Two', 'Position 2'),
        makeSwcdRow('Casey Three', 'Position 3'),
        makeSwcdRow('Devon Four', 'Position 4'),
        makeSwcdRow('Elena Five', 'Position 5'),
        makeSwcdRow('Frank Six', 'Position 6'),
        makeSwcdRow('Grace Seven', 'Position 7'),
      ],
      'Canyon Soil & Water Conservation District',
    );
    expect(sevenLabeled.rows).toHaveLength(5);
    expect(sevenLabeled.droppedAppointedSlots).toBe(2);
  });

  it('runs the 3-request pipeline, skips Special Reports and PDFs > 25 MB cleanly', async () => {
    const wfGood = '11111111-1111-4111-8111-111111111111';
    const wfHuge = '22222222-2222-4222-8222-222222222222';
    const wfSpecial = '33333333-3333-4333-8333-333333333333';
    const guidGood = 'aaaaaaaa-1111-4111-8111-111111111111';
    const guidHuge = 'bbbbbbbb-2222-4222-8222-222222222222';
    const signedGood = `https://realfiletest.s3.us-west-2.amazonaws.com/${guidGood}`;
    const signedHuge = `https://realfiletest.s3.us-west-2.amazonaws.com/${guidHuge}`;

    const enc = (obj: unknown) => new TextEncoder().encode(JSON.stringify(obj));
    const responses = new Map<string, { readonly status: number; readonly body: Uint8Array }>([
      [
        buildNmOsaListUrl(2026),
        {
          status: 200,
          body: enc([
            {
              type: 'n',
              FirmWorkFlowID: wfGood,
              CompleteName: 'Village of Pine Mesa',
              Number: '6001',
              FiscalYear: 2026,
              DateSubmitted: '2000-01-01',
              ReportType: 'Financial Audit/Agreed-Upon Procedures',
            },
            {
              type: 'n',
              FirmWorkFlowID: wfHuge,
              CompleteName: 'City of Huge Report',
              Number: '6002',
              FiscalYear: 2026,
              DateSubmitted: '2000-01-01',
              ReportType: 'Financial Audit/Agreed-Upon Procedures',
            },
            {
              type: 'n',
              FirmWorkFlowID: wfSpecial,
              CompleteName: 'City of Arroyo Special',
              Number: '6003',
              FiscalYear: 2026,
              DateSubmitted: '2000-01-01',
              ReportType: 'Special Report',
            },
          ]),
        },
      ],
      [
        buildNmOsaDetailUrl('n', wfGood),
        {
          status: 200,
          body: enc({
            FinalReportFileGUID: guidGood,
            DateOfWebRelease: '2026-12-20 09:00:00',
            FiscalYear: 2026,
            OKToPrintName: 'Private Staff',
            OKToPrintEmail: 'private@example.invalid',
          }),
        },
      ],
      [
        buildNmOsaDetailUrl('n', wfHuge),
        {
          status: 200,
          body: enc({
            FinalReportFileGUID: guidHuge,
            DateOfWebRelease: '2026-12-20 09:00:00',
            FiscalYear: 2026,
          }),
        },
      ],
      [buildNmOsaSignedLinkUrl(guidGood), { status: 200, body: enc(signedGood) }],
      [buildNmOsaSignedLinkUrl(guidHuge), { status: 200, body: enc(signedHuge) }],
      [signedGood, { status: 200, body: new Uint8Array([0x25, 0x50, 0x44, 0x46]) }],
      // Oversized > 25 MB payload triggers maxBytes rejection cleanly without crashing.
      [signedHuge, { status: 200, body: new Uint8Array(MAX_NM_OSA_PDF_BYTES + 1) }],
    ]);

    const { ctx, requestedUrls } = mockRunContext(responses);
    const read = await readNmOsaRosters(ctx, {
      fiscalYear: 2026,
      extractPdf: (_bytes, opts) =>
        Promise.resolve(
          extractOfficersFromPdfPages(
            [
              'VILLAGE OF PINE MESA\nFor the Fiscal Year Ended June 30, 2026',
              'TABLE OF CONTENTS',
              [
                'OFFICIAL ROSTER',
                'June 30, 2026',
                'Mayor ....................... Alex Rivera',
                'Councilor ................... Jordan Brooks',
                'Councilor ................... Morgan Ellis',
                'Councilor ................... Taylor Reed',
                'Councilor ................... Casey Ortiz',
                'Administrative Officials',
                'Village Clerk ............... Sam Staff',
              ].join('\n'),
            ],
            opts,
          ),
        ),
    });

    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.documents).toBe(1);
    expect(read.failed).toEqual([buildNmOsaDetailUrl('n', wfHuge)]);
    expect(requestedUrls.some((u) => u.includes(wfSpecial))).toBe(false);
    expect(read.rows.map((r) => r.holder?.full)).toEqual([
      'Alex Rivera',
      'Jordan Brooks',
      'Morgan Ellis',
      'Taylor Reed',
      'Casey Ortiz',
    ]);
    expect(JSON.stringify(read.rows)).not.toContain('Sam Staff');
    expect(JSON.stringify(read.rows)).not.toContain('example.invalid');
  });

  it('extracts exact boards and zero staff across 18 synthetic New Mexico Official Roster fixtures', () => {
    const baseOpts = (
      name: string,
      kind: 'city' | 'village' | 'county' | 'school_district' | 'special_district',
    ) => ({
      directory: NM_OSA_ROSTERS_KEY,
      unit: { state: 'NM', name, kind, county: null },
      sourceUrl: 'https://osaconnect.osa.nm.gov/auditReportSearch.html',
      today: '2026-12-29',
      lastElectionDate: '2025-11-04',
      maxPages: 20,
    });

    const fixtures: readonly {
      readonly label: string;
      readonly kind: 'city' | 'village' | 'county' | 'school_district' | 'special_district';
      readonly pages: readonly string[];
      readonly expected: readonly string[];
    }[] = [
      {
        label: '1. Junior College — names under BOARD MEMBERS without titles',
        kind: 'special_district',
        pages: [
          'MESA JUNIOR COLLEGE\nFor the Fiscal Year Ended June 30, 2026',
          'OFFICIAL ROSTER\nBOARD MEMBERS\nAlex Rivera\nBlair Foster\nCasey Hayes\nDevon Morris\nElena Ortiz\nFrank Parker\nGrace Brooks\nADMINISTRATORS\nPat President\nSam Finance',
        ],
        expected: [
          'Alex Rivera',
          'Blair Foster',
          'Casey Hayes',
          'Devon Morris',
          'Elena Ortiz',
          'Frank Parker',
          'Grace Brooks',
        ],
      },
      {
        label: '2. City Directory — mayor and 6 councilors in two columns',
        kind: 'city',
        pages: [
          'CITY OF MESA VERDE\nFor the Fiscal Year Ended June 30, 2026',
          [
            'CITY DIRECTORY',
            'As of June 30, 2026',
            'Mayor            Alex Rivera            Councilor, District 4    Devon Morris',
            'Councilor, District 1   Blair Foster    Councilor, District 5    Elena Ortiz',
            'Councilor, District 2   Casey Hayes     Councilor, District 6    Frank Parker',
            'Councilor, District 3   Grace Brooks',
            'Administrative Officials',
            'City Manager     Sam Staff',
          ].join('\n'),
        ],
        expected: [
          'Alex Rivera',
          'Devon Morris',
          'Blair Foster',
          'Elena Ortiz',
          'Casey Hayes',
          'Frank Parker',
          'Grace Brooks',
        ],
      },
      {
        label: '3. Flood Control Authority — tab-separated table with district and term',
        kind: 'special_district',
        pages: [
          'ARROYO FLOOD CONTROL AUTHORITY\nFor the Fiscal Year Ended June 30, 2026',
          [
            'OFFICIAL ROSTER',
            'Name\tTitle\tDistrict\tTerm Expires',
            'Alex Rivera\tChair\tDistrict 1\t2028',
            'Blair Foster\tVice Chair\tDistrict 2\t2028',
            'Casey Hayes\tSecretary-Treasurer\tDistrict 3\t2029',
            'Devon Morris\tDirector\tDistrict 4\t2029',
            'Elena Ortiz\tDirector\tDistrict 5\t2028',
            'Administrative Officials',
            'Sam Staff\tExecutive Engineer',
          ].join('\n'),
        ],
        expected: ['Alex Rivera', 'Blair Foster', 'Casey Hayes', 'Devon Morris', 'Elena Ortiz'],
      },
      {
        label: '4. Soil & Water District (5 elected) — standard table',
        kind: 'special_district',
        pages: [
          'HIGH PLAINS SOIL & WATER CONSERVATION DISTRICT\nFor the Fiscal Year Ended June 30, 2026',
          [
            'OFFICIAL ROSTER',
            'Board of Supervisors',
            'Chair               Alex Rivera',
            'Vice Chair          Blair Foster',
            'Secretary           Casey Hayes',
            'Treasurer           Devon Morris',
            'Supervisor          Elena Ortiz',
          ].join('\n'),
        ],
        expected: ['Alex Rivera', 'Blair Foster', 'Casey Hayes', 'Devon Morris', 'Elena Ortiz'],
      },
      {
        label: '5. Irrigation District — standard Official Roster',
        kind: 'special_district',
        pages: [
          'VALLEY IRRIGATION DISTRICT\nFor the Fiscal Year Ended June 30, 2026',
          [
            'OFFICIAL ROSTER',
            'Board of Directors',
            'President           Alex Rivera',
            'Vice President      Blair Foster',
            'Secretary           Casey Hayes',
            'Director            Devon Morris',
            'Director            Elena Ortiz',
          ].join('\n'),
        ],
        expected: ['Alex Rivera', 'Blair Foster', 'Casey Hayes', 'Devon Morris', 'Elena Ortiz'],
      },
      {
        label: '6. Soil & Water District — Name Title header line must not be parsed as person',
        kind: 'special_district',
        pages: [
          'CANYON SOIL & WATER CONSERVATION DISTRICT\nFor the Fiscal Year Ended June 30, 2026',
          [
            'OFFICIAL ROSTER',
            'Board of Supervisors',
            'Name Title',
            'Alex Rivera         Chairman',
            'Blair Foster        Vice Chairman',
            'Casey Hayes         Secretary-Treasurer',
            'Devon Morris        Member',
            'Elena Ortiz         Member',
            'Frank Parker        Member',
            'Grace Brooks        Member',
          ].join('\n'),
        ],
        expected: [
          'Alex Rivera',
          'Blair Foster',
          'Casey Hayes',
          'Devon Morris',
          'Elena Ortiz',
          'Frank Parker',
          'Grace Brooks',
        ],
      },
      {
        label: '7. Small Village — header Name Title skipped cleanly',
        kind: 'village',
        pages: [
          'VILLAGE OF RED ROCK\nFor the Fiscal Year Ended June 30, 2026',
          [
            'OFFICIAL ROSTER',
            'Name                Title',
            'Alex Rivera         Mayor',
            'Blair Foster        Mayor Pro Tem',
            'Casey Hayes         Councilor',
            'Devon Morris        Councilor',
            'Elena Ortiz         Councilor',
            'Principal Employees',
            'Sam Staff           Village Clerk',
          ].join('\n'),
        ],
        expected: ['Alex Rivera', 'Blair Foster', 'Casey Hayes', 'Devon Morris', 'Elena Ortiz'],
      },
      {
        label: '8. Village — dotted leaders between name and title',
        kind: 'village',
        pages: [
          'VILLAGE OF PINE CREEK\nFor the Fiscal Year Ended June 30, 2026',
          [
            'OFFICIAL ROSTER',
            'Alex Rivera ............................ Mayor',
            'Blair Foster ........................... Mayor Pro Tem',
            'Casey Hayes ............................ Councilor',
            'Devon Morris ........................... Councilor',
            'Elena Ortiz ............................ Councilor',
            'Administrators',
            'Sam Staff .............................. Village Administrator',
          ].join('\n'),
        ],
        expected: ['Alex Rivera', 'Blair Foster', 'Casey Hayes', 'Devon Morris', 'Elena Ortiz'],
      },
      {
        label: '9. Soil & Water District — 7 supervisors under Official Roster',
        kind: 'special_district',
        pages: [
          'MESA SOIL & WATER CONSERVATION DISTRICT\nFor the Fiscal Year Ended June 30, 2026',
          [
            'OFFICIAL ROSTER',
            'June 30, 2026',
            'Chair               Alex Rivera',
            'Vice Chair          Blair Foster',
            'Secretary           Casey Hayes',
            'Supervisor          Devon Morris',
            'Supervisor          Elena Ortiz',
            'Supervisor          Frank Parker',
            'Supervisor          Grace Brooks',
          ].join('\n'),
        ],
        expected: [
          'Alex Rivera',
          'Blair Foster',
          'Casey Hayes',
          'Devon Morris',
          'Elena Ortiz',
          'Frank Parker',
          'Grace Brooks',
        ],
      },
      {
        label: '10. Municipal Schools — stops at School Officials',
        kind: 'school_district',
        pages: [
          'SILVER MUNICIPAL SCHOOLS\nFor the Fiscal Year Ended June 30, 2026',
          [
            'OFFICIAL ROSTER',
            'Board of Education',
            'Alex Rivera         President',
            'Blair Foster        Vice President',
            'Casey Hayes         Secretary',
            'Devon Morris        Member',
            'Elena Ortiz         Member',
            'School Officials',
            'Sam Staff           Superintendent',
            'Pat Ledger          Business Manager',
          ].join('\n'),
        ],
        expected: ['Alex Rivera', 'Blair Foster', 'Casey Hayes', 'Devon Morris', 'Elena Ortiz'],
      },
      {
        label: '11. Community College — two columns with district and term end year',
        kind: 'special_district',
        pages: [
          'CENTRAL MESA COMMUNITY COLLEGE\nFor the Fiscal Year Ended June 30, 2026',
          [
            'OFFICIAL ROSTER',
            'Governing Board',
            'District 1   Alex Rivera   2029        District 5   Elena Ortiz   2027',
            'District 2   Blair Foster  2027        District 6   Frank Parker  2029',
            'District 3   Casey Hayes   2029        District 7   Grace Brooks  2027',
            'District 4   Devon Morris  2027',
            'Administrative Officials',
            'President            Sam Staff',
          ].join('\n'),
        ],
        expected: [
          'Alex Rivera',
          'Elena Ortiz',
          'Blair Foster',
          'Frank Parker',
          'Casey Hayes',
          'Grace Brooks',
          'Devon Morris',
        ],
      },
      {
        label: '12. County — 5 commissioners with district and 4 county officers',
        kind: 'county',
        pages: [
          'MESA COUNTY\nFor the Fiscal Year Ended June 30, 2026',
          [
            'OFFICIAL ROSTER',
            'Board of County Commissioners',
            'Commissioner, District 1    Alex Rivera',
            'Commissioner, District 2    Blair Foster',
            'Commissioner, District 3    Casey Hayes',
            'Commissioner, District 4    Devon Morris',
            'Commissioner, District 5    Elena Ortiz',
            'Elected County Officials',
            'County Clerk                Frank Parker',
            'County Treasurer            Grace Brooks',
            'County Assessor             Hannah Abbott',
            'County Sheriff              Isaac Reed',
          ].join('\n'),
        ],
        expected: [
          'Alex Rivera',
          'Blair Foster',
          'Casey Hayes',
          'Devon Morris',
          'Elena Ortiz',
          'Frank Parker',
          'Grace Brooks',
          'Hannah Abbott',
          'Isaac Reed',
        ],
      },
      {
        label: '13. Village — spaced dotted leaders',
        kind: 'village',
        pages: [
          'VILLAGE OF ASPEN PEAK\nFor the Fiscal Year Ended June 30, 2026',
          [
            'OFFICIAL ROSTER',
            'Mayor . . . . . . . . Alex Rivera',
            'Mayor Pro Tem . . . . Blair Foster',
            'Councilor . . . . . . Casey Hayes',
            'Councilor . . . . . . Devon Morris',
            'Councilor . . . . . . Elena Ortiz',
            'Principal Employees',
            'Village Clerk . . . . Sam Staff',
          ].join('\n'),
        ],
        expected: ['Alex Rivera', 'Blair Foster', 'Casey Hayes', 'Devon Morris', 'Elena Ortiz'],
      },
      {
        label: '14. Community College — stops strictly at Administrative Officials (no staff leak)',
        kind: 'special_district',
        pages: [
          'FOOTHILLS COMMUNITY COLLEGE\nFor the Fiscal Year Ended June 30, 2026',
          [
            'OFFICIAL ROSTER',
            'Governing Board',
            'Chair               Alex Rivera',
            'Vice Chair          Blair Foster',
            'Secretary           Casey Hayes',
            'Member              Devon Morris',
            'Member              Elena Ortiz',
            'Administrative Officials',
            'President           Sam Staff',
            'Vice President      Pat Admin',
            'Chief Financial Officer   Kim Budget',
            'Treasurer           Lee Books',
          ].join('\n'),
        ],
        expected: ['Alex Rivera', 'Blair Foster', 'Casey Hayes', 'Devon Morris', 'Elena Ortiz'],
      },
      {
        label: '15. Municipal Schools — two columns, board left and staff right',
        kind: 'school_district',
        pages: [
          'TIMBER MUNICIPAL SCHOOLS\nFor the Fiscal Year Ended June 30, 2026',
          [
            'OFFICIAL ROSTER',
            'Board of Education                       School Officials',
            'Alex Rivera - President                  Sam Staff - Superintendent',
            'Blair Foster - Vice President            Pat Ledger - Business Manager',
            'Casey Hayes - Secretary                  Kim Office - Principal',
            'Devon Morris - Member',
            'Elena Ortiz - Member',
          ].join('\n'),
        ],
        expected: ['Alex Rivera', 'Blair Foster', 'Casey Hayes', 'Devon Morris', 'Elena Ortiz'],
      },
      {
        label: '16. Hospital District — alternate heading Board of Trustees and Principal Employee',
        kind: 'special_district',
        pages: [
          'HIGHLANDS HOSPITAL DISTRICT\nFor the Fiscal Year Ended June 30, 2026',
          [
            'BOARD OF TRUSTEES AND PRINCIPAL EMPLOYEE',
            'Board of Trustees',
            'Chair               Alex Rivera',
            'Vice Chair          Blair Foster',
            'Secretary           Casey Hayes',
            'Trustee             Devon Morris',
            'Trustee             Elena Ortiz',
            'Principal Employee',
            'Chief Executive Officer   Sam Staff',
          ].join('\n'),
        ],
        expected: ['Alex Rivera', 'Blair Foster', 'Casey Hayes', 'Devon Morris', 'Elena Ortiz'],
      },
      {
        label: '17. Flood Control District — Name, Title comma layout',
        kind: 'special_district',
        pages: [
          'RIO VERDE FLOOD CONTROL DISTRICT\nFor the Fiscal Year Ended June 30, 2026',
          [
            'OFFICIAL ROSTER',
            'Alex Rivera, Chairman',
            'Blair Foster, Vice Chairman',
            'Casey Hayes, Secretary-Treasurer',
            'Devon Morris, Member',
            'Elena Ortiz, Member',
            'Administrators',
            'Sam Staff, District Manager',
          ].join('\n'),
        ],
        expected: ['Alex Rivera', 'Blair Foster', 'Casey Hayes', 'Devon Morris', 'Elena Ortiz'],
      },
      {
        label: '18. Soil & Water District — OCR text on page 4',
        kind: 'special_district',
        pages: [
          'DESERT SOIL & WATER CONSERVATION DISTRICT\nFor the Fiscal Year Ended March 31, 2026',
          'TABLE OF CONTENTS\nOfficial Roster ............................ 4',
          'INDEPENDENT AUDITOR REPORT',
          [
            'OFFICIAL ROSTER',
            'Chair               Alex Rivera',
            'Vice Chair          Blair Foster',
            'Secretary           Casey Hayes',
            'Treasurer           Devon Morris',
            'Supervisor          Elena Ortiz',
            'Supervisor          Frank Parker',
            'Supervisor          Grace Brooks',
          ].join('\n'),
        ],
        expected: [
          'Alex Rivera',
          'Blair Foster',
          'Casey Hayes',
          'Devon Morris',
          'Elena Ortiz',
          'Frank Parker',
          'Grace Brooks',
        ],
      },
    ];

    let exactMatches = 0;
    for (const fx of fixtures) {
      const res = extractOfficersFromPdfPages(fx.pages, baseOpts(fx.label, fx.kind));
      const names = res.rows.map((r) => r.holder?.full);
      expect(names, fx.label).toEqual(fx.expected);
      expect(
        names.some((n) => n?.includes('Staff') || n?.includes('Admin')),
        fx.label,
      ).toBe(false);
      exactMatches += 1;
    }
    expect(exactMatches).toBe(18);
  });
});
