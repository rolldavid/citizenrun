import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  DEFAULT_TX_TCEQ_WATER_MAX_DISTRICTS,
  TX_TCEQ_WATER_REPORTS,
  mergeTxTceqWaterRows,
  parseTxTceqWaterReportHtml,
  readTxTceqWaterReport,
  readTxTceqWaterReports,
  selectTxTceqWaterBatch,
  tceqDistrictNumberOfRow,
  tceqDistrictReportUrl,
} from './tx-tceq-water-reports.ts';
import type { DirectoryRow } from './types.ts';
import { rowCarriesContact } from './types.ts';

const READ_ON = '2026-12-24';

const SAMPLE_REPORT_HTML = `
<html>
<body>
  <table>
    <tr><td>District Name:</td><td>WILLOW CREEK MUNICIPAL UTILITY DISTRICT</td></tr>
    <tr><td>Primary County:</td><td>MONTGOMERY</td></tr>
    <tr><td>Activity Status:</td><td>Active</td></tr>
    <tr><td>Type:</td><td>MUNICIPAL UTILITY DISTRICT</td></tr>
    <tr><td>Number of Directors:</td><td>5</td></tr>
    <tr><td>Way Chosen:</td><td>Elected</td></tr>
  </table>
  <h3>Officials and Consultants:</h3>
  <table>
    <tr>
      <td>PRES</td>
      <td>JORDAN ALVAREZ, President</td>
      <td>1234 Oak Hollow Dr, Conroe, TX 77301</td>
      <td>Phone: 936-555-0142</td>
      <td>Email: president@example.org</td>
      <td>Term Expires:</td><td>05/02/2028</td>
      <td>Way Chosen:</td><td>Elected</td>
    </tr>
    <tr>
      <td>VP</td>
      <td>MORGAN REID, Vice President</td>
      <td>PO Box 88, Conroe, TX 77305</td>
      <td>Term Expires:</td><td>05/04/2027</td>
      <td>Way Chosen:</td><td>Appointed</td>
    </tr>
    <tr>
      <td>SEC</td>
      <td>STALE DIRECTOR, Secretary</td>
      <td>Term Expires:</td><td>05/01/2012</td>
      <td>Way Chosen:</td><td>Elected</td>
    </tr>
    <tr>
      <td>DIR</td>
      <td>UNDATED PERSON, Director</td>
      <td>Way Chosen:</td><td>Elected</td>
    </tr>
    <tr>
      <td>ATTY</td>
      <td>CASEY COUNSEL, Attorney</td>
      <td>Term Expires:</td><td>05/02/2028</td>
      <td>Way Chosen:</td><td>Appointed</td>
    </tr>
  </table>
</body>
</html>
`;

describe('Texas TCEQ IWUD per-district water reports reader', () => {
  it('builds canonical IWUD district report URLs and rejects invalid numbers', () => {
    expect(tceqDistrictReportUrl('12345')).toBe(
      'https://www14.tceq.texas.gov/iwud/reports/index.cfm?fuseaction=RunDistrictInformationReport&districtnumber=12345&districtid=&DistrictTypeCode=&CountyCode=',
    );
    expect(() => tceqDistrictReportUrl('abc')).toThrow();
  });

  it('extracts running elected/appointed directors and board size while dropping expired, undated, consultants, and PII', () => {
    const parsed = parseTxTceqWaterReportHtml(SAMPLE_REPORT_HTML, {
      districtNumber: '54321',
      sourceUrl: tceqDistrictReportUrl('54321'),
      readOn: READ_ON,
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.numberOfDirectors).toBe(5);
    expect(parsed?.skippedExpired).toBe(1);
    expect(parsed?.skippedUndated).toBe(1);
    expect(parsed?.skippedConsultant).toBe(1);
    expect(parsed?.droppedContact).toBe(0);

    expect(parsed?.rows).toHaveLength(2);
    expect(parsed?.rows[0]).toMatchObject({
      directory: TX_TCEQ_WATER_REPORTS.key,
      unit: {
        state: 'TX',
        name: 'WILLOW CREEK MUNICIPAL UTILITY DISTRICT',
        kind: 'special_district',
        county: 'Montgomery County',
      },
      holder: { full: 'Jordan Alvarez' },
      role: 'President',
      termEnd: '2028-05-02',
      selection: 'elected',
      bodySize: 5,
    });
    expect(parsed?.rows[1]).toMatchObject({
      holder: { full: 'Morgan Reid' },
      role: 'Vice President',
      termEnd: '2027-05-04',
      selection: 'appointed',
      bodySize: 5,
    });

    expect(parsed?.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(JSON.stringify(parsed)).not.toMatch(
      /936-555-0142|president@example\.org|Oak Hollow|PO Box/i,
    );
  });

  it('emits a board-size structural row when Number of Directors > 0 even if all listed terms expired', () => {
    const expiredOnlyHtml = `
      <table>
        <tr><td>District Name:</td><td>CEDAR BEND MUD 2</td></tr>
        <tr><td>Primary County:</td><td>HARRIS</td></tr>
        <tr><td>Activity Status:</td><td>Active</td></tr>
        <tr><td>Type:</td><td>MUNICIPAL UTILITY DISTRICT</td></tr>
        <tr><td>Number of Directors:</td><td>5</td></tr>
      </table>
      <h3>Officials and Consultants:</h3>
      <table>
        <tr><td>PRES</td><td>OLD NAME, President</td><td>Term Expires:</td><td>05/01/2018</td><td>Way Chosen:</td><td>Elected</td></tr>
      </table>
    `;
    const parsed = parseTxTceqWaterReportHtml(expiredOnlyHtml, {
      districtNumber: '99111',
      sourceUrl: tceqDistrictReportUrl('99111'),
      readOn: READ_ON,
    });
    expect(parsed?.rows).toHaveLength(1);
    expect(parsed?.rows[0]?.holder).toBeNull();
    expect(parsed?.rows[0]?.bodySize).toBe(5);
  });

  it('excludes inactive districts and statutorily appointed groundwater conservation districts', () => {
    const appointedGwcdHtml = `
      <table>
        <tr><td>District Name:</td><td>BLUEBONNET GROUNDWATER CONSERVATION DISTRICT</td></tr>
        <tr><td>Activity Status:</td><td>Active</td></tr>
        <tr><td>Type:</td><td>GROUNDWATER CONSERVATION DISTRICT</td></tr>
        <tr><td>Number of Directors:</td><td>16</td></tr>
      </table>
      <h3>Officials and Consultants:</h3>
      <table>
        <tr><td>PRES</td><td>SAMPLE PERSON, President</td><td>Term Expires:</td><td>05/01/2028</td><td>Way Chosen:</td><td>Appointed</td></tr>
      </table>
    `;
    const gwcd = parseTxTceqWaterReportHtml(appointedGwcdHtml, {
      districtNumber: '88888',
      sourceUrl: tceqDistrictReportUrl('88888'),
      readOn: READ_ON,
    });
    expect(gwcd?.skippedAppointedGwcd).toBe(true);
    expect(gwcd?.rows).toHaveLength(0);

    const inactive = parseTxTceqWaterReportHtml(
      SAMPLE_REPORT_HTML.replace('>Active<', '>Inactive<'),
      {
        districtNumber: '54321',
        sourceUrl: tceqDistrictReportUrl('54321'),
        readOn: READ_ON,
      },
    );
    expect(inactive?.rows).toHaveLength(0);
  });

  it('streams a single district report through the fetcher in memory', async () => {
    const fetcher: Fetcher = {
      ...fakeFetcher(createMemoryBucket(), {}),
      async stream(req, consume) {
        expect(req.transientStream).toBe(true);
        const bytes = Buffer.from(SAMPLE_REPORT_HTML, 'utf8');
        await consume(Readable.from([bytes]), {
          status: 200,
          contentType: 'text/html',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: bytes.length,
        });
        return {
          kind: 'streamed',
          bytes: bytes.length,
          finalUrl: req.url,
          status: 200,
          aborted: false,
        };
      },
    };
    const read = await readTxTceqWaterReport(
      { fetcher, today: READ_ON },
      { districtNumber: '54321' },
    );
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.counts.holders).toBe(2);
    }
  });

  function districtReportHtml(districtName: string, presidentName: string): string {
    return `
      <table>
        <tr><td>District Name:</td><td>${districtName}</td></tr>
        <tr><td>Primary County:</td><td>HARRIS</td></tr>
        <tr><td>Activity Status:</td><td>Active</td></tr>
        <tr><td>Type:</td><td>MUNICIPAL UTILITY DISTRICT</td></tr>
        <tr><td>Number of Directors:</td><td>5</td></tr>
      </table>
      <h3>Officials and Consultants:</h3>
      <table>
        <tr>
          <td>PRES</td>
          <td>${presidentName}, President</td>
          <td>Term Expires:</td><td>05/02/2028</td>
          <td>Way Chosen:</td><td>Elected</td>
        </tr>
      </table>
    `;
  }

  function makeBatchFetcher(
    handler: (
      districtNumber: string,
      url: string,
    ) =>
      | { kind: 'html'; html: string }
      | { kind: 'status'; status: number }
      | { kind: 'refused' }
      | { kind: 'deferred' },
  ): { readonly fetcher: Fetcher; readonly requested: string[] } {
    const requested: string[] = [];
    const fetcher: Fetcher = {
      ...fakeFetcher(createMemoryBucket(), {}),
      async stream(req, consume) {
        const districtNumber = new URL(req.url).searchParams.get('districtnumber') ?? '';
        requested.push(districtNumber);
        const reply = handler(districtNumber, req.url);
        if (reply.kind === 'refused') {
          return { kind: 'challenge', status: 403, finalUrl: req.url, bytes: 0 };
        }
        if (reply.kind === 'deferred') {
          return { kind: 'disallowed', reason: 'daily_cap' };
        }
        if (reply.kind === 'status') {
          return {
            kind: 'streamed',
            bytes: 0,
            finalUrl: req.url,
            status: reply.status,
            aborted: false,
          };
        }
        const bytes = Buffer.from(reply.html, 'utf8');
        await consume(Readable.from([bytes]), {
          status: 200,
          contentType: 'text/html',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: bytes.length,
        });
        return {
          kind: 'streamed',
          bytes: bytes.length,
          finalUrl: req.url,
          status: 200,
          aborted: false,
        };
      },
    };
    return { fetcher, requested };
  }

  it('caps readTxTceqWaterReports to 400 districts by default and honors a custom smaller limit', async () => {
    expect(DEFAULT_TX_TCEQ_WATER_MAX_DISTRICTS).toBe(400);
    const targets = Array.from({ length: 450 }, (_, idx) => ({
      districtNumber: String(10_000 + idx),
      districtName: `HARRIS COUNTY MUD ${String(idx + 1)}`,
      county: 'HARRIS',
    }));

    const defaultRun = makeBatchFetcher((districtNumber) => ({
      kind: 'html',
      html: districtReportHtml(`HARRIS COUNTY MUD ${districtNumber}`, 'JORDAN ALVAREZ'),
    }));
    const defaultRead = await readTxTceqWaterReports(
      { fetcher: defaultRun.fetcher, today: '2026-12-26' },
      targets,
    );
    expect(defaultRun.requested).toHaveLength(400);
    expect(defaultRead.kind).toBe('ok');
    if (defaultRead.kind === 'ok') {
      expect(defaultRead.counts.documents).toBe(400);
      expect(defaultRead.rows).toHaveLength(400);
    }

    const customRun = makeBatchFetcher((districtNumber) => ({
      kind: 'html',
      html: districtReportHtml(`HARRIS COUNTY MUD ${districtNumber}`, 'MORGAN REID'),
    }));
    const customRead = await readTxTceqWaterReports(
      { fetcher: customRun.fetcher, today: '2026-12-26' },
      targets,
      { maxDistricts: 3 },
    );
    expect(customRun.requested).toEqual(['10000', '10001', '10002']);
    expect(customRead.kind).toBe('ok');
    if (customRead.kind === 'ok') {
      expect(customRead.counts.documents).toBe(3);
      expect(customRead.rows).toHaveLength(3);
    }
  });

  it('prioritizes never-checked districts first, then oldest checked_at/read_on, and rotates without restarting at zero', () => {
    const targets = [
      { districtNumber: '10001', districtName: 'MUD ONE' },
      { districtNumber: '10002', districtName: 'MUD TWO' },
      { districtNumber: '10003', districtName: 'MUD THREE' },
      { districtNumber: '10004', districtName: 'MUD FOUR' },
      { districtNumber: '10005', districtName: 'MUD FIVE' },
    ];
    const priorRows = [
      {
        sourceUrl: tceqDistrictReportUrl('10001'),
        readOn: '2026-12-24',
      },
      {
        sourceUrl: tceqDistrictReportUrl('10002'),
        readOn: '2026-12-20',
      },
      {
        sourceUrl: tceqDistrictReportUrl('10004'),
        readOn: '2026-12-22',
      },
    ];
    // 10005 was checked cleanly with zero rows on 2026-12-23 via checkedByDistrict.
    const batch1 = selectTxTceqWaterBatch(targets, {
      maxDistricts: 3,
      priorRows,
      checkedByDistrict: { '10005': '2026-12-23' },
    });
    // Never-checked 10003 first, then oldest 10002 (Dec 20), then 10004 (Dec 22).
    expect(batch1.map((t) => t.districtNumber)).toEqual(['10003', '10002', '10004']);

    // Next night: after 10003, 10002, 10004 were checked on Dec 26, rotation advances to 10005 (Dec 23) and 10001 (Dec 24).
    const batch2 = selectTxTceqWaterBatch(targets, {
      maxDistricts: 2,
      priorRows,
      checkedByDistrict: {
        '10003': '2026-12-26',
        '10002': '2026-12-26',
        '10004': '2026-12-26',
        '10005': '2026-12-23',
      },
    });
    expect(batch2.map((t) => t.districtNumber)).toEqual(['10005', '10001']);
  });

  it('preserves prior stored rows for unfetched, failed, refused, and deferred districts while updating succeeded districts', async () => {
    const prior10001 = parseTxTceqWaterReportHtml(districtReportHtml('MUD 10001', 'OLD ONE'), {
      districtNumber: '10001',
      sourceUrl: tceqDistrictReportUrl('10001'),
      readOn: '2026-12-20',
    });
    const prior10002 = parseTxTceqWaterReportHtml(districtReportHtml('MUD 10002', 'OLD TWO'), {
      districtNumber: '10002',
      sourceUrl: tceqDistrictReportUrl('10002'),
      readOn: '2026-12-21',
    });
    const prior10003 = parseTxTceqWaterReportHtml(districtReportHtml('MUD 10003', 'OLD THREE'), {
      districtNumber: '10003',
      sourceUrl: tceqDistrictReportUrl('10003'),
      readOn: '2026-12-22',
    });
    const prior10004 = parseTxTceqWaterReportHtml(districtReportHtml('MUD 10004', 'OLD FOUR'), {
      districtNumber: '10004',
      sourceUrl: tceqDistrictReportUrl('10004'),
      readOn: '2026-12-23',
    });
    const prior10005 = parseTxTceqWaterReportHtml(
      districtReportHtml('MUD 10005', 'UNFETCHED FIVE'),
      {
        districtNumber: '10005',
        sourceUrl: tceqDistrictReportUrl('10005'),
        readOn: '2026-12-24',
      },
    );
    const priorRows: DirectoryRow[] = [
      ...(prior10001?.rows ?? []),
      ...(prior10002?.rows ?? []),
      ...(prior10003?.rows ?? []),
      ...(prior10004?.rows ?? []),
      ...(prior10005?.rows ?? []),
    ];

    const targets = ['10001', '10002', '10003', '10004', '10005'].map((districtNumber) => ({
      districtNumber,
    }));

    // Batch of 4 selects oldest first: 10001 (ok -> updated), 10002 (500 -> failed),
    // 10003 (403 -> refused), 10004 (deferred -> stops). 10005 is unfetched.
    const checked: string[] = [];
    const { fetcher, requested } = makeBatchFetcher((districtNumber) => {
      if (districtNumber === '10001') {
        return { kind: 'html', html: districtReportHtml('MUD 10001', 'FRESH ONE') };
      }
      if (districtNumber === '10002') return { kind: 'status', status: 500 };
      if (districtNumber === '10003') return { kind: 'refused' };
      return { kind: 'deferred' };
    });

    const read = await readTxTceqWaterReports({ fetcher, today: '2026-12-26' }, targets, {
      maxDistricts: 4,
      priorRows,
      onDistrictChecked: (districtNumber) => {
        checked.push(districtNumber);
      },
    });

    expect(requested).toEqual(['10001', '10002', '10003', '10004']);
    expect(checked).toEqual(['10001']);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;

    const byDistrict = new Map(
      read.rows.map((row) => [tceqDistrictNumberOfRow(row), row.holder?.full]),
    );
    expect(byDistrict.get('10001')).toBe('Fresh One');
    expect(byDistrict.get('10002')).toBe('Old Two');
    expect(byDistrict.get('10003')).toBe('Old Three');
    expect(byDistrict.get('10004')).toBe('Old Four');
    expect(byDistrict.get('10005')).toBe('Unfetched Five');
    expect(read.rows).toHaveLength(5);

    // Direct helper check: merging replaces only succeeded districts.
    const merged = mergeTxTceqWaterRows(priorRows, [], new Set(['10001']));
    expect(merged.map((r) => tceqDistrictNumberOfRow(r))).toEqual([
      '10002',
      '10003',
      '10004',
      '10005',
    ]);
  });
});
