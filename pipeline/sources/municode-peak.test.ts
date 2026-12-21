import { describe, expect, it } from 'vitest';
import { s09Context, scriptFetcher } from '../__fixtures__/s09/zz-s09.ts';
import type { Answer } from '../__fixtures__/s09/zz-s09.ts';
import type { GoverningBodyRow } from '../crawl/registry-schema.ts';
import { loadSources, sourceHostRules } from '../lib/data-files.ts';
import { isForbiddenHost } from '../lib/fetch/hosts.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { LocalSourceError } from './legistar.ts';
import {
  GranicusRequestError,
  MUNICODE_MEETINGS_HOSTS,
  MUNICODE_MEETINGS_SOURCE_ID,
  SOURCE_IDS,
  bodyMeetings,
  granicusHost,
  granicusMeetingSchedule,
  granicusMinutesDocuments,
  granicusMinutesFeedUrl,
  granicusStoredEvents,
  granicusViewOf,
  granicusViewUrl,
  isMunicodeMeetingsHost,
  parseGranicusFeed,
  parseGranicusViewPage,
  planPlatformBodies,
  platformStates,
  readGranicusMinutesFeed,
  readPlatformBodies,
} from './municode-peak.ts';

// Made-up pages in the shape of a Granicus view page and its minutes feed as the platform serves
// them (the upcoming events table, the archive's collapsible folders with a table a year, the
// screen-reader labels, no-break spaces and protocol-relative viewer links). Every client, host,
// id and date here is a fixture.
const VIEW = { client: 'fixturetown', viewId: '7' } as const;
const VIEW_URL = 'https://fixturetown.granicus.com/ViewPublisher.php?view_id=7';
const HOST = 'fixturetown.granicus.com';
const TODAY = '2026-12-16';

function archiveRow(opts: {
  name: string;
  date: string;
  time?: string;
  clip?: string;
  minutes?: readonly string[];
  /** Several minutes of one meeting, listed in the page's document selector. */
  documents?: readonly string[];
}): string {
  const id = opts.name.replace(/[^A-Za-z]+/g, '-');
  const selector = `<td class="listItem">
    <form name="multiDocForm"><label for="documentSelector_${opts.clip ?? ''}">
      <span class="displayNone">Documents Selector</span>
      <select name="multiDocSelect" id="documentSelector_${opts.clip ?? ''}" aria-label="Minutes, ${opts.name}">
        <option selected disabled="disabled">Documents...</option>
        ${(opts.documents ?? []).map((value, i) => `<option value="${value}">Fixture Minutes ${String(i + 1)}</option>`).join('')}
      </select>
    </label></form></td>`;
  const agenda =
    opts.clip === undefined
      ? '<td class="listItem">&nbsp;</td>'
      : `<td class="listItem"><a href="//${HOST}/AgendaViewer.php?view_id=7&clip_id=${opts.clip}" target="_blank" aria-label="Agenda, ${opts.name}">Agenda</a></td>`;
  const minutes =
    opts.documents !== undefined
      ? selector
      : (opts.minutes ?? []).length === 0
        ? '<td class="listItem">&nbsp;</td>'
        : `<td class="listItem">${(opts.minutes ?? [])
            .map(
              (href) =>
                `<a href="${href}" target="_blank" aria-label="Minutes, Minutes">Minutes</a>`,
            )
            .join(' ')}</td>`;
  const video =
    opts.clip === undefined
      ? '<td class="listItem">&nbsp;</td>'
      : `<td class="listItem" headers="VideoLink ${id}"><a href="javascript:void(0);" onClick="window.open('//${HOST}/MediaPlayer.php?view_id=7&clip_id=${opts.clip}','player')" aria-label="Video, ${opts.name}">Video</a></td>`;
  return `
    <tr class="listingRow">
      <td class="listItem" tabindex="0" headers="Name" id="${id}" scope="row">
        <span class="visuallyHidden">Meeting, </span>
        ${opts.name}
      </td>
      <td class="listItem" tabindex="0" headers="Date ${id}">
        <span class="visuallyHidden">Date, </span>
        ${opts.date}${opts.time === undefined ? '' : `\n        -\n        ${opts.time}`}
      </td>
      ${agenda}
      ${minutes}
      ${video}
      <td class="listItem" headers="AgendaPacketLink"><a href="https://packets.fixture.example/zz-packet.pdf">Agenda Packet</a></td>
    </tr>`;
}

function archiveTable(year: string, rows: readonly string[]): string {
  return `
    <div class="TabbedPanelsContent"><div class="archive">
    <table class="listingTable" id="archive-1-${year}" aria-labelledby="available-archives-heading">
      <thead aria-hidden="true"><tr>
        <th class="Name listHeader" scope="col">Meeting</th>
        <th class="Date listHeader" scope="col">Date</th>
        <th class="Agenda listHeader" scope="col">Agenda</th>
        <th class="Minutes listHeader" scope="col">Minutes</th>
        <th class="Video listHeader" scope="col">Video</th>
        <th class="listHeader" scope="col">Packet</th>
      </tr></thead>
      <tbody>${rows.join('')}</tbody>
    </table></div></div>`;
}

function panel(n: number, title: string, tables: readonly string[]): string {
  return `
    <div id="CollapsiblePanel${String(n)}" class="CollapsiblePanel">
      <h3 class="CollapsiblePanelTab">
        <button type="button" id="CollapsiblePanel${String(n)}-tab" aria-expanded="false">${title}</button>
      </h3>
      <div class="CollapsiblePanelContent" role="region">
        <div class="TabbedPanels"><div class="TabbedPanelsContentGroup">${tables.join('')}</div></div>
      </div>
    </div>`;
}

const minutesLink = (clip: string, doc?: string) =>
  `//${HOST}/MinutesViewer.php?view_id=7&clip_id=${clip}${doc === undefined ? '' : `&doc_id=${doc}`}`;

const VIEW_PAGE = `<!DOCTYPE html>
<html><head><title>Fixture Town: Main View Page (PEAK)</title></head><body>
  <h2 id="upcoming-events-heading" tabindex="0">Upcoming Events</h2>
  <table cellspacing="0" class="listingTable" aria-labelledby="upcoming-events-heading">
    <thead aria-hidden="true"><tr>
      <th id="Name" class="listHeader" scope="col">Meeting</th>
      <th id="Date" class="listHeader" scope="col">Date</th>
      <th id="AgendaLink" class="listHeader" scope="col">Agenda</th>
    </tr></thead>
    <tbody>
      <tr class="listingRow">
        <td class="listItem" headers="Name" scope="row">City Council</td>
        <td class="listItem" headers="Date City-Council">January&nbsp;11,&nbsp;2027 - 7:00&nbsp;PM</td>
        <td class="listItem"><a href="//${HOST}/AgendaViewer.php?view_id=7&event_id=501">Agenda</a></td>
      </tr>
    </tbody>
  </table>
  <h2 id="available-archives-heading" tabindex="0">Available Archives</h2>
  <div class="archive">
  ${panel(1, 'City Council', [
    archiveTable('2026', [
      archiveRow({
        name: 'City Council',
        date: 'December&nbsp;14,&nbsp;2026',
        time: '7:00&nbsp;PM',
        clip: '2116',
      }),
      archiveRow({
        name: 'City Council Special Work Session Meeting',
        date: 'December&nbsp; 2,&nbsp;2026',
        time: '12:00&nbsp;PM',
        clip: '2107',
        minutes: [minutesLink('2107', '16bbc79d-0000-4000-8000-000000000001')],
      }),
      archiveRow({
        name: 'City Council',
        date: 'November&nbsp;23,&nbsp;2026',
        time: '7:00&nbsp;PM',
        clip: '2103',
        minutes: [minutesLink('2103')],
      }),
      archiveRow({
        name: 'City Council',
        date: 'November&nbsp;23,&nbsp;2026',
        time: '7:00&nbsp;PM',
        clip: '2103',
        minutes: [minutesLink('2103')],
      }),
      archiveRow({
        name: 'City Council',
        date: 'November&nbsp; 9,&nbsp;2026',
        time: '7:00&nbsp;PM',
        clip: '2095',
        documents: [
          minutesLink('2095', 'aaaa0000-0000-4000-8000-000000000001'),
          minutesLink('2095', 'bbbb0000-0000-4000-8000-000000000002'),
        ],
      }),
      archiveRow({
        name: 'City Council',
        date: 'October&nbsp;26,&nbsp;2026',
        time: '7:00&nbsp;PM',
        clip: '2089',
        minutes: [
          minutesLink('2089'),
          'https://other.fixture.example/MinutesViewer.php?view_id=7&clip_id=2089',
        ],
      }),
      archiveRow({
        name: 'City Council',
        date: 'October&nbsp;12,&nbsp;2026',
        time: '7:00&nbsp;PM',
        clip: '2080',
        minutes: [minutesLink('2080')],
      }),
      archiveRow({
        name: 'City Council',
        date: 'Sep 28, 2026',
        time: '7:00 PM',
        clip: '2070',
        minutes: [`http://${HOST}/MinutesViewer.php?view_id=7&clip_id=2070`],
      }),
      archiveRow({ name: 'City Council', date: 'September&nbsp;14,&nbsp;2026' }),
    ]),
    archiveTable('2024', [
      archiveRow({
        name: 'City Council',
        date: 'January&nbsp; 8,&nbsp;2024',
        time: '7:00&nbsp;PM',
        clip: '1500',
        minutes: [minutesLink('1500')],
      }),
    ]),
  ])}
  ${panel(2, 'Planning Commission', [
    archiveTable('2026', [
      archiveRow({
        name: 'Planning Commission',
        date: 'December&nbsp; 1,&nbsp;2026',
        time: '7:00&nbsp;PM',
        clip: '2105',
        minutes: [minutesLink('2105')],
      }),
    ]),
  ])}
  </div>
</body></html>`;

const FEED = `<?xml version="1.0" ?>
<?xml-stylesheet href="browserfriendlyRSS_Layout.xslt" type="text/xsl" media="screen"?>
<rss version="2.0" xmlns:dc="https://purl.org/dc/elements/1.1/" xmlns:gran="https://www.granicus.com/schema/rss-supplements">
<channel>
  <title>Fixture Town: Main View Page (PEAK) (Minutes Feed)</title>
  <link>${VIEW_URL}</link>
  <description></description>
<item>
  <guid isPermaLink="false">00000000-0000-4000-8000-000000000001</guid>
  <title>City Council - Nov 23, 2026</title>
  <pubDate>Mon, 23 Nov 2026 05:00:00 -0800</pubDate>
  <gran:pubDateParts yr='2026' mo='11' day='23' hr='17' min='00' sec='0' tz='8' />
  <link>https://${HOST}/MinutesViewer.php?view_id=7&amp;clip_id=2103</link>
  <description><![CDATA[<p>Fixture text.</p>]]></description>
</item>
<item>
  <guid isPermaLink="false">00000000-0000-4000-8000-000000000002</guid>
  <title>Planning Commission - Dec 01, 2026</title>
  <link>https://${HOST}/MinutesViewer.php?view_id=7&amp;clip_id=2105</link>
</item>
<item>
  <guid isPermaLink="false">00000000-0000-4000-8000-000000000003</guid>
  <title>City Council - Oct 26, 2026</title>
  <gran:pubDateParts yr='2026' mo='10' day='26' hr='17' min='00' sec='0' tz='7' />
  <link>https://other.fixture.example/MinutesViewer.php?view_id=7&amp;clip_id=2089</link>
</item>
<item>
  <guid isPermaLink="false">00000000-0000-4000-8000-000000000004</guid>
  <title>City Council - no date</title>
  <link>https://${HOST}/MinutesViewer.php?view_id=7&amp;clip_id=2001</link>
</item>
</channel>
</rss>`;

const HTML_TYPE = 'text/html; charset=utf-8';
const XML_TYPE = 'text/xml;charset=utf-8';
const TERMS = {
  url: 'https://www.fixturetown.example.gov/terms',
  read_on: '2026-12-01',
  decision: 'allow',
} as const;

function body(
  unit: string,
  name: string,
  platform: GoverningBodyRow['platform'],
  site: string,
  pages: readonly { url: string; role: GoverningBodyRow['pages'][number]['role'] }[],
): GoverningBodyRow {
  return {
    unit_key: unit,
    office_type_ids: ['city-council'],
    name,
    site,
    platform,
    pages: pages.map((p) => ({ ...p, page_kind: p.role === 'members' ? 'roster' : 'site' })),
    found_via: 'unit_website',
    read_on: '2026-12-01',
    terms: TERMS,
  };
}

const TOWN = body(
  'census:000001',
  'City Council',
  'granicus',
  'https://www.fixturetown.example.gov/',
  [
    { url: 'https://www.fixturetown.example.gov/council', role: 'home' },
    { url: VIEW_URL, role: 'meetings' },
  ],
);
const TOWN_PLANNING = body(
  'census:000005',
  'Fixture Town Planning Commission',
  'granicus',
  'https://www.fixturetown.example.gov/',
  [{ url: `http://${HOST}/ViewPublisherRSS.php?view_id=7&mode=agendas`, role: 'meetings' }],
);
const COUNTY = body(
  'census:000002',
  'Board of Commissioners',
  'granicus',
  'https://www.fixturecounty.example.gov/',
  [{ url: 'https://fixturecounty.granicus.com/ViewPublisher.php?view_id=3', role: 'meetings' }],
);
const MUNICODE = body(
  'census:000003',
  'City Council',
  'municode',
  'https://www.fixtureville.example.gov/',
  [
    { url: 'https://www.fixtureville.example.gov/council', role: 'home' },
    { url: 'https://fixtureville-wi.municodemeetings.com/', role: 'meetings' },
  ],
);
const GOVACCESS = body(
  'census:000004',
  'City Council',
  'granicus',
  'https://www.fixturecity.example.gov/',
  [{ url: 'https://www.fixturecity.example.gov/council', role: 'home' }],
);

function harness(script: (url: URL) => Answer | undefined) {
  const bucket = createMemoryBucket();
  const fetcher = scriptFetcher(bucket, (req) => script(new URL(req.url)));
  return { ctx: s09Context(bucket, fetcher, { now: `${TODAY}T12:00:00.000Z` }), fetcher };
}

describe('Granicus view addresses', () => {
  it('reads a client and view from a view page or feed URL, and nothing from any other URL', () => {
    expect(granicusViewOf(VIEW_URL)).toEqual(VIEW);
    expect(
      granicusViewOf(`http://FIXTURETOWN.granicus.com/ViewPublisherRSS.php?view_id=7&mode=minutes`),
    ).toEqual(VIEW);
    for (const url of [
      'https://www.granicus.com/ViewPublisher.php?view_id=7',
      'https://granicus.com/ViewPublisher.php?view_id=7',
      'https://fixturetown.granicus.com.fixture.example/ViewPublisher.php?view_id=7',
      'https://fixturetown.granicus.com/ViewPublisher.php',
      'https://fixturetown.granicus.com/ViewPublisher.php?view_id=7a',
      'https://fixturetown.granicus.com/AgendaViewer.php?view_id=7&clip_id=1',
      'https://fixturetown.granicus.com/JSON.php?view_id=7',
      'ftp://fixturetown.granicus.com/ViewPublisher.php?view_id=7',
      'not a url',
    ]) {
      expect(granicusViewOf(url), url).toBeNull();
    }
  });

  it('builds the view page and minutes feed URLs and refuses a bad client or view id', () => {
    expect(granicusViewUrl(VIEW)).toBe(VIEW_URL);
    expect(granicusMinutesFeedUrl(VIEW)).toBe(
      'https://fixturetown.granicus.com/ViewPublisherRSS.php?view_id=7&mode=minutes',
    );
    for (const client of ['', 'Fixture', 'a.b', 'x/y', 'www', 'a'.repeat(64)]) {
      expect(() => granicusHost(client), client).toThrow(GranicusRequestError);
    }
    expect(() => granicusViewUrl({ client: 'fixturetown', viewId: '7&mode=x' })).toThrow(
      GranicusRequestError,
    );
  });
});

describe('the Granicus view page', () => {
  const page = parseGranicusViewPage(VIEW_PAGE, VIEW);

  it('gives each meeting once with its folder, date, time and viewer links on the client host', () => {
    expect(page.url).toBe(VIEW_URL);
    expect(page.meetings.map((m) => [m.id, m.folder, m.name, m.date, m.time, m.upcoming])).toEqual([
      ['501', null, 'City Council', '2027-01-11', '7:00 PM', true],
      ['2116', 'City Council', 'City Council', '2026-12-14', '7:00 PM', false],
      [
        '2107',
        'City Council',
        'City Council Special Work Session Meeting',
        '2026-12-02',
        '12:00 PM',
        false,
      ],
      ['2103', 'City Council', 'City Council', '2026-11-23', '7:00 PM', false],
      ['2095', 'City Council', 'City Council', '2026-11-09', '7:00 PM', false],
      ['2089', 'City Council', 'City Council', '2026-10-26', '7:00 PM', false],
      ['2080', 'City Council', 'City Council', '2026-10-12', '7:00 PM', false],
      ['2070', 'City Council', 'City Council', '2026-09-28', '7:00 PM', false],
      ['1500', 'City Council', 'City Council', '2024-01-08', '7:00 PM', false],
      ['2105', 'Planning Commission', 'Planning Commission', '2026-12-01', '7:00 PM', false],
    ]);
    const upcoming = page.meetings[0];
    expect(upcoming?.eventId).toBe('501');
    expect(upcoming?.clipId).toBeNull();
    expect(upcoming?.agendaUrl).toBe(`https://${HOST}/AgendaViewer.php?view_id=7&event_id=501`);
    const special = page.meetings.find((m) => m.id === '2107');
    expect(special?.agendaUrl).toBe(`https://${HOST}/AgendaViewer.php?view_id=7&clip_id=2107`);
    expect(special?.minutesUrls).toEqual([
      `https://${HOST}/MinutesViewer.php?view_id=7&clip_id=2107&doc_id=16bbc79d-0000-4000-8000-000000000001`,
    ]);
    // The off-host minutes link is dropped; an http link is read as https.
    expect(page.meetings.find((m) => m.id === '2089')?.minutesUrls).toEqual([
      `https://${HOST}/MinutesViewer.php?view_id=7&clip_id=2089`,
    ]);
    expect(page.meetings.find((m) => m.id === '2070')?.minutesUrls).toEqual([
      `https://${HOST}/MinutesViewer.php?view_id=7&clip_id=2070`,
    ]);
    expect(page.meetings.find((m) => m.id === '2116')?.minutesUrls).toEqual([]);
    // Several minutes of one meeting are read from its document selector.
    expect(page.meetings.find((m) => m.id === '2095')?.minutesUrls).toEqual([
      `https://${HOST}/MinutesViewer.php?view_id=7&clip_id=2095&doc_id=aaaa0000-0000-4000-8000-000000000001`,
      `https://${HOST}/MinutesViewer.php?view_id=7&clip_id=2095&doc_id=bbbb0000-0000-4000-8000-000000000002`,
    ]);
  });

  it('a row with no clip or event id, and a page with no listing, give no meeting', () => {
    expect(page.meetings.some((m) => m.date === '2026-09-14')).toBe(false);
    expect(
      parseGranicusViewPage('<html><body><p>Fixture</p></body></html>', VIEW).meetings,
    ).toEqual([]);
  });

  it('a body takes the meetings its folder names, or its own name when a meeting has no folder', () => {
    const council = bodyMeetings(page.meetings, 'Fixture Town City Council').map((m) => m.id);
    expect(council).toEqual([
      '501',
      '2116',
      '2107',
      '2103',
      '2095',
      '2089',
      '2080',
      '2070',
      '1500',
    ]);
    expect(bodyMeetings(page.meetings, 'Planning Commission').map((m) => m.id)).toEqual(['2105']);
    expect(bodyMeetings(page.meetings, 'Board of Commissioners')).toEqual([]);
  });

  it('the meetings become the local stage events, the special meeting named as such', () => {
    const events = granicusStoredEvents(bodyMeetings(page.meetings, 'City Council'));
    expect(events.map((e) => [e.id, e.date, e.time, e.bodyName])).toEqual([
      ['1500', '2024-01-08', '7:00 PM', 'City Council'],
      ['2070', '2026-09-28', '7:00 PM', 'City Council'],
      ['2080', '2026-10-12', '7:00 PM', 'City Council'],
      ['2089', '2026-10-26', '7:00 PM', 'City Council'],
      ['2095', '2026-11-09', '7:00 PM', 'City Council'],
      ['2103', '2026-11-23', '7:00 PM', 'City Council'],
      ['2107', '2026-12-02', '12:00 PM', 'City Council Special Work Session Meeting'],
      ['2116', '2026-12-14', '7:00 PM', 'City Council'],
      ['501', '2027-01-11', '7:00 PM', 'City Council'],
    ]);
    expect(events.every((e) => e.comment === null)).toBe(true);
  });

  it('six regular evening meetings in the last year give evenings, with the counts quoted', () => {
    expect(granicusMeetingSchedule(page, 'City Council', TODAY)).toEqual({
      times: ['evenings'],
      quote:
        '6 regular meetings of City Council from 2025-12-17 to 2026-12-16: daytime 0, evenings 6, weekends 0',
      sourceUrl: VIEW_URL,
    });
    // One meeting fewer in the window (as of a day before the newest), and the rule gives nothing.
    expect(granicusMeetingSchedule(page, 'City Council', '2026-12-13')).toBeNull();
    expect(granicusMeetingSchedule(page, 'Planning Commission', TODAY)).toBeNull();
  });

  it('the minutes documents in the window, newest first, each once', () => {
    const council = bodyMeetings(page.meetings, 'City Council');
    expect(granicusMinutesDocuments(council, TODAY)).toEqual([
      {
        url: `https://${HOST}/MinutesViewer.php?view_id=7&clip_id=2107&doc_id=16bbc79d-0000-4000-8000-000000000001`,
        date: '2026-12-02',
      },
      { url: `https://${HOST}/MinutesViewer.php?view_id=7&clip_id=2103`, date: '2026-11-23' },
      {
        url: `https://${HOST}/MinutesViewer.php?view_id=7&clip_id=2095&doc_id=aaaa0000-0000-4000-8000-000000000001`,
        date: '2026-11-09',
      },
      {
        url: `https://${HOST}/MinutesViewer.php?view_id=7&clip_id=2095&doc_id=bbbb0000-0000-4000-8000-000000000002`,
        date: '2026-11-09',
      },
      { url: `https://${HOST}/MinutesViewer.php?view_id=7&clip_id=2089`, date: '2026-10-26' },
      { url: `https://${HOST}/MinutesViewer.php?view_id=7&clip_id=2080`, date: '2026-10-12' },
      { url: `https://${HOST}/MinutesViewer.php?view_id=7&clip_id=2070`, date: '2026-09-28' },
    ]);
    // The 2024 meeting is outside the 24-month window; a narrower window keeps less.
    expect(granicusMinutesDocuments(council, TODAY, '2026-11-01').map((d) => d.date)).toEqual([
      '2026-12-02',
      '2026-11-23',
      '2026-11-09',
      '2026-11-09',
    ]);
    expect(granicusMinutesDocuments(council, '2024-06-01').map((d) => d.date)).toEqual([
      '2024-01-08',
    ]);
  });
});

describe('the Granicus minutes feed', () => {
  it('gives each item on the client host with a date, from its date parts or its title', () => {
    expect(parseGranicusFeed(FEED, VIEW)).toEqual([
      {
        clipId: '2103',
        name: 'City Council',
        date: '2026-11-23',
        url: `https://${HOST}/MinutesViewer.php?view_id=7&clip_id=2103`,
      },
      {
        clipId: '2105',
        name: 'Planning Commission',
        date: '2026-12-01',
        url: `https://${HOST}/MinutesViewer.php?view_id=7&clip_id=2105`,
      },
    ]);
  });

  it('a feed of one item is read, an empty channel gives nothing, and a page that is not RSS throws', () => {
    const one = FEED.replace(/<item>[\s\S]*<\/item>/, (all) =>
      all.slice(0, all.indexOf('</item>') + 7),
    );
    expect(parseGranicusFeed(one, VIEW).map((item) => item.clipId)).toEqual(['2103']);
    expect(
      parseGranicusFeed('<rss version="2.0"><channel><title>x</title></channel></rss>', VIEW),
    ).toEqual([]);
    expect(() => parseGranicusFeed('<html><body>Fixture</body></html>', VIEW)).toThrow(
      LocalSourceError,
    );
  });

  it('feed items become minutes documents the same way', () => {
    expect(
      granicusMinutesDocuments(parseGranicusFeed(FEED, VIEW), TODAY).map((d) => d.date),
    ).toEqual(['2026-12-01', '2026-11-23']);
  });

  it('is read through the fetcher as crawl class for the state, redirects kept on the client host', async () => {
    const { ctx, fetcher } = harness((url) =>
      url.pathname === '/ViewPublisherRSS.php' ? { body: FEED, contentType: XML_TYPE } : undefined,
    );
    const items = await readGranicusMinutesFeed(ctx, VIEW, 'MN');
    expect(items).toHaveLength(2);
    expect(fetcher.requests).toHaveLength(1);
    const req = fetcher.requests[0]?.req;
    expect(req?.url).toBe(granicusMinutesFeedUrl(VIEW));
    expect(req?.class).toBe('crawl');
    expect(req?.state).toBe('MN');
    expect(req?.followRedirect?.(`https://${HOST}/DocumentViewer.php?file=zz.pdf`)).toBe(true);
    expect(req?.followRedirect?.('https://other.fixture.example/')).toBe(false);
  });
});

describe('the registry bodies on Municode Meetings and Granicus Peak', () => {
  it('Municode Meetings hosts are refused, matching the forbidden register entry', async () => {
    for (const host of [
      'fixtureville-wi.municodemeetings.com',
      'municodemeetings.com',
      'MEETINGS.municode.com.',
    ]) {
      expect(isMunicodeMeetingsHost(host), host).toBe(true);
    }
    for (const host of [
      'library.municode.com',
      'www.municode.com',
      'fixture.municodeweb.com',
      HOST,
    ]) {
      expect(isMunicodeMeetingsHost(host), host).toBe(false);
    }
    const sources = await loadSources();
    const entry = sources.find((candidate) => candidate.id === MUNICODE_MEETINGS_SOURCE_ID);
    expect(entry?.forbidden).toBe(true);
    expect([...(entry?.hosts ?? [])].sort()).toEqual([...MUNICODE_MEETINGS_HOSTS].sort());
    const rules = sourceHostRules(sources);
    expect(isForbiddenHost('fixtureville-wi.municodemeetings.com', rules)).toBe(true);
    expect(isForbiddenHost(HOST, rules)).toBe(false);
  });

  it('the Granicus Peak register entry is read as crawl class, as the reader asks', async () => {
    const entry = (await loadSources()).find((candidate) => candidate.id === SOURCE_IDS[0]);
    expect(entry?.forbidden).toBe(false);
    expect(entry?.fetch_class).toBe('crawl');
    expect(granicusViewOf(entry?.url ?? '')).not.toBeNull();
  });

  it('plans each body: Municode Meetings refused, a Granicus view read, a Granicus site counted', () => {
    const plan = planPlatformBodies([TOWN, COUNTY, MUNICODE, GOVACCESS, TOWN_PLANNING]);
    expect(plan.granicus.map((t) => [t.body.unit_key, t.view])).toEqual([
      ['census:000001', VIEW],
      ['census:000002', { client: 'fixturecounty', viewId: '3' }],
      ['census:000005', VIEW],
    ]);
    expect(plan.refused.map((r) => [r.body.unit_key, r.platform, r.sourceId])).toEqual([
      ['census:000003', 'municode', 'municode-meetings'],
    ]);
    expect(plan.granicusWithoutView).toBe(1);
  });

  it('reads each view once for its bodies, lists a failed view, and never asks a Municode host', async () => {
    const { ctx, fetcher } = harness((url) => {
      if (url.host === HOST && url.pathname === '/ViewPublisher.php') {
        return { body: VIEW_PAGE, contentType: HTML_TYPE };
      }
      if (url.host === 'fixturecounty.granicus.com') {
        return { kind: 'error', status: 503, reason: 'http_status' };
      }
      return undefined;
    });
    const result = await readPlatformBodies(ctx, 'MN', [
      TOWN,
      COUNTY,
      MUNICODE,
      GOVACCESS,
      TOWN_PLANNING,
    ]);
    expect(fetcher.requests.map((r) => [r.req.url, r.req.class, r.req.state])).toEqual([
      [VIEW_URL, 'crawl', 'MN'],
      ['https://fixturecounty.granicus.com/ViewPublisher.php?view_id=3', 'crawl', 'MN'],
    ]);
    expect(result.state).toBe('MN');
    expect(result.refused).toEqual(['census:000003']);
    expect(result.granicusWithoutView).toBe(1);
    expect(result.failed).toEqual([
      {
        unitKey: 'census:000002',
        view: { client: 'fixturecounty', viewId: '3' },
        reason: 'http_status',
      },
    ]);
    expect(result.reads.map((r) => r.unitKey)).toEqual(['census:000001', 'census:000005']);
    const town = result.reads[0];
    expect(town?.sourceUrl).toBe(VIEW_URL);
    expect(town?.checkedAt).toBe(`${TODAY}T12:00:00.000Z`);
    expect(town?.officeTypeIds).toEqual(['city-council']);
    expect(town?.schedule?.times).toEqual(['evenings']);
    expect(town?.events).toHaveLength(9);
    expect(town?.minutes).toHaveLength(7);
    const planning = result.reads[1];
    expect(planning?.events.map((e) => e.id)).toEqual(['2105']);
    expect(planning?.schedule).toBeNull();
    expect(planning?.minutes).toEqual([
      { url: `https://${HOST}/MinutesViewer.php?view_id=7&clip_id=2105`, date: '2026-12-01' },
    ]);
  });

  it('a view page that is not HTML fails its body and keeps nothing', async () => {
    const { ctx } = harness(() => ({ body: '%PDF-1.7 fixture', contentType: 'application/pdf' }));
    const result = await readPlatformBodies(ctx, 'MN', [TOWN]);
    expect(result.reads).toEqual([]);
    expect(result.failed).toEqual([
      { unitKey: 'census:000001', view: VIEW, reason: 'invalid_shape' },
    ]);
  });
});

describe('the states a run takes', () => {
  it('reads a list of state codes or all', () => {
    expect(platformStates('mn, wi,MN')).toEqual(['MN', 'WI']);
    const all = platformStates('all');
    expect(all).toHaveLength(51);
    expect(all).toContain('DC');
    expect(() => platformStates('MN,XX')).toThrow(GranicusRequestError);
  });
});
