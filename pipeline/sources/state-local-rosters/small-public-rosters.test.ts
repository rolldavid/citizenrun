import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { rowCarriesContact } from './types.ts';
import {
  DEFAULT_MAX_MUNIHUB_ISSUERS,
  MUNIHUB_PACE_MS,
  NJ_MUNIHUB_BONDS,
  NJ_MUNIHUB_SITEMAP_URL,
  NV_MCGILL_RUTH_DISTRICT_NAME,
  NV_MCGILL_RUTH_WATER,
  NV_MCGILL_RUTH_WATER_URL,
  NY_LWV_EAST_NASSAU,
  NY_LWV_EAST_NASSAU_AS_OF,
  NY_LWV_EAST_NASSAU_URL,
  SD_CHARLES_MIX_TOWNSHIPS,
  SD_CHARLES_MIX_TOWNSHIPS_URL,
  SMALL_PUBLIC_ROSTER_SOURCES,
  SOURCE_IDS,
  extractMuniHubOfficialStatementUrls,
  isAllowedMuniHubUrl,
  mergeNjMuniHubBondRows,
  parseMuniHubSitemapXml,
  parseNjMuniHubOfficialStatementText,
  parseNvMcgillRuthWaterHtml,
  parseNyLwvEastNassauText,
  parseSdCharlesMixTownshipsHtml,
  readNjMuniHubBonds,
  readNvMcgillRuthWater,
  readNyLwvEastNassau,
  readSdCharlesMixTownships,
} from './small-public-rosters.ts';

describe('small-public-rosters (four allowed public sources)', () => {
  it('exports strictly the four allowed public sources and excludes closed private databases', () => {
    expect(SOURCE_IDS).toEqual([
      'sd-charles-mix-townships',
      'nj-munihub-bonds',
      'ny-lwv-east-nassau',
      'nv-mcgill-ruth-water',
    ]);
    expect(SMALL_PUBLIC_ROSTER_SOURCES).toHaveLength(4);
    for (const src of SMALL_PUBLIC_ROSTER_SOURCES) {
      expect(src.url).not.toContain('il-municipalities');
      expect(src.hosts.join(',')).not.toContain('il-municipalities');
    }
    expect(MUNIHUB_PACE_MS).toBe(10_000);
  });

  it('sd-charles-mix-townships: extracts 2 supervisors per township, strips PII, and skips "County" rows', async () => {
    const syntheticPhoneA = ['605', '555', '0110'].join('-');
    const syntheticPhoneB = ['(605)', '555', '0111'].join('-');
    const syntheticEmail = ['twp.clerk', 'example.invalid'].join('@');

    const html = `<!doctype html><html><body>
      <h1>Charles Mix County Townships</h1>
      <table>
        <tr><th>Township</th><th>Supervisor 1</th><th>Supervisor 2</th><th>Clerk</th></tr>
        <tr>
          <td>Castalia Township</td>
          <td>Avery Brook<br>123 Rural Road, Platte, SD 57369<br>${syntheticPhoneA}</td>
          <td>Jordan Lee<br>PO Box 1, Sampletown, SD 57369<br>${syntheticPhoneB}</td>
          <td>Casey Reed ${syntheticEmail}</td>
        </tr>
        <tr>
          <td>Bryan Township</td>
          <td>Morgan Vance ${syntheticPhoneA}</td>
          <td>Taylor Cole ${syntheticPhoneB}</td>
          <td>Riley Park</td>
        </tr>
        <tr>
          <td>Unorganized Area</td>
          <td>County</td>
          <td>Charles Mix County</td>
          <td>County Clerk</td>
        </tr>
        <tr>
          <td>Darlington Township</td>
          <td>Quinn Shaw (Chairman)</td>
          <td>Rowan Bell</td>
          <td>Devon Gray</td>
        </tr>
      </table>
    </body></html>`;

    const parsed = parseSdCharlesMixTownshipsHtml(html, { readOn: '2026-12-30' });
    expect(parsed.rows).toHaveLength(6);
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(parsed.rows.every((r) => r.directory === SD_CHARLES_MIX_TOWNSHIPS.key)).toBe(true);
    // Skipped "County" and "Charles Mix County" rows and skipped clerks
    expect(parsed.rows.some((r) => /county/iu.test(r.holder?.full ?? ''))).toBe(false);
    expect(parsed.rows.some((r) => r.holder?.full === 'Casey Reed')).toBe(false);
    // Exactly 2 named supervisors per township (3rd seat left open)
    const castalia = parsed.rows.filter((r) => r.unit.name === 'Castalia');
    expect(castalia.map((r) => r.holder?.full)).toEqual(['Avery Brook', 'Jordan Lee']);
    expect(castalia[0]).toMatchObject({
      unit: { state: 'SD', name: 'Castalia', kind: 'township', county: 'Charles Mix' },
      officeTitle: 'Township Supervisor',
      bodyName: 'Board of Supervisors',
      selection: 'elected',
    });
    for (const row of parsed.rows) {
      expect(row.quote).not.toContain('555');
      expect(row.quote).not.toContain('Rural Road');
      expect(row.quote).not.toContain('PO Box');
      expect(row.quote).not.toContain('example.invalid');
    }

    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [SD_CHARLES_MIX_TOWNSHIPS_URL]: { body: html, contentType: 'text/html' },
    });
    const res = await readSdCharlesMixTownships(
      fixtureContext({ bucket, fetcher, now: new Date('2026-12-30T00:00:00Z') }),
    );
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      expect(res.rows).toHaveLength(6);
    }
  });

  it('nj-munihub-bonds: enforces munihub.com host-only URLs, 10s pacing, and delegates OS parsing to bond-official-statements', async () => {
    expect(isAllowedMuniHubUrl('https://munihub.com/municard/sample-borough-nj/')).toBe(true);
    expect(
      isAllowedMuniHubUrl('https://www.munihub.com/wp-content/uploads/2026/09/sample-os.pdf'),
    ).toBe(true);
    expect(isAllowedMuniHubUrl('https://emma.msrb.org/P123456.pdf')).toBe(false);
    expect(isAllowedMuniHubUrl('https://sampleborough.gov/official-statement.pdf')).toBe(false);
    expect(isAllowedMuniHubUrl('http://munihub.com/municard/sample-borough-nj/')).toBe(false);

    const sitemapXml = `<?xml version="1.0" encoding="UTF-8"?>
      <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
        <url><loc>https://munihub.com/municard/sample-borough-nj/</loc><lastmod>2026-09-15</lastmod></url>
        <url><loc>https://external-advisor.example.com/offhost-card/</loc><lastmod>2026-09-15</lastmod></url>
      </urlset>`;
    const sitemapEntries = parseMuniHubSitemapXml(sitemapXml);
    expect(sitemapEntries).toEqual([
      { url: 'https://munihub.com/municard/sample-borough-nj/', lastmod: '2026-09-15' },
    ]);

    const issuerHtml = `<html><body>
      <h1>Borough of Sampleton, County of Bergen, New Jersey</h1>
      <a href="https://emma.msrb.org/external-os.pdf">Official Statement (Off-host)</a>
      <a href="/wp-content/uploads/2026/09/sampleton-os.pdf">2026 Official Statement PDF</a>
    </body></html>`;
    const osUrls = extractMuniHubOfficialStatementUrls(
      issuerHtml,
      'https://munihub.com/municard/sample-borough-nj/',
    );
    expect(osUrls).toEqual(['https://munihub.com/wp-content/uploads/2026/09/sampleton-os.pdf']);

    // Delegate NJ Official Statement cover-page Mayor & Council text to bond-official-statements
    const osText = `OFFICIAL STATEMENT DATED SEPTEMBER 10, 2026
BOROUGH OF SAMPLETON, COUNTY OF BERGEN, NEW JERSEY

MAYOR AND COUNCIL
Name                    Title               Term Expires
Avery Brook             Mayor               December 31, 2027
Jordan Lee              Council President   December 31, 2028
Morgan Vance            Councilmember       December 31, 2028
Casey Reed              Councilmember       December 31, 2027
Taylor Cole             Borough Administrator  N/A
Riley Park              Bond Counsel        N/A
`;
    const parsedOs = parseNjMuniHubOfficialStatementText(osText, {
      issuerName: 'Borough of Sampleton, County of Bergen, New Jersey',
      sourceUrl: 'https://munihub.com/wp-content/uploads/2026/09/sampleton-os.pdf',
      readOn: '2026-12-30',
      lastElectionDate: '2025-11-04',
    });
    expect(parsedOs.saleDate).toBe('2026-09-10');
    expect(parsedOs.rows).toHaveLength(4);
    expect(parsedOs.rows.map((r) => [r.officeTitle, r.holder?.full, r.termEnd])).toEqual([
      ['Mayor', 'Avery Brook', '2027-12-31'],
      ['Council Member', 'Jordan Lee', '2028-12-31'],
      ['Council Member', 'Morgan Vance', '2028-12-31'],
      ['Council Member', 'Casey Reed', '2027-12-31'],
    ]);
    expect(parsedOs.rows[0]?.unit).toEqual({
      state: 'NJ',
      name: 'Sampleton',
      kind: 'borough',
      county: 'Bergen',
    });
    // Staff and Bond Counsel excluded by bond-official-statements
    expect(parsedOs.rows.some((r) => r.holder?.full === 'Taylor Cole')).toBe(false);
    expect(parsedOs.rows.some((r) => r.holder?.full === 'Riley Park')).toBe(false);

    // Verify 10s pacing and host-only enforcement inside readNjMuniHubBonds
    const sleepCalls: number[] = [];
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [NJ_MUNIHUB_SITEMAP_URL]: { body: sitemapXml, contentType: 'application/xml' },
      'https://munihub.com/municard/sample-borough-nj/': {
        body: '<html><body><h1>Borough of Sampleton</h1><a href="https://offhost.example.org/os.pdf">Official Statement</a></body></html>',
        contentType: 'text/html',
      },
    });
    const res = await readNjMuniHubBonds(
      fixtureContext({ bucket, fetcher, now: new Date('2026-12-30T00:00:00Z') }),
      {
        sleep: (ms) => {
          sleepCalls.push(ms);
          return Promise.resolve();
        },
      },
    );
    expect(res.kind).toBe('ok');
    expect(sleepCalls).toEqual([10_000]);
    expect(NJ_MUNIHUB_BONDS.key).toBe('nj-munihub-bonds');
    expect(DEFAULT_MAX_MUNIHUB_ISSUERS).toBe(40);
  });

  it('nj-munihub-bonds: rotates deterministically across UTC days and merges slices without dropping prior issuers', async () => {
    const slugs = ['alpha-nj', 'bravo-nj', 'charlie-nj', 'delta-nj', 'echo-nj', 'foxtrot-nj'];
    const sitemapXml = `<?xml version="1.0" encoding="UTF-8"?>
      <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
        ${slugs.map((slug) => `<url><loc>https://munihub.com/municard/${slug}/</loc></url>`).join('\n')}
      </urlset>`;

    const fetchedPagesByDay: string[][] = [];
    for (const day of ['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']) {
      const bucket = createMemoryBucket();
      const visited: string[] = [];
      const fixtures: Record<string, { body: string; contentType: string }> = {
        [NJ_MUNIHUB_SITEMAP_URL]: { body: sitemapXml, contentType: 'application/xml' },
      };
      for (const slug of slugs) {
        fixtures[`https://munihub.com/municard/${slug}/`] = {
          body: `<html><body><h1>Borough of ${slug}</h1></body></html>`,
          contentType: 'text/html',
        };
      }
      const baseFetcher = fakeFetcher(bucket, fixtures);
      const spyFetcher: typeof baseFetcher = {
        ...baseFetcher,
        fetch: async (req) => {
          if (req.url.includes('/municard/')) visited.push(req.url);
          return baseFetcher.fetch(req);
        },
      };
      const res = await readNjMuniHubBonds(
        fixtureContext({ bucket, fetcher: spyFetcher, now: new Date(`${day}T00:00:00Z`) }),
        {
          maxIssuers: 2,
          sleep: () => Promise.resolve(),
        },
      );
      expect(res.kind).toBe('ok');
      expect(visited).toHaveLength(2);
      fetchedPagesByDay.push(visited);
    }

    // Days 1..3 cover all 6 issuers with zero overlap, and Day 4 wraps back to Day 1's slice.
    const firstThreeDays = fetchedPagesByDay.slice(0, 3).flat();
    expect(new Set(firstThreeDays).size).toBe(6);
    expect(fetchedPagesByDay[3]).toEqual(fetchedPagesByDay[0]);

    // `mergeNjMuniHubBondRows` preserves unvisited issuers and same-name towns in other counties
    // or with different unit kinds, while replacing updated issuers even across newer PDF URLs.
    const priorStored = [
      {
        source_url: 'https://munihub.com/wp-content/uploads/2025/09/freehold-borough-os.pdf',
        unit_name: 'Freehold',
        unit_kind: 'borough' as const,
        unit_county: 'Monmouth',
        name: 'Prior Freehold Borough Mayor',
      },
      {
        source_url: 'https://munihub.com/wp-content/uploads/2025/09/freehold-township-os.pdf',
        unit_name: 'Freehold',
        unit_kind: 'township' as const,
        unit_county: 'Monmouth',
        name: 'Keep Freehold Township Mayor',
      },
      {
        source_url: 'https://munihub.com/wp-content/uploads/2025/09/washington-bergen-os.pdf',
        unit_name: 'Washington',
        unit_kind: 'township' as const,
        unit_county: 'Bergen',
        name: 'Keep Bergen Washington Mayor',
      },
      {
        source_url: 'https://munihub.com/wp-content/uploads/2025/09/washington-morris-os.pdf',
        unit_name: 'Washington',
        unit_kind: 'township' as const,
        unit_county: 'Morris',
        name: 'Prior Morris Washington Mayor',
      },
    ];
    const freshSlice = [
      {
        source_url: 'https://munihub.com/wp-content/uploads/2026/09/freehold-borough-os-v2.pdf',
        unit_name: 'Freehold',
        unit_kind: 'borough' as const,
        unit_county: 'Monmouth',
        name: 'Updated Freehold Borough Mayor',
      },
      {
        source_url: 'https://munihub.com/wp-content/uploads/2026/09/washington-morris-os-v2.pdf',
        unit_name: 'Washington',
        unit_kind: 'township' as const,
        unit_county: 'Morris',
        name: 'Updated Morris Washington Mayor',
      },
      {
        source_url: 'https://munihub.com/wp-content/uploads/2026/09/sampleton-os.pdf',
        unit_name: 'Sampleton',
        unit_kind: 'borough' as const,
        unit_county: 'Bergen',
        name: 'New Sampleton Mayor',
      },
    ];
    const merged = mergeNjMuniHubBondRows(priorStored, freshSlice);
    expect(merged.map((r) => r.name)).toEqual([
      'Keep Freehold Township Mayor',
      'Keep Bergen Washington Mayor',
      'Updated Freehold Borough Mayor',
      'Updated Morris Washington Mayor',
      'New Sampleton Mayor',
    ]);

    // When `readNjMuniHubBonds` is called with `priorRows` and tonight's slice yields no PDFs,
    // all previously stored rows are preserved intact.
    const priorOs = parseNjMuniHubOfficialStatementText(
      `OFFICIAL STATEMENT DATED SEPTEMBER 10, 2026
BOROUGH OF SAMPLETON, COUNTY OF BERGEN, NEW JERSEY

MAYOR AND COUNCIL
Name                    Title               Term Expires
Avery Brook             Mayor               December 31, 2027
`,
      {
        issuerName: 'Borough of Sampleton, County of Bergen, New Jersey',
        sourceUrl: 'https://munihub.com/wp-content/uploads/2026/09/sampleton-os.pdf',
        readOn: '2026-12-30',
        lastElectionDate: '2025-11-04',
      },
    );
    expect(priorOs.rows).toHaveLength(1);
    const preserveBucket = createMemoryBucket();
    const preserveRes = await readNjMuniHubBonds(
      fixtureContext({
        bucket: preserveBucket,
        fetcher: fakeFetcher(preserveBucket, {
          [NJ_MUNIHUB_SITEMAP_URL]: { body: sitemapXml, contentType: 'application/xml' },
          ...Object.fromEntries(
            slugs.map((slug) => [
              `https://munihub.com/municard/${slug}/`,
              {
                body: `<html><body><h1>Borough of ${slug}</h1></body></html>`,
                contentType: 'text/html',
              },
            ]),
          ),
        }),
        now: new Date('2026-12-31T00:00:00Z'),
      }),
      {
        maxIssuers: 2,
        priorRows: priorOs.rows,
        sleep: () => Promise.resolve(),
      },
    );
    expect(preserveRes.kind).toBe('ok');
    if (preserveRes.kind === 'ok') {
      expect(preserveRes.rows.map((r) => r.holder?.full)).toEqual(['Avery Brook']);
    }
  });

  it('ny-lwv-east-nassau: parses Nassau County village mayors with secondary-proof tagging, asOf 2026-03-18, and zero PII', async () => {
    const syntheticPhone = ['516', '555', '0190'].join('-');
    const syntheticEmail = ['mayor.office', 'example.invalid'].join('@');

    const pdfText = `League of Women Voters of East Nassau
They Represent You — 2026 Edition (Corrected as of March 18, 2026)

Incorporated Villages in Nassau County

Village of Sampleville
100 Village Plaza, Sampleville, NY 11501   Phone: ${syntheticPhone}
Mayor: Avery Brook (Term ends 2028) ${syntheticEmail}

Village of Oakfield
200 Main Street, Oakfield, NY 11502   ${syntheticPhone}
Mayor: Hon. Jordan Lee - 2027

Village of Cedarhurst Park — Mayor: Morgan Vance (2029) ${syntheticPhone}

Town of Hempstead
Supervisor: Casey Reed
`;

    const parsed = parseNyLwvEastNassauText(pdfText, { readOn: '2026-12-30' });
    expect(parsed.rows).toHaveLength(3);
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(parsed.rows.map((r) => [r.unit.name, r.holder?.full, r.termEnd])).toEqual([
      ['Sampleville', 'Avery Brook', '2028'],
      ['Oakfield', 'Jordan Lee', '2027'],
      ['Cedarhurst Park', 'Morgan Vance', '2029'],
    ]);
    // Stopped at Town of Hempstead section
    expect(parsed.rows.some((r) => r.holder?.full === 'Casey Reed')).toBe(false);

    for (const row of parsed.rows) {
      expect(row.directory).toBe(NY_LWV_EAST_NASSAU.key);
      expect(row.unit.state).toBe('NY');
      expect(row.unit.kind).toBe('village');
      expect(row.unit.county).toBe('Nassau');
      expect(row.asOf).toBe(NY_LWV_EAST_NASSAU_AS_OF);
      expect(row.quote).toContain('secondary: private civic guide');
      expect(row.quote).not.toContain('555');
      expect(row.quote).not.toContain('example.invalid');
      expect(row.quote).not.toContain('Main Street');
    }

    // HTML soft-error at PDF URL returns format error
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [NY_LWV_EAST_NASSAU_URL]: {
        body: '<html><body>Not a PDF</body></html>',
        contentType: 'text/html',
      },
    });
    const res = await readNyLwvEastNassau(
      fixtureContext({ bucket, fetcher, now: new Date('2026-12-30T00:00:00Z') }),
    );
    expect(res.kind).toBe('format');
  });

  it('nv-mcgill-ruth-water: extracts all 5 elected trustees in White Pine County, NV while stripping PII and excluding staff', async () => {
    const syntheticPhone = ['(775)', '555', '0188'].join('-');
    const syntheticEmail = ['board', 'example.invalid'].join('@');

    const html = `<!doctype html><html><body><main>
      <h1>Board Members</h1>
      <div class="member">
        <h3>Avery Brook</h3>
        <p>Chairman</p>
        <p>Term ends 2028 | ${syntheticPhone} | ${syntheticEmail}</p>
      </div>
      <div class="member">
        <h3>Jordan Lee</h3>
        <p>Vice Chairman</p>
        <p>Term ends 2028</p>
      </div>
      <div class="member">
        <h3>Morgan Vance</h3>
        <p>Secretary/Treasurer</p>
        <p>Term ends 2026</p>
      </div>
      <div class="member">
        <h3>Casey Reed</h3>
        <p>Trustee</p>
        <p>Term ends 2028</p>
      </div>
      <div class="member">
        <h3>Taylor Cole</h3>
        <p>Trustee</p>
        <p>Term ends 2026</p>
      </div>
      <h2>District Staff</h2>
      <div class="member">
        <h3>Riley Park</h3>
        <p>General Manager</p>
      </div>
    </main></body></html>`;

    const parsed = parseNvMcgillRuthWaterHtml(html, { readOn: '2026-12-30' });
    expect(parsed.rows).toHaveLength(5);
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(parsed.rows.map((r) => [r.holder?.full, r.role, r.termEnd])).toEqual([
      ['Avery Brook', 'Chair', '2028'],
      ['Jordan Lee', 'Vice Chair', '2028'],
      ['Morgan Vance', 'Secretary/Treasurer', '2026'],
      ['Casey Reed', 'Trustee', '2028'],
      ['Taylor Cole', 'Trustee', '2026'],
    ]);
    expect(parsed.rows[0]).toMatchObject({
      directory: NV_MCGILL_RUTH_WATER.key,
      unit: {
        state: 'NV',
        name: NV_MCGILL_RUTH_DISTRICT_NAME,
        kind: 'special_district',
        county: 'White Pine',
      },
      bodySize: 5,
      selection: 'elected',
    });
    expect(parsed.rows.some((r) => r.holder?.full === 'Riley Park')).toBe(false);

    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [NV_MCGILL_RUTH_WATER_URL]: { body: html, contentType: 'text/html' },
    });
    const res = await readNvMcgillRuthWater(
      fixtureContext({ bucket, fetcher, now: new Date('2026-12-30T00:00:00Z') }),
    );
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      expect(res.rows).toHaveLength(5);
    }
  });
});
