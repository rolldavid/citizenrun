import { Readable } from 'node:stream';
import { AllowedFilingRowSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../../lib/fetch/types.ts';
import { expectNoPersonalData, filingsRunContext, memoryBucket } from '../../../testing/filings.ts';
import { FilingFormatError } from '../../types.ts';
import type { ParseContext } from '../../types.ts';
import {
  CT_SEEC_FINANCE_PAGE,
  CT_SEEC_FINANCE_SOURCE_ID,
  createCtSeecFinance,
  ctSeecUpcomingDownloads,
  extractCtSeecCandidates,
  parseCtSeecFinance,
} from './adapter.ts';

const PARSE_CTX: ParseContext = {
  state: 'CT',
  today: '2026-12-30',
  checkedAt: '2026-12-30T12:00:00.000Z',
  jurisdictions: [],
  districts: [],
  offices: [],
  elections: [],
  tracks: [],
  officeholders: [],
};

const CSV_2028_URL =
  'https://seec.ct.gov/ecrisreporting/Data/eCrisDownloads/exportdatafiles/Receipts2028ElectionYearCandidateExploratoryCommittees.csv';

const INDEX_HTML = `
<html><body>
  <a href="/ecrisreporting/Data/eCrisDownloads/exportdatafiles/Receipts2024ElectionYearCandidateExploratoryCommittees.csv">2024 CSV</a>
  <a href="/ecrisreporting/Data/eCrisDownloads/exportdatafiles/Receipts2028ElectionYearCandidateExploratoryCommittees.xlsx">2028 XLSX</a>
  <a href="/ecrisreporting/Data/eCrisDownloads/exportdatafiles/Receipts2028ElectionYearCandidateExploratoryCommittees.csv">2028 CSV</a>
</body></html>
`;

const SAMPLE_CSV = [
  'Committee,Contributor Name,District,Office Sought,Employer,Receipt Type,Committee Type,Transaction Date,File To State,Amount,Receipt State,Occupation,ElectionYear,zip,Report Name,Committee ID,Contributor First Name,Contributor Last Name,Candidate First Name,Candidate Last Name,Report ID',
  'Rivera for CT,Donor Sample,12,State Representative,Fixture Corp,Itemized Contributions from Individuals,Candidate Committee,01/15/2027,04/10/2027,100.00,Original,Engineer,2028,06103,April 10 Filing,5001,Donor,Sample,Alex,Rivera,R1',
  'Rivera for CT,Second Donor,12,State Representative,Sample Co,Itemized Contributions from Individuals,Candidate Committee,02/20/2027,04/10/2027,50.00,Original,Teacher,2028,06105,April 10 Filing,5001,Second,Donor,Alex,Rivera,R1',
  'Chen for Governor,Third Donor,Statewide,Governor,Test Inc,Itemized Contributions from Individuals,Candidate Committee,03/01/2027,04/10/2027,250.00,Original,Attorney,2028,06510,April 10 Filing,5002,Third,Donor,Jordan,Chen,R2',
  // Exploratory committee is skipped.
  'Explore Patel,Fourth Donor,,Undetermined,Other Co,Itemized Contributions from Individuals,Exploratory Committee,03/05/2027,04/10/2027,100.00,Original,Manager,2028,06830,April 10 Filing,5003,Fourth,Donor,Morgan,Patel,R3',
].join('\n');

function fakeFetcher(responses: Readonly<Record<string, string>>): Fetcher {
  const stream: Fetcher['stream'] = async (req, consume) => {
    const text = responses[req.url];
    if (text === undefined) {
      return { kind: 'error', status: 404, reason: 'http_status' };
    }
    const body = Readable.from([Buffer.from(text, 'utf8')]);
    const action = await consume(body, {
      status: 200,
      contentType: 'text/plain',
      contentRange: null,
      contentLength: null,
      etag: null,
      lastModified: null,
    });
    return {
      kind: 'streamed',
      status: 200,
      finalUrl: req.url,
      aborted: action === 'abort',
      bytes: Buffer.byteLength(text, 'utf8'),
      etag: null,
      lastModified: null,
    };
  };
  return { stream } as unknown as Fetcher;
}

describe('the Connecticut SEEC eCRIS finance registrations adapter', () => {
  it('selects upcoming election-year downloads and prefers CSV over XLSX', () => {
    expect(ctSeecUpcomingDownloads(INDEX_HTML, '2026-12-30')).toEqual([
      { year: 2028, format: 'csv', url: CSV_2028_URL },
    ]);
  });

  it('streams yearly files in memory, discards all contributor PII, and emits committee_registered rows', async () => {
    const bucket = memoryBucket();
    const run = filingsRunContext({ bucket, now: '2026-12-30T12:00:00.000Z' });
    const adapter = createCtSeecFinance({
      fetcher: fakeFetcher({
        [CT_SEEC_FINANCE_PAGE]: INDEX_HTML,
        [CSV_2028_URL]: SAMPLE_CSV,
      }),
    });

    const snapshot = await adapter.fetch({ run, parse: PARSE_CTX, previous: null });
    expect(snapshot).not.toBeNull();
    expect(adapter.id).toBe(CT_SEEC_FINANCE_SOURCE_ID);

    const bodyBytes = await bucket.getBytes(snapshot?.bodyKey ?? '');
    expect(bodyBytes).not.toBeNull();
    const bodyText = Buffer.from(bodyBytes ?? new Uint8Array()).toString('utf8');
    for (const donorMarker of [
      'Donor Sample',
      'Fixture Corp',
      '06103',
      'Second Donor',
      'Third Donor',
      '06510',
      'Engineer',
    ]) {
      expect(bodyText).not.toContain(donorMarker);
    }

    const parsed = parseCtSeecFinance(bodyBytes ?? new Uint8Array(), PARSE_CTX);
    expect(parsed.errors).toBe(0);
    expect(parsed.rows).toHaveLength(2);
    for (const filing of parsed.rows) {
      expect(AllowedFilingRowSchema.parse(filing.row)).toEqual(filing.row);
      expect(filing.row.status).toBe('committee_registered');
      expect(filing.row.election_date).toBe('2028-11-07');
    }
    expectNoPersonalData(parsed.rows);

    const byName = new Map(parsed.rows.map((item) => [item.row.name, item]));
    expect(byName.get('Alex Rivera')?.row).toMatchObject({
      office_text: 'State Representative, District 12',
      district_text: 'District 12',
    });
    expect(byName.get('Jordan Chen')?.row).toMatchObject({
      office_text: 'Governor',
      district_text: null,
    });

    const repeat = await adapter.fetch({
      run,
      parse: PARSE_CTX,
      previous: snapshot === null ? null : { ...snapshot, rawKey: snapshot.bodyKey },
    });
    expect(repeat).toBeNull();
  });

  it('rejects malformed snapshots and missing columns', async () => {
    expect(() =>
      parseCtSeecFinance(new TextEncoder().encode('<html>error</html>'), PARSE_CTX),
    ).toThrow(FilingFormatError);
    await expect(
      extractCtSeecCandidates(new TextEncoder().encode('BadCol\nval\n'), 'csv', 2028),
    ).rejects.toThrow(FilingFormatError);
  });
});
