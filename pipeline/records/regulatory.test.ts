import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { s09Context, scriptFetcher } from '../__fixtures__/s09/zz-s09.ts';
import type { Answer } from '../__fixtures__/s09/zz-s09.ts';
import { LegistarClientsFileSchema, loadSources } from '../lib/data-files.ts';
import type { SourceEntry } from '../lib/data-files.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { buildHolderIndex } from './executive-holders.ts';
import {
  REGULATORY_FEEDS,
  RegulatoryRecordSchema,
  RegulatoryReportSchema,
  buildCountyExecutiveVetoes,
  buildRegulatoryOutput,
  feedRegistration,
  groundedIn,
  isGovernmentHost,
  officialUrl,
  pageText,
  parseAkGovernorOrders,
  parseAlGovernorOrders,
  parseArGovernorOrders,
  parseAzGovernorOrders,
  parseCaGovernorOrders,
  parseCtGovernorOrders,
  parseDeGovernorOrders,
  parseDotDate,
  parseFlGovernorOrders,
  parseHiGovernorOrders,
  parseIdGovernorOrders,
  parseIlGovernorOrderLinks,
  parseIlGovernorOrderPage,
  parseIsoSlashDate,
  parseMdGovernorOrders,
  parseMeGovernorOrders,
  parseMoGovernorOrders,
  parseMonthDate,
  parseNcGovernorOrders,
  parseNjGovernorOrders,
  parseNvGovernorOrderLinks,
  parseNvGovernorOrderPage,
  parseNyGovernorOrders,
  parseRssDate,
  parseRssReleases,
  parseScGovernorOrders,
  parseSdPucOrders,
  parseShortDate,
  parseTxAgOpinions,
  parseUsSlashDate,
  parseUtGovernorOrders,
  parseVaGovernorOrders,
  parseVtGovernorOrders,
  parseWaGovernorOrders,
  parseWiGovernorOrders,
  parseWvGovernorOrders,
  readFeed,
  readRegulatoryFeeds,
  verifyPage,
} from './regulatory.ts';
import type { FeedRead, RegulatoryFeed } from './regulatory.ts';

const NOW = '2026-12-22T06:00:00.000Z';
const WINDOW = { from: '2018-01-01', today: '2026-12-22' };

function feed(id: string): RegulatoryFeed {
  const found = REGULATORY_FEEDS.find((entry) => entry.id === id);
  if (found === undefined) throw new Error(`no feed ${id}`);
  return found;
}

const NY = feed('ny-governor-executive-orders');
const TX = feed('tx-ag-opinions');
const CA = feed('ca-ag-press-releases');
const SD = feed('sd-puc-electric-orders');

// --- fixture pages: each mirrors its host's markup; every title and number is made up ---

function nyCard(o: { heading: string; href: string; date: string; pdf: string | null }): string {
  return `<div class="views-row"><article class="node node--type-executive-order node--view-mode-filter-frame">
  <div class="content-wrapper"><div class="content-category"> Executive Order </div>
  <h3 class="content-title"><a href="${o.href}" rel="bookmark"> <span>${o.heading}</span>
 </a></h3>
  <div class="content-dates"><span class="text-proxima text-extra-bold"> ${o.date} </span>
  <span> | 01:20 PM EDT </span></div>
  <div class="content-document">${
    o.pdf === null
      ? ''
      : `<a href="${o.pdf}" aria-label="Download"><span>DOWNLOAD EXECUTIVE ORDER</span></a>`
  }</div></div></article></div>`;
}

function nyPage(cards: string[]): string {
  return `<!DOCTYPE html><html><head><title>Executive Orders</title><script>var x = "No. 999: Not On Page";</script></head>
<body><main>${cards.join('\n')}</main></body></html>`;
}

const NY_PAGE_0 = nyPage([
  nyCard({
    heading: 'No. 901: Declaring a Fixture Disaster Emergency in the County of Testing',
    href: '/executive-order/no-901-declaring-fixture-disaster-emergency',
    date: 'Oct 05, 2026',
    pdf: '/sites/default/files/2026-10/eo_901.pdf',
  }),
  nyCard({
    heading: 'No. 900.1: Extending the Fixture Emergency',
    href: '/executive-order/no-9001-extending-fixture-emergency',
    date: 'Sep 01, 2025',
    // A document on another host: dropped from the act, never stored.
    pdf: 'https://files.example.com/eo_900.1.pdf',
  }),
  // A card whose heading has no order number: counted, not listed.
  nyCard({
    heading: 'Fixture Statement on Orders',
    href: '/executive-order/fixture-statement',
    date: 'Aug 01, 2025',
    pdf: null,
  }),
]);

const NY_PAGE_1 = nyPage([
  nyCard({
    heading: 'No. 899: Continuing a Fixture Board',
    href: '/executive-order/no-899-continuing-fixture-board',
    date: 'Mar 10, 2017',
    pdf: null,
  }),
]);

const TX_PAGE = `<html><body><h3>Most Recent Opinions</h3>
<div class="sidebar-ag-opinion-content">
  <div class="sidebar-ag-opinion-casenum"><h4><a href="/opinions/fixture/kp-9001"><span>KP-9001</span></a></h4></div>
  <div class="sidebar-ag-opinion-casedate"> December 21, 2026 </div>
  <div class="sidebar-ag-opinion-text"><p>A fixture county owns fixture parkland for purposes of a fixture code section.</p></div>
  <div class="sidebar-ag-opinion-casenum"><div class="sidebar-group"><h5>Opinion PDF</h5>
  <p><a href="/sites/default/files/opinion-files/opinion/2026/kp-9001.pdf" type="application/pdf">kp-9001.pdf</a></p></div></div>
</div>
<div class="sidebar-ag-opinion-content">
  <div class="sidebar-ag-opinion-casenum"><h4><a href="/opinions/fixture/kp-9000"><span>KP-9000</span></a></h4></div>
  <div class="sidebar-ag-opinion-casedate"> Someday </div>
  <div class="sidebar-ag-opinion-text"><p>An opinion with no readable date.</p></div>
</div></body></html>`;

const CA_FEED = `<?xml version="1.0" encoding="utf-8" ?><rss version="2.0"><channel>
<title>Fixture Attorney General - Press Releases</title><link>https://oag.ca.gov/news</link>
<item><title>Attorney General Fixture Sues Fixture Corp. for Unlawful Fixture Fees</title>
<link>https://oag.ca.gov/news/press-releases/attorney-general-fixture-sues-fixture-corp</link>
<description>&lt;p&gt;Contact: (000) 000-0000, the fixture press office&lt;/p&gt;</description>
<pubDate>Mon, 21 Dec 2026 12:00:00 -0800</pubDate></item>
<item><title>Attorney General Fixture Shares Fixture Holiday Tips</title>
<link>https://oag.ca.gov/news/press-releases/attorney-general-fixture-shares-tips</link>
<pubDate>Fri, 18 Dec 2026 12:00:00 -0800</pubDate></item>
<item><title>Attorney General Fixture Secures Settlement With Fixture Lender</title>
<link>http://oag.ca.gov/news/press-releases/attorney-general-fixture-secures-settlement</link>
<pubDate>Thu, 17 Dec 2026 12:00:00 -0800</pubDate></item>
</channel></rss>`;

const SD_PAGE_URL = 'https://puc.sd.gov/orders/electric/2026/default.aspx';
const SD_PAGE = `<html><body><h2>2026 Electric Orders</h2>
<a href="/commission/dockets/electric/2026/stray.pdf">01/02/26 - Order Before Any Docket</a>
<p><a href="../../../Dockets/Electric/2025/EL25-901.aspx">EL25-901 - In the Matter of the Fixture Application for a Fixture Tariff</a></p>
<p><a href="/commission/dockets/electric/2025/el25-901/EL25-901Tariff.pdf">01/29/26 - Order Approving Fixture Tariff Revisions</a></p>
<p><a href="/commission/dockets/electric/2025/el25-901/EL25-901Blank.pdf"> </a></p>
<p><a href="/commission/dockets/electric/2025/el25-901/EL25-901Old.pdf">12/30/25 - Order Dated In Another Year</a></p>
</body></html>`;

// --- the fixture holder index: one office of each kind, made-up keys ---

const GOVERNOR_NY = 'ny-governor';
const AG_TX = 'tx-attorney-general';
const AG_CA = 'ca-attorney-general';
const PUC_SD = ['sd-public-utilities-commission-1', 'sd-public-utilities-commission-2'];
const COUNTY_EXECUTIVE = 'fixture-county-md-county-executive';
const PERSON_GOVERNOR = 'fixture:person:governor-ny';
const PERSON_AG_TX = 'fixture:person:ag-tx';

function index() {
  return buildHolderIndex({
    fullVersion: 'zz-fixture-full',
    people: [
      { source_key: PERSON_GOVERNOR, name: 'Fixture Governor' },
      { source_key: PERSON_AG_TX, name: 'Fixture Attorney' },
      { source_key: 'fixture:person:county-executive', name: 'Fixture Executive' },
    ],
    officeholders: [
      { office_key: GOVERNOR_NY, person_key: PERSON_GOVERNOR, since: '2021-08-24', until: null },
      { office_key: AG_TX, person_key: PERSON_AG_TX, since: '2015-01-05', until: null },
      {
        office_key: COUNTY_EXECUTIVE,
        person_key: 'fixture:person:county-executive',
        since: '2018-12-03',
        until: null,
      },
    ],
    offices: [
      { source_key: GOVERNOR_NY, office_type_id: 'governor', jurisdiction_key: 'state:NY' },
      { source_key: AG_TX, office_type_id: 'attorney-general', jurisdiction_key: 'state:TX' },
      { source_key: AG_CA, office_type_id: 'attorney-general', jurisdiction_key: 'state:CA' },
      ...PUC_SD.map((key) => ({
        source_key: key,
        office_type_id: 'utility-commission',
        jurisdiction_key: 'state:SD',
      })),
      {
        source_key: COUNTY_EXECUTIVE,
        office_type_id: 'county-executive',
        jurisdiction_key: 'census:990024',
      },
      {
        source_key: 'fixture-county-md-council',
        office_type_id: 'county-commission',
        jurisdiction_key: 'census:990024',
      },
      {
        source_key: 'fixture-city-md-mayor',
        office_type_id: 'mayor',
        jurisdiction_key: 'census:990025',
      },
    ],
    jurisdictions: [
      { source_key: 'state:NY', kind: 'state', name: 'New York', state: 'NY' },
      { source_key: 'state:TX', kind: 'state', name: 'Texas', state: 'TX' },
      { source_key: 'state:CA', kind: 'state', name: 'California', state: 'CA' },
      { source_key: 'state:SD', kind: 'state', name: 'South Dakota', state: 'SD' },
      { source_key: 'census:990024', kind: 'county', name: 'Fixture County', state: 'MD' },
      { source_key: 'census:990025', kind: 'city', name: 'Fixture City', state: 'MD' },
    ],
  });
}

const HTML = 'text/html; charset=utf-8';

function harness(script: (url: URL) => Answer | undefined) {
  const bucket = createMemoryBucket();
  const fetcher = scriptFetcher(bucket, (req) => script(new URL(req.url)));
  return { ctx: s09Context(bucket, fetcher, { now: NOW }), fetcher };
}

let sourcesCache: Promise<readonly SourceEntry[]> | null = null;
function sources(): Promise<readonly SourceEntry[]> {
  sourcesCache ??= loadSources();
  return sourcesCache;
}

describe('official hosts', () => {
  it('a government host is a .gov name or a state .us name, nothing else', () => {
    expect(isGovernmentHost('www.governor.ny.gov')).toBe(true);
    expect(isGovernmentHost('puc.sd.gov')).toBe(true);
    expect(isGovernmentHost('www.co.fixture.md.us')).toBe(true);
    expect(isGovernmentHost('www.flgov.com')).toBe(true);
    expect(isGovernmentHost('governor.ny.gov.example.com')).toBe(false);
    expect(isGovernmentHost('example.com')).toBe(false);
    expect(isGovernmentHost('gov')).toBe(false);
    expect(isGovernmentHost('fixture.us')).toBe(false);
  });

  it('a stored link is https on one of the feed hosts, resolved against its page', () => {
    const base = 'https://www.governor.ny.gov/executiveorders?page=1';
    expect(officialUrl('/executive-order/no-1#top', base, NY.hosts)).toBe(
      'https://www.governor.ny.gov/executive-order/no-1',
    );
    // http on an official host is the same resource over https (the fetcher upgrades it).
    expect(officialUrl('http://oag.ca.gov/news/a', base, CA.hosts)).toBe(
      'https://oag.ca.gov/news/a',
    );
    expect(officialUrl('https://governor.ny.gov/executive-order/no-1', base, NY.hosts)).toBeNull();
    expect(officialUrl('https://www.governor.ny.gov.example.com/x', base, NY.hosts)).toBeNull();
    expect(officialUrl('https://user:pw@www.governor.ny.gov/x', base, NY.hosts)).toBeNull();
    expect(officialUrl('javascript:alert(1)', base, NY.hosts)).toBeNull();
    expect(officialUrl('mailto:press-office', base, NY.hosts)).toBeNull();
    // A feed whose own host list holds a non-government host never stores a link on it.
    expect(officialUrl('https://example.com/a', base, ['example.com'])).toBeNull();
  });

  it('every feed is registered in data/sources.yaml with the same hosts, all government hosts', async () => {
    const entries = await sources();
    for (const entry of REGULATORY_FEEDS) {
      expect(feedRegistration(entry, entries), entry.id).toBe('registered');
      const registered = entries.find((source) => source.id === entry.id);
      expect(registered?.state).toBe(entry.state);
      expect(registered?.terms_read_on).not.toBeNull();
      expect(registered?.robots_checked_on).not.toBeNull();
      for (const page of entry.pages(WINDOW)) {
        expect(officialUrl(page, page, entry.hosts), page).toBe(page);
      }
    }
  });

  it('a feed with no register entry, other hosts, or a non-government host is not registered', async () => {
    const entries = await sources();
    expect(feedRegistration({ ...NY, id: 'zz-fixture-unregistered' }, entries)).toBe(
      'unregistered',
    );
    expect(feedRegistration({ ...NY, hosts: ['governor.ny.gov'] }, entries)).toBe('hosts_differ');
    const ny = entries.find((source) => source.id === NY.id);
    if (ny === undefined) throw new Error('no entry');
    const offGov = [{ ...ny, hosts: ['www.governor-ny.example.com'] }];
    expect(feedRegistration({ ...NY, hosts: ['www.governor-ny.example.com'] }, offGov)).toBe(
      'not_government',
    );
    expect(feedRegistration(NY, [{ ...ny, forbidden: true }])).toBe('unregistered');
  });
});

describe('dates as written', () => {
  it('reads each page format and refuses what is not a date', () => {
    expect(parseMonthDate('Oct 05, 2026')).toBe('2026-10-05');
    expect(parseMonthDate('December 21, 2026')).toBe('2026-12-21');
    expect(parseMonthDate('Sept. 5, 2026')).toBe('2026-09-05');
    expect(parseMonthDate('Feb 30, 2026')).toBeNull();
    expect(parseMonthDate('Someday')).toBeNull();
    expect(parseRssDate('Mon, 21 Dec 2026 23:30:00 -0800')).toBe('2026-12-21');
    expect(parseRssDate('21 Dec 2026')).toBe('2026-12-21');
    expect(parseRssDate('2026-12-21')).toBeNull();
    expect(parseShortDate('01/28/26', 2026)).toBe('2026-01-28');
    // A date of another year on a year's page is not that page's order.
    expect(parseShortDate('12/30/25', 2026)).toBeNull();
    expect(parseShortDate('13/01/26', 2026)).toBeNull();
  });
});

describe('page parsers', () => {
  it('the governor of New York list gives number, title, date, page and PDF per card', () => {
    const page = parseNyGovernorOrders(NY_PAGE_0, 'https://www.governor.ny.gov/executiveorders');
    expect(page.skipped).toEqual({ order_heading_unread: 1 });
    expect(page.acts).toEqual([
      {
        number: '901',
        identifier: 'No. 901',
        docket: null,
        title: 'Declaring a Fixture Disaster Emergency in the County of Testing',
        actionText: 'No. 901: Declaring a Fixture Disaster Emergency in the County of Testing',
        dateText: 'Oct 05, 2026',
        date: '2026-10-05',
        url: 'https://www.governor.ny.gov/executive-order/no-901-declaring-fixture-disaster-emergency',
        documentUrl: 'https://www.governor.ny.gov/sites/default/files/2026-10/eo_901.pdf',
      },
      {
        number: '900.1',
        identifier: 'No. 900.1',
        docket: null,
        title: 'Extending the Fixture Emergency',
        actionText: 'No. 900.1: Extending the Fixture Emergency',
        dateText: 'Sep 01, 2025',
        date: '2025-09-01',
        url: 'https://www.governor.ny.gov/executive-order/no-9001-extending-fixture-emergency',
        documentUrl: 'https://files.example.com/eo_900.1.pdf',
      },
    ]);
  });

  it('a heading written without the period after No keeps its identifier as written', () => {
    const page = parseNyGovernorOrders(
      nyPage([
        nyCard({
          heading: 'No 62: Establishing a Fixture Moratorium',
          href: '/executive-order/no-62-establishing-fixture-moratorium',
          date: 'Jul 14, 2026',
          pdf: null,
        }),
      ]),
      'https://www.governor.ny.gov/executiveorders',
    );
    expect(page.acts.map((act) => [act.number, act.identifier, act.title])).toEqual([
      ['62', 'No 62', 'Establishing a Fixture Moratorium'],
    ]);
  });

  it('the Texas opinions page gives each opinion with a readable number and date', () => {
    const page = parseTxAgOpinions(TX_PAGE, 'https://www.texasattorneygeneral.gov/opinions');
    expect(page.skipped).toEqual({ opinion_date_unread: 1 });
    expect(page.acts).toEqual([
      {
        number: 'KP-9001',
        identifier: 'KP-9001',
        docket: null,
        title: 'A fixture county owns fixture parkland for purposes of a fixture code section.',
        actionText: 'KP-9001',
        dateText: 'December 21, 2026',
        date: '2026-12-21',
        url: 'https://www.texasattorneygeneral.gov/opinions/fixture/kp-9001',
        documentUrl:
          'https://www.texasattorneygeneral.gov/sites/default/files/opinion-files/opinion/2026/kp-9001.pdf',
      },
    ]);
  });

  it('a release feed keeps enforcement releases only and never reads a description', () => {
    const page = parseRssReleases(CA_FEED, 'https://oag.ca.gov/news/feed', CA.include);
    expect(page.skipped).toEqual({ release_not_enforcement: 1 });
    expect(page.acts.map((act) => [act.title, act.date, act.dateText, act.url])).toEqual([
      [
        'Attorney General Fixture Sues Fixture Corp. for Unlawful Fixture Fees',
        '2026-12-21',
        '21 Dec 2026',
        'https://oag.ca.gov/news/press-releases/attorney-general-fixture-sues-fixture-corp',
      ],
      [
        'Attorney General Fixture Secures Settlement With Fixture Lender',
        '2026-12-17',
        '17 Dec 2026',
        'http://oag.ca.gov/news/press-releases/attorney-general-fixture-secures-settlement',
      ],
    ]);
    expect(JSON.stringify(page.acts)).not.toContain('000-0000');
    expect(JSON.stringify(page.acts)).not.toContain('Contact');
  });

  it('the commission page ties each order to the docket listed before it', () => {
    const page = parseSdPucOrders(SD_PAGE, SD_PAGE_URL);
    expect(page.skipped).toEqual({
      order_date_unread: 1,
      order_link_unread: 1,
      order_without_docket: 1,
    });
    expect(page.acts).toEqual([
      {
        number: null,
        identifier: 'EL25-901',
        docket: 'EL25-901',
        title: 'In the Matter of the Fixture Application for a Fixture Tariff',
        actionText: 'Order Approving Fixture Tariff Revisions',
        dateText: '01/29/26',
        date: '2026-01-29',
        url: 'https://puc.sd.gov/Dockets/Electric/2025/EL25-901.aspx',
        documentUrl:
          'https://puc.sd.gov/commission/dockets/electric/2025/el25-901/EL25-901Tariff.pdf',
      },
    ]);
  });
});

describe('grounding and host verification of a page', () => {
  const nyUrl = 'https://www.governor.ny.gov/executiveorders';

  it('keeps acts whose words are on the page and whose links are official', () => {
    const parsed = parseNyGovernorOrders(NY_PAGE_0, nyUrl);
    const out = verifyPage(NY, { finalUrl: nyUrl, body: NY_PAGE_0 }, parsed, WINDOW);
    expect(out.acts.map((act) => act.number)).toEqual(['901', '900.1']);
    // The off-host PDF is dropped from its act, which stands on its official page.
    expect(out.acts[1]?.documentUrl).toBeNull();
    expect(out.dropped).toEqual({ document_off_host: 1, order_heading_unread: 1 });
    expect(out.inWindow).toBe(2);
  });

  it('drops an act whose stored words are not on the page (no fuzzy match)', () => {
    const parsed = parseNyGovernorOrders(NY_PAGE_0, nyUrl);
    const [first] = parsed.acts;
    if (first === undefined) throw new Error('no act');
    const tampered = {
      acts: [
        { ...first, title: 'Declaring a Fixture Disaster Emergency in the County of Elsewhere' },
        { ...first, number: '902', identifier: 'No. 902' },
        { ...first, dateText: 'Oct 06, 2026', date: '2026-10-06' },
      ],
      skipped: {},
    };
    const out = verifyPage(NY, { finalUrl: nyUrl, body: NY_PAGE_0 }, tampered, WINDOW);
    expect(out.acts).toEqual([]);
    expect(out.dropped).toEqual({ not_grounded: 3 });
  });

  it('text inside a script is not page text', () => {
    const key = pageText(NY_PAGE_0, 'ny_governor_orders').toLowerCase();
    expect(groundedIn(key, ['No. 901'])).toBe(true);
    expect(groundedIn(key, ['No. 999: Not On Page'])).toBe(false);
    expect(groundedIn(key, [''])).toBe(false);
    // Typographic quotes and dashes ground against their plain forms (the tight key).
    expect(groundedIn("the governor's order - no. 1", ['The Governor’s Order — No. 1'])).toBe(true);
  });

  it('drops an act linked off the official hosts, and a page served from another host', () => {
    const parsed = parseNyGovernorOrders(NY_PAGE_0, nyUrl);
    const [first] = parsed.acts;
    if (first === undefined) throw new Error('no act');
    const offHost = {
      acts: [{ ...first, url: 'https://fixture.example.com/no-901' }],
      skipped: {},
    };
    expect(verifyPage(NY, { finalUrl: nyUrl, body: NY_PAGE_0 }, offHost, WINDOW).dropped).toEqual({
      link_off_host: 1,
    });
    const redirected = verifyPage(
      NY,
      { finalUrl: 'https://mirror.example.com/executiveorders', body: NY_PAGE_0 },
      parsed,
      WINDOW,
    );
    expect(redirected.acts).toEqual([]);
    expect(redirected.dropped).toEqual({ order_heading_unread: 1, page_off_host: 2 });
  });

  it('drops acts before the window or dated after today', () => {
    const parsed = parseNyGovernorOrders(NY_PAGE_0, nyUrl);
    const out = verifyPage(NY, { finalUrl: nyUrl, body: NY_PAGE_0 }, parsed, {
      from: '2026-01-01',
      today: '2026-10-04',
    });
    expect(out.acts).toEqual([]);
    expect(out.dropped).toEqual({
      before_window: 1,
      dated_after_today: 1,
      order_heading_unread: 1,
    });
  });
});

describe('reading a feed through the fetcher', () => {
  it('reads a paged list newest first and stops at the first page with nothing in the window', async () => {
    const { ctx, fetcher } = harness((url) => {
      if (url.hostname !== 'www.governor.ny.gov') return undefined;
      const page = url.searchParams.get('page');
      if (page === null) return { body: NY_PAGE_0, contentType: HTML };
      if (page === '1') return { body: NY_PAGE_1, contentType: HTML };
      return { body: nyPage([]), contentType: HTML };
    });
    const read = await readFeed(ctx, NY, { sources: await sources() });
    expect(read.stop).toBe('done');
    expect(read.pages).toBe(2);
    expect(fetcher.requests.map((r) => r.req.url)).toEqual([
      'https://www.governor.ny.gov/executiveorders',
      'https://www.governor.ny.gov/executiveorders?page=1',
    ]);
    expect(fetcher.requests.every((r) => r.req.class === 'dataset' && r.req.state === 'NY')).toBe(
      true,
    );
    expect(read.acts.map((act) => act.number)).toEqual(['901', '900.1']);
    expect(read.dropped).toEqual({
      before_window: 1,
      document_off_host: 1,
      order_heading_unread: 1,
    });
  });

  it('reads every year page of a yearly list, passing a year not yet published', async () => {
    const { ctx, fetcher } = harness((url) => {
      if (url.pathname === '/orders/electric/2026/default.aspx') {
        return { body: SD_PAGE, contentType: HTML };
      }
      if (url.pathname === '/orders/electric/2025/default.aspx') {
        return { kind: 'error', status: 404, reason: 'http_status' };
      }
      return { body: '<html><body></body></html>', contentType: HTML };
    });
    const read = await readFeed(ctx, SD, { sources: await sources(), from: '2024-01-01' });
    expect(fetcher.requests.map((r) => new URL(r.req.url).pathname)).toEqual([
      '/orders/electric/2026/default.aspx',
      '/orders/electric/2025/default.aspx',
      '/orders/electric/2024/default.aspx',
    ]);
    expect(read.stop).toBe('done');
    expect(read.acts).toHaveLength(1);
    expect(read.dropped.page_not_found).toBe(1);
  });

  it('stops at a challenge and keeps what it read; an unregistered feed is never fetched', async () => {
    const { ctx, fetcher } = harness((url) =>
      url.searchParams.get('page') === '1'
        ? { kind: 'challenge', status: 403 }
        : { body: NY_PAGE_0.replace('Sep 01, 2025', 'Sep 01, 2026'), contentType: HTML },
    );
    const read = await readFeed(ctx, NY, { sources: await sources() });
    expect(read.stop).toBe('host_refused');
    expect(read.acts).toHaveLength(2);
    expect(read.dropped.host_refused).toBe(1);

    const before = fetcher.requests.length;
    const none = await readFeed(
      ctx,
      { ...NY, id: 'zz-fixture-unregistered' },
      {
        sources: await sources(),
      },
    );
    expect(fetcher.requests.length).toBe(before);
    expect(none).toMatchObject({
      stop: 'not_registered',
      acts: [],
      dropped: { feed_unregistered: 1 },
    });
  });

  it('reads only the feeds of the scope asked', async () => {
    const { ctx, fetcher } = harness(() => ({ body: TX_PAGE, contentType: HTML }));
    const reads = await readRegulatoryFeeds(ctx, { scope: 'TX', sources: await sources() });
    expect(reads.map((read) => read.feed.id)).toEqual(['tx-ag-opinions']);
    expect(fetcher.requests.map((r) => r.req.url)).toEqual([
      'https://www.texasattorneygeneral.gov/opinions',
    ]);
  });
});

function readOf(target: RegulatoryFeed, body: string, finalUrl: string): FeedRead {
  const parsed =
    target.format === 'rss'
      ? parseRssReleases(body, finalUrl, target.include)
      : target.format === 'tx_ag_opinions'
        ? parseTxAgOpinions(body, finalUrl)
        : target.format === 'sd_puc_orders'
          ? parseSdPucOrders(body, finalUrl)
          : parseNyGovernorOrders(body, finalUrl);
  const out = verifyPage(target, { finalUrl, body }, parsed, WINDOW);
  return { feed: target, acts: out.acts, dropped: out.dropped, pages: 1, stop: 'done' };
}

describe('the output of a scope', () => {
  it("a governor's orders become executive actions on the governor's office, holder by the dates", () => {
    const read = readOf(NY, NY_PAGE_0, 'https://www.governor.ny.gov/executiveorders');
    const out = buildRegulatoryOutput(index(), { scope: 'NY', reads: [read], checkedAt: NOW });
    expect(out.records).toEqual([]);
    expect(out.executive.rows).toEqual([
      {
        key: 'exec:NY:executive_order:900.1',
        kind: 'executive_order',
        scope: 'NY',
        office_key: GOVERNOR_NY,
        person_key: PERSON_GOVERNOR,
        holder_basis: 'term_dates',
        holder_conflict: false,
        measure_key: null,
        identifier: 'No. 900.1',
        title: 'Extending the Fixture Emergency',
        action_date: '2025-09-01',
        action_text: 'No. 900.1: Extending the Fixture Emergency',
        number: '900.1',
        agreement_model: null,
        source_url:
          'https://www.governor.ny.gov/executive-order/no-9001-extending-fixture-emergency',
        document_url: null,
        checked_at: NOW,
      },
      {
        key: 'exec:NY:executive_order:901',
        kind: 'executive_order',
        scope: 'NY',
        office_key: GOVERNOR_NY,
        person_key: PERSON_GOVERNOR,
        holder_basis: 'term_dates',
        holder_conflict: false,
        measure_key: null,
        identifier: 'No. 901',
        title: 'Declaring a Fixture Disaster Emergency in the County of Testing',
        action_date: '2026-10-05',
        action_text: 'No. 901: Declaring a Fixture Disaster Emergency in the County of Testing',
        number: '901',
        agreement_model: null,
        source_url:
          'https://www.governor.ny.gov/executive-order/no-901-declaring-fixture-disaster-emergency',
        document_url: 'https://www.governor.ny.gov/sites/default/files/2026-10/eo_901.pdf',
        checked_at: NOW,
      },
    ]);
    expect(out.report.by_family.governor_executive_order).toBe(2);
    expect(out.report.feeds).toEqual({
      'ny-governor-executive-orders': { stop: 'done', pages: 1, kept: 2 },
    });
    expect(out.report.dropped).toEqual({
      'document_off_host:ny-governor-executive-orders': 1,
      'order_heading_unread:ny-governor-executive-orders': 1,
    });
    expect(RegulatoryReportSchema.safeParse(out.report).success).toBe(true);
  });

  it("an attorney general's opinion is a record on the office with its holder on the date", () => {
    const read = readOf(TX, TX_PAGE, 'https://www.texasattorneygeneral.gov/opinions');
    const out = buildRegulatoryOutput(index(), { scope: 'TX', reads: [read], checkedAt: NOW });
    expect(out.executive.rows).toEqual([]);
    expect(out.records).toEqual([
      {
        key: 'reg:TX:ag_opinion:KP-9001',
        family: 'ag_opinion',
        state: 'TX',
        office_keys: [AG_TX],
        person_key: PERSON_AG_TX,
        holder_basis: 'term_dates',
        number: 'KP-9001',
        docket: null,
        title: 'A fixture county owns fixture parkland for purposes of a fixture code section.',
        action_date: '2026-12-21',
        action_text: 'KP-9001',
        source_url: 'https://www.texasattorneygeneral.gov/opinions/fixture/kp-9001',
        document_url:
          'https://www.texasattorneygeneral.gov/sites/default/files/opinion-files/opinion/2026/kp-9001.pdf',
        feed_id: 'tx-ag-opinions',
        checked_at: NOW,
      },
    ]);
    for (const record of out.records) {
      expect(RegulatoryRecordSchema.safeParse(record).success).toBe(true);
    }
  });

  it('an enforcement release is keyed by its official path and stored over https', () => {
    const read = readOf(CA, CA_FEED, 'https://oag.ca.gov/news/feed');
    const out = buildRegulatoryOutput(index(), { scope: 'CA', reads: [read], checkedAt: NOW });
    expect(out.records.map((record) => [record.key, record.source_url, record.person_key])).toEqual(
      [
        [
          'reg:CA:ag_release:/news/press-releases/attorney-general-fixture-secures-settlement',
          'https://oag.ca.gov/news/press-releases/attorney-general-fixture-secures-settlement',
          // The bundle has no holder of the office: the record stands without one.
          null,
        ],
        [
          'reg:CA:ag_release:/news/press-releases/attorney-general-fixture-sues-fixture-corp',
          'https://oag.ca.gov/news/press-releases/attorney-general-fixture-sues-fixture-corp',
          null,
        ],
      ],
    );
    expect(out.report.by_family.ag_release).toBe(2);
    expect(out.report.dropped['release_not_enforcement:ca-ag-press-releases']).toBe(1);
  });

  it("a commission's order is tied to each of its seats' offices and to no one person", () => {
    const read = readOf(SD, SD_PAGE, SD_PAGE_URL);
    const out = buildRegulatoryOutput(index(), { scope: 'SD', reads: [read], checkedAt: NOW });
    expect(out.records).toEqual([
      {
        key: 'reg:SD:puc_order:EL25-901@2026-01-29:EL25-901Tariff.pdf',
        family: 'puc_order',
        state: 'SD',
        office_keys: PUC_SD,
        person_key: null,
        holder_basis: null,
        number: null,
        docket: 'EL25-901',
        title: 'In the Matter of the Fixture Application for a Fixture Tariff',
        action_date: '2026-01-29',
        action_text: 'Order Approving Fixture Tariff Revisions',
        source_url: 'https://puc.sd.gov/Dockets/Electric/2025/EL25-901.aspx',
        document_url:
          'https://puc.sd.gov/commission/dockets/electric/2025/el25-901/EL25-901Tariff.pdf',
        feed_id: 'sd-puc-electric-orders',
        checked_at: NOW,
      },
    ]);
  });

  it('a family whose office the bundle lacks gives nothing, and the same act twice is written once', () => {
    const empty = buildHolderIndex({
      fullVersion: 'zz-empty',
      people: [],
      officeholders: [],
      offices: [],
      jurisdictions: [],
    });
    const read = readOf(TX, TX_PAGE, 'https://www.texasattorneygeneral.gov/opinions');
    const none = buildRegulatoryOutput(empty, { scope: 'TX', reads: [read], checkedAt: NOW });
    expect(none.records).toEqual([]);
    expect(none.report.dropped['no_office:tx-ag-opinions']).toBe(1);

    const twice = buildRegulatoryOutput(index(), {
      scope: 'TX',
      reads: [read, read],
      checkedAt: NOW,
    });
    expect(twice.records).toHaveLength(1);
    expect(twice.report.dropped['duplicate_key:tx-ag-opinions']).toBe(1);
    expect(() =>
      buildRegulatoryOutput(index(), { scope: 'NY', reads: [read], checkedAt: NOW }),
    ).toThrow('another scope');
  });
});

// --- county executives' vetoes, over the Legistar fixture replies ---

const VETOES = join(import.meta.dirname, '..', 'sources', '__fixtures__', 'legistar-vetoes');
const JSON_TYPE = 'application/json; charset=utf-8';

function legistarFixture(name: string): Answer {
  return { body: readFileSync(join(VETOES, name), 'utf8'), contentType: JSON_TYPE };
}

/** Two made-up clients with the key: one of a county with a county executive, one of a city. */
function vetoClients() {
  const executive = {
    veto_status_names: ['Vetoed'],
    veto_action_names: ['vetoed by the Mayor', "Mayor's Veto"],
    verified_on: '2026-12-13',
  };
  const base = {
    office_type_ids: ['county-commission'],
    action_rules: [{ action_name: 'passed', final: true }],
    from: '2023-01-01',
    executive_actions: executive,
  };
  return LegistarClientsFileSchema.parse([
    {
      ...base,
      client: 'fixtureville',
      jurisdiction: 'census:990024',
      body: 'legistar:fixtureville',
    },
    { ...base, client: 'fixturecity', jurisdiction: 'census:990025', body: 'legistar:fixturecity' },
  ]);
}

describe("county executives' vetoes", () => {
  it("reads a county's client only, ties each veto to the county executive and the holder on the date", async () => {
    const { ctx, fetcher } = harness((url) => {
      if (!url.pathname.startsWith('/v1/fixtureville/')) return undefined;
      if (url.pathname.endsWith('/matterstatuses')) {
        return legistarFixture('zz-fixtureville-matterstatuses.json');
      }
      if (url.pathname.endsWith('/matters')) {
        return legistarFixture('zz-fixtureville-matters-vetoed.json');
      }
      const history = /\/matters\/(\d+)\/histories$/u.exec(url.pathname);
      if (history?.[1] === '11804') return { body: '[]', contentType: JSON_TYPE };
      if (history !== null) {
        return legistarFixture(`zz-fixtureville-histories-${history[1] ?? ''}.json`);
      }
      return undefined;
    });
    const { output, read } = await buildCountyExecutiveVetoes(ctx, {
      scope: 'MD',
      index: index(),
      clients: vetoClients(),
    });
    expect(read.done).toEqual(['fixtureville']);
    // The city's client has a mayor, not a county executive: it is never requested here.
    expect(fetcher.requests.some((r) => r.req.url.includes('fixturecity'))).toBe(false);
    expect(read.dropped).toEqual({
      legistar_matter_without_veto_action: 1,
      legistar_no_county_executive_office: 1,
    });
    expect(output.rows.map((row) => [row.key, row.office_key, row.person_key])).toEqual([
      [
        'exec:MD:matter_vetoed:legistar:fixtureville:12011@2024-03-08',
        COUNTY_EXECUTIVE,
        'fixture:person:county-executive',
      ],
      [
        'exec:MD:matter_vetoed:legistar:fixtureville:12098@2025-06-20',
        COUNTY_EXECUTIVE,
        'fixture:person:county-executive',
      ],
    ]);
    expect(output.report.dropped).toEqual(read.dropped);
  });
});

describe('expanded governor executive order feeds', () => {
  it('parses and verifies California WP JSON executive orders and skips proclamations', () => {
    const caFeed = feed('ca-governor-executive-orders');
    const url = caFeed.pages(WINDOW)[0] ?? '';
    const json = JSON.stringify([
      {
        id: 9001,
        date: '2026-09-18T08:00:00',
        title: { rendered: 'Governor Issues Executive Order on Synthetic Grid Standards' },
        link: 'https://www.gov.ca.gov/2026/09/18/synthetic-grid-eo/',
        content: {
          rendered:
            '<p>Text <a href="https://www.gov.ca.gov/wp-content/uploads/2026/09/FINAL-N-9-26-EO.pdf">PDF</a></p>',
        },
      },
      {
        id: 9002,
        date: '2026-09-10T08:00:00',
        title: { rendered: 'Governor Proclaims Synthetic Awareness Week' },
        link: 'https://www.gov.ca.gov/2026/09/10/synthetic-proclamation/',
        content: { rendered: '<p>Proclamation text</p>' },
      },
    ]);
    const parsed = parseCaGovernorOrders(json, url);
    expect(parsed.skipped).toEqual({ post_not_order: 1 });
    const verified = verifyPage(caFeed, { finalUrl: url, body: json }, parsed, WINDOW);
    expect(verified.acts).toHaveLength(1);
    expect(verified.acts[0]).toMatchObject({
      number: 'N-9-26',
      identifier: 'N-9-26',
      date: '2026-09-18',
      url: 'https://www.gov.ca.gov/2026/09/18/synthetic-grid-eo/',
      documentUrl: 'https://www.gov.ca.gov/wp-content/uploads/2026/09/FINAL-N-9-26-EO.pdf',
    });
  });

  it('parses and verifies Maine, Alabama, South Carolina, and Florida executive order pages', () => {
    expect(parseUsSlashDate('1/20/2026')).toBe('2026-01-20');
    expect(parseDotDate('10.1.2026')).toBe('2026-10-01');

    const meFeed = feed('me-governor-executive-orders');
    const meUrl = meFeed.pages(WINDOW)[0] ?? '';
    const meHtml = `<html><body><table id="eotable">
      <tr><th>Governor</th><th>No.</th><th>Date</th><th>Title</th></tr>
      <tr><td>Fixture</td><td>4</td><td>1/20/2026</td><td><a href="https://lldc.mainelegislature.org/eo.pdf">An Order Establishing a Synthetic Commission</a></td></tr>
      <tr><td>Fixture</td><td>5</td><td>&nbsp;</td><td>Undated Synthetic Order</td></tr>
    </table></body></html>`;
    const meVer = verifyPage(
      meFeed,
      { finalUrl: meUrl, body: meHtml },
      parseMeGovernorOrders(meHtml, meUrl),
      WINDOW,
    );
    expect(meVer.acts).toHaveLength(1);
    expect(meVer.acts[0]).toMatchObject({
      number: '2026-4',
      identifier: '4',
      date: '2026-01-20',
      url: meUrl,
      documentUrl: null,
    });
    expect(meVer.dropped).toEqual({ order_date_unread: 1 });

    const alFeed = feed('al-governor-executive-orders');
    const alUrl = alFeed.pages(WINDOW)[0] ?? '';
    const alHtml = `<html><body><article>
      <time>10.1.2026</time>
      <h2 class="story-title"><a href="https://governor.alabama.gov/newsroom/2026/10/executive-order-746/">Executive Order 746</a></h2>
      <p class="excerpt">Rescinding Synthetic Directives</p>
      <p class="excerpt">Link</p>
    </article></body></html>`;
    const alVer = verifyPage(
      alFeed,
      { finalUrl: alUrl, body: alHtml },
      parseAlGovernorOrders(alHtml, alUrl),
      WINDOW,
    );
    expect(alVer.acts).toHaveLength(1);
    expect(alVer.acts[0]).toMatchObject({
      number: '746',
      identifier: 'Executive Order 746',
      title: 'Rescinding Synthetic Directives',
      date: '2026-10-01',
    });

    const scFeed = feed('sc-governor-executive-orders');
    const scUrl = scFeed.pages(WINDOW)[0] ?? '';
    const scHtml = `<html><body><div class="mainContent">
      <p><a href="https://governor.sc.gov/sites/governor/files/Documents/Executive-Orders/2026-12-22%20FILED%20Executive%20Order%20No.%202026-34.pdf">2026-34 Official (PDF)</a> - Appointing Synthetic County Treasurer</p>
      <p><a href="https://governor.sc.gov/sites/governor/files/Documents/FILED%20Executive%20Order%20No.%202026-31.pdf">2026-31 Official (PDF)</a> - Undated Synthetic Order</p>
    </div></body></html>`;
    const scVer = verifyPage(
      scFeed,
      { finalUrl: scUrl, body: scHtml },
      parseScGovernorOrders(scHtml, scUrl),
      WINDOW,
    );
    expect(scVer.acts).toHaveLength(1);
    expect(scVer.acts[0]).toMatchObject({
      number: '2026-34',
      date: '2026-12-22',
      title: 'Appointing Synthetic County Treasurer',
    });
    expect(scVer.dropped).toEqual({ order_date_unread: 1 });

    const flFeed = feed('fl-governor-executive-orders');
    const flUrl = flFeed.pages(WINDOW)[0] ?? '';
    const flHtml = `<html><body><table><tbody>
      <tr>
        <td class="views-field-field-file-upload"><a class="document" href="/eog/sites/default/files/executive-orders/2026/EO%2026-268.pdf">#2026-268 extends Synthetic Emergency Management Order</a></td>
        <td class="views-field-field-date"><time class="datetime">12/21/2026</time></td>
      </tr>
    </tbody></table></body></html>`;
    const flVer = verifyPage(
      flFeed,
      { finalUrl: flUrl, body: flHtml },
      parseFlGovernorOrders(flHtml, flUrl),
      WINDOW,
    );
    expect(flVer.acts).toHaveLength(1);
    expect(flVer.acts[0]).toMatchObject({
      number: '2026-268',
      date: '2026-12-21',
      url: 'https://www.flgov.com/eog/sites/default/files/executive-orders/2026/EO%2026-268.pdf',
    });
  });

  it('follows Nevada year index links to detail pages and extracts grounded signing dates', async () => {
    const nvFeed = feed('nv-governor-executive-orders');
    const indexUrl =
      'https://www.gov.nv.gov/executive-actions/executive-orders/2026-executive-orders/';
    const detailUrl = `${indexUrl}eo-2026-005/`;
    const indexHtml = `<html><body>
      <a href="/executive-actions/executive-orders/2026-executive-orders/eo-2026-005/">Order Establishing Synthetic Standards</a>
      <a href="https://mirror.example.com/eo-2026-006/">Off-Host Link</a>
    </body></html>`;
    const detailHtml = `<html><body><main>
      <h1>Executive Order 2026-005</h1>
      <h2>Order Establishing Synthetic Data Standards</h2>
      <p>IN WITNESS WHEREOF, I have hereunto set my hand at Carson City, this 17th day of September, in the year two thousand twenty-six.</p>
    </main></body></html>`;

    expect(parseNvGovernorOrderLinks(indexHtml, indexUrl)).toEqual([detailUrl]);
    expect(parseNvGovernorOrderPage(detailHtml, detailUrl).acts[0]).toMatchObject({
      number: '2026-005',
      date: '2026-09-17',
    });

    const { ctx } = harness((u) => {
      if (u.href === indexUrl) return { body: indexHtml, contentType: HTML };
      if (u.href === detailUrl) return { body: detailHtml, contentType: HTML };
      return { kind: 'error', status: 404, reason: 'http_status' };
    });
    const read = await readFeed(ctx, nvFeed, { sources: await sources(), from: '2026-01-01' });
    expect(read.stop).toBe('done');
    expect(read.acts).toHaveLength(1);
    expect(read.acts[0]).toMatchObject({
      number: '2026-005',
      date: '2026-09-17',
      url: detailUrl,
    });
  });

  it('parses and verifies Washington, Virginia, Wisconsin, North Carolina, and Delaware executive order pages', () => {
    const waFeed = feed('wa-governor-executive-orders');
    const waUrl = waFeed.pages(WINDOW)[0] ?? '';
    const waHtml = `<html><body><table><tbody>
      <tr>
        <td>26-09</td>
        <td>12/07/2026</td>
        <td><a href="/sites/default/files/exe_order/26-09-synthetic.pdf">Protecting Synthetic Data Privacy</a></td>
        <td>Active</td>
        <td>Fixture Governor</td>
      </tr>
    </tbody></table></body></html>`;
    const waVer = verifyPage(
      waFeed,
      { finalUrl: waUrl, body: waHtml },
      parseWaGovernorOrders(waHtml, waUrl),
      WINDOW,
    );
    expect(waVer.acts).toHaveLength(1);
    expect(waVer.acts[0]).toMatchObject({
      number: '26-09',
      date: '2026-12-07',
      title: 'Protecting Synthetic Data Privacy',
      documentUrl: 'https://governor.wa.gov/sites/default/files/exe_order/26-09-synthetic.pdf',
    });

    const vaFeed = feed('va-governor-executive-orders');
    const vaUrl = vaFeed.pages(WINDOW)[0] ?? '';
    const vaHtml = `<html><body><ul>
      <li><a href="/media/governorvirginiagov/governor-of-virginia/pdf/eo/eo-27-synthetic.pdf">EO-27 Declaration of a Synthetic Emergency</a> ~ <em>December 18, 2026</em></li>
    </ul></body></html>`;
    const vaVer = verifyPage(
      vaFeed,
      { finalUrl: vaUrl, body: vaHtml },
      parseVaGovernorOrders(vaHtml, vaUrl),
      WINDOW,
    );
    expect(vaVer.acts).toHaveLength(1);
    expect(vaVer.acts[0]).toMatchObject({
      number: 'EO-27',
      date: '2026-12-18',
      title: 'Declaration of a Synthetic Emergency',
      documentUrl:
        'https://www.governor.virginia.gov/media/governorvirginiagov/governor-of-virginia/pdf/eo/eo-27-synthetic.pdf',
    });

    const wiFeed = feed('wi-governor-executive-orders');
    const wiUrl = wiFeed.pages(WINDOW)[0] ?? '';
    const wiHtml = `<html><body><table>
      <tr>
        <td></td>
        <td>Gov. Fixture Executive Order #309: Relating to Synthetic Transit Safety</td>
        <td>https://evers.wi.gov/Documents/EO/EO309-Synthetic.pdf</td>
        <td>12/15/2026</td>
      </tr>
    </table></body></html>`;
    const wiVer = verifyPage(
      wiFeed,
      { finalUrl: wiUrl, body: wiHtml },
      parseWiGovernorOrders(wiHtml, wiUrl),
      WINDOW,
    );
    expect(wiVer.acts).toHaveLength(1);
    expect(wiVer.acts[0]).toMatchObject({
      number: '309',
      identifier: '#309',
      date: '2026-12-15',
      title: 'Relating to Synthetic Transit Safety',
      documentUrl: 'https://evers.wi.gov/Documents/EO/EO309-Synthetic.pdf',
    });

    const ncFeed = feed('nc-governor-executive-orders');
    const ncUrl = ncFeed.pages(WINDOW)[0] ?? '';
    const ncHtml = `<html><body><table><tbody>
      <tr>
        <td><a href="/executive-order-49-synthetic-commission">Executive Order 49: Extending the Synthetic Education Commission</a></td>
        <td>December 20, 2026</td>
      </tr>
    </tbody></table></body></html>`;
    const ncVer = verifyPage(
      ncFeed,
      { finalUrl: ncUrl, body: ncHtml },
      parseNcGovernorOrders(ncHtml, ncUrl),
      WINDOW,
    );
    expect(ncVer.acts).toHaveLength(1);
    expect(ncVer.acts[0]).toMatchObject({
      number: '49',
      identifier: 'Executive Order 49',
      date: '2026-12-20',
      title: 'Extending the Synthetic Education Commission',
      url: 'https://governor.nc.gov/executive-order-49-synthetic-commission',
    });

    const deFeed = feed('de-governor-executive-orders');
    const deUrl = deFeed.pages(WINDOW)[0] ?? '';
    const deHtml = `<html><body><div>
      <a class="text-primary fw-semibold" href="https://governor.delaware.gov/executive-orders/executive-order-29/">Executive Order #29</a>
      <div class="my-1">Establishing the Synthetic Workforce Task Force</div>
      <div class="d-flex"><span>November 10, 2026</span><a href="https://governor.delaware.gov/wp-content/uploads/2026/11/EO29-Synthetic.pdf">View PDF</a></div>
    </div></body></html>`;
    const deVer = verifyPage(
      deFeed,
      { finalUrl: deUrl, body: deHtml },
      parseDeGovernorOrders(deHtml, deUrl),
      WINDOW,
    );
    expect(deVer.acts).toHaveLength(1);
    expect(deVer.acts[0]).toMatchObject({
      number: '29',
      identifier: 'Executive Order #29',
      date: '2026-11-10',
      title: 'Establishing the Synthetic Workforce Task Force',
      documentUrl: 'https://governor.delaware.gov/wp-content/uploads/2026/11/EO29-Synthetic.pdf',
    });
  });

  it('follows Illinois index links to official HTML detail pages and verifies grounded dates', async () => {
    const ilFeed = feed('il-governor-executive-orders');
    const indexUrl = 'https://www.illinois.gov/government/executive-orders.html';
    const detailUrl =
      'https://www.illinois.gov/government/executive-orders/executive-order.executive-order-2026-08.2026.html';
    const indexHtml = `<html><body><ul>
      <li><a href="/government/executive-orders/executive-order.executive-order-2026-08.2026.html">Executive Order 2026-08(HTML)</a></li>
      <li><a href="https://example.invalid/government/executive-orders/executive-order.executive-order-2026-99.2026.html">Off-Host</a></li>
    </ul></body></html>`;
    const detailHtml = `<html><body><main>
      <h1>Executive Order 2026-08</h1>
      <h2>EXECUTIVE ORDER ON SYNTHETIC ENERGY RESILIENCE</h2>
      <p>October 06, 2026</p>
      <a href="/content/dam/soi/en/web/illinois/documents/government/executive-orders/2026/eo-2026-08.pdf">PDF</a>
    </main></body></html>`;

    expect(parseIlGovernorOrderLinks(indexHtml, indexUrl)).toEqual([detailUrl]);
    expect(parseIlGovernorOrderPage(detailHtml, detailUrl).acts[0]).toMatchObject({
      number: '2026-08',
      date: '2026-10-06',
    });

    const { ctx } = harness((u) => {
      if (u.href === indexUrl) return { body: indexHtml, contentType: HTML };
      if (u.href === detailUrl) return { body: detailHtml, contentType: HTML };
      return { kind: 'error', status: 404, reason: 'http_status' };
    });
    const read = await readFeed(ctx, ilFeed, { sources: await sources(), from: '2026-01-01' });
    expect(read.stop).toBe('done');
    expect(read.acts).toHaveLength(1);
    expect(read.acts[0]).toMatchObject({
      number: '2026-08',
      date: '2026-10-06',
      title: 'EXECUTIVE ORDER ON SYNTHETIC ENERGY RESILIENCE',
      url: detailUrl,
      documentUrl:
        'https://www.illinois.gov/content/dam/soi/en/web/illinois/documents/government/executive-orders/2026/eo-2026-08.pdf',
    });
  });

  it('parses and verifies AR, HI, UT, ID, and AK WordPress JSON executive order feeds', () => {
    const arFeed = feed('ar-governor-executive-orders');
    const arUrl = arFeed.pages(WINDOW)[0] ?? '';
    const arJson = JSON.stringify([
      {
        id: 5705,
        date: '2026-12-09T16:53:39',
        title: { rendered: 'Governor Authorizes Synthetic Storm Relief Funds' },
        link: 'https://governor.arkansas.gov/executive_orders/synthetic-storm-relief/',
        content: {
          rendered:
            '<p>TO ALL TO WHOM THESE PRESENTS COME: DR 26-17: EXECUTIVE ORDER AMENDING RELIEF.</p>',
        },
      },
      {
        id: 5215,
        date: '2026-10-18T19:30:35',
        title: { rendered: 'Governor Orders Flags to Half-Staff on October 19, 2026' },
        link: 'https://governor.arkansas.gov/executive_orders/synthetic-half-staff/',
        content: { rendered: '<p>WHEREAS a synthetic remembrance day is observed.</p>' },
      },
    ]);
    const arParsed = parseArGovernorOrders(arJson, arUrl);
    expect(arParsed.skipped).toEqual({ post_not_order: 1 });
    const arVer = verifyPage(arFeed, { finalUrl: arUrl, body: arJson }, arParsed, WINDOW);
    expect(arVer.acts).toHaveLength(1);
    expect(arVer.acts[0]).toMatchObject({
      number: 'DR-26-17',
      identifier: 'DR 26-17',
      date: '2026-12-09',
      url: 'https://governor.arkansas.gov/executive_orders/synthetic-storm-relief/',
    });

    const hiFeed = feed('hi-governor-executive-orders');
    const hiUrl = hiFeed.pages(WINDOW)[0] ?? '';
    const hiJson = JSON.stringify([
      {
        id: 12484,
        date: '2026-06-12T14:17:01',
        guid: { rendered: 'https://governor.hawaii.gov/?p=12484' },
        link: 'https://governor.hawaii.gov/wp-content/uploads/2026/06/EO-26-02-Synthetic.pdf',
        title: { rendered: 'Executive Order 26-02: Clarifying Synthetic Renewable Credits' },
        content: { rendered: '' },
      },
      {
        id: 15455,
        date: '2026-11-24T02:05:41',
        guid: { rendered: 'https://governor.hawaii.gov/?p=15455' },
        link: 'https://redirect.example.invalid/offhost',
        title: { rendered: 'Executive Order No. 26-04 – Synthetic Harbor Emergency' },
        content: { rendered: '' },
      },
    ]);
    const hiVer = verifyPage(
      hiFeed,
      { finalUrl: hiUrl, body: hiJson },
      parseHiGovernorOrders(hiJson, hiUrl),
      WINDOW,
    );
    expect(hiVer.acts).toHaveLength(2);
    expect(hiVer.acts[0]).toMatchObject({
      number: '26-02',
      date: '2026-06-12',
      documentUrl: 'https://governor.hawaii.gov/wp-content/uploads/2026/06/EO-26-02-Synthetic.pdf',
    });
    expect(hiVer.acts[1]).toMatchObject({
      number: '26-04',
      date: '2026-11-24',
      url: 'https://governor.hawaii.gov/?p=15455',
      documentUrl: null,
    });

    const utFeed = feed('ut-governor-executive-orders');
    const utUrl = utFeed.pages(WINDOW)[0] ?? '';
    const utJson = JSON.stringify([
      {
        id: 22165,
        date: '2026-11-06T14:34:45',
        link: 'https://governor.utah.gov/uncategorized/synthetic-flood-emergency/',
        title: { rendered: 'Governor declares synthetic state of emergency' },
        content: {
          rendered:
            '<p>Signed Executive Order 2026-09 <a href="https://governor.utah.gov/wp-content/uploads/2026.11.06-EXECUTIVE-ORDER-2026-09.pdf">PDF</a></p>',
        },
      },
      {
        id: 22107,
        date: '2026-10-01T22:55:27',
        link: 'https://governor.utah.gov/uncategorized/synthetic-award/',
        title: { rendered: 'Governor honors synthetic employees for excellence' },
        content: { rendered: '<p>Award ceremony text.</p>' },
      },
    ]);
    const utParsed = parseUtGovernorOrders(utJson, utUrl);
    expect(utParsed.skipped).toEqual({ post_not_order: 1 });
    const utVer = verifyPage(utFeed, { finalUrl: utUrl, body: utJson }, utParsed, WINDOW);
    expect(utVer.acts).toHaveLength(1);
    expect(utVer.acts[0]).toMatchObject({
      number: '2026-09',
      identifier: '2026-09',
      date: '2026-11-06',
      documentUrl:
        'https://governor.utah.gov/wp-content/uploads/2026.11.06-EXECUTIVE-ORDER-2026-09.pdf',
    });

    const idFeed = feed('id-governor-executive-orders');
    const idUrl = idFeed.pages(WINDOW)[0] ?? '';
    const idJson = JSON.stringify([
      {
        id: 225881,
        date: '2026-12-08T09:53:35',
        title: { rendered: 'eo-2026-08' },
        source_url: 'https://gov.idaho.gov/wp-content/uploads/2026/12/eo-2026-08.pdf',
      },
      {
        id: 225000,
        date: '2026-12-01T09:00:00',
        title: { rendered: 'press-photo' },
        source_url: 'https://gov.idaho.gov/wp-content/uploads/2026/12/photo.jpg',
      },
    ]);
    const idParsed = parseIdGovernorOrders(idJson, idUrl);
    expect(idParsed.skipped).toEqual({ post_not_order: 1 });
    const idVer = verifyPage(idFeed, { finalUrl: idUrl, body: idJson }, idParsed, WINDOW);
    expect(idVer.acts).toHaveLength(1);
    expect(idVer.acts[0]).toMatchObject({
      number: '2026-08',
      date: '2026-12-08',
      documentUrl: 'https://gov.idaho.gov/wp-content/uploads/2026/12/eo-2026-08.pdf',
    });

    const akFeed = feed('ak-governor-executive-orders');
    const akUrl = akFeed.pages(WINDOW)[0] ?? '';
    const akJson = JSON.stringify([
      {
        id: 29061,
        date: '2026-09-21T09:50:37',
        link: 'https://gov.alaska.gov/admin-orders/administrative-order-no-364/',
        title: { rendered: 'Administrative Order No. 364' },
        excerpt: { rendered: '<p>Revoking synthetic order 358.</p>' },
      },
    ]);
    const akVer = verifyPage(
      akFeed,
      { finalUrl: akUrl, body: akJson },
      parseAkGovernorOrders(akJson, akUrl),
      WINDOW,
    );
    expect(akVer.acts).toHaveLength(1);
    expect(akVer.acts[0]).toMatchObject({
      number: '364',
      identifier: 'Administrative Order No. 364',
      date: '2026-09-21',
      url: 'https://gov.alaska.gov/admin-orders/administrative-order-no-364/',
    });
  });

  it('parses and verifies AZ, MD, MO, WV, VT, NJ, and CT HTML executive order pages', () => {
    expect(parseIsoSlashDate('2026/01/16')).toBe('2026-01-16');

    const azFeed = feed('az-governor-executive-orders');
    const azUrl = azFeed.pages(WINDOW)[0] ?? '';
    const azHtml = `<html><body><div class="item-box-desc">
      <h4 class="wrap"><a href="https://azgovernor.gov/office-arizona-governor/executive-order/2026-03">Reducing Synthetic Supply Costs</a></h4>
      <h3 class="category col-xs-6">Executive Order: 2026-03</h3>
      <div class="date col-xs-12">October 13, 2026</div>
    </div></body></html>`;
    const azVer = verifyPage(
      azFeed,
      { finalUrl: azUrl, body: azHtml },
      parseAzGovernorOrders(azHtml, azUrl),
      WINDOW,
    );
    expect(azVer.acts).toHaveLength(1);
    expect(azVer.acts[0]).toMatchObject({
      number: '2026-03',
      date: '2026-10-13',
      title: 'Reducing Synthetic Supply Costs',
    });

    const mdFeed = feed('md-governor-executive-orders');
    const mdUrl = mdFeed.pages(WINDOW)[0] ?? '';
    const mdHtml = `<html><body><ul>
      <li class="maryland-listing-item"><article class="maryland-listing-item__container">
        <a class="maryland-listing-item__title" href="/media/1172">
          <h3><span class="maryland-link__document-title">EO 01.01.2026.26 Synthetic Community Initiative</span></h3>
        </a>
        <div class="maryland-listing-item__date">November 12, 2026</div>
      </article></li>
      <li class="maryland-listing-item"><article class="maryland-listing-item__container">
        <a class="maryland-listing-item__title" href="/media/1100">
          <h3><span class="maryland-link__document-title">Renewal of Executive Order 01.01.2024.09 (EO# 01.01.2025.03)</span></h3>
        </a>
        <div class="maryland-listing-item__date">January 14, 2025</div>
      </article></li>
    </ul></body></html>`;
    const mdVer = verifyPage(
      mdFeed,
      { finalUrl: mdUrl, body: mdHtml },
      parseMdGovernorOrders(mdHtml, mdUrl),
      WINDOW,
    );
    expect(mdVer.acts.map((a) => [a.number, a.date])).toEqual([
      ['01.01.2026.26', '2026-11-12'],
      ['01.01.2025.03', '2025-01-14'],
    ]);

    const moFeed = feed('mo-governor-executive-orders');
    const moUrl = moFeed.pages(WINDOW)[0] ?? '';
    const moHtml = `<html><body><div class="views-row">
      <div class="views-field-field-execord-description"><div class="field-content">
        <strong><time datetime="2026-12-15T20:00:00Z">12/15/2026</time></strong> &ndash;
        <a href="https://www.sos.mo.gov/library/reference/orders/2026/eo23">Executive Order 26-23</a> &mdash;
        Declares a synthetic state of emergency for cybersecurity readiness.
      </div></div>
    </div></body></html>`;
    const moVer = verifyPage(
      moFeed,
      { finalUrl: moUrl, body: moHtml },
      parseMoGovernorOrders(moHtml, moUrl),
      WINDOW,
    );
    expect(moVer.acts).toHaveLength(1);
    expect(moVer.acts[0]).toMatchObject({
      number: '26-23',
      date: '2026-12-15',
      title: 'Declares a synthetic state of emergency for cybersecurity readiness.',
      url: 'https://www.sos.mo.gov/library/reference/orders/2026/eo23',
    });

    const wvFeed = feed('wv-governor-executive-orders');
    const wvUrl = wvFeed.pages(WINDOW)[0] ?? '';
    const wvHtml = `<html><body>
      <p><a href="https://apps.sos.wv.gov/adlaw/executivejournal/readpdf.aspx?DocID=97519">Executive Order 1-25:</a> Establishing a synthetic competitiveness review (1/14/2025)</p>
    </body></html>`;
    const wvVer = verifyPage(
      wvFeed,
      { finalUrl: wvUrl, body: wvHtml },
      parseWvGovernorOrders(wvHtml, wvUrl),
      WINDOW,
    );
    expect(wvVer.acts).toHaveLength(1);
    expect(wvVer.acts[0]).toMatchObject({
      number: '1-25',
      date: '2025-01-14',
      title: 'Establishing a synthetic competitiveness review',
      url: 'https://apps.sos.wv.gov/adlaw/executivejournal/readpdf.aspx?DocID=97519',
    });

    const vtFeed = feed('vt-governor-executive-orders');
    const vtUrl = vtFeed.pages(WINDOW)[0] ?? '';
    const vtHtml = `<html><body><div class="views-row"><article>
      <h2><a href="/document/eo-06-26-synthetic"><span>EXECUTIVE ORDER NO. 06-26</span></a></h2>
      <div class="field--name-field-date">July 23, 2026</div>
    </article></div></body></html>`;
    const vtVer = verifyPage(
      vtFeed,
      { finalUrl: vtUrl, body: vtHtml },
      parseVtGovernorOrders(vtHtml, vtUrl),
      WINDOW,
    );
    expect(vtVer.acts).toHaveLength(1);
    expect(vtVer.acts[0]).toMatchObject({
      number: '06-26',
      date: '2026-07-23',
      url: 'https://governor.vermont.gov/document/eo-06-26-synthetic',
    });

    const njFeed = feed('nj-governor-executive-orders');
    const njUrl = njFeed.pages(WINDOW)[0] ?? '';
    const njHtml = `<html><body><table id="eo"><tbody>
      <tr>
        <td><a href="/infobank/eo/057sherrill/pdf/EO-34.pdf">34</a></td>
        <td>Establishing a Synthetic Workforce Governance Council</td>
        <td>12/16/2026</td>
      </tr>
      <tr>
        <td><a href="/infobank/eo/056murphy/pdf/EO-415.pdf">415</a></td>
        <td>Terminating Synthetic Emergency Orders</td>
        <td>2026/01/16</td>
      </tr>
    </tbody></table></body></html>`;
    const njVer = verifyPage(
      njFeed,
      { finalUrl: njUrl, body: njHtml },
      parseNjGovernorOrders(njHtml, njUrl),
      WINDOW,
    );
    expect(njVer.acts.map((a) => [a.number, a.date, a.documentUrl])).toEqual([
      ['2026-34', '2026-12-16', 'https://www.nj.gov/infobank/eo/057sherrill/pdf/EO-34.pdf'],
      ['2026-415', '2026-01-16', 'https://www.nj.gov/infobank/eo/056murphy/pdf/EO-415.pdf'],
    ]);

    const ctFeed = feed('ct-governor-executive-orders');
    const ctUrl = ctFeed.pages(WINDOW)[0] ?? '';
    const ctHtml = `<html><body><article class="new-cg-c-press-rel__item">
      <div class="new-cg-c-press-rel__date">4/16/2026</div>
      <div class="new-cg-c-press-rel__body">
        <div class="new-cg-c-press-rel__title">
          <a href="https://portal.ct.gov/governor/-/media/office-of-the-governor/executive-orders/executive-order-no-26-3.pdf">Executive Order No. 26-3</a>
        </div>
        <div class="new-cg-c-press-rel__desc">Establishes the Synthetic Education Accountability Commission</div>
      </div>
    </article></body></html>`;
    const ctVer = verifyPage(
      ctFeed,
      { finalUrl: ctUrl, body: ctHtml },
      parseCtGovernorOrders(ctHtml, ctUrl),
      WINDOW,
    );
    expect(ctVer.acts).toHaveLength(1);
    expect(ctVer.acts[0]).toMatchObject({
      number: '26-3',
      identifier: 'Executive Order No. 26-3',
      date: '2026-04-16',
      title: 'Establishes the Synthetic Education Accountability Commission',
      documentUrl:
        'https://portal.ct.gov/governor/-/media/office-of-the-governor/executive-orders/executive-order-no-26-3.pdf',
    });
  });
});
