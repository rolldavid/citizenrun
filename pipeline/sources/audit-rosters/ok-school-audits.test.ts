import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  DEFAULT_OK_SCHOOL_AUDITS_MAX_REPORTS,
  OK_SCHOOL_AUDITS,
  OK_SCHOOL_AUDITS_KEY,
  SOURCE_IDS,
  mergeOkSchoolAuditRows,
  okSchoolAuditsIndexUrl,
  parseOkSchoolAuditIndexHtml,
  parseOkSchoolAuditOfficialsPages,
  readOkSchoolAudits,
  reconcileOkSchoolAuditWithFilings,
  selectNewestOkSchoolAudits,
  selectOkSchoolAuditsBatch,
} from './ok-school-audits.ts';

function makeFetcher(
  bucket: ReturnType<typeof createMemoryBucket>,
  routes: Readonly<Record<string, string>>,
): Fetcher {
  const base = fakeFetcher(bucket, {});
  return {
    ...base,
    async stream(req, consume) {
      const body = routes[req.url];
      if (body === undefined) {
        return {
          kind: 'streamed',
          finalUrl: req.url,
          status: 404,
          contentType: 'text/html',
          bytes: 0,
          aborted: false,
        };
      }
      const bytes = Buffer.from(body, 'utf8');
      const outcome = await consume(Readable.from([bytes]), {
        status: 200,
        contentType: 'application/pdf',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: bytes.byteLength,
      });
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status: 200,
        contentType: 'application/pdf',
        bytes: bytes.byteLength,
        aborted: outcome === 'abort',
      };
    },
  };
}

describe('ok-school-audits FY 2025 and FY 2026 Oklahoma school district audits', () => {
  it('parses type=106 index pages across 2025 and 2026 and selects the newest audit per district', () => {
    expect(SOURCE_IDS).toEqual(['ok-school-audits']);
    expect(OK_SCHOOL_AUDITS.key).toBe(OK_SCHOOL_AUDITS_KEY);
    expect(okSchoolAuditsIndexUrl(2025)).toBe(
      'https://www.sai.ok.gov/audit-reports/?type=106&rpp=500&years=2025',
    );
    expect(okSchoolAuditsIndexUrl(2026, 2)).toBe(
      'https://www.sai.ok.gov/audit-reports/?type=106&rpp=500&years=2026&pg=2',
    );

    const html2025 = `
      <table>
        <tr>
          <td>Sample Creek School District I-2</td>
          <td>Blaine County</td>
          <td>2025-12-17</td>
          <td><a href="/olps/uploads/sample_creek_2025_audit.pdf">PDF</a></td>
        </tr>
        <tr>
          <td>Pinecrest Public Schools I-9</td>
          <td>Caddo County</td>
          <td>2026-01-15</td>
          <td><a href="/olps/uploads/pinecrest_2025_audit.pdf">PDF</a></td>
        </tr>
      </table>
    `;
    const html2026 = `
      <table>
        <tr>
          <td>Pinecrest Public Schools I-9</td>
          <td>Caddo County</td>
          <td>2026-11-12</td>
          <td><a href="/olps/uploads/pinecrest_2026_audit.pdf">PDF</a></td>
        </tr>
      </table>
    `;

    const all = [
      ...parseOkSchoolAuditIndexHtml(html2025, 2025),
      ...parseOkSchoolAuditIndexHtml(html2026, 2026),
    ];
    const newest = selectNewestOkSchoolAudits(all);
    expect(newest).toHaveLength(2);
    expect(newest.find((e) => e.districtCode === 'I-9')?.fiscalYear).toBe(2026);
    expect(newest.find((e) => e.districtCode === 'I-2')?.fiscalYear).toBe(2025);
  });

  it('extracts School District Officials, excludes superintendents/staff, and handles auditors omitting the roster page', () => {
    const pages = [
      'Cover Page — Sample Creek School District I-2 Financial Statements June 30, 2025',
      [
        'SCHOOL DISTRICT OFFICIALS',
        'JUNE 30, 2025',
        'Board of Education',
        'President .............. Avery Vance',
        'Vice-President ......... Jordan Mercer',
        'Clerk .................. Elena Brooks',
        'Member ................. Devon Caldwell',
        'Member ................. Nadia Okafor',
        'Superintendent of Schools: Samira Patel (super@example.org, 555-0133)',
        'Encumbrance Clerk: Liam Hargrove',
        'School District Treasurer: Tessa Whitfield',
      ].join('\n'),
    ];

    const parsed = parseOkSchoolAuditOfficialsPages(pages, 2025);
    expect(parsed.status).toBe('ok');
    expect(parsed.asOf).toBe('2025-06-30');
    expect(parsed.members.map((m) => m.holder.full).sort()).toEqual([
      'Avery Vance',
      'Devon Caldwell',
      'Elena Brooks',
      'Jordan Mercer',
      'Nadia Okafor',
    ]);
    expect(parsed.members.some((m) => m.holder.full === 'Samira Patel')).toBe(false);
    expect(parsed.members.some((m) => m.holder.full === 'Liam Hargrove')).toBe(false);
    expect(parsed.members.some((m) => m.holder.full === 'Tessa Whitfield')).toBe(false);

    // Auditors who print no officials list (like Leach / Cave Springs) return no_officials_page cleanly.
    const noList = parseOkSchoolAuditOfficialsPages(
      ['Cover Page', 'Independent Auditor Report Only — No Officials Listed'],
      2025,
    );
    expect(noList.status).toBe('no_officials_page');
  });

  it('drops 2026 up-seat incumbents unless confirmed by 2026 filings and settles contested 2025 filings', () => {
    const entry = {
      districtName: 'Sample Creek School District I-2',
      districtKey: 'sample creek|i-2',
      districtCode: 'I-2',
      county: 'Blaine',
      fiscalYear: 2025,
      submittedOn: '2026-01-15',
      pdfUrl: 'https://www.sai.ok.gov/olps/uploads/sample_creek_2025_audit.pdf',
    };
    const parsed = parseOkSchoolAuditOfficialsPages(
      [
        [
          'SCHOOL DISTRICT OFFICIALS',
          'Board of Education',
          'President: Avery Vance',
          'Vice-President: Jordan Mercer',
          'Clerk: Elena Brooks',
          'Member: Devon Caldwell',
          'Member: Nadia Okafor',
        ].join('\n'),
      ],
      2025,
    );

    const reconciled = reconcileOkSchoolAuditWithFilings({
      entry,
      parsed,
      today: '2026-12-30',
      // Nadia Okafor's seat was up in 2026 and she did not refile -> drop her, keep the other 4!
      seatUpIn2026Incumbents: ['Nadia Okafor'],
      // Contested 2025 race for Office 3 between Devon Caldwell and Liam Hargrove -> Devon stands
      // on the June 2025 audit, settling Office 3 with termEnd 2030-04-30!
      contests: [
        {
          filingCounty: 'Blaine',
          entityName: 'Sample Creek School District I-2',
          officeType: 'SBI',
          officeLabel: 'BOARD MEMBER',
          seatLabel: 'Office 3',
          seatNumber: 3,
          officeCode: '03',
          termYears: 5,
          latestCompleted: {
            filingDate: '2024-12-03',
            primaryElectionDate: '2025-02-11',
            electionDate: '2025-04-01',
            electionYear: 2025,
            termEndDate: '2030-04-30',
            unexpired: false,
            officeCode: '03',
            filers: ['Devon Caldwell', 'Liam Hargrove'],
            contested: true,
          },
          pendingRegular: null,
          pendingUnexpired: null,
          hasReplacedMember: false,
        },
      ],
    });

    expect(reconciled.dropped2026UpSeatMembers).toEqual(['Nadia Okafor']);
    expect(reconciled.rows).toHaveLength(4);
    expect(reconciled.settledContestedSeats).toEqual([
      { seat: 'Office 3', winner: 'Devon Caldwell', electionYear: 2025 },
    ]);
    const devonRow = reconciled.rows.find((r) => r.holder?.full === 'Devon Caldwell');
    expect(devonRow?.seat).toBe('Office 3');
    expect(devonRow?.termEnd).toBe('2030-04-30');
  });

  it('reads FY 2025 and FY 2026 index pages and emits contact-free rows end-to-end', async () => {
    const bucket = createMemoryBucket();
    const pdfUrl = 'https://www.sai.ok.gov/olps/uploads/sample_2025_audit.pdf';
    const fetcher = makeFetcher(bucket, {
      [okSchoolAuditsIndexUrl(2026)]: '<table></table>',
      [okSchoolAuditsIndexUrl(2025)]:
        `<table><tr><td>Sample Public Schools I-12</td><td>Comanche County</td><td>2026-01-15</td><td><a href="${pdfUrl}">PDF</a></td></tr></table>`,
      [pdfUrl]: 'PDF_BYTES',
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-30T12:00:00Z') });
    const read = await readOkSchoolAudits(ctx, {
      extractPages: () =>
        Promise.resolve([
          'SCHOOL DISTRICT OFFICIALS\nBoard of Education\nPresident: Avery Vance\nVice-President: Jordan Mercer\nClerk: Elena Brooks\nMember: Devon Caldwell\nMember: Nadia Okafor',
        ]),
    });
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.rows).toHaveLength(5);
      expect(read.rows.every((r) => r.asOf === '2025-06-30')).toBe(true);
    }
  });

  it('rotates unread school audits by day, skips already-read PDFs without fetching, and merges stored rows', async () => {
    expect(DEFAULT_OK_SCHOOL_AUDITS_MAX_REPORTS).toBe(35);

    const makeEntry = (idx: number, fiscalYear = 2025) => ({
      districtName: `District ${String(idx).padStart(3, '0')} Public Schools I-${String(idx + 1)}`,
      districtKey: `district ${String(idx).padStart(3, '0')}|i-${String(idx + 1)}`,
      districtCode: `I-${String(idx + 1)}`,
      county: 'Blaine',
      fiscalYear,
      submittedOn: `${String(fiscalYear + 1)}-01-15`,
      pdfUrl: `https://www.sai.ok.gov/olps/uploads/d${String(idx).padStart(3, '0')}_${String(fiscalYear)}.pdf`,
    });

    // Rotating slice across 80 entries at default 35/night wraps cleanly around total.
    const entries80 = Array.from({ length: 80 }, (_, idx) => makeEntry(idx));
    const sliceDay0 = selectOkSchoolAuditsBatch(entries80, { today: '1970-01-01' });
    const sliceDay1 = selectOkSchoolAuditsBatch(entries80, { today: '1970-01-02' });
    const sliceDay2 = selectOkSchoolAuditsBatch(entries80, { today: '1970-01-03' });
    expect(sliceDay0.batch.map((e) => e.pdfUrl)).toEqual(
      entries80.slice(0, 35).map((e) => e.pdfUrl),
    );
    expect(sliceDay1.batch.map((e) => e.pdfUrl)).toEqual(
      entries80.slice(35, 70).map((e) => e.pdfUrl),
    );
    expect(sliceDay2.batch.map((e) => e.pdfUrl)).toEqual([
      ...entries80.slice(70, 80).map((e) => e.pdfUrl),
      ...entries80.slice(0, 25).map((e) => e.pdfUrl),
    ]);

    // End-to-end skip-already-read + merge: Night 1 reads 2 of 3 districts; Night 2 skips those 2
    // without re-fetching their PDFs, reads District 002, and carries forward Districts 000 & 001.
    const e0 = makeEntry(0, 2025);
    const e1 = makeEntry(1, 2025);
    const e2 = makeEntry(2, 2025);
    const e0Fy26 = makeEntry(0, 2026);
    const pagesByUrl: Record<string, string> = {
      [e0.pdfUrl]:
        'SCHOOL DISTRICT OFFICIALS\nBoard of Education\nPresident: Avery Vance\nClerk: Jordan Mercer',
      [e1.pdfUrl]:
        'SCHOOL DISTRICT OFFICIALS\nBoard of Education\nPresident: Elena Brooks\nClerk: Devon Caldwell',
      [e2.pdfUrl]:
        'SCHOOL DISTRICT OFFICIALS\nBoard of Education\nPresident: Nadia Okafor\nClerk: Casey Lin',
      [e0Fy26.pdfUrl]:
        'SCHOOL DISTRICT OFFICIALS\nBoard of Education\nPresident: Avery Vance\nClerk: Morgan Ellis',
    };

    const bucket = createMemoryBucket();
    const fetchedUrls: string[] = [];
    const baseFetcher = makeFetcher(bucket, {
      [e0.pdfUrl]: e0.pdfUrl,
      [e1.pdfUrl]: e1.pdfUrl,
      [e2.pdfUrl]: e2.pdfUrl,
      [e0Fy26.pdfUrl]: e0Fy26.pdfUrl,
    });
    const fetcher: Fetcher = {
      ...baseFetcher,
      stream(req, consume) {
        fetchedUrls.push(req.url);
        return baseFetcher.stream(req, consume);
      },
    };

    const readOnNight1: string[] = [];
    const ctxNight1 = fixtureContext({ bucket, fetcher, now: new Date('1970-01-01T12:00:00Z') });
    const night1 = await readOkSchoolAudits(ctxNight1, {
      entries: [e0, e1, e2],
      maxReports: 2,
      onReportRead: (url) => readOnNight1.push(url),
      extractPages: (bytes) =>
        Promise.resolve([pagesByUrl[Buffer.from(bytes).toString('utf8')] ?? '']),
    });
    expect(fetchedUrls).toEqual([e0.pdfUrl, e1.pdfUrl]);
    expect(readOnNight1).toEqual([e0.pdfUrl, e1.pdfUrl]);
    expect(night1.kind).toBe('ok');
    const night1Rows = night1.kind === 'ok' ? night1.rows : [];
    expect(night1Rows).toHaveLength(4);

    // Night 2: pass priorRows from Night 1 -> e0 and e1 MUST NOT be re-fetched!
    fetchedUrls.length = 0;
    const ctxNight2 = fixtureContext({ bucket, fetcher, now: new Date('1970-01-02T12:00:00Z') });
    const night2 = await readOkSchoolAudits(ctxNight2, {
      entries: [e0, e1, e2],
      maxReports: 2,
      priorRows: night1Rows,
      extractPages: (bytes) =>
        Promise.resolve([pagesByUrl[Buffer.from(bytes).toString('utf8')] ?? '']),
    });
    expect(fetchedUrls).toEqual([e2.pdfUrl]);
    expect(night2.kind).toBe('ok');
    const night2Rows = night2.kind === 'ok' ? night2.rows : [];
    expect(night2Rows.map((r) => r.holder?.full).sort()).toEqual([
      'Avery Vance',
      'Casey Lin',
      'Devon Caldwell',
      'Elena Brooks',
      'Jordan Mercer',
      'Nadia Okafor',
    ]);

    // Night 3: District 000 publishes a NEW FY 2026 PDF -> ONLY e0Fy26 is fetched, replacing
    // District 000's FY 2025 rows while keeping Districts 001 & 002 untouched.
    fetchedUrls.length = 0;
    const ctxNight3 = fixtureContext({ bucket, fetcher, now: new Date('1970-01-03T12:00:00Z') });
    const night3 = await readOkSchoolAudits(ctxNight3, {
      entries: [e0, e0Fy26, e1, e2],
      maxReports: 2,
      priorRows: night2Rows,
      extractPages: (bytes) =>
        Promise.resolve([pagesByUrl[Buffer.from(bytes).toString('utf8')] ?? '']),
    });
    expect(fetchedUrls).toEqual([e0Fy26.pdfUrl]);
    expect(night3.kind).toBe('ok');
    const night3Rows = night3.kind === 'ok' ? night3.rows : [];
    expect(night3Rows.map((r) => r.holder?.full).sort()).toEqual([
      'Avery Vance',
      'Casey Lin',
      'Devon Caldwell',
      'Elena Brooks',
      'Morgan Ellis',
      'Nadia Okafor',
    ]);

    expect(mergeOkSchoolAuditRows(night3Rows, [])).toHaveLength(6);
  });
});
