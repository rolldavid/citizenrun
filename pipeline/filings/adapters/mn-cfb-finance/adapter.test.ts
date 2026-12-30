import { Readable } from 'node:stream';
import { AllowedFilingRowSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../../lib/fetch/types.ts';
import { expectNoPersonalData, filingsRunContext, memoryBucket } from '../../../testing/filings.ts';
import { FilingFormatError } from '../../types.ts';
import type { ParseContext } from '../../types.ts';
import {
  MN_CFB_FINANCE_PAGE,
  MN_CFB_FINANCE_SOURCE_ID,
  createMnCfbFinance,
  extractMnCfbCommittees,
  mnElectionForYear,
  parseMnCfbCommitteeRecords,
  parseMnCfbFinance,
  parseMnCommitteeSeat,
} from './adapter.ts';

const PARSE_CTX: ParseContext = {
  state: 'MN',
  today: '2026-12-30',
  checkedAt: '2026-12-30T12:00:00.000Z',
  jurisdictions: [],
  districts: [],
  offices: [],
  elections: [],
  tracks: [],
  officeholders: [],
};

const DOWNLOAD_URL = `${MN_CFB_FINANCE_PAGE}?download=-2026985457`;

const INDEX_HTML = `
<html><body>
  <h2>Itemized contributions received of over $200</h2>
  <table>
    <tr><td>Candidates</td><td><a class="csvFile" href="?download=-2026985457">CSV</a></td></tr>
  </table>
</body></html>
`;

const SAMPLE_CSV = [
  'Recipient reg num,Recipient,Recipient type,Recipient subtype,Amount,Receipt date,Year,Contributor,Contrib Reg Num,Contrib type,Receipt type,In kind?,In-kind descr,Contrib zip,Contrib Employer name',
  '19001,"Rivera, Alex House Committee",PCC,,500.00,2027-02-14,2027,"Donor Sample, Pat",,Individual,Contribution,No,,55401,"Fixture Corp"',
  '19001,"Rivera, Alex House Committee",PCC,,250.00,2027-03-01,2027,"Donor Two, Sam",,Individual,Contribution,No,,55402,"Sample LLC"',
  '19002,"Chen, Jordan Senate Committee",PCC,,1000.00,2027-04-10,2027,"Donor Three, Casey",,Individual,Contribution,No,,55101,"Test Co"',
  '19003,"Patel, Morgan Gov Committee",PCC,,500.00,2028-01-15,2028,"Donor Four, Riley",,Individual,Contribution,No,,55102,"Example Inc"',
  // Non-PCC political committee is excluded.
  '88001,"Fixture Civic Fund",PCF,,500.00,2027-02-20,2027,"Donor Five, Avery",,Individual,Contribution,No,,55403,"Corp"',
  // Past 2026 committee is withheld by parseMnCfbFinance.
  '18001,"Brooks, Dana Atty Gen Committee",PCC,,500.00,2026-08-01,2026,"Donor Six, Taylor",,Individual,Contribution,No,,55404,"Law"',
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

describe('the Minnesota CFB finance registrations adapter', () => {
  it('parses committee names into candidate name and canonical office title', () => {
    expect(parseMnCommitteeSeat('Rivera, Alex House Committee')).toEqual({
      candidateName: 'Rivera, Alex',
      officeCode: 'House',
      officeTitle: 'State Representative',
    });
    expect(parseMnCommitteeSeat('Patel, Morgan Sec of State Committee')).toEqual({
      candidateName: 'Patel, Morgan',
      officeCode: 'Sec of State',
      officeTitle: 'Secretary of State',
    });
    expect(parseMnCommitteeSeat('Fixture Civic Fund')).toBeNull();
  });

  it('streams the CSV in memory, drops all contributor data, and emits committee_registered rows', async () => {
    const bucket = memoryBucket();
    const run = filingsRunContext({ bucket, now: '2026-12-30T12:00:00.000Z' });
    const adapter = createMnCfbFinance({
      fetcher: fakeFetcher({
        [MN_CFB_FINANCE_PAGE]: INDEX_HTML,
        [DOWNLOAD_URL]: SAMPLE_CSV,
      }),
    });

    const snapshot = await adapter.fetch({ run, parse: PARSE_CTX, previous: null });
    expect(snapshot).not.toBeNull();
    expect(adapter.id).toBe(MN_CFB_FINANCE_SOURCE_ID);

    const bodyBytes = await bucket.getBytes(snapshot?.bodyKey ?? '');
    expect(bodyBytes).not.toBeNull();
    const bodyText = Buffer.from(bodyBytes ?? new Uint8Array()).toString('utf8');
    for (const contributorMarker of [
      'Donor Sample',
      'Fixture Corp',
      '55401',
      'Sample LLC',
      '55101',
      'Example Inc',
    ]) {
      expect(bodyText).not.toContain(contributorMarker);
    }

    const parsed = parseMnCfbFinance(bodyBytes ?? new Uint8Array(), PARSE_CTX);
    expect(parsed.errors).toBe(0);
    expect(parsed.rows).toHaveLength(3);
    expect(parsed.withheld).toBe(1);
    for (const filing of parsed.rows) {
      expect(AllowedFilingRowSchema.parse(filing.row)).toEqual(filing.row);
      expect(filing.row.status).toBe('committee_registered');
      expect(filing.row.election_date).toBe('2028-11-07');
    }
    expectNoPersonalData(parsed.rows);

    const byLast = new Map(parsed.rows.map((item) => [item.row.last_name, item]));
    expect(byLast.get('Rivera')?.row.office_text).toBe('State Representative');
    expect(byLast.get('Chen')?.row.office_text).toBe('State Senator');
    expect(byLast.get('Patel')?.row.office_text).toBe('Governor');

    // Unchanged snapshot returns null.
    const repeat = await adapter.fetch({
      run,
      parse: PARSE_CTX,
      previous: snapshot === null ? null : { ...snapshot, rawKey: snapshot.bodyKey },
    });
    expect(repeat).toBeNull();
  });

  it('keeps odd-year 2027 local/municipal candidates in 2027 while rounding state candidates to 2028', () => {
    expect(mnElectionForYear(2027, 'City Council').date).toBe('2027-11-02');
    expect(mnElectionForYear(2027, 'Mayor').date).toBe('2027-11-02');
    expect(mnElectionForYear(2027, 'School Board').date).toBe('2027-11-02');
    expect(mnElectionForYear(2027, 'State Representative').date).toBe('2028-11-07');

    const parsed = parseMnCfbCommitteeRecords(
      [
        {
          regNum: '29001',
          candidateName: 'Santos, Avery',
          officeCode: 'Mayor',
          officeTitle: 'Mayor',
          latestYear: 2027,
          latestReceiptDate: '2027-02-01',
        },
        {
          regNum: '29002',
          candidateName: 'Okafor, Taylor',
          officeCode: 'House',
          officeTitle: 'State Representative',
          latestYear: 2027,
          latestReceiptDate: '2027-02-01',
        },
      ],
      PARSE_CTX,
    );
    const byLast = new Map(parsed.rows.map((r) => [r.row.last_name, r]));
    expect(byLast.get('Santos')?.row.election_date).toBe('2027-11-02');
    expect(byLast.get('Okafor')?.row.election_date).toBe('2028-11-07');
  });

  it('rejects malformed snapshot JSON and missing CSV columns', async () => {
    expect(() =>
      parseMnCfbFinance(new TextEncoder().encode('<html>blocked</html>'), PARSE_CTX),
    ).toThrow(FilingFormatError);
    await expect(
      extractMnCfbCommittees(new TextEncoder().encode('WrongHeader\nvalue\n'), 2026),
    ).rejects.toThrow(FilingFormatError);
  });
});
