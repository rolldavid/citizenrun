import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  NJ_DCA_FDS,
  NJ_DCA_FDS_URL,
  buildNjFdsDirectoryRows,
  classifyNjFdsRecord,
  parseNjFdsSearchHtml,
  readNjDcaFds,
} from './nj-dca-fds.ts';

const LANDING_HTML = `<!doctype html><html><body>
  <form method="post" action="fdssearch.aspx">
    <input type="hidden" name="__VIEWSTATE" value="VS_INITIAL" />
    <input type="hidden" name="__VIEWSTATEGENERATOR" value="GEN123" />
    <input type="hidden" name="__EVENTVALIDATION" value="EV_INITIAL" />
  </form>
</body></html>`;

const PAGE_1_HTML = `<!doctype html><html><body>
  <form method="post" action="fdssearch.aspx">
    <input type="hidden" name="__VIEWSTATE" value="VS_PAGE1" />
    <input type="hidden" name="__EVENTVALIDATION" value="EV_PAGE1" />
    <span>Showing Records 1 to 25 of 30</span>
    <table id="ContentPlaceHolder1_gvFDSSearch">
      <tr><th>Name</th><th>Agency</th><th>Board</th><th>Position</th><th>Year</th></tr>
      <tr><td>Smith, Jane (Amended)</td><td>Westfield Town</td><td>Governing Body</td><td>Mayor</td><td>2026</td></tr>
      <tr><td>Jane Smith</td><td>Westfield Town</td><td>Governing Body</td><td>Mayor</td><td>2026</td></tr>
      <tr><td>Jane Smith</td><td>Westfield Town</td><td>Planning Board</td><td>Mayor</td><td>2026</td></tr>
      <tr><td>Carlos Rivera</td><td>Westfield Town</td><td>Governing Body</td><td>Councilmember</td><td>2026</td></tr>
      <tr><td>Alex Lawyer</td><td>Westfield Town</td><td>Legal</td><td>Corporation Council</td><td>2026</td></tr>
      <tr><td>Pat Appointee</td><td>Westfield Parking Authority</td><td>Parking Authority</td><td>Commissioner</td><td>2026</td></tr>
      <tr><td>Sam Firefighter</td><td>Woodbridge Township</td><td>Fire District #1</td><td>Fire Comissioner</td><td>2026</td></tr>
      <tr><td><a href="javascript:__doPostBack('ctl00$ContentPlaceHolder1$gvFDSSearch','Page$2')">2</a></td></tr>
    </table>
  </form>
</body></html>`;

const PAGE_2_HTML = `<!doctype html><html><body>
  <form method="post" action="fdssearch.aspx">
    <input type="hidden" name="__VIEWSTATE" value="VS_PAGE2" />
    <input type="hidden" name="__EVENTVALIDATION" value="EV_PAGE2" />
    <span>Showing Records 26 to 30 of 30</span>
    <table id="ContentPlaceHolder1_gvFDSSearch">
      <tr><th>Name</th><th>Agency</th><th>Board</th><th>Position</th><th>Year</th></tr>
      <tr><td>Nadia Chen</td><td>Union County</td><td>Board of County Commissioners</td><td>County Commissioner</td><td>2026</td></tr>
      <tr><td>Robert Brooks</td><td>Union County</td><td>Constitutional Office</td><td>Sheriff</td><td>2026</td></tr>
      <tr><td>Maria Alvarez</td><td>Hanover Township</td><td>Township Committee</td><td>Committeewoman</td><td>2026</td></tr>
    </table>
  </form>
</body></html>`;

describe('New Jersey DCA Local Finance Board FDS reader', () => {
  it('classifies elected municipal, county, and fire district seats while rejecting counsel, authorities, and planning boards', () => {
    expect(
      classifyNjFdsRecord({
        name: 'Alex Lawyer',
        agency: 'Westfield Town',
        board: 'Legal Department',
        position: 'Corporation Council',
        year: 2026,
      }),
    ).toBeNull();
    expect(
      classifyNjFdsRecord({
        name: 'Jane Smith',
        agency: 'Westfield Town',
        board: 'Planning Board',
        position: 'Mayor',
        year: 2026,
      }),
    ).toBeNull();
    expect(
      classifyNjFdsRecord({
        name: 'Pat Appointee',
        agency: 'Westfield Housing Authority',
        board: 'Housing Authority',
        position: 'Commissioner',
        year: 2026,
      }),
    ).toBeNull();
    expect(
      classifyNjFdsRecord({
        name: 'Sam Firefighter',
        agency: 'Woodbridge Township',
        board: 'Fire District #2',
        position: 'Fire Comissioner',
        year: 2026,
      }),
    ).toMatchObject({
      unitName: 'Woodbridge Fire District No. 2',
      unitKind: 'special_district',
      officeTitle: 'Fire Commissioner',
      maxSeats: 5,
    });
  });

  it('deduplicates amended filings and holds oversized fire boards above 5 members', () => {
    const parsed = parseNjFdsSearchHtml(PAGE_1_HTML, 2026);
    expect(parsed.showing).toEqual({ start: 1, end: 25, total: 30 });
    expect(parsed.maxPage).toBe(2);

    const overflow = Array.from({ length: 6 }, (_, i) => ({
      name: `Commissioner ${String.fromCharCode(65 + i)}person`,
      agency: 'Howell Township',
      board: 'Fire District No. 1',
      position: 'Fire Commissioner',
      year: 2026,
    }));
    const built = buildNjFdsDirectoryRows([...parsed.records, ...overflow], {
      sourceUrl: NJ_DCA_FDS_URL,
      readOn: '2026-12-24',
      filingYear: 2026,
    });
    expect(built.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Westfield', 'Council Member', 'Carlos Rivera'],
      ['Westfield', 'Mayor', 'Jane Smith'],
      ['Woodbridge Fire District No. 1', 'Fire Commissioner', 'Sam Firefighter'],
    ]);
    expect(built.unread.some((u) => u.includes('Howell Fire District No. 1'))).toBe(true);
  });

  it('streams WebForms GET, search POST, and Page$2 postback with transientStream: true', async () => {
    const bucket = createMemoryBucket();
    const requests: { method: string; body: string }[] = [];
    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      async stream(req, consume) {
        expect(req.transientStream).toBe(true);
        expect(req.url).toBe(NJ_DCA_FDS_URL);
        const method = req.method ?? 'GET';
        const bodyText = req.body ? Buffer.from(req.body).toString('utf8') : '';
        requests.push({ method, body: bodyText });

        let html = LANDING_HTML;
        if (method === 'POST' && bodyText.includes('Page%242')) {
          html = PAGE_2_HTML;
        } else if (method === 'POST') {
          html = PAGE_1_HTML;
        }
        const bytes = Buffer.from(html, 'utf8');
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
          finalUrl: req.url,
          status: 200,
          bytes: bytes.length,
          aborted: false,
        };
      },
    };

    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-24T12:00:00Z') });
    const res = await readNjDcaFds(ctx, { filingYear: 2026, agencyQueries: ['W'] });
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;

    expect(res.directory).toBe(NJ_DCA_FDS.key);
    expect(requests.map((r) => r.method)).toEqual(['GET', 'POST', 'POST']);
    expect(requests[1]?.body).toContain('txtAgency=W');
    expect(requests[1]?.body).toContain('ddYear=2026');
    expect(requests[2]?.body).toContain('__EVENTTARGET=ctl00%24ContentPlaceHolder1%24gvFDSSearch');
    expect(requests[2]?.body).toContain('__EVENTARGUMENT=Page%242');

    expect(res.rows.map((r) => [r.unit.name, r.unit.kind, r.officeTitle, r.holder?.full])).toEqual([
      ['Hanover', 'township', 'Township Committee Member', 'Maria Alvarez'],
      ['Union', 'county', 'County Commissioner', 'Nadia Chen'],
      ['Union', 'county', 'Sheriff', 'Robert Brooks'],
      ['Westfield', 'town', 'Council Member', 'Carlos Rivera'],
      ['Westfield', 'town', 'Mayor', 'Jane Smith'],
      [
        'Woodbridge Fire District No. 1',
        'special_district',
        'Fire Commissioner',
        'Sam Firefighter',
      ],
    ]);
    expect(res.rows.every((r) => r.asOf === '2026-04-30')).toBe(true);
  });

  it('keeps 2026 filings on Jan 1 rollover until 2027 reaches at least 80% as many filers', async () => {
    const empty2027Html = `<!doctype html><html><body>
      <form method="post" action="fdssearch.aspx">
        <input type="hidden" name="__VIEWSTATE" value="VS_2027" />
        <span>Showing Records 1 to 1 of 1</span>
        <table id="ContentPlaceHolder1_gvFDSSearch">
          <tr><th>Name</th><th>Agency</th><th>Board</th><th>Position</th><th>Year</th></tr>
          <tr><td>Early Filer</td><td>Westfield Town</td><td>Governing Body</td><td>Mayor</td><td>2027</td></tr>
        </table>
      </form>
    </body></html>`;
    const full2027Html = PAGE_1_HTML.replaceAll('2026', '2027');
    const makeCtx = (html2027: string) => {
      const bucket = createMemoryBucket();
      const fetcher: Fetcher = {
        ...fakeFetcher(bucket, {}),
        async stream(req, consume) {
          const method = req.method ?? 'GET';
          const bodyText = req.body ? Buffer.from(req.body).toString('utf8') : '';
          let html = LANDING_HTML;
          if (method === 'POST' && bodyText.includes('ddYear=2027')) {
            html = bodyText.includes('Page%242')
              ? PAGE_2_HTML.replaceAll('2026', '2027')
              : html2027;
          } else if (method === 'POST' && bodyText.includes('ddYear=2026')) {
            html = bodyText.includes('Page%242') ? PAGE_2_HTML : PAGE_1_HTML;
          }
          const bytes = Buffer.from(html, 'utf8');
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
            finalUrl: req.url,
            status: 200,
            bytes: bytes.length,
            aborted: false,
          };
        },
      };
      return fixtureContext({ bucket, fetcher, now: new Date('2027-01-01T12:00:00Z') });
    };

    // 1 filer in 2027 vs 6 filers in 2026 (< 80%) -> keeps 2026 filings.
    const keptPrior = await readNjDcaFds(makeCtx(empty2027Html), { agencyQueries: ['W'] });
    expect(keptPrior.kind).toBe('ok');
    if (keptPrior.kind !== 'ok') return;
    expect(keptPrior.rows).toHaveLength(6);
    expect(keptPrior.rows.every((r) => r.asOf === '2026-04-30')).toBe(true);

    // 6 filers in 2027 vs 6 filers in 2026 (>= 80%) -> switches to 2027 filings.
    const rolledOver = await readNjDcaFds(makeCtx(full2027Html), { agencyQueries: ['W'] });
    expect(rolledOver.kind).toBe('ok');
    if (rolledOver.kind !== 'ok') return;
    expect(rolledOver.rows).toHaveLength(6);
    expect(rolledOver.rows.every((r) => r.asOf === '2027-04-30')).toBe(true);
  });
});
