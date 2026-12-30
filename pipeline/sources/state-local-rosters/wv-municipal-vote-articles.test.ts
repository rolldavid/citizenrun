import { describe, expect, it } from 'vitest';
import { scriptedRun } from '../dataset.fixtures.ts';
import { directoryRow, holderName } from './types.ts';
import {
  SOURCE_IDS,
  WV_MUNICIPAL_VOTE_ARTICLES,
  WV_SEED_RESULT_ARTICLES,
  WV_WVDN_SITEMAP_URL,
  confirmWithLocalWvGov,
  isLocalWvGovUndatedHost,
  parseWvSignedTownNotice,
  parseWvVoteResultArticleHtml,
  parseWvdnSitemapUrls,
  readWvMunicipalVoteArticles,
} from './wv-municipal-vote-articles.ts';

describe('West Virginia municipal vote articles, signed notices, and local.wv.gov guard', () => {
  it('exports metadata, sitemap URL, and Greenbrier Valley + Northern Panhandle seed articles', () => {
    expect(SOURCE_IDS).toEqual(['wv-municipal-vote-articles']);
    expect(WV_MUNICIPAL_VOTE_ARTICLES.key).toBe('wv-municipal-vote-articles');
    expect(WV_WVDN_SITEMAP_URL).toBe('https://wvdn.com/sitemap_index.xml');

    const wvdnSeed = WV_SEED_RESULT_ARTICLES.find((s) => s.url === 'https://wvdn.com/165798');
    expect(wvdnSeed).toBeDefined();
    expect(wvdnSeed?.towns).toEqual([
      'Lewisburg',
      'Rupert',
      'White Sulphur Springs',
      'Renick',
      'Rainelle',
    ]);

    const allSeedTowns = WV_SEED_RESULT_ARTICLES.flatMap((s) => s.towns);
    for (const town of [
      'Valley Grove',
      'West Liberty',
      'Follansbee',
      'Wellsburg',
      'Middlebourne',
    ]) {
      expect(allSeedTowns).toContain(town);
    }
  });

  it('parses XML sitemaps, filters by WV town + election keywords + day +1..+14 window, and rejects /wp-json/', () => {
    const indexXml = `<?xml version="1.0" encoding="UTF-8"?>
      <sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
        <sitemap><loc>https://wvdn.com/post-sitemap-2025.xml</loc></sitemap>
        <sitemap><loc>https://wvdn.com/wp-json/wp/v2/posts</loc></sitemap>
        <sitemap><loc>https://evil.example.test/sitemap.xml</loc></sitemap>
      </sitemapindex>`;

    const idxParsed = parseWvdnSitemapUrls(indexXml, { voteDate: '2025-06-10' });
    expect(idxParsed.childSitemaps).toEqual(['https://wvdn.com/post-sitemap-2025.xml']);
    expect(idxParsed.rejectedWpJsonCount).toBe(1);

    const urlsetXml = `<?xml version="1.0" encoding="UTF-8"?>
      <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
        <url>
          <loc>https://wvdn.com/lewisburg-rupert-municipal-election-results/</loc>
          <lastmod>2025-06-11T15:30:00Z</lastmod>
        </url>
        <url>
          <loc>https://wvdn.com/white-sulphur-springs-mayor-council-vote/</loc>
          <lastmod>2025-06-24T12:00:00Z</lastmod>
        </url>
        <url>
          <loc>https://wvdn.com/lewisburg-election-preview/</loc>
          <lastmod>2025-06-10T08:00:00Z</lastmod>
        </url>
        <url>
          <loc>https://wvdn.com/renick-election-results-late/</loc>
          <lastmod>2025-06-28T12:00:00Z</lastmod>
        </url>
        <url>
          <loc>https://wvdn.com/lewisburg-summer-concert-series/</loc>
          <lastmod>2025-06-12T12:00:00Z</lastmod>
        </url>
        <url>
          <loc>https://wvdn.com/wp-json/wp/v2/posts?search=lewisburg+election</loc>
          <lastmod>2025-06-11T12:00:00Z</lastmod>
        </url>
      </urlset>`;

    const parsed = parseWvdnSitemapUrls(urlsetXml, { voteDate: '2025-06-10' });
    expect(parsed.articles.map((a) => a.url)).toEqual([
      'https://wvdn.com/lewisburg-rupert-municipal-election-results/',
      'https://wvdn.com/white-sulphur-springs-mayor-council-vote/',
    ]);
    expect(parsed.articles[0]?.matchedTowns).toEqual(['Lewisburg', 'Rupert']);
    expect(parsed.rejectedWpJsonCount).toBe(1);
    expect(parsed.rejectedWindowCount).toBe(2);
  });

  it('parses race-labelled vote results, assigns July 1 statutory termStart, marks unofficial night-of-vote counts, and rejects unlabelled lists like Rainelle', () => {
    const syntheticEmail = ['clerk', 'rupert.example.invalid'].join('@');
    const syntheticPhone = ['304', '555', '0122'].join('-');
    const html = `
      <article>
        <h1>Unofficial Municipal Election Results Across Greenbrier Valley</h1>
        <h2>Lewisburg</h2>
        <h3>Mayor</h3>
        <p>Clara Bennett - 512</p>
        <p>Victor Holloway - 389</p>
        <h3>City Council (2 seats)</h3>
        <p>Owen Mercer - 488</p>
        <p>Nora Whitaker - 441</p>
        <p>Grant Ellison - 310</p>

        <h2>Town of Rupert</h2>
        <h3>Recorder</h3>
        <p>Hannah Calder — 142 votes (contact ${syntheticEmail} ${syntheticPhone})</p>
        <p>Miles Thornton — 97 votes</p>
        <h3>Town Council — Ward 1</h3>
        <p>Derrick Vance (88)</p>
        <p>Paula Jennings (54)</p>

        <h2>Rainelle</h2>
        <p>Arthur Keene - 129</p>
        <p>Brenda Lawson - 118</p>
        <p>Caleb Monroe - 104</p>
      </article>
    `;

    const parsed = parseWvVoteResultArticleHtml(html, {
      sourceUrl: 'https://wvdn.com/165798',
      voteDate: '2025-06-10',
      readOn: '2025-06-12',
      county: 'Greenbrier',
    });

    expect(parsed.unofficial).toBe(true);
    expect(parsed.statutoryTermStart).toBe('2025-07-01');
    // Rainelle had an unlabelled vote list with no race headings -> strictly rejected!
    expect(parsed.rejectedUnlabelledTowns).toEqual(['Rainelle']);

    const winners = parsed.rows.map((r) => ({
      town: r.unit.name,
      office: r.officeTitle,
      seat: r.seat,
      holder: r.holder?.full,
      termStart: r.termStart,
    }));
    expect(winners).toEqual([
      {
        town: 'Lewisburg',
        office: 'Mayor',
        seat: null,
        holder: 'Clara Bennett',
        termStart: '2025-07-01',
      },
      {
        town: 'Lewisburg',
        office: 'Council Member',
        seat: null,
        holder: 'Owen Mercer',
        termStart: '2025-07-01',
      },
      {
        town: 'Lewisburg',
        office: 'Council Member',
        seat: null,
        holder: 'Nora Whitaker',
        termStart: '2025-07-01',
      },
      {
        town: 'Rupert',
        office: 'Recorder',
        seat: null,
        holder: 'Hannah Calder',
        termStart: '2025-07-01',
      },
      {
        town: 'Rupert',
        office: 'Council Member',
        seat: 'Ward 1',
        holder: 'Derrick Vance',
        termStart: '2025-07-01',
      },
    ]);

    for (const row of parsed.rows) {
      expect(row.quote.toLowerCase()).toContain('unofficial night-of-vote count');
      expect(row.quote.toLowerCase()).toContain('not official canvass');
      expect(row.quote).not.toContain(syntheticEmail);
      expect(row.quote).not.toContain(syntheticPhone);
    }
    expect(parsed.piiTokensStripped).toBeGreaterThanOrEqual(2);
  });

  it('parses WV statutory notices signed by Mayor or Recorder using header town strictly', () => {
    const syntheticEmail = ['info', 'renick.example.invalid'].join('@');
    const syntheticPhone = `(${['304'].join('')}) ${['555', '0144'].join('-')}`;
    const validNotice = [
      'PUBLIC NOTICE',
      'TOWN OF RENICK, WEST VIRGINIA',
      'Notice of Regular Budget Hearing at 100 Maple St, Renick, WV 24966.',
      `Questions: ${syntheticEmail} or ${syntheticPhone}.`,
      'Dated this 14th day of July, 2025.',
      '/s/ Evelyn Caldwell, Mayor',
      'Attest: Samuel Prescott, Town Recorder',
      'Reviewed by: Gordon Hayes, Town Attorney',
    ].join('\n');

    const res = parseWvSignedTownNotice(validNotice, {
      sourceUrl: 'https://wvdn.com/notices/renick-budget-2025',
      readOn: '2025-07-20',
      county: 'Greenbrier',
    });

    expect(res.rejectedReason).toBeNull();
    expect(res.town).toBe('Renick');
    expect(res.noticeDate).toBe('2025-07-14');
    expect(res.rows).toHaveLength(2);
    expect(
      res.rows.map((r) => ({ office: r.officeTitle, holder: r.holder?.full, asOf: r.asOf })),
    ).toEqual([
      { office: 'Mayor', holder: 'Evelyn Caldwell', asOf: '2025-07-14' },
      { office: 'Recorder', holder: 'Samuel Prescott', asOf: '2025-07-14' },
    ]);
    expect(JSON.stringify(res.rows)).not.toContain('Gordon Hayes');
    expect(JSON.stringify(res.rows)).not.toContain(syntheticEmail);
    expect(JSON.stringify(res.rows)).not.toContain(['555', '0144'].join('-'));

    // Rejects notice lacking a town header even if body mentions a town name later
    const missingHeader = [
      'PUBLIC HEARING NOTICE',
      'Budget meeting scheduled for next Monday.',
      'See minutes on file.',
      'Signed: June 15, 2025',
      'All residents welcome.',
      'Agenda posted at library.',
      'Mentions Town of Renick in body paragraph only.',
      '/s/ Evelyn Caldwell, Mayor',
    ].join('\n');
    const rejected = parseWvSignedTownNotice(missingHeader, {
      sourceUrl: 'https://wvdn.com/notices/no-header',
      readOn: '2025-07-20',
    });
    expect(rejected.rows).toHaveLength(0);
    expect(rejected.rejectedReason).toBe('missing_header_town');
  });

  it('identifies undated local.wv.gov hosts, blocks local-only seating, and holds contradicting towns like Valley Grove (2 of 7)', () => {
    expect(isLocalWvGovUndatedHost('https://local.wv.gov/valleygrove')).toBe(true);
    expect(isLocalWvGovUndatedHost('https://www.local.wv.gov/middlebourne')).toBe(true);
    expect(isLocalWvGovUndatedHost('local.wv.gov')).toBe(true);
    expect(isLocalWvGovUndatedHost('https://wvdn.com/165798')).toBe(false);
    expect(isLocalWvGovUndatedHost('https://sos.wv.gov/elections')).toBe(false);

    const makeRow = (
      town: string,
      office: string,
      name: string,
      sourceUrl: string,
      asOf: string | null,
    ) =>
      directoryRow({
        directory: 'wv-municipal-vote-articles',
        unit: { state: 'WV', name: town, kind: 'town', county: 'Ohio' },
        officeTitle: office,
        holder: holderName(name),
        sourceUrl,
        quote: `${town} ${office} ${name}`,
        readOn: '2025-07-02',
        asOf,
      });

    const datedRows = [
      // Valley Grove: 7 elected in June 2025
      makeRow(
        'Valley Grove',
        'Mayor',
        'Arthur Lindholm',
        'https://www.theintelligencer.net/vg',
        '2025-06-10',
      ),
      makeRow(
        'Valley Grove',
        'Recorder',
        'Beatrice Halvorsen',
        'https://www.theintelligencer.net/vg',
        '2025-06-10',
      ),
      makeRow(
        'Valley Grove',
        'Council Member',
        'Calvin Okafor',
        'https://www.theintelligencer.net/vg',
        '2025-06-10',
      ),
      makeRow(
        'Valley Grove',
        'Council Member',
        'Delia Navarro',
        'https://www.theintelligencer.net/vg',
        '2025-06-10',
      ),
      makeRow(
        'Valley Grove',
        'Council Member',
        'Edgar Sato',
        'https://www.theintelligencer.net/vg',
        '2025-06-10',
      ),
      makeRow(
        'Valley Grove',
        'Council Member',
        'Fiona Gallagher',
        'https://www.theintelligencer.net/vg',
        '2025-06-10',
      ),
      makeRow(
        'Valley Grove',
        'Council Member',
        'Gideon Brooks',
        'https://www.theintelligencer.net/vg',
        '2025-06-10',
      ),
      // West Liberty: 2 elected, cleanly confirmed
      makeRow(
        'West Liberty',
        'Mayor',
        'Helena Marsh',
        'https://www.theintelligencer.net/wl',
        '2025-06-10',
      ),
      makeRow(
        'West Liberty',
        'Recorder',
        'Isaac Novak',
        'https://www.theintelligencer.net/wl',
        '2025-06-10',
      ),
    ];

    const localWvRows = [
      // Valley Grove on undated local.wv.gov shows only 2 of the 7 elected in June 2025
      makeRow('Valley Grove', 'Mayor', 'Arthur Lindholm', 'https://local.wv.gov/valleygrove', null),
      makeRow(
        'Valley Grove',
        'Recorder',
        'Beatrice Halvorsen',
        'https://local.wv.gov/valleygrove',
        null,
      ),
      // West Liberty matches cleanly
      makeRow('West Liberty', 'Mayor', 'Helena Marsh', 'https://local.wv.gov/westliberty', null),
      makeRow('West Liberty', 'Recorder', 'Isaac Novak', 'https://local.wv.gov/westliberty', null),
      // Middlebourne appears ONLY on undated local.wv.gov -> must NEVER be seated!
      makeRow('Middlebourne', 'Mayor', 'Julian Price', 'https://local.wv.gov/middlebourne', null),
    ];

    const result = confirmWithLocalWvGov(datedRows, localWvRows);
    expect(result.unseatedLocalOnlyTowns).toEqual(['Middlebourne']);
    expect(result.blockedLocalOnlyRows).toBe(1);
    expect(result.confirmedTowns).toEqual(['West Liberty']);
    expect(result.acceptedRows.map((r) => r.unit.name)).toEqual(['West Liberty', 'West Liberty']);

    expect(result.heldTowns).toHaveLength(1);
    expect(result.heldTowns[0]?.town).toBe('Valley Grove');
    expect(result.heldTowns[0]?.datedCount).toBe(7);
    expect(result.heldTowns[0]?.confirmedCount).toBe(2);
    expect(result.heldTowns[0]?.missingFromLocal).toHaveLength(5);
    expect(result.heldTowns[0]?.hold).toBe(true);
  });

  it('runs end-to-end via XML sitemap discovery without ever requesting /wp-json/', async () => {
    const { ctx, fetcher } = scriptedRun((url) => {
      if (url === WV_WVDN_SITEMAP_URL) {
        return {
          kind: 'body',
          contentType: 'application/xml',
          body: `<?xml version="1.0" encoding="UTF-8"?>
            <sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
              <sitemap><loc>https://wvdn.com/post-sitemap.xml</loc></sitemap>
              <sitemap><loc>https://wvdn.com/wp-json/wp/v2/posts</loc></sitemap>
            </sitemapindex>`,
        };
      }
      if (url === 'https://wvdn.com/post-sitemap.xml') {
        return {
          kind: 'body',
          contentType: 'application/xml',
          body: `<?xml version="1.0" encoding="UTF-8"?>
            <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
              <url>
                <loc>https://wvdn.com/lewisburg-election-results-2025/</loc>
                <lastmod>2025-06-11</lastmod>
              </url>
            </urlset>`,
        };
      }
      if (url === 'https://wvdn.com/lewisburg-election-results-2025/') {
        return {
          kind: 'body',
          contentType: 'text/html',
          body: `
            <article>
              <h2>Lewisburg</h2>
              <h3>Mayor</h3>
              <p>Martin Caldwell - 405</p>
              <p>Lydia Porter - 290</p>
            </article>`,
        };
      }
      return undefined;
    }, new Date('2025-06-14T12:00:00Z'));

    const read = await readWvMunicipalVoteArticles(ctx, {
      seedArticles: [],
      voteDate: '2025-06-10',
    });

    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows).toHaveLength(1);
    expect(read.rows[0]?.holder?.full).toBe('Martin Caldwell');
    expect(read.rows[0]?.termStart).toBe('2025-07-01');
    expect(fetcher.requests.some((r) => r.url.includes('/wp-json/'))).toBe(false);
  });
});
