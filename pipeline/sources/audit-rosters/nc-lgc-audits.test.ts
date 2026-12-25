import { describe, expect, it } from 'vitest';
import { scriptedRun } from '../dataset.fixtures.ts';
import {
  NC_LGC_AUDITS_KEY,
  NC_LGC_GRID_URL,
  buildNcLgcGridBody,
  mapNcLgcUnitKind,
  ncLgcPdfUrl,
  parseDotNetDate,
  parseNcLgcGridResponse,
  readNcLgcAudits,
} from './nc-lgc-audits.ts';
import { extractOfficersFromPdfPages } from './officer-page-extract.ts';

describe('North Carolina LGC Stamped Audit adapter', () => {
  it('builds Kendo POST bodies, parses ASP.NET /Date(ms)/ values, and restricts PDF hosts', () => {
    const body = Buffer.from(
      buildNcLgcGridBody({ page: 2, pageSize: 50, fiscalYear: 2026 }),
    ).toString('utf8');
    const params = new URLSearchParams(body);
    expect(params.get('page')).toBe('2');
    expect(params.get('pageSize')).toBe('50');
    expect(params.get('filter')).toBe('FiscalYear~eq~2026');

    expect(parseDotNetDate('/Date(1782777600000)/')).toBe('2026-06-30');
    expect(parseDotNetDate('2026-11-15')).toBe('2026-11-15');
    expect(parseDotNetDate('')).toBeNull();

    expect(ncLgcPdfUrl('/Audit/StampedAuditFiles/Download/45678')).toBe(
      'https://logos.nctreasurer.gov/Audit/StampedAuditFiles/Download/45678',
    );
    expect(ncLgcPdfUrl('https://evil.example.test/fake.pdf')).toBeNull();

    expect(mapNcLgcUnitKind('Municipality', 'Town of Robbinsville')).toBe('town');
    expect(mapNcLgcUnitKind('Special District', 'Broad River Water Authority')).toBe(
      'special_district',
    );
  });

  it('parses Kendo grid JSON and strips preparer/CPA PII', () => {
    const parsed = parseNcLgcGridResponse({
      Total: 2,
      Data: [
        {
          DocumentId: 9001,
          UnitName: 'Town of Hot Springs',
          UnitType: 'Municipality',
          CountyName: 'Madison',
          FiscalYear: 2026,
          FiscalYearEnd: '/Date(1782777600000)/',
          StampedDate: '2026-11-20',
          DownloadUrl: '/Audit/StampedAuditFiles/Download/9001',
          PreparerEmail: 'cpa@firm.example.test',
          ContactPhone: '828-555-0199',
        },
        {
          DocumentId: 9002,
          UnitName: 'City of Saluda',
          UnitType: 'Municipality',
          CountyName: 'Polk',
          FiscalYear: 2026,
          FiscalYearEnd: '2026-06-30',
          StampedDate: '2026-11-22',
          DownloadUrl: 'https://untrusted.example.test/9002.pdf',
        },
      ],
    });

    expect(parsed?.total).toBe(2);
    // Untrusted off-host URL is rejected; valid NC Treasurer row kept without PII.
    expect(parsed?.entries).toHaveLength(1);
    expect(parsed?.entries[0]).toEqual({
      documentId: '9001',
      unitName: 'Town of Hot Springs',
      unitKind: 'town',
      county: 'Madison',
      fiscalYear: 2026,
      fyEndDate: '2026-06-30',
      stampedDate: '2026-11-20',
      pdfUrl: 'https://logos.nctreasurer.gov/Audit/StampedAuditFiles/Download/9001',
    });
    expect(JSON.stringify(parsed)).not.toContain('cpa@firm');
    expect(JSON.stringify(parsed)).not.toContain('828-555');
  });

  it('paginates StampedAuditFilesGrid_Read via POST and extracts fresh elected NC town boards', async () => {
    let gridCalls = 0;
    const { ctx, fetcher } = scriptedRun((url, req) => {
      if (url === NC_LGC_GRID_URL && req.method === 'POST') {
        gridCalls += 1;
        if (gridCalls === 1) {
          return {
            kind: 'body',
            contentType: 'application/json',
            body: JSON.stringify({
              Total: 2,
              Data: [
                {
                  DocumentId: 101,
                  UnitName: 'Town of Rosman',
                  UnitType: 'Municipality',
                  CountyName: 'Transylvania',
                  FiscalYear: 2026,
                  FiscalYearEnd: '2026-06-30',
                  StampedDate: '2026-11-18',
                  DownloadUrl: '/Audit/StampedAuditFiles/Download/101',
                },
              ],
            }),
          };
        }
        return {
          kind: 'body',
          contentType: 'application/json',
          body: JSON.stringify({
            Total: 2,
            Data: [
              {
                DocumentId: 102,
                UnitName: 'Town of Old Audit',
                UnitType: 'Municipality',
                CountyName: 'Ashe',
                FiscalYear: 2024,
                FiscalYearEnd: '2024-06-30',
                StampedDate: '2024-11-10',
                DownloadUrl: '/Audit/StampedAuditFiles/Download/102',
              },
            ],
          }),
        };
      }
      if (url.endsWith('/101')) {
        return { kind: 'body', contentType: 'application/pdf', body: 'PDF101' };
      }
      if (url.endsWith('/102')) {
        return { kind: 'body', contentType: 'application/pdf', body: 'PDF102' };
      }
      return undefined;
    }, new Date('2026-12-20T12:00:00Z'));

    const res = await readNcLgcAudits(ctx, {
      pageSize: 1,
      resolveLastElectionDate: () => '2025-11-04',
      extractPdf: (bytes, opts) => {
        const tag = Buffer.from(bytes).toString('utf8');
        if (tag === 'PDF101') {
          return Promise.resolve(
            extractOfficersFromPdfPages(
              [
                [
                  'TOWN OF ROSMAN — ELECTED OFFICIALS',
                  'Mayor                         Brian Shelton           2027',
                  'Alderman                      Evelyn Grant            2029',
                ].join('\n'),
              ],
              opts,
            ),
          );
        }
        return Promise.resolve(
          extractOfficersFromPdfPages(
            [
              [
                'TOWN OF OLD AUDIT — ELECTED OFFICIALS',
                'Mayor                         Stale Incumbent',
              ].join('\n'),
            ],
            opts,
          ),
        );
      },
    });

    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.directory).toBe(NC_LGC_AUDITS_KEY);
    expect(gridCalls).toBe(2);
    expect(fetcher.requests.filter((r) => r.req.method === 'POST')).toHaveLength(2);
    // Town of Old Audit (2024-11-10 < 2025-11-04 with no future termEnd) is dropped by freshness guard.
    expect(res.rows).toHaveLength(2);
    expect(res.rows.map((r) => r.holder?.full)).toEqual(['Brian Shelton', 'Evelyn Grant']);
  });
});
