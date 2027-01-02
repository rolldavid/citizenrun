import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  MT_AUDIT_MIN_PERIOD_END,
  MT_LGS_AURA_URL,
  MT_LGS_DOWNLOAD_PREFIX,
  MT_LGS_MAX_PORTAL_BYTES,
  MT_LGS_PORTAL_URL,
  MT_LGS_REPORTS,
  MT_LGS_REPORTS_KEY,
  SOURCE_IDS,
  detectMtLgsFileFormat,
  extractMtAuditBoardFromPages,
  extractMtLgsAuraConfig,
  parseMtLgsAttachmentsResponse,
  parseMtLgsReportListResponse,
  readMtLgsReports,
  reconcileMtOpiTrusteesWithJuneAudits,
} from './mt-lgs-reports.ts';
import { parseMtOpiExpiredTrustees, parseMtOpiTrusteeRows } from './mt-opi-trustees.ts';
import { directoryRow, holderName } from './types.ts';

const TEST_TODAY = '2026-12-28';

function makePortalStreamFetcher(
  bucket: ReturnType<typeof createMemoryBucket>,
  handler: (req: Parameters<Fetcher['stream']>[0]) => {
    readonly status?: number;
    readonly contentType?: string;
    readonly body: Uint8Array | string;
  },
): { readonly fetcher: Fetcher; readonly calls: Parameters<Fetcher['stream']>[0][] } {
  const calls: Parameters<Fetcher['stream']>[0][] = [];
  const base = fakeFetcher(bucket, {});
  const fetcher: Fetcher = {
    ...base,
    async stream(req, consume) {
      calls.push(req);
      const ans = handler(req);
      const bytes =
        typeof ans.body === 'string' ? Buffer.from(ans.body, 'utf8') : Buffer.from(ans.body);
      const status = ans.status ?? 200;
      const contentType = ans.contentType ?? 'application/json';
      const outcome = await consume(Readable.from([bytes]), {
        status,
        contentType,
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: bytes.byteLength,
      });
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status: ans.status ?? 200,
        contentType: ans.contentType ?? 'application/json',
        bytes: bytes.byteLength,
        aborted: outcome === 'abort',
      };
    },
  };
  return { fetcher, calls };
}

describe('mt-lgs-reports', () => {
  it('extracts Aura bootstrap config, detects PDF vs XLSX magic bytes, and filters out June 2025 or unreceived reports', () => {
    expect(SOURCE_IDS).toEqual(['mt-lgs-reports']);
    expect(MT_LGS_REPORTS.key).toBe(MT_LGS_REPORTS_KEY);

    const encodedCfg = encodeURIComponent(
      JSON.stringify({
        app: 'siteforce:communityApp',
        fwuid: 'testFwuidHash1234567890',
        loaded: { 'APPLICATION@markup://siteforce:communityApp': '1234_abc' },
      }),
    );
    const cfg = extractMtLgsAuraConfig(
      `<html><script src="/s/sfsites/l/${encodedCfg}/app.js"></script></html>`,
    );
    expect(cfg).toEqual({
      fwuid: 'testFwuidHash1234567890',
      loaded: { 'APPLICATION@markup://siteforce:communityApp': '1234_abc' },
    });

    expect(detectMtLgsFileFormat(Buffer.from('%PDF-1.7\n'))).toBe('pdf');
    expect(detectMtLgsFileFormat(new Uint8Array([0x50, 0x4b, 0x03, 0x04]))).toBe('xlsx');
    expect(detectMtLgsFileFormat(Buffer.from('<html>error</html>'))).toBe('unknown');

    const listJson = {
      actions: [
        {
          state: 'SUCCESS',
          returnValue: {
            result: [
              // Valid June 2026 school audit
              {
                record: {
                  Id: 'a09PU000001school26',
                  Account_Entity_Name__c: 'Bigfork Public Schools',
                  Entity_Type__c: 'SCHOOL DISTRICTS',
                  County__c: 'Flathead County',
                  Fiscal_Year__c: 'FY2026',
                  Audit_Period_End_Date__c: '2026-06-30T00:00:00.000Z',
                  Audit_Received_Date__c: '2026-12-10T00:00:00.000Z',
                  Status__c: 'Received',
                },
              },
              // June 2025 school audit (Gardiner/Lockwood trap) -> MUST BE REJECTED
              {
                record: {
                  Id: 'a09PU000002school25',
                  Account_Entity_Name__c: 'Gardiner Public Schools',
                  Entity_Type__c: 'SCHOOL DISTRICTS',
                  County__c: 'Park County',
                  Fiscal_Year__c: 'FY2025',
                  Audit_Period_End_Date__c: '2025-06-30T00:00:00.000Z',
                  Audit_Received_Date__c: '2026-11-15T00:00:00.000Z',
                  Status__c: 'Received',
                },
              },
              // Unreceived FY2026 slot (no received date) -> MUST BE REJECTED
              {
                record: {
                  Id: 'a09PU000003unrecv26',
                  Account_Entity_Name__c: 'Lockwood Elementary',
                  Entity_Type__c: 'SCHOOL DISTRICTS',
                  County__c: 'Yellowstone County',
                  Fiscal_Year__c: 'FY2026',
                  Audit_Period_End_Date__c: '2026-06-30T00:00:00.000Z',
                  Audit_Received_Date__c: null,
                  Status__c: 'Pending',
                },
              },
              // Valid June 2026 special district audit
              {
                record: {
                  Id: 'a09PU000004fire26AA',
                  Account_Entity_Name__c: 'Pine Creek Rural Fire District',
                  Entity_Type__c: 'RURAL FIRE DISTRICTS',
                  County__c: 'Gallatin County',
                  Fiscal_Year__c: 'FY2026',
                  Audit_Period_End_Date__c: '2026-06-30T00:00:00.000Z',
                  Audit_Received_Date__c: '2026-12-12T00:00:00.000Z',
                  Status__c: 'Received',
                },
              },
            ],
          },
        },
      ],
    };

    const parsed = parseMtLgsReportListResponse(listJson);
    expect(parsed.map((r) => [r.recordId, r.entityName, r.county, r.periodEnd])).toEqual([
      ['a09PU000001school26', 'Bigfork Public Schools', 'Flathead', '2026-06-30'],
      ['a09PU000004fire26AA', 'Pine Creek Rural Fire District', 'Gallatin', '2026-06-30'],
    ]);

    const attachMap = parseMtLgsAttachmentsResponse(
      {
        actions: [
          {
            state: 'SUCCESS',
            returnValue: { CombinedAttachments: { recordIds: ['069PU00001B4WqTYAV'] } },
          },
        ],
      },
      ['a09PU000001school26'],
    );
    expect(attachMap.get('a09PU000001school26')).toEqual(['069PU00001B4WqTYAV']);
  });

  it('extracts school trustees from June 2026 audit organization pages, excludes staff and PII, and rejects June 2025 reports', () => {
    const june2026Report = {
      recordId: 'a09PU000001school26',
      entityName: 'Pine Valley K-12 Schools',
      entityType: 'SCHOOL DISTRICTS',
      county: 'Flathead',
      fiscalYear: 'FY2026',
      periodEnd: '2026-06-30',
      receivedDate: '2026-12-10',
      status: 'Received',
    };

    const pages = [
      'TABLE OF CONTENTS\nIndependent Auditors Report ... 1\nOrganization ... 3',
      `ORGANIZATION
       June 30, 2026
       BOARD OF TRUSTEES
       Morgan Reed        Chair (406-555-0199)
       Taylor Brooks      Vice Chair
       Casey Palmer       Trustee
       Jamie Vargas       Trustee
       Riley Grant        Trustee (riley@example.invalid)

       DISTRICT ADMINISTRATION
       Pat Smith          Superintendent
       Dana Clerk         District Clerk / Business Manager`,
    ];

    const res = extractMtAuditBoardFromPages(pages, {
      report: june2026Report,
      sourceUrl: `${MT_LGS_DOWNLOAD_PREFIX}069PU00001B4WqTYAV`,
      today: TEST_TODAY,
    });
    expect(res.rejectedReason).toBeNull();
    expect(res.matchedPage).toBe(2);
    expect(res.piiTokensStripped).toBeGreaterThanOrEqual(2);
    expect(res.rows).toHaveLength(5);
    expect(res.rows.map((r) => [r.holder?.full, r.role])).toEqual([
      ['Morgan Reed', 'Chair'],
      ['Taylor Brooks', 'Vice Chair'],
      ['Casey Palmer', null],
      ['Jamie Vargas', null],
      ['Riley Grant', null],
    ]);
    expect(res.rows.every((r) => r.asOf === '2026-06-30')).toBe(true);
    // Staff never leaked in
    expect(res.rows.some((r) => /Pat Smith|Dana Clerk/.test(r.holder?.full ?? ''))).toBe(false);

    // June 2025 report is strictly rejected even with identical pages
    const stale = extractMtAuditBoardFromPages(pages, {
      report: { ...june2026Report, fiscalYear: 'FY2025', periodEnd: '2025-06-30' },
      sourceUrl: `${MT_LGS_DOWNLOAD_PREFIX}069PU00001OLD25AAA`,
      today: TEST_TODAY,
    });
    expect(stale.rejectedReason).toBe('stale_before_june_2026');
    expect(stale.rows).toHaveLength(0);
  });

  it('reconciles expired May 2026 OPI trustees re-elected in June 2026 audits, seats new replacements, and preserves May 2027 terms', () => {
    const opiSheet = [
      ['School System Name', 'Website', 'Trustee Name', 'Email', 'Phone', 'Term Start', 'Term End'],
      // Active trustee up in May 2027 -> MUST keep 2027-05-04 termEnd
      [
        'Pine Valley K-12 Schools',
        'https://pinevalley.example.invalid',
        'Morgan Reed',
        'm@example.invalid',
        '406-555-0101',
        '5/7/2024',
        '5/4/2027',
      ],
      // Active trustee up in May 2028
      [
        'Pine Valley K-12 Schools',
        'https://pinevalley.example.invalid',
        'Taylor Brooks',
        't@example.invalid',
        '406-555-0102',
        '5/6/2025',
        '5/2/2028',
      ],
      // Expired May 2026 trustee who stands on the June 2026 audit -> RE-ELECTED to 2029-05!
      [
        'Pine Valley K-12 Schools',
        'https://pinevalley.example.invalid',
        'Casey Palmer',
        'c@example.invalid',
        '406-555-0103',
        '5/2/2023',
        '5/5/2026',
      ],
      // Expired May 2026 trustee who is NOT on the June 2026 audit -> REPLACED!
      [
        'Pine Valley K-12 Schools',
        'https://pinevalley.example.invalid',
        'Jordan Outgoing',
        'f@example.invalid',
        '406-555-0104',
        '5/2/2023',
        '5/5/2026',
      ],
    ];

    const activeRead = parseMtOpiTrusteeRows(opiSheet, {
      sourceUrl: 'https://apps.opi.mt.gov/test',
      readOn: TEST_TODAY,
    });
    expect(activeRead.kind).toBe('ok');
    if (activeRead.kind !== 'ok') return;
    expect(activeRead.rows).toHaveLength(4);

    const expired = parseMtOpiExpiredTrustees(opiSheet, {
      readOn: TEST_TODAY,
      minExpiredDate: '2026-01-01',
    });
    expect(expired.map((e) => [e.holder.full, e.expiredTermEnd])).toEqual([
      ['Casey Palmer', '2026-05-05'],
      ['Jordan Outgoing', '2026-05-05'],
    ]);

    const makeAuditRow = (full: string, asOf: string) =>
      directoryRow({
        directory: MT_LGS_REPORTS_KEY,
        unit: { state: 'MT', name: 'Pine Valley', kind: 'school_district', county: 'Flathead' },
        officeTitle: 'School Trustee',
        bodyName: 'Board of Trustees',
        holder: holderName(full),
        selection: 'elected',
        asOf,
        readOn: TEST_TODAY,
        sourceUrl: `${MT_LGS_DOWNLOAD_PREFIX}069PU00001B4WqTYAV`,
        quote: `Pine Valley | School Trustee | ${full}`,
      });

    const reconciled = reconcileMtOpiTrusteesWithJuneAudits({
      activeOpiRows: activeRead.rows,
      expiredOpiTrustees: expired,
      auditRows: [
        makeAuditRow('Morgan Reed', '2026-06-30'),
        makeAuditRow('Taylor Brooks', '2026-06-30'),
        makeAuditRow('Casey Palmer', '2026-06-30'), // re-elected!
        makeAuditRow('Avery Foster', '2026-06-30'), // new replacement!
        makeAuditRow('Stale Person', '2025-06-30'), // June 2025 -> ignored!
      ],
      minAuditPeriodEnd: MT_AUDIT_MIN_PERIOD_END,
    });

    expect(reconciled.reelectedFromExpiredCount).toBe(1);
    expect(reconciled.newReplacementCount).toBe(1);
    expect(reconciled.skippedStaleAuditCount).toBe(1);
    expect(reconciled.rows.map((r) => [r.holder?.full, r.termEnd])).toEqual([
      ['Avery Foster', null],
      ['Casey Palmer', '2029-05'],
      ['Morgan Reed', '2027-05-04'],
      ['Taylor Brooks', '2028-05-02'],
    ]);
  });

  it('streams portal bootstrap, Aura list/attachments, and PDFs strictly in memory (`transientStream: true`)', async () => {
    const encodedCfg = encodeURIComponent(
      JSON.stringify({
        fwuid: 'liveStyleFwuid1234567890',
        loaded: { 'APPLICATION@markup://siteforce:communityApp': 'hash_1' },
      }),
    );

    const bucket = createMemoryBucket();
    const { fetcher, calls } = makePortalStreamFetcher(bucket, (req) => {
      if (req.url === MT_LGS_PORTAL_URL) {
        return {
          contentType: 'text/html',
          body: `<html><script src="/s/sfsites/l/${encodedCfg}/app.js"></script></html>`,
        };
      }
      if (req.url === `${MT_LGS_AURA_URL}?r=1`) {
        return {
          contentType: 'application/json',
          body: JSON.stringify({
            actions: [
              {
                state: 'SUCCESS',
                returnValue: {
                  result: [
                    {
                      record: {
                        Id: 'a09PU000001school26',
                        Account_Entity_Name__c: 'Cedar Falls Public Schools',
                        Entity_Type__c: 'SCHOOL DISTRICTS',
                        County__c: 'Flathead County',
                        Fiscal_Year__c: 'FY2026',
                        Audit_Period_End_Date__c: '2026-06-30T00:00:00.000Z',
                        Audit_Received_Date__c: '2026-12-10T00:00:00.000Z',
                        Status__c: 'Received',
                      },
                    },
                  ],
                },
              },
            ],
          }),
        };
      }
      if (req.url === `${MT_LGS_AURA_URL}?r=2`) {
        return {
          contentType: 'application/json',
          body: JSON.stringify({
            actions: [
              {
                state: 'SUCCESS',
                returnValue: { CombinedAttachments: { recordIds: ['069PU00001B4WqTYAV'] } },
              },
            ],
          }),
        };
      }
      return {
        contentType: 'application/pdf',
        body: Buffer.from('%PDF-1.4 synthetic'),
      };
    });

    const ctx = fixtureContext({ bucket, fetcher, now: new Date(`${TEST_TODAY}T12:00:00Z`) });
    const read = await readMtLgsReports(ctx, {
      extractPdfPages: () =>
        Promise.resolve([
          `ORGANIZATION
         Board of Trustees
         Morgan Reed    Chair
         Taylor Brooks  Trustee
         Casey Palmer   Trustee`,
        ]),
    });

    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows).toHaveLength(3);
    expect(read.rows.map((r) => r.holder?.full)).toEqual([
      'Morgan Reed',
      'Taylor Brooks',
      'Casey Palmer',
    ]);
    expect(calls.length).toBe(4);
    expect(calls.every((c) => c.transientStream === true)).toBe(true);
    expect(MT_LGS_MAX_PORTAL_BYTES).toBe(30_000_000);
    expect(calls[1]?.maxBytes).toBe(30_000_000);
  });
});
