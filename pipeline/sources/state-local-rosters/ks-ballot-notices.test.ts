import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  KS_BALLOT_NOTICES,
  KS_BALLOT_NOTICE_BASIS,
  extractCandidateName,
  isKsBallotDeclinedSeat,
  ksNoticeColumnLines,
  normalizeKsTownshipName,
  parseKsBallotNoticeDocument,
  parseKsPublicNoticesSearchHtml,
  readKsBallotNotices,
  type PdfSpanItem,
} from './ks-ballot-notices.ts';

describe('Kansas printed ballot notices (township clerks)', () => {
  it('normalizes numbered townships including Number 8, word numbers, and # forms', () => {
    expect(normalizeKsTownshipName('Township 8')).toBe('Number 8');
    expect(normalizeKsTownshipName('Township #8 Clerk')).toBe('Number 8');
    expect(normalizeKsTownshipName('Township No. 8')).toBe('Number 8');
    expect(normalizeKsTownshipName('Township Eight Clerk')).toBe('Number 8');
    expect(normalizeKsTownshipName('Number 8')).toBe('Number 8');
    expect(normalizeKsTownshipName('#8')).toBe('Number 8');
    expect(normalizeKsTownshipName('Eighth Township')).toBe('Number 8');
    expect(normalizeKsTownshipName('LACROSSE-BROOKDALE #1 TOWNSHIP')).toBe('La Crosse-Brookdale');
    expect(normalizeKsTownshipName('CHARLESTION TOWNSHIP')).toBe('Charleston');
    expect(normalizeKsTownshipName('St. Bridget Township')).toBe('St Bridget');
  });

  it('strips street addresses, PO boxes, towns, and parties while keeping surnames like Ward and Hall', () => {
    expect(extractCandidateName('Alex Ward, 123 Main St, Example, KS 66000, Republican')).toBe(
      'Alex Ward',
    );
    expect(extractCandidateName('Jordan Blake 456 Oak Rd., Example KS 66000, Democratic')).toBe(
      'Jordan Blake',
    );
    expect(extractCandidateName('Sam Hall, Republican')).toBe('Sam Hall');
    expect(extractCandidateName('Oak Ave, Example, KS 66000')).toBeNull();
    expect(extractCandidateName('Pine Rd., Sample, KS 66000')).toBeNull();
    expect(extractCandidateName('No Candidate Filed')).toBeNull();
    expect(extractCandidateName('4-yr Term: No Filings')).toBeNull();
  });

  it('excludes Linn township (Washington County), contested races, empty filings, and pre-handover dates', () => {
    const lines = [
      'NOTICE OF GENERAL ELECTION',
      'Washington County – November 3, 2026',
      'BARNES TOWNSHIP CLERK',
      'Democratic:',
      'Republican: MORGAN RIVERA, BARNES',
      'Libertarian:',
      'LINN TOWNSHIP CLERK',
      'Democratic:',
      'Republican: CASEY PARKER, LINN',
      'Libertarian:',
      'GRANT TOWNSHIP CLERK',
      'Democratic:',
      'Republican:',
      'KICKAPOO TOWNSHIP CLERK',
      'Democratic: ALEX SMITH, HANOVER',
      'Republican: JORDAN JONES, HANOVER',
      'Washington County Clerk/Election Officer',
    ];
    const url = 'https://kansaspublicnotices.com/KSLegals/2026/31762-2026-10-01_1002.pdf';

    // Before statutory handover (2027-01-11): NEVER qualifies any clerk.
    const before = parseKsBallotNoticeDocument({
      lines,
      url,
      readOn: '2027-01-10',
      today: '2027-01-10',
    });
    expect(before.flatMap((n) => n.rows)).toEqual([]);

    // On handover day (2027-01-11): qualifies Barnes only; Linn declined, Grant empty, Kickapoo contested.
    const onHandover = parseKsBallotNoticeDocument({
      lines,
      url,
      readOn: '2027-01-11',
      today: '2027-01-11',
    });
    expect(onHandover).toHaveLength(1);
    const notice = onHandover[0];
    expect(notice).toBeDefined();
    if (!notice) return;
    expect(notice.noticeCounty).toBe('Washington');
    expect(notice.paperDate).toBe('2026-10-01');
    expect(notice.skippedDeclined).toBe(1);
    expect(notice.skippedEmpty).toBe(1);
    expect(notice.skippedContested).toBe(1);
    expect(notice.rows).toHaveLength(1);
    expect(notice.rows[0]).toMatchObject({
      directory: KS_BALLOT_NOTICES.key,
      unit: { kind: 'township', state: 'KS', name: 'Barnes', county: 'Washington' },
      officeTitle: 'Clerk',
      termStart: '2027-01-11',
      termEnd: '2031-01-12',
      asOf: '2026-10-01',
      readOn: '2027-01-11',
      holder: { full: 'Morgan Rivera', first: 'Morgan', last: 'Rivera' },
    });
    expect(notice.rows[0]?.quote).toContain(KS_BALLOT_NOTICE_BASIS);
    expect(notice.rows[0]?.quote).toContain('2026-10-01');
    expect(isKsBallotDeclinedSeat('Washington', 'Linn')).toBe(true);
    expect(isKsBallotDeclinedSeat('Washington', 'Barnes')).toBe(false);
  });

  it('refuses to treat a contest as unopposed when a second candidate line fails name parsing (e.g. Lane, Judge, Box)', () => {
    const lines = [
      'NOTICE OF GENERAL ELECTION',
      'Washington County – November 3, 2026',
      'BARNES TOWNSHIP CLERK',
      'Democratic:',
      'Republican: MORGAN RIVERA, EXAMPLE',
      'CLIFTON TOWNSHIP CLERK',
      'Democratic: TAYLOR BROOKS, EXAMPLE',
      'Republican: JORDAN LANE, EXAMPLE',
      'GRANT TOWNSHIP CLERK',
      'Democratic: AVERY ELLIS, EXAMPLE',
      'Republican: SAM JUDGE, EXAMPLE',
      'HANOVER TOWNSHIP CLERK',
      'Democratic: RILEY QUINN, EXAMPLE',
      'Republican: CASEY BOX, EXAMPLE',
      'Washington County Clerk/Election Officer',
    ];
    const parsed = parseKsBallotNoticeDocument({
      lines,
      url: 'https://kansaspublicnotices.com/KSLegals/2026/31762-2026-10-01_1002.pdf',
      readOn: '2027-01-12',
      today: '2027-01-12',
    });
    expect(parsed).toHaveLength(1);
    // Only Barnes is genuinely unopposed; Clifton, Grant, and Hanover each had an unreadable
    // second candidate line and must NOT seat the first candidate as "only candidate on the ballot".
    expect(parsed[0]?.rows.map((r) => [r.unit.name, r.holder?.full])).toEqual([
      ['Barnes', 'Morgan Rivera'],
    ]);
    expect(parsed[0]?.skippedContested).toBe(3);

    // Same guard for bare-line ballot layouts (no party prefix) with surname Lane or St. John.
    const bareLines = [
      'NOTICE OF GENERAL ELECTION',
      'Official General Ballot of Decatur County, Kansas',
      'FOR ALTORY TOWNSHIP CLERK',
      'Taylor Brooks',
      'Jordan Lane',
      'FOR DRESDEN TOWNSHIP CLERK',
      'Jamie Ellis',
      'Pat St. John',
      'FOR FINLEY TOWNSHIP CLERK',
      'Quinn Foster',
      'Alex Mercer, Decatur County Clerk/County Election Officer',
    ];
    const bareParsed = parseKsBallotNoticeDocument({
      lines: bareLines,
      url: 'https://kansaspublicnotices.com/KSLegals/2026/30886-2026-10-14_1005.pdf',
      readOn: '2027-01-12',
      today: '2027-01-12',
    });
    expect(bareParsed[0]?.rows.map((r) => [r.unit.name, r.holder?.full])).toEqual([
      ['Finley', 'Quinn Foster'],
    ]);
    expect(bareParsed[0]?.skippedContested).toBe(2);
  });

  it('guards against newspaper county != notice county on cross-county and dual-county pages', () => {
    const decaturLines = [
      'NOTICE OF GENERAL ELECTION',
      'Official General Ballot of Decatur County, Kansas',
      'FOR ALTORY TOWNSHIP CLERK',
      'Taylor Brooks',
      'FOR DRESDEN TOWNSHIP CLERK',
      'Robin Carter',
      'FOR FINLEY TOWNSHIP CLERK',
      'Jamie Ellis',
      'Alex Mercer, Decatur County Clerk/County Election Officer',
    ];
    const parsed = parseKsBallotNoticeDocument({
      lines: decaturLines,
      url: 'https://kansaspublicnotices.com/KSLegals/2026/30886-2026-10-14_1005.pdf',
      paperCounty: 'Sherman',
      readOn: '2027-01-11',
      today: '2027-01-11',
    });
    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.noticeCounty).toBe('Decatur');
    expect(parsed[0]?.paperCounty).toBe('Sherman');
    expect(parsed[0]?.crossCountyPaper).toBe(true);
    expect(parsed[0]?.rows.map((r) => [r.unit.county, r.unit.name, r.holder?.full])).toEqual([
      ['Decatur', 'Altory', 'Taylor Brooks'],
      ['Decatur', 'Dresden', 'Robin Carter'],
      ['Decatur', 'Finley', 'Jamie Ellis'],
    ]);

    // Notice lacking any county name in text MUST NOT fall back to newspaper county.
    const noCounty = parseKsBallotNoticeDocument({
      lines: [
        'NOTICE OF GENERAL ELECTION',
        'FOR ALTORY TOWNSHIP CLERK',
        'Taylor Brooks',
        'FOR DRESDEN TOWNSHIP CLERK',
        'Robin Carter',
        'FOR FINLEY TOWNSHIP CLERK',
        'Jamie Ellis',
      ],
      url: 'https://kansaspublicnotices.com/KSLegals/2026/30886-2026-10-14_1005.pdf',
      paperCounty: 'Sherman',
      readOn: '2027-01-11',
      today: '2027-01-11',
    });
    expect(noCounty).toEqual([]);
  });

  it('parses numbered townships (Morris word numbers, Rooks # numbers) and skips township treasurers', () => {
    const morrisLines = [
      'NOTICE OF GENERAL ELECTION',
      'Morris County Election Officer',
      'Township Two Clerk – No candidate',
      'Township Five Clerk – Jamie Porter, Example Republican',
      'Township Eight Clerk – Avery Collins, Example Republican',
      'Township Nine Clerk – Dana M. Bennett, Sample Republican',
      'Lincoln Township Treasurer',
      'Devon Grant Republican',
    ];
    const parsed = parseKsBallotNoticeDocument({
      lines: morrisLines,
      url: 'https://kansaspublicnotices.com/KSLegals/2026/31138-2026-10-01_1001.pdf',
      readOn: '2027-01-11',
      today: '2027-01-11',
    });
    expect(parsed[0]?.rows.map((r) => [r.unit.name, r.holder?.full])).toEqual([
      ['Number 5', 'Jamie Porter'],
      ['Number 8', 'Avery Collins'],
      ['Number 9', 'Dana M. Bennett'],
    ]);
  });

  it('restores multi-column PDF spans left-to-right before reading lines', () => {
    const spans: PdfSpanItem[] = [
      { x: 30, y: 700, w: 120, str: 'NOTICE OF GENERAL ELECTION' },
      { x: 30, y: 680, w: 110, str: 'Morris County Election Officer' },
      { x: 30, y: 660, w: 110, str: 'Township Eight Clerk –' },
      { x: 30, y: 645, w: 110, str: 'Avery Collins, Example Republican' },
      { x: 300, y: 700, w: 120, str: 'Township Nine Clerk –' },
      { x: 300, y: 680, w: 120, str: 'Dana M. Bennett, Sample Republican' },
    ];
    const lines = ksNoticeColumnLines(spans);
    expect(lines).toEqual([
      'NOTICE OF GENERAL ELECTION',
      'Morris County Election Officer',
      'Township Eight Clerk –',
      'Avery Collins, Example Republican',
      'Township Nine Clerk –',
      'Dana M. Bennett, Sample Republican',
    ]);
  });

  it('parses kansaspublicnotices.com search HTML cards with publication date and paper county', () => {
    const html = `
      <input type='hidden' name='pubid0' value='30886'>
      <input type='hidden' name='pubdate0' value='2026-10-14'>
      <input type='hidden' name='filename0' value='30886-2026-10-14_1005.pdf'>
      <input type='hidden' name='link0' value='https://kansaspublicnotices.com/KSLegals/2026/30886-2026-10-14_1005.pdf'>
      <div class="row">
        <div class="col-12">
          <div class="row">
            <div class="col-8">
              <b>High Plains News</b><small>10/14/2026</small><br />
              Goodland, KS <b>County:</b> Sherman
            </div>
          </div>
          <div class="row">
            <div class="col-12" id="synopsis0">
              <span class="excerpt">Official General Ballot of Decatur County, Kansas. Township Clerk.</span>
            </div>
          </div>
        </div>
      </div>
    `;
    expect(parseKsPublicNoticesSearchHtml(html)).toEqual([
      {
        pubId: '30886',
        paperDate: '2026-10-14',
        filename: '30886-2026-10-14_1005.pdf',
        url: 'https://kansaspublicnotices.com/KSLegals/2026/30886-2026-10-14_1005.pdf',
        paperName: 'High Plains News',
        paperCounty: 'Sherman',
        excerpt: 'Official General Ballot of Decatur County, Kansas. Township Clerk.',
      },
    ]);
  });

  it('readKsBallotNotices returns empty before Jan 11 handover and parses fetched notice on Jan 11', async () => {
    const txt = [
      'NOTICE OF GENERAL ELECTION',
      'State of Kansas County of Ellis, ss:',
      'COUNTY AND TOWNSHIP OFFICES',
      'Township Clerk',
      'Big Creek Twp Clerk - Riley Foster, 123 Main St, Example, KS 66000 - Republican',
      'Buckeye Twp Clerk - Morgan A Vance, 456 Oak Ave, Example, KS 66000 - Republican',
      'Freedom Twp Clerk - Casey Reed, 789 Pine Rd, Sample, KS 66000 - Republican',
      'Done at my office in Ellis County, State of Kansas.',
    ].join('\n');
    const feed = {
      county: 'Ellis',
      paper: 'Example County News',
      paperDate: '2026-10-03',
      url: 'https://kansaspublicnotices.com/KSLegals/2026/31288-2026-10-03_1001.txt',
    };
    const makeCtx = (today: string): RunContext =>
      ({
        today,
        fetcher: {
          stream: async (
            req: { url: string },
            handler: (body: AsyncIterable<Uint8Array>) => Promise<'done' | 'abort'>,
          ) => {
            async function* chunks() {
              await Promise.resolve();
              yield Buffer.from(txt, 'utf8');
            }
            await handler(chunks());
            return { kind: 'streamed', status: 200, finalUrl: req.url, aborted: false };
          },
        },
      }) as unknown as RunContext;

    const pre = await readKsBallotNotices(makeCtx('2027-01-10'), { feeds: [feed] });
    expect(pre.kind).toBe('ok');
    if (pre.kind === 'ok') expect(pre.rows).toEqual([]);

    const post = await readKsBallotNotices(makeCtx('2027-01-11'), { feeds: [feed] });
    expect(post.kind).toBe('ok');
    if (post.kind === 'ok') {
      expect(
        post.rows.map((r) => [r.unit.county, r.unit.name, r.holder?.full, r.party, r.asOf]),
      ).toEqual([
        ['Ellis', 'Big Creek', 'Riley Foster', 'Republican', '2026-10-03'],
        ['Ellis', 'Buckeye', 'Morgan A Vance', 'Republican', '2026-10-03'],
        ['Ellis', 'Freedom', 'Casey Reed', 'Republican', '2026-10-03'],
      ]);
    }
  });
});
