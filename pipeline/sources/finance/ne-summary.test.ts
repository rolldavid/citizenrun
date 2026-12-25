import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { ContestJurisdiction, ContestOffice } from '../../filings/types.ts';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import {
  NE_RACE_SEARCH_URL,
  NE_SUMMARY_SOURCE_ID,
  SOURCE_IDS,
  fetchNeRaceCsvForElection,
  neExportTarget,
  neSearchExtraFields,
  parseNeRaceCsv,
  resolveNeFinanceOffice,
} from './ne-summary.ts';
import { datedCashBalance } from './common.ts';
import { emptySummaryCounts } from './types.ts';

const TODAY = '2026-12-24';

function streamText(text: string): Readable {
  return Readable.from([Buffer.from(text, 'utf8')]);
}

describe('ne-summary', () => {
  it('declares registered source id', () => {
    expect(SOURCE_IDS).toEqual([NE_SUMMARY_SOURCE_ID]);
  });

  it('ALWAYS passes ddlYearToShow=-2 and ddlOffice=-2 so the CSV export button appears', async () => {
    const fields = neSearchExtraFields('2026', [
      ['ctl00$ContentPlaceHolder$ddlElectionYear', '2026'],
      ['ctl00$ContentPlaceHolder$ddlOffice', '-1'],
      ['ctl00$ContentPlaceHolder$ddlYearToShow', '-1'],
      ['ctl00$ContentPlaceHolder$btnSearch', 'Search'],
    ]);
    expect(fields['ctl00$ContentPlaceHolder$ddlElectionYear']).toBe('2026');
    expect(fields['ctl00$ContentPlaceHolder$ddlOffice']).toBe('-2');
    expect(fields['ctl00$ContentPlaceHolder$ddlYearToShow']).toBe('-2');

    // End-to-end two-step postback test: server ONLY renders ucExport$ibtnCSV if ddlYearToShow=-2!
    const initialHtml = `
      <form action="${NE_RACE_SEARCH_URL}">
        <input type="hidden" name="__VIEWSTATE" value="VS1" />
        <input type="hidden" name="__EVENTVALIDATION" value="EV1" />
        <select name="ddlElectionYear"><option value="2026">2026</option></select>
        <select name="ddlOffice"><option value="-2">All</option></select>
        <select name="ddlYearToShow"><option value="-2">All</option></select>
        <input type="submit" name="btnSearch" value="Search" />
      </form>
    `;
    const resultsWithExportHtml = `
      <form action="${NE_RACE_SEARCH_URL}">
        <input type="hidden" name="__VIEWSTATE" value="VS2" />
        <input type="hidden" name="__EVENTVALIDATION" value="EV2" />
        <input type="image" name="ucExport$ibtnCSV" />
      </form>
    `;
    const sampleCsv =
      'CommitteeID,CandidateName,Office,District,ElectionYear,TotalReceipts,TotalExpenditures,CashOnHand,LastFiledDate,Amended\n' +
      'NE-40,"Senator, Nebraska",State Senator,40,2026,300170.00,198759.00,103190.00,10/26/2026,N\n';

    const requests: string[] = [];
    let step = 0;
    const fetcher: Pick<Fetcher, 'stream'> = {
      async stream(req: FetchRequest, consume) {
        step += 1;
        const bodyStr =
          req.body instanceof Uint8Array ? Buffer.from(req.body).toString('utf8') : '';
        requests.push(`${req.method ?? 'GET'}:${bodyStr}`);
        let payload: string;
        let contentType = 'text/html';
        if (step === 1) {
          payload = initialHtml;
        } else if (step === 2) {
          // Verify ddlYearToShow=-2 and ddlOffice=-2 were sent!
          const params = new URLSearchParams(bodyStr);
          const hasExport =
            params.get('ddlYearToShow') === '-2' && params.get('ddlOffice') === '-2';
          payload = hasExport ? resultsWithExportHtml : '<form></form>';
        } else {
          payload = sampleCsv;
          contentType = 'text/csv';
        }
        await consume(streamText(payload), {
          status: 200,
          contentType,
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: Buffer.byteLength(payload, 'utf8'),
        });
        return {
          kind: 'streamed',
          finalUrl: req.url,
          status: 200,
          bytes: Buffer.byteLength(payload, 'utf8'),
          aborted: false,
        };
      },
    };

    expect(neExportTarget(resultsWithExportHtml)).toBe('ucExport$ibtnCSV');
    const csv = await fetchNeRaceCsvForElection(fetcher, '2026');
    expect(csv).toContain('NE-40');
    expect(step).toBe(3);
  });

  it('parses state and local races, keeps Amended=Y over original, withholds negatives, and requires LastFiledDate for cash', () => {
    const counts = emptySummaryCounts();
    const csv = [
      'CommitteeID,CandidateName,Office,District,Jurisdiction,ElectionYear,TotalReceipts,TotalExpenditures,CashOnHand,LastFiledDate,Amended',
      'NE-40,"Senator, Nebraska",State Senator,40,State of Nebraska,2026,200000.00,150000.00,50000.00,10/26/2026,N',
      // Amended row replaces original on same filing date.
      'NE-40,"Senator, Nebraska",State Senator,40,State of Nebraska,2026,300170.00,198759.00,103190.00,10/26/2026,Y',
      // Local county board race.
      'NE-LOCAL-1,"Commissioner, Local",County Commissioner,3,Lancaster County,2026,25000.00,18000.00,7000.00,10/26/2026,N',
      // Negative cash withheld as null (never clamped to 0).
      'NE-NEG,"Deficit, Candidate",State Senator,24,State of Nebraska,2026,10000.00,12000.00,-2000.00,10/26/2026,N',
      // Undated cash withheld as null.
      'NE-NODATE,"NoDate, Candidate",State Senator,26,State of Nebraska,2026,5000.00,1000.00,4000.00,,N',
    ].join('\n');

    const rows = parseNeRaceCsv({ csvText: csv, today: TODAY, counts });
    expect(rows).toHaveLength(4);
    expect(counts.duplicatesRemoved).toBe(1);

    const sen40 = rows.find((r) => r.filerId === 'NE-40');
    expect(sen40).toMatchObject({
      state: 'NE',
      scope: 'state',
      raisedCents: 30017000,
      spentCents: 19875900,
      cashOnHandCents: 10319000,
      reportDate: '2026-10-26',
    });
    expect(sen40).toBeDefined();
    if (sen40 !== undefined) {
      expect(datedCashBalance(sen40, TODAY)).not.toBeNull();
    }

    const local = rows.find((r) => r.filerId === 'NE-LOCAL-1');
    expect(local).toMatchObject({
      scope: 'local',
      jurisdictionText: 'Lancaster County',
      cashOnHandCents: 700000,
      reportDate: '2026-10-26',
    });

    const neg = rows.find((r) => r.filerId === 'NE-NEG');
    expect(neg?.cashOnHandCents).toBeNull();
    expect(counts.negativeWithheld).toBe(1);

    const noDate = rows.find((r) => r.filerId === 'NE-NODATE');
    expect(noDate?.cashOnHandCents).toBeNull();
    expect(counts.undatedCashHeld).toBe(1);
  });

  it('refuses and strips personal contact columns (email, phone, home address) and drops transfers', () => {
    const counts = emptySummaryCounts();
    const csv = [
      'CommitteeID,CandidateName,Office,District,ElectionYear,TransactionType,TotalReceipts,TotalExpenditures,CashOnHand,LastFiledDate,Email,Phone,HomeAddress',
      'NE-501,"Clean, Nebraskan",Governor,,2026,Contribution,100000.00,50000.00,50000.00,10/26/2026,ne.private@example.test,402-555-0188,"1445 K Street, Lincoln NE"',
      'NE-502,"Transfer, Skip",Governor,,2026,Excess Funds Transfer,5000.00,0.00,5000.00,10/26/2026,x@example.test,402-555-0100,"1 Transfer St"',
      'NE-503,"ne.bad@example.test",Governor,,2026,Contribution,1000.00,100.00,900.00,10/26/2026,bad@example.test,402-555-0101,"2 Bad St"',
    ].join('\n');

    const rows = parseNeRaceCsv({ csvText: csv, today: TODAY, counts });
    expect(rows).toHaveLength(1);
    expect(counts.transfersDropped).toBe(1);
    expect(counts.personalDataRejected).toBe(1);

    const body = JSON.stringify(rows);
    expect(body).not.toContain('ne.private@example.test');
    expect(body).not.toContain('402-555-0188');
    expect(body).not.toContain('1445 K Street');
    expect(body).not.toContain('ne.bad@example.test');
  });

  it('resolves Nebraska Unicameral state and local offices', () => {
    const jurisdictions: ContestJurisdiction[] = [
      { key: 'state:NE', kind: 'state', name: 'Nebraska', parentKey: null },
      {
        key: 'census:ne-lancaster-county',
        kind: 'county',
        name: 'Lancaster County',
        parentKey: 'state:NE',
      },
    ];
    const offices: ContestOffice[] = [
      {
        slug: 'ne-senate-40',
        title: 'State Senator, District 40',
        jurisdictionKey: 'state:NE',
        districtKey: 'tiger:sldu:31040',
        officeTypeId: 'state-senate',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ne-lancaster-commissioner-3',
        title: 'County Commissioner, District 3',
        jurisdictionKey: 'census:ne-lancaster-county',
        districtKey: 'local:lancaster:3',
        officeTypeId: 'county-commissioner',
        seats: 1,
        placeholder: false,
      },
    ];
    expect(resolveNeFinanceOffice('State Senator|40|', offices, jurisdictions)).toBe(
      'ne-senate-40',
    );
    expect(
      resolveNeFinanceOffice('County Commissioner|3|Lancaster County', offices, jurisdictions),
    ).toBe('ne-lancaster-commissioner-3');
  });
});
