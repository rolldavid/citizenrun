import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  SOURCE_IDS,
  WV_SAO_AUDITS,
  WV_SAO_AUDITS_KEY,
  WV_SAO_DEFAULT_URL,
  WV_SAO_RESULTS_URL,
  isWvAceePaper,
  parseWvAuditElectivePage,
  parseWvSaoAuditSearchHtml,
  readWvSaoAudits,
} from './wv-sao-audits.ts';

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

describe('wv-sao-audits West Virginia State Auditor Chief Inspector audit reader', () => {
  it('skips ACEE papers and keeps the newest audit per county commission or board of education', () => {
    expect(SOURCE_IDS).toEqual(['wv-sao-chief-inspector-audits']);
    expect(WV_SAO_AUDITS.key).toBe(WV_SAO_AUDITS_KEY);
    expect(isWvAceePaper('2025 Lincoln County ACEE Report.pdf')).toBe(true);
    expect(isWvAceePaper('2025 Lincoln County Commission Audit.pdf')).toBe(false);

    const html = `
      <table>
        <tr>
          <td>LINCOLN COUNTY COMMISSION</td><td>Lincoln</td><td>06/30/2025</td><td>07/24/2026</td>
          <td><a href="/ChiefInspector/Reports/lincoln_cc_2025.pdf">LINCOLN COUNTY COMMISSION 06 30 2025.pdf</a></td>
        </tr>
        <tr>
          <td>LINCOLN COUNTY COMMISSION ACEE</td><td>Lincoln</td><td>06/30/2025</td><td>08/01/2026</td>
          <td><a href="/ChiefInspector/Reports/lincoln_acee_2025.pdf">LINCOLN ACEE 2025.pdf</a></td>
        </tr>
        <tr>
          <td>HANCOCK COUNTY COMMISSION</td><td>Hancock</td><td>06/30/2025</td><td>03/13/2026</td>
          <td><a href="/ChiefInspector/Reports/hancock_cc_2025_v1.pdf">HANCOCK OLD.pdf</a></td>
        </tr>
        <tr>
          <td>HANCOCK COUNTY COMMISSION</td><td>Hancock</td><td>06/30/2025</td><td>12/07/2026</td>
          <td><a href="/ChiefInspector/Reports/hancock_cc_2025_v2.pdf">HANCOCK NEW.pdf</a></td>
        </tr>
      </table>
    `;
    const papers = parseWvSaoAuditSearchHtml(html, 'county_commission');
    expect(papers).toHaveLength(2);
    expect(papers.find((p) => p.county === 'Hancock')?.releasedOn).toBe('2026-12-07');
  });

  it('parses Elective officials with term dates, selects the later sheriff line, guards inverted date typos, and drops ended terms', () => {
    const lincolnPage = [
      'LINCOLN COUNTY COMMISSION — SCHEDULE OF OFFICIALS',
      'Elective',
      'County Commissioner: Avery Vance 01/01/2021 - 12/31/2026',
      'County Commissioner: Jordan Mercer 01/01/2023 - 12/31/2028',
      'County Commissioner: Elena Brooks 01/01/2025 - 12/31/2030',
      'County Clerk: Devon Caldwell 01/01/2023 - 12/31/2028',
      'Circuit Clerk: Nadia Okafor 01/01/2023 - 12/31/2028',
      // Sheriff changed mid-year on 2025-08-22: later line MUST win!
      'Sheriff: Liam Hargrove 01/01/2025 - 08/21/2025',
      'Sheriff: Samira Patel 08/22/2025 - 12/31/2028',
      'Prosecuting Attorney: Tessa Whitfield 01/01/2025 - 12/31/2028',
      'Assessor: Caleb Morales 01/01/2025 - 12/31/2028',
      'Appointive',
      'County Administrator: Hannah Lindholm 01/01/2025 - 12/31/2028',
    ].join('\n');

    const resOnDec30 = parseWvAuditElectivePage([lincolnPage], {
      entityType: 'county_commission',
      county: 'Lincoln',
      entityName: 'LINCOLN COUNTY COMMISSION',
      fiscalYearEnd: '2025-06-30',
      sourceUrl: 'https://www.wvsao.gov/ChiefInspector/Reports/lincoln_cc_2025.pdf',
      today: '2026-12-30',
    });

    expect(resOnDec30.rows).toHaveLength(8);
    expect(resOnDec30.rows.find((r) => r.officeTitle === 'Sheriff')?.holder?.full).toBe(
      'Samira Patel',
    );
    expect(resOnDec30.rows.find((r) => r.officeTitle === 'Sheriff')?.termStart).toBe('2025-08-22');
    // Appointed County Administrator must be excluded.
    expect(resOnDec30.rows.some((r) => r.holder?.full === 'Hannah Lindholm')).toBe(false);

    // On 2027-01-02, the commissioner whose term ended 2026-12-31 is dropped (so Nov 2026 winner wins).
    const resOnJan2 = parseWvAuditElectivePage([lincolnPage], {
      entityType: 'county_commission',
      county: 'Lincoln',
      entityName: 'LINCOLN COUNTY COMMISSION',
      fiscalYearEnd: '2025-06-30',
      sourceUrl: 'https://www.wvsao.gov/ChiefInspector/Reports/lincoln_cc_2025.pdf',
      today: '2027-01-02',
    });
    expect(resOnJan2.droppedEndedCount).toBe(1);
    expect(resOnJan2.rows.some((r) => r.holder?.full === 'Avery Vance')).toBe(false);

    // Inverted date typo (Pocahontas case: termEnd < termStart) nullifies termEnd rather than falsely expiring.
    const typoPage = [
      'POCAHONTAS COUNTY COMMISSION',
      'Elective',
      'County Commissioner: Avery Vance 01/01/2025 - 12/31/2020',
    ].join('\n');
    const typoRes = parseWvAuditElectivePage([typoPage], {
      entityType: 'county_commission',
      county: 'Pocahontas',
      entityName: 'POCAHONTAS COUNTY COMMISSION',
      fiscalYearEnd: '2025-06-30',
      sourceUrl: 'https://www.wvsao.gov/ChiefInspector/Reports/pocahontas_cc_2025.pdf',
      today: '2026-12-30',
    });
    expect(typoRes.invertedTypoCount).toBe(1);
    expect(typoRes.rows).toHaveLength(1);
    expect(typoRes.rows[0]?.termStart).toBe('2025-01-01');
    expect(typoRes.rows[0]?.termEnd).toBeNull();
  });

  it('also reads West Virginia County Boards of Education end-to-end', async () => {
    const bucket = createMemoryBucket();
    const pdfUrl = 'https://www.wvsao.gov/ChiefInspector/Reports/barbour_boe_2025.pdf';
    const fetcher = makeFetcher(bucket, { [pdfUrl]: 'PDF_BYTES' });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-30T12:00:00Z') });

    const read = await readWvSaoAudits(ctx, {
      papers: [
        {
          entityType: 'board_of_education',
          entityName: 'BARBOUR COUNTY BOARD OF EDUCATION',
          county: 'Barbour',
          fiscalYearEnd: '2025-06-30',
          releasedOn: '2026-04-13',
          title: 'BARBOUR COUNTY BOARD OF EDUCATION 06 30 2025.pdf',
          pdfUrl,
        },
      ],
      extractPages: () =>
        Promise.resolve([
          [
            'Elective',
            'President: Avery Vance 07/01/2024 - 06/30/2028',
            'Vice President: Jordan Mercer 07/01/2024 - 06/30/2028',
            'Board Member: Elena Brooks 07/01/2022 - 06/30/2026',
            'Board Member: Devon Caldwell 07/01/2024 - 06/30/2028',
            'Board Member: Nadia Okafor 07/01/2024 - 06/30/2028',
          ].join('\n'),
        ]),
    });

    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      // Elena Brooks ended 2026-06-30 -> dropped before 2026-12-30; 4 active members remain.
      expect(read.rows).toHaveLength(4);
      expect(read.rows.every((r) => r.unit.kind === 'school_district')).toBe(true);
    }
  });

  it('parses section cards with WebForms postbacks, slash/single-day terms, carried-down offices, and executes the live search flow', async () => {
    const searchFormHtml = `
      <form method="post" action="/ChiefInspector/Default">
        <input type="hidden" name="__VIEWSTATE" value="VS_START" />
        <input type="hidden" name="__VIEWSTATEGENERATOR" value="GEN_START" />
        <input type="hidden" name="__EVENTVALIDATION" value="EV_START" />
        <select name="ctl00$MainContent$ddlEntityType">
          <option value="1">Board of Education</option>
          <option value="2">County Commission</option>
          <option value="4">Municipality</option>
        </select>
        <select name="ctl00$MainContent$ddlFiscalYear">
          <option value="2026">2026</option>
          <option value="2025">2025</option>
        </select>
        <input type="submit" name="ctl00$MainContent$btnSearch" value="Search" />
      </form>
    `;

    const resultsHtml = `
      <form method="post" action="/ChiefInspector/pdfauditResults">
        <input type="hidden" name="__VIEWSTATE" value="VS_RES" />
        <input type="hidden" name="__VIEWSTATEGENERATOR" value="GEN_RES" />
        <input type="hidden" name="__EVENTVALIDATION" value="EV_RES" />
        <section class="audit-card">
          <h3>CLAY COUNTY COMMISSION</h3>
          <p>County: Clay</p>
          <p>Fiscal Year End: 06/30/2025</p>
          <p>Released: 08/15/2026</p>
          <a href="javascript:__doPostBack('ctl00$MainContent$rptResults$ctl00$lnkPdf','')">View PDF</a>
        </section>
        <section class="audit-card">
          <h3>CLAY COUNTY COMMISSION ACEE</h3>
          <p>County: Clay</p>
          <p>Fiscal Year End: 06/30/2025</p>
          <a href="javascript:__doPostBack('ctl00$MainContent$rptResults$ctl01$lnkPdf','')">View PDF</a>
        </section>
      </form>
    `;

    const parsedCards = parseWvSaoAuditSearchHtml(resultsHtml, 'county_commission');
    expect(parsedCards).toHaveLength(1);
    expect(parsedCards[0]).toMatchObject({
      entityType: 'county_commission',
      entityName: 'CLAY COUNTY COMMISSION',
      county: 'Clay',
      fiscalYearEnd: '2025-06-30',
      releasedOn: '2026-08-15',
      postback: {
        actionUrl: WV_SAO_RESULTS_URL,
        fields: {
          __VIEWSTATE: 'VS_RES',
          __VIEWSTATEGENERATOR: 'GEN_RES',
          __EVENTVALIDATION: 'EV_RES',
          __EVENTTARGET: 'ctl00$MainContent$rptResults$ctl00$lnkPdf',
          __EVENTARGUMENT: '',
        },
      },
    });

    // Slash-delimited short dates (01-01-25 / 12-31-30), single term-end dates (June 30, 2027),
    // and carried-down office labels for additional members / successors.
    const slashAndCarryPage = [
      'CLAY COUNTY COMMISSION — SCHEDULE OF OFFICIALS',
      'Elective',
      'County Commissioner: Avery Vance 01-01-21 / 12-31-26',
      'Jordan Mercer 01-01-23 / 12-31-28',
      'Elena Brooks 01-01-25 / 12-31-30',
      'Sheriff: Liam Hargrove 01-01-25 / 08-15-25',
      'Samira Patel 08-16-25 / 12-31-28',
      'Assessor: Caleb Morales June 30, 2027',
    ].join('\n');

    const parsedPage = parseWvAuditElectivePage([slashAndCarryPage], {
      entityType: 'county_commission',
      county: 'Clay',
      entityName: 'CLAY COUNTY COMMISSION',
      fiscalYearEnd: '2025-06-30',
      sourceUrl: WV_SAO_RESULTS_URL,
      today: '2027-01-01',
    });
    // Avery Vance (ended 2026-12-31) is dropped on 2027-01-01; Liam Hargrove is superseded by Samira Patel.
    expect(parsedPage.droppedEndedCount).toBe(1);
    expect(
      parsedPage.rows.map((r) => [r.officeTitle, r.holder?.full, r.termStart, r.termEnd]),
    ).toEqual([
      ['Sheriff', 'Samira Patel', '2025-08-16', '2028-12-31'],
      ['Assessor', 'Caleb Morales', null, '2027-06-30'],
      ['County Commissioner', 'Jordan Mercer', '2023-01-01', '2028-12-31'],
      ['County Commissioner', 'Elena Brooks', '2025-01-01', '2030-12-31'],
    ]);

    // Full search -> cookie -> pdfauditResults -> postback PDF fetch flow.
    const bucket = createMemoryBucket();
    const seenRequests: {
      url: string;
      method: string;
      cookie: string | undefined;
      body: string;
    }[] = [];
    const base = fakeFetcher(bucket, {});
    const searchFetcher: Fetcher = {
      ...base,
      async stream(req, consume) {
        const bodyStr = req.body ? Buffer.from(req.body).toString('utf8') : '';
        seenRequests.push({
          url: req.url,
          method: req.method ?? 'GET',
          cookie: req.sessionCookie,
          body: bodyStr,
        });
        let payload = '';
        let setCookies: string[] | undefined;
        if (req.url === WV_SAO_DEFAULT_URL && (req.method ?? 'GET') === 'GET') {
          payload = searchFormHtml;
          setCookies = ['ASP.NET_SessionId=synthetic-session-123; path=/; HttpOnly'];
        } else if (req.url === WV_SAO_DEFAULT_URL && req.method === 'POST') {
          payload = '<html><body>Search accepted</body></html>';
        } else if (req.url === WV_SAO_RESULTS_URL && (req.method ?? 'GET') === 'GET') {
          payload = resultsHtml;
        } else if (req.url === WV_SAO_RESULTS_URL && req.method === 'POST') {
          payload = '%PDF-1.4 synthetic';
        }
        const bytes = Buffer.from(payload, 'utf8');
        await consume(Readable.from([bytes]), {
          status: 200,
          contentType:
            req.method === 'POST' && req.url === WV_SAO_RESULTS_URL
              ? 'application/pdf'
              : 'text/html',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: bytes.byteLength,
          ...(setCookies !== undefined ? { setCookies } : {}),
        });
        return {
          kind: 'streamed',
          finalUrl: req.url,
          status: 200,
          bytes: bytes.byteLength,
          aborted: false,
        };
      },
    };

    const ctx = fixtureContext({
      bucket,
      fetcher: searchFetcher,
      now: new Date('2027-01-01T12:00:00Z'),
    });
    const read = await readWvSaoAudits(ctx, {
      queries: [{ entityType: 'county_commission', fiscalYear: 2025 }],
      extractPages: () => Promise.resolve([slashAndCarryPage]),
    });
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.rows).toHaveLength(4);
      expect(seenRequests.map((r) => `${r.method} ${r.url}`)).toEqual([
        `GET ${WV_SAO_DEFAULT_URL}`,
        `POST ${WV_SAO_DEFAULT_URL}`,
        `GET ${WV_SAO_RESULTS_URL}`,
        `POST ${WV_SAO_RESULTS_URL}`,
      ]);
      // Session cookie persisted in memory from GET Default through POST/GET/postback.
      expect(seenRequests[1]?.cookie).toBe('ASP.NET_SessionId=synthetic-session-123');
      expect(seenRequests[2]?.cookie).toBe('ASP.NET_SessionId=synthetic-session-123');
      expect(seenRequests[3]?.cookie).toBe('ASP.NET_SessionId=synthetic-session-123');
      expect(seenRequests[1]?.body).toContain('ddlEntityType=2');
      expect(seenRequests[3]?.body).toContain('lnkPdf');
    }
  });
});
