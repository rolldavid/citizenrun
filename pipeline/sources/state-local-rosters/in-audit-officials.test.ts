import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { looksPersonal } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import {
  IN_AUDIT_OFFICIALS,
  IN_AUDIT_SEARCH_URL,
  extractSboaScheduleRows,
  normalizeSboaMunicipalName,
  parseInAuditScheduleOfOfficials,
  parseSboaDate,
  readInAuditOfficials,
  selectLatestMunicipalAuditFilings,
} from './in-audit-officials.ts';

const MEDORA_SCHEDULE_PAGES = [
  'TABLE OF CONTENTS\nSchedule of Officials .................................. 3\n',
  'INDEPENDENT AUDITOR REPORT\nTown of Medora, Jackson County\n',
  [
    'TOWN OF MEDORA',
    'SCHEDULE OF OFFICIALS',
    '',
    'Office\tOfficial\tTerm',
    'Clerk-Treasurer\tBetty Campbell\t01-01-24 to 01-31-24',
    '\tRonda Ault\t02-01-24 to 12-31-25',
    'President of the Town Council\tBradford Lane\t01-01-24 to 12-31-25',
    'Utility Superintendent\tSteve Nolan\t01-01-24 to 12-31-25',
  ].join('\n'),
].join('\f');

const NEW_CASTLE_SCHEDULE_PAGES = [
  'CITY OF NEW CASTLE',
  'SCHEDULE OF OFFICIALS',
  '',
  'Office\tOfficial\tTerm',
  'Mayor\tGreg York\t01-01-25 to 12-31-25',
  'Clerk-Treasurer\tBrenda Grider\t01-01-25 to 12-31-25',
  'Controller\tDana Vance\t01-01-25 to 12-31-25',
  'President Pro Tempore',
  'of the Common Council\tAaron Dicken\t01-01-25 to 12-31-25',
].join('\n');

const VACANT_OFFICE_SCHEDULE = [
  'TOWN OF EXAMPLE',
  'SCHEDULE OF OFFICIALS',
  '',
  'Office\tOfficial\tTerm',
  'Clerk-Treasurer\tFormer Clerk\t01-01-24 to 06-30-24',
  '\t(\t07-01-24 to 12-31-25',
  'President of the Town Council\t(Vacant)\t01-01-24 to 12-31-25',
].join('\n');

describe('Indiana SBOA 2026 Audit Reports — Schedule of Officials reader', () => {
  it('parses SBOA dates and normalizes municipal unit names', () => {
    expect(parseSboaDate('12-16-2026')).toBe('2026-12-16');
    expect(parseSboaDate('02-01-24')).toBe('2024-02-01');
    expect(parseSboaDate('0 2 - 0 1 - 2 4')).toBe('2024-02-01');
    expect(normalizeSboaMunicipalName('TOWN OF LINDEN AND UTILITIES')).toBe('Linden');
    expect(normalizeSboaMunicipalName('CITY OF NEW CASTLE')).toBe('New Castle');
  });

  it('never sets termEnd from the report year end and records termStart ONLY for mid-term replacements', () => {
    const medora = parseInAuditScheduleOfOfficials(MEDORA_SCHEDULE_PAGES, {
      county: 'jackson',
      unitName: 'TOWN OF MEDORA',
      unitKind: 'town',
      reportNumber: '48190A',
      reportDate: '2026-10-27',
      auditPeriodStart: '2024-01-01',
      auditPeriodEnd: '2025-12-31',
      sourceUrl: 'https://audit.sboa.in.gov/WebReports/48190A.pdf',
      readOn: '2026-12-27',
    });

    // Takes the LAST person for Clerk-Treasurer (Ronda Ault, replaced mid-term on 2024-02-01).
    // Never stores 2025-12-31 as termEnd; skips Utility Superintendent.
    expect(
      medora.rows.map((r) => [
        r.unit.name,
        r.unit.county,
        r.officeTitle,
        r.bodyName,
        r.role,
        r.holder?.full,
        r.termStart,
        r.termEnd,
      ]),
    ).toEqual([
      ['Medora', 'Jackson County', 'Clerk-Treasurer', null, null, 'Ronda Ault', '2024-02-01', null],
      [
        'Medora',
        'Jackson County',
        'Council President',
        'Town Council',
        'President',
        'Bradford Lane',
        null,
        null,
      ],
    ]);
    expect(medora.skippedNonElected).toBe(1);
    for (const row of medora.rows) {
      expect(row.termEnd).toBeNull();
      expect(looksPersonal(row.quote)).toBe(false);
    }

    // New Castle: printed start 01-01-25 equals the audit's opening day -> termStart MUST be null.
    // Appointed Controller is skipped; multi-line President Pro Tempore of the Common Council parses.
    const newCastle = parseInAuditScheduleOfOfficials(NEW_CASTLE_SCHEDULE_PAGES, {
      county: 'henry',
      unitName: 'CITY OF NEW CASTLE',
      unitKind: 'city',
      reportNumber: '31020A',
      reportDate: '2026-08-10',
      auditPeriodStart: '2025-01-01',
      auditPeriodEnd: '2025-12-31',
      sourceUrl: 'https://audit.sboa.in.gov/WebReports/31020A.pdf',
      readOn: '2026-12-27',
    });
    expect(
      newCastle.rows.map((r) => [
        r.officeTitle,
        r.bodyName,
        r.role,
        r.holder?.full,
        r.termStart,
        r.termEnd,
      ]),
    ).toEqual([
      ['Mayor', null, null, 'Greg York', null, null],
      ['Clerk-Treasurer', null, null, 'Brenda Grider', null, null],
      ['Council President', 'Common Council', 'President Pro Tempore', 'Aaron Dicken', null, null],
    ]);
    expect(newCastle.skippedNonElected).toBe(1);
  });

  it('rejects vacant/punctuation final rows such as "(" without reverting to departed predecessors, and holds 2026-ballot towns', () => {
    const vacant = parseInAuditScheduleOfOfficials(VACANT_OFFICE_SCHEDULE, {
      county: 'wayne',
      unitName: 'TOWN OF EXAMPLE',
      unitKind: 'town',
      reportNumber: '99999A',
      reportDate: '2026-09-01',
      auditPeriodStart: '2024-01-01',
      auditPeriodEnd: '2025-12-31',
      sourceUrl: 'https://audit.sboa.in.gov/WebReports/99999A.pdf',
      readOn: '2026-12-27',
    });
    expect(vacant.rows).toEqual([]);
    expect(vacant.skippedVacant).toBe(2);

    // Pre-2027 audit for Huntertown (a 2026-voting town) is held.
    const heldTown = parseInAuditScheduleOfOfficials(MEDORA_SCHEDULE_PAGES, {
      county: 'allen',
      unitName: 'TOWN OF HUNTERTOWN',
      unitKind: 'town',
      reportNumber: '88888A',
      reportDate: '2026-09-01',
      auditPeriodStart: '2024-01-01',
      auditPeriodEnd: '2025-12-31',
      sourceUrl: 'https://audit.sboa.in.gov/WebReports/88888A.pdf',
      readOn: '2026-12-27',
    });
    expect(heldTown.rows).toEqual([]);

    // Confirm TOC dotted-leader pages are skipped cleanly.
    expect(extractSboaScheduleRows(MEDORA_SCHEDULE_PAGES)).toHaveLength(4);
  });

  it('selects only the newest 2026 city/town SBOA filings and reads them end-to-end via readInAuditOfficials', async () => {
    const filings = [
      {
        reportNumber: '48190S',
        reportDate: '10-27-2026',
        startDate: '01-01-2024',
        endDate: '12-31-2025',
        county: 'jackson',
        unitName: 'TOWN OF MEDORA',
        unitType: 'town',
        pdfLink: 'https://audit.sboa.in.gov/WebReports/48190S.pdf',
      },
      {
        reportNumber: '48190A',
        reportDate: '10-27-2026',
        startDate: '01-01-2024',
        endDate: '12-31-2025',
        county: 'jackson',
        unitName: 'TOWN OF MEDORA AND UTILITIES',
        unitType: 'town',
        pdfLink: 'https://audit.sboa.in.gov/WebReports/48190A.pdf',
      },
      {
        reportNumber: '11111A',
        reportDate: '12-20-2025',
        startDate: '01-01-2024',
        endDate: '12-31-2024',
        county: 'boone',
        unitName: 'TOWN OF JAMESTOWN',
        unitType: 'town',
        pdfLink: 'https://audit.sboa.in.gov/WebReports/11111A.pdf',
      },
      {
        reportNumber: '46080A',
        reportDate: '12-23-2026',
        startDate: '01-01-2023',
        endDate: '12-31-2025',
        county: 'wells',
        unitName: 'HARRISON TOWNSHIP',
        unitType: 'township',
        pdfLink: 'https://audit.sboa.in.gov/WebReports/46080A.pdf',
      },
    ];

    const selected = selectLatestMunicipalAuditFilings(filings, '2026-01-01', 100);
    expect(selected.map((f) => f.reportNumber)).toEqual(['48190A']);

    const searchPayload = Buffer.from(
      JSON.stringify({
        pagination: { pageNumber: 1, pageSize: 100, totalPages: 1, totalResults: filings.length },
        results: filings,
      }),
      'utf8',
    );
    const pdfBytes = Buffer.from('%PDF-1.4 fixture', 'utf8');

    const ctx = {
      today: '2026-12-27',
      bucket: {
        getBytes: () => Promise.resolve(pdfBytes),
      },
      fetcher: {
        stream: async (
          req: { url: string },
          consume: (body: Readable, meta: Record<string, unknown>) => Promise<'done' | 'abort'>,
        ) => {
          expect(req.url).toBe(IN_AUDIT_SEARCH_URL);
          await consume(Readable.from([searchPayload]), { status: 200 });
          return {
            kind: 'streamed' as const,
            finalUrl: IN_AUDIT_SEARCH_URL,
            status: 200,
            bytes: searchPayload.byteLength,
            aborted: false,
          };
        },
        fetch: (req: { url: string }) =>
          Promise.resolve({
            kind: 'ok' as const,
            finalUrl: req.url,
            cacheKey: 'mock:sboa:48190A',
            contentType: 'application/pdf',
          }),
      },
    } as unknown as RunContext;

    const read = await readInAuditOfficials(ctx, {
      extractText: () => Promise.resolve(MEDORA_SCHEDULE_PAGES),
    });
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.directory).toBe(IN_AUDIT_OFFICIALS.key);
      expect(read.rows).toHaveLength(2);
      expect(read.rows[0]?.holder?.full).toBe('Ronda Ault');
      expect(read.rows[0]?.termStart).toBe('2024-02-01');
      expect(read.rows[0]?.termEnd).toBeNull();
    }
  });
});
