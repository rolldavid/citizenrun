import { describe, expect, it } from 'vitest';
import { scriptedRun } from '../dataset.fixtures.ts';
import {
  MO_OATH_BLOCKED_HOSTS,
  MO_OATH_NEWS,
  MO_OATH_NEWS_OUTLETS,
  MO_SCHOOL_BOARD_MONTH_CALENDAR,
  SOURCE_IDS,
  assembleThreeYearSchoolBoard,
  buildWpOathSearchUrl,
  extractMoSchoolOathMembers,
  parseBloxOathSearchHtml,
  parseWpOathPostsJson,
  readMoOathNews,
  type MoOathNewsOutlet,
} from './mo-oath-news.ts';

describe('Missouri April school-board oath posts reader', () => {
  it('exports outlets, calendar, blocked hosts, and builds April–June WordPress search URLs', () => {
    expect(SOURCE_IDS).toEqual(['mo-oath-news']);
    expect(MO_OATH_NEWS.key).toBe('mo-oath-news');
    expect(MO_SCHOOL_BOARD_MONTH_CALENDAR).toEqual({ MO: 3, OK: 1, KS: 1 });

    const outletHosts = MO_OATH_NEWS_OUTLETS.map((o) => o.host);
    expect(outletHosts).toContain('kttn.com');
    expect(outletHosts).toContain('suntimesnews.com');

    expect(MO_OATH_BLOCKED_HOSTS.has('bethanyclipper.com')).toBe(true);
    expect(MO_OATH_BLOCKED_HOSTS.has('www.kmmo.com')).toBe(true);
    expect(MO_OATH_BLOCKED_HOSTS.has('kmmo.com')).toBe(true);

    const kttnUrl = buildWpOathSearchUrl('kttn.com', { year: 2026 });
    expect(kttnUrl).not.toBeNull();
    expect(kttnUrl).toContain('https://kttn.com/wp-json/wp/v2/posts');
    expect(kttnUrl).toContain('after=2026-04-01T00%3A00%3A00');
    expect(kttnUrl).toContain('before=2026-06-30T23%3A59%3A59');

    // Blocked hosts never get a search URL
    expect(buildWpOathSearchUrl('bethanyclipper.com', { year: 2026 })).toBeNull();
    expect(buildWpOathSearchUrl('www.kmmo.com', { year: 2026 })).toBeNull();
  });

  it('parses WordPress REST JSON and BLOX search HTML while refusing blocked hosts and stripping PII', () => {
    const kttn = MO_OATH_NEWS_OUTLETS.find((o) => o.id === 'kttn');
    expect(kttn).toBeDefined();
    if (kttn === undefined) return;
    const syntheticPhone = ['660', '555', '0191'].join('-');
    const syntheticEmail = ['desk', 'kttn.example.invalid'].join('@');
    const wpPosts = parseWpOathPostsJson(
      [
        {
          id: 501,
          date: '2026-04-15T09:00:00',
          link: 'https://kttn.com/trenton-r-ix-board-reorganizes/',
          title: { rendered: 'Trenton R-IX Board Certifies Election &amp; Swears In Members' },
          content: {
            rendered: `<p>Board Secretary Claire Dawson administered the oath of office to Arthur Nolan and Beatrice Grant. Call ${syntheticPhone} or email ${syntheticEmail}.</p>`,
          },
        },
        {
          id: 502,
          date: '2026-04-16T09:00:00',
          link: 'https://external.example.test/spoof',
          title: { rendered: 'Spoof' },
          content: { rendered: '<p>Ignored off-host URL</p>' },
        },
      ],
      kttn,
    );

    expect(wpPosts).toHaveLength(1);
    expect(wpPosts[0]?.publishedDate).toBe('2026-04-15');
    expect(wpPosts[0]?.text).not.toContain(syntheticPhone);
    expect(wpPosts[0]?.text).not.toContain(syntheticEmail);
    expect(wpPosts[0]?.piiTokensStripped).toBeGreaterThanOrEqual(2);

    const bloxOutlet = MO_OATH_NEWS_OUTLETS.find((o) => o.cms === 'blox');
    expect(bloxOutlet).toBeDefined();
    if (bloxOutlet === undefined) return;
    const bloxHtml = `
      <section>
        <article class="tnt-asset">
          <h3 class="tnt-headline"><a href="/news/union-r-xi-board-oath-2026/">Union R-XI Board Swears In Newly Elected Members</a></h3>
          <time datetime="2026-04-18T12:00:00-05:00">Apr 18, 2026</time>
          <p class="tnt-summary">The board certified the April election results and administered the oath of office to Derek Hollis and Elaine Whitaker.</p>
        </article>
      </section>
    `;
    const bloxPosts = parseBloxOathSearchHtml(bloxHtml, bloxOutlet);
    expect(bloxPosts).toHaveLength(1);
    expect(bloxPosts[0]?.url).toBe(`https://${bloxOutlet.host}/news/union-r-xi-board-oath-2026/`);
    expect(bloxPosts[0]?.publishedDate).toBe('2026-04-18');

    const blockedOutlet: MoOathNewsOutlet = {
      id: 'kmmo',
      name: 'KMMO',
      host: 'www.kmmo.com',
      cms: 'wordpress',
      state: 'MO',
      counties: ['Saline'],
    };
    expect(
      parseWpOathPostsJson([{ id: 1, link: 'https://www.kmmo.com/post' }], blockedOutlet),
    ).toEqual([]);
  });

  it('excludes non-member Board Secretary on one board while allowing the same person as an elected member on another board', () => {
    // Post 1: Trenton R-IX where Claire Dawson is non-member Board Secretary (MUST be excluded!)
    const trentonPost = {
      outletId: 'kttn',
      host: 'kttn.com',
      url: 'https://kttn.com/trenton-r-ix-oath-2026/',
      title: 'Trenton R-IX Board of Education Reorganizes',
      publishedDate: '2026-04-14',
      text: [
        'The Trenton R-IX School District Board of Education certified the April 2026 election results Tuesday night.',
        'Board Secretary Claire Dawson administered the oath of office to newly elected members Martin Keller and Paula Simmons for three-year terms.',
        'Martin Keller was elected president of the board.',
        'Superintendent Gregory Vance thanked outgoing member Thomas Avery.',
      ].join(' '),
      piiTokensStripped: 0,
    };

    const trentonResult = extractMoSchoolOathMembers(trentonPost, {
      today: '2026-05-01',
      county: 'Grundy',
    });
    expect(trentonResult.certified).toBe(true);
    expect(trentonResult.oathAdministered).toBe(true);
    expect(trentonResult.certificationStatus).toBe('certified_oath');
    expect(
      trentonResult.rows.map((r) => ({ holder: r.holder?.full, role: r.role, termEnd: r.termEnd })),
    ).toEqual([
      { holder: 'Martin Keller', role: 'President', termEnd: '2029-04' },
      { holder: 'Paula Simmons', role: null, termEnd: '2029-04' },
    ]);
    // Claire Dawson (Board Secretary), Gregory Vance (Superintendent), and Thomas Avery (outgoing) are excluded!
    expect(JSON.stringify(trentonResult.rows)).not.toContain('Claire Dawson');
    expect(JSON.stringify(trentonResult.rows)).not.toContain('Gregory Vance');
    expect(JSON.stringify(trentonResult.rows)).not.toContain('Thomas Avery');

    // Post 2: Pleasant View R-VI where Claire Dawson IS sworn in as an elected board member!
    const pleasantViewPost = {
      outletId: 'kttn',
      host: 'kttn.com',
      url: 'https://kttn.com/pleasant-view-r-vi-oath-2026/',
      title: 'Pleasant View R-VI School Board Swears In Members',
      publishedDate: '2026-04-16',
      text: [
        'The Pleasant View R-VI School District board certified the election results and reorganized.',
        'Secretary to the Board Linda Navarro administered the oath of office to Claire Dawson and Owen Gallagher.',
      ].join(' '),
      piiTokensStripped: 0,
    };

    const pvResult = extractMoSchoolOathMembers(pleasantViewPost, {
      today: '2026-05-01',
      county: 'Grundy',
    });
    expect(pvResult.rows.map((r) => r.holder?.full)).toEqual(['Claire Dawson', 'Owen Gallagher']);
    expect(JSON.stringify(pvResult.rows)).not.toContain('Linda Navarro');
  });

  it('assembles a complete 7-seat Missouri school board across 3 staggered April years and drops expired terms', () => {
    const makePost = (year: number, names: string) => ({
      outletId: 'kttn',
      host: 'kttn.com',
      url: `https://kttn.com/trenton-r-ix-oath-${String(year)}/`,
      title: `Trenton R-IX Board Certifies April ${String(year)} Election`,
      publishedDate: `${String(year)}-04-15`,
      text: `The Trenton R-IX School District certified the April ${String(year)} election results. Board Secretary Claire Dawson administered the oath of office to ${names}.`,
      piiTokensStripped: 0,
    });

    // 2023 class expires 2026-04 (expired as of 2026-05-10); 2024 (2 seats), 2025 (2 seats), 2026 (3 seats) = 7 seats
    const r2023 = extractMoSchoolOathMembers(
      makePost(2023, 'Expired Member One and Expired Member Two'),
      {
        today: '2026-05-10',
        county: 'Grundy',
      },
    );
    expect(r2023.rows).toHaveLength(0);
    expect(r2023.expiredDropped).toBe(2);

    const r2024 = extractMoSchoolOathMembers(makePost(2024, 'Alice Monroe and Brian Stafford'), {
      today: '2026-05-10',
      county: 'Grundy',
    });
    const r2025 = extractMoSchoolOathMembers(makePost(2025, 'Carlos Medina and Diana Foster'), {
      today: '2026-05-10',
      county: 'Grundy',
    });
    const r2026 = extractMoSchoolOathMembers(
      makePost(2026, 'Edward Brooks, Fiona Halstead, and George Whitaker'),
      { today: '2026-05-10', county: 'Grundy' },
    );

    const assembled = assembleThreeYearSchoolBoard(
      [...r2024.rows, ...r2025.rows, ...r2026.rows],
      '2026-05-10',
    );
    expect(assembled.districts).toHaveLength(1);
    expect(assembled.districts[0]?.memberCount).toBe(7);
    expect(assembled.districts[0]?.complete).toBe(true);
    expect(assembled.districts[0]?.yearsCovered).toEqual([2024, 2025, 2026]);
    expect(assembled.rows.map((r) => r.termEnd)).toEqual([
      '2027-04',
      '2027-04',
      '2028-04',
      '2028-04',
      '2029-04',
      '2029-04',
      '2029-04',
    ]);
  });

  it('queries 3 consecutive years end-to-end and never touches blocked hosts', async () => {
    const blockedOutlet: MoOathNewsOutlet = {
      id: 'bethany-clipper',
      name: 'Bethany Republican-Clipper',
      host: 'bethanyclipper.com',
      cms: 'wordpress',
      state: 'MO',
      counties: ['Harrison'],
    };
    const kttn = MO_OATH_NEWS_OUTLETS.find((o) => o.id === 'kttn');
    expect(kttn).toBeDefined();
    if (kttn === undefined) return;

    const { ctx, fetcher } = scriptedRun((url) => {
      if (
        url.startsWith('https://kttn.com/wp-json/wp/v2/posts') &&
        url.includes('after=2024-04-01')
      ) {
        return {
          kind: 'body',
          contentType: 'application/json',
          body: JSON.stringify([
            {
              id: 1,
              date: '2024-04-12T10:00:00',
              link: 'https://kttn.com/laredo-r-vii-2024/',
              title: { rendered: 'Laredo R-VII School Board Swears In Members' },
              content: {
                rendered:
                  '<p>The Laredo R-VII board certified the election results. Board Secretary Robin Hayes administered the oath of office to Hannah Bennett and Isaac Mercer.</p>',
              },
            },
          ]),
        };
      }
      if (
        url.startsWith('https://kttn.com/wp-json/wp/v2/posts') &&
        url.includes('after=2025-04-01')
      ) {
        return {
          kind: 'body',
          contentType: 'application/json',
          body: JSON.stringify([
            {
              id: 2,
              date: '2025-04-15T10:00:00',
              link: 'https://kttn.com/laredo-r-vii-2025/',
              title: { rendered: 'Laredo R-VII Board Reorganizes' },
              content: {
                rendered:
                  '<p>The Laredo R-VII board certified the April election results. Julia Sato and Kevin Alvarez took the oath of office.</p>',
              },
            },
          ]),
        };
      }
      if (
        url.startsWith('https://kttn.com/wp-json/wp/v2/posts') &&
        url.includes('after=2026-04-01')
      ) {
        return {
          kind: 'body',
          contentType: 'application/json',
          body: JSON.stringify([
            {
              id: 3,
              date: '2026-04-14T10:00:00',
              link: 'https://kttn.com/laredo-r-vii-2026/',
              title: { rendered: 'Laredo R-VII Swears In New Board Members' },
              content: {
                rendered:
                  '<p>The Laredo R-VII board certified the election results and administered the oath of office to Laura Prescott, Miles Holloway, and Nora Vance.</p>',
              },
            },
          ]),
        };
      }
      return undefined;
    }, new Date('2026-05-15T12:00:00Z'));

    const read = await readMoOathNews(ctx, {
      outlets: [kttn, blockedOutlet],
    });

    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows).toHaveLength(7);
    expect(read.refused).toContain('https://bethanyclipper.com/');
    expect(fetcher.requests.some((r) => r.url.includes('bethanyclipper.com'))).toBe(false);
    expect(JSON.stringify(read.rows)).not.toContain('Robin Hayes');
  });
});
