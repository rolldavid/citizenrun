import { AllowedFilingRowSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { expectNoPersonalData, filingsRunContext, memoryBucket } from '../../../testing/filings.ts';
import { FilingFormatError } from '../../types.ts';
import type { ParseContext } from '../../types.ts';
import {
  AR_SOS_FINANCE_PAGE,
  AR_SOS_FINANCE_SOURCE_ID,
  arElectionDateOf,
  createArSosFinance,
  extractArOfficeFromEntity,
  extractArSosCandidates,
  parseArSosFinance,
} from './adapter.ts';

const PARSE_CTX: ParseContext = {
  state: 'AR',
  today: '2026-12-30',
  checkedAt: '2026-12-30T12:00:00.000Z',
  jurisdictions: [],
  districts: [],
  offices: [],
  elections: [],
  tracks: [],
  officeholders: [],
};

const SAMPLE_CSV = [
  'Filing Entity ID,Entity Name,FilerType,Transaction Type,Transaction Sub Type,Funding Source / Loan Source Type,Source Name,Source Address,Employer Name,Occupation,Occupation Other,Transaction Date,Transaction Amount,Transaction Description,Transaction ID,Election Type,Election Year,Guarantor Name,Guarantor Address,Report Filed Date,Report Name,Amended',
  '31001,"Rivera, Alex (Alex Rivera for State Senate District 14)",Candidate,Contribution,Monetary,Individual,"Donor Sample","123 Fixture St, Little Rock, AR 72201","Sample Corp","Engineer",,01/15/2027,500.00,,TX1,General,2028,,,04/15/2027,Q1 2027,N',
  '31002,"Chen, Jordan (Jordan Chen for Attorney General)",Candidate,Contribution,Monetary,Individual,"Second Donor","456 Sample Ave, Conway, AR 72032","Test LLC","Attorney",,02/10/2027,1000.00,,TX2,Primary,2028,,,04/15/2027,Q1 2027,N',
  // Candidate whose committee name states no office is withheld as noOffice.
  '31003,"Patel, Morgan (Friends of Morgan Patel)",Candidate,Contribution,Monetary,Individual,"Third Donor","100 Example Rd, Benton, AR 72015","Other Inc","Manager",,02/20/2027,250.00,,TX3,General,2028,,,04/15/2027,Q1 2027,N',
  // Non-candidate PAC is skipped.
  '99001,"Fixture Arkansas PAC",PAC,Contribution,Monetary,Individual,"Fourth Donor","200 Sample St, Little Rock, AR 72201","Org","Director",,02/22/2027,500.00,,TX4,General,2028,,,04/15/2027,Q1 2027,N',
].join('\n');

describe('the Arkansas SOS finance registrations adapter', () => {
  it('extracts office titles from committee names and computes statutory AR election dates', () => {
    expect(
      extractArOfficeFromEntity('Rivera, Alex (Alex Rivera for State Senate District 14)'),
    ).toBe('State Senate District 14');
    expect(extractArOfficeFromEntity('Patel, Morgan (Friends of Morgan Patel)')).toBe('');
    expect(arElectionDateOf(2028, 'General')).toEqual({ date: '2028-11-07', kind: 'general' });
    expect(arElectionDateOf(2028, 'Primary')).toEqual({ date: '2028-03-07', kind: 'primary' });
    expect(arElectionDateOf(2028, 'Primary Runoff')).toEqual({
      date: '2028-04-04',
      kind: 'primary_runoff',
    });
  });

  it('strips all contributor/address columns in memory and emits committee_registered rows', async () => {
    const bucket = memoryBucket();
    const run = filingsRunContext({ bucket, now: '2026-12-30T12:00:00.000Z' });
    const adapter = createArSosFinance({
      openSession: () =>
        Promise.resolve({
          exportAfterForm: () =>
            Promise.resolve({
              bytes: new TextEncoder().encode(SAMPLE_CSV),
              status: 200,
              finalUrl: AR_SOS_FINANCE_PAGE,
              contentType: 'text/csv',
            }),
          close: () => Promise.resolve(),
        } as never),
    });

    const snapshot = await adapter.fetch({ run, parse: PARSE_CTX, previous: null });
    expect(snapshot).not.toBeNull();
    expect(adapter.id).toBe(AR_SOS_FINANCE_SOURCE_ID);

    const bodyBytes = await bucket.getBytes(snapshot?.bodyKey ?? '');
    expect(bodyBytes).not.toBeNull();
    const bodyText = Buffer.from(bodyBytes ?? new Uint8Array()).toString('utf8');
    for (const donorMarker of [
      'Donor Sample',
      '123 Fixture St',
      '72201',
      'Sample Corp',
      '456 Sample Ave',
      'Second Donor',
    ]) {
      expect(bodyText).not.toContain(donorMarker);
    }

    const parsed = parseArSosFinance(bodyBytes ?? new Uint8Array(), PARSE_CTX);
    expect(parsed.errors).toBe(0);
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.counts).toEqual({ noOffice: 1, pastElection: 0 });
    for (const filing of parsed.rows) {
      expect(AllowedFilingRowSchema.parse(filing.row)).toEqual(filing.row);
      expect(filing.row.status).toBe('committee_registered');
      expect(filing.row.source_url).toBe(AR_SOS_FINANCE_PAGE);
    }
    expectNoPersonalData(parsed.rows);

    const byLast = new Map(parsed.rows.map((item) => [item.row.last_name, item]));
    expect(byLast.get('Rivera')).toMatchObject({
      electionKind: 'general',
      row: {
        office_text: 'State Senate District 14',
        district_text: 'District 14',
        election_date: '2028-11-07',
      },
    });
    expect(byLast.get('Chen')).toMatchObject({
      electionKind: 'primary',
      row: {
        office_text: 'Attorney General',
        district_text: null,
        election_date: '2028-03-07',
      },
    });

    const repeat = await adapter.fetch({
      run,
      parse: PARSE_CTX,
      previous: snapshot === null ? null : { ...snapshot, rawKey: snapshot.bodyKey },
    });
    expect(repeat).toBeNull();
  });

  it('rejects malformed snapshots and missing CSV columns', async () => {
    expect(() =>
      parseArSosFinance(new TextEncoder().encode('<html>error</html>'), PARSE_CTX),
    ).toThrow(FilingFormatError);
    await expect(
      extractArSosCandidates(new TextEncoder().encode('WrongCol\nvalue\n'), 2026),
    ).rejects.toThrow(FilingFormatError);
  });
});
