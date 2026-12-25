import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  TX_TCEQ_WATER_REPORTS,
  parseTxTceqWaterReportHtml,
  readTxTceqWaterReport,
  tceqDistrictReportUrl,
} from './tx-tceq-water-reports.ts';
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
});
