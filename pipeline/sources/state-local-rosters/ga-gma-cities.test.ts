import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import { leagueFallback } from '../../stages/local/municipal-mayors.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { GA_PEACHFILE_PORTAL_URL, parseGaLocalFilingsCsv } from './ga-ethics-local-filings.ts';
import {
  GA_GMA_BASE_URL,
  GA_GMA_CITIES,
  GA_GMA_CITY_BY_FIPS,
  GA_GMA_CITY_REGISTRY,
  GA_GMA_PRIORITY_PLACES,
  classifyGaGmaTitle,
  extractGaGmaOfficialPairs,
  gaGmaCitiesForDay,
  gaGmaShardForDay,
  isGaGmaLeagueUrl,
  parseGaGmaCityHtml,
  readGaGmaCities,
} from './ga-gma-cities.ts';
import type { GaGmaCityEntry } from './ga-gma-cities.ts';

function gmaPageHtml(
  cityHeading: string,
  elected: readonly (readonly [title: string, name: string])[],
  appointed: readonly (readonly [title: string, name: string])[] = [
    ['City Manager', 'Arthur Staff'],
    ['City Clerk', 'Clara Clerk'],
  ],
): string {
  const renderPairs = (pairs: readonly (readonly [string, string])[]) =>
    pairs
      .map(
        ([title, name]) =>
          `<div class="official-row"><span class="official-title">${title}</span><span class="official-name">${name}</span></div>`,
      )
      .join('\n');

  return [
    '<!doctype html><html><head><title>GMA City</title><style>.x{color:red}</style></head><body>',
    `<h1>${cityHeading}</h1>`,
    '<section><h2>Elected Officials</h2>',
    renderPairs(elected),
    '</section>',
    '<section><h2>Appointed Officials</h2>',
    renderPairs(appointed),
    '</section>',
    '<section><h2>Key Roles</h2><p>Public Works Director</p><p>Sam Staffer</p></section>',
    '<script>console.log("Mayor Fake Script");</script>',
    '</body></html>',
  ].join('\n');
}

type StubPageResponse = { readonly html: string } | 'challenge' | 'error';

function streamByUrlFetcher(
  bucket: ReturnType<typeof createMemoryBucket>,
  pages: Readonly<Record<string, StubPageResponse>>,
): Fetcher & { readonly streamRequests: FetchRequest[] } {
  const base = fakeFetcher(bucket, {});
  const streamRequests: FetchRequest[] = [];
  return {
    ...base,
    streamRequests,
    async stream(req, consumer) {
      streamRequests.push(req);
      const entry = pages[req.url];
      if (entry === 'challenge') return { kind: 'challenge', status: 403 };
      if (entry === undefined || entry === 'error') {
        return { kind: 'error', status: 404, reason: 'http_status' };
      }
      const bytes = new TextEncoder().encode(entry.html);
      const result = await consumer(Readable.from([bytes]), {
        status: 200,
        contentType: 'text/html; charset=utf-8',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: bytes.byteLength,
      });
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status: 200,
        bytes: bytes.byteLength,
        aborted: result === 'abort',
      };
    },
  };
}

function cityEntry(fips: string): GaGmaCityEntry {
  const entry = GA_GMA_CITY_BY_FIPS.get(fips);
  if (entry === undefined) throw new Error(`Missing test city FIPS ${fips}`);
  return entry;
}

describe('Georgia Municipal Association 536-city registry & daily rotation', () => {
  it('loads all 537 unique GMA member cities with Atlanta and Savannah prioritized first', () => {
    expect(GA_GMA_CITY_REGISTRY.length).toBeGreaterThanOrEqual(536);
    expect(GA_GMA_CITY_REGISTRY).toHaveLength(537);
    expect(GA_GMA_PRIORITY_PLACES).toEqual(['04000', '69000']);
    expect(GA_GMA_CITY_REGISTRY[0]?.city).toBe('Atlanta');
    expect(GA_GMA_CITY_REGISTRY[0]?.fipsPlace).toBe('04000');
    expect(GA_GMA_CITY_REGISTRY[0]?.priority).toBe(true);
    expect(GA_GMA_CITY_REGISTRY[1]?.city).toBe('Savannah');
    expect(GA_GMA_CITY_REGISTRY[1]?.fipsPlace).toBe('69000');
    expect(GA_GMA_CITY_REGISTRY[1]?.priority).toBe(true);

    const uniqueFips = new Set(GA_GMA_CITY_REGISTRY.map((c) => c.fipsPlace));
    const uniqueUrls = new Set(GA_GMA_CITY_REGISTRY.map((c) => c.url));
    const uniquePids = new Set(GA_GMA_CITY_REGISTRY.map((c) => c.censusPid));
    expect(uniqueFips.size).toBe(GA_GMA_CITY_REGISTRY.length);
    expect(uniqueUrls.size).toBe(GA_GMA_CITY_REGISTRY.length);
    expect(uniquePids.size).toBe(GA_GMA_CITY_REGISTRY.length);
    for (const entry of GA_GMA_CITY_REGISTRY) {
      expect(isGaGmaLeagueUrl(entry.url)).toBe(true);
      expect(entry.url).toBe(`${GA_GMA_BASE_URL}${entry.slug}/${entry.fipsPlace}`);
    }
  });

  it('rotates 1/7 of all cities deterministically per day of week, covering 100% weekly', () => {
    const weekDays = [
      '2026-12-27', // Sunday -> shard 0
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02', // Saturday -> shard 6
    ];
    const shardsSeen = weekDays.map((day) => gaGmaShardForDay(day));
    expect(shardsSeen).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(gaGmaShardForDay('not-a-date')).toBeNull();

    const covered = new Set<string>();
    const counts: number[] = [];
    for (const day of weekDays) {
      const slice = gaGmaCitiesForDay(day);
      counts.push(slice.length);
      expect(slice.length).toBeGreaterThanOrEqual(76);
      expect(slice.length).toBeLessThanOrEqual(77);
      for (const city of slice) {
        expect(covered.has(city.fipsPlace)).toBe(false);
        covered.add(city.fipsPlace);
      }
    }

    expect(covered.size).toBe(GA_GMA_CITY_REGISTRY.length);
    expect(counts.reduce((sum, n) => sum + n, 0)).toBe(GA_GMA_CITY_REGISTRY.length);

    // Shard 0 begins with Atlanta and Savannah.
    const shard0 = gaGmaCitiesForDay('2026-12-27');
    expect(shard0[0]?.city).toBe('Atlanta');
    expect(shard0[1]?.city).toBe('Savannah');
  });
});

describe('Georgia Municipal Association title & boundary parsing guards', () => {
  it('parses only pairs strictly between Elected Officials and Appointed Officials, skipping duplicate first pairs', () => {
    const varnell = cityEntry('78996');
    const html = gmaPageHtml(
      'Varnell',
      [
        ['Mayor', 'Tom Dickson'],
        ['Mayor', 'Tom Dickson'], // GMA duplicate first pair
        ['Mayor Pro Tem', 'Bill Caylor'],
        ['Councilmember', 'David Owens'],
        ['Councilmember', 'Sandy Pangle'],
        ['Councilmember', 'Bob Roche'],
        ['Councilmember', 'Ashlee Godfrey'],
      ],
      [
        ['City Manager', 'Mike Brown'],
        ['City Clerk', 'Tammy Staff'],
        ['Mayor', 'Should Never Be Read'],
      ],
    );

    const { foundSection, pairs } = extractGaGmaOfficialPairs(html);
    expect(foundSection).toBe(true);
    expect(pairs).toHaveLength(6);

    const parsed = parseGaGmaCityHtml(html, varnell, { readOn: '2026-12-27' });
    expect(parsed).not.toBeNull();
    if (!parsed) return;

    expect(parsed.held).toBe(false);
    expect(parsed.rows).toHaveLength(6);
    expect(
      parsed.rows.map((r) => [r.officeTitle, r.bodyName, r.role, r.holder?.full, r.asOf]),
    ).toEqual([
      ['Mayor', 'Office of the Mayor', null, 'Tom Dickson', null],
      ['Council Member', 'City Council', 'Mayor Pro Tem', 'Bill Caylor', null],
      ['Council Member', 'City Council', null, 'David Owens', null],
      ['Council Member', 'City Council', null, 'Sandy Pangle', null],
      ['Council Member', 'City Council', null, 'Bob Roche', null],
      ['Council Member', 'City Council', null, 'Ashlee Godfrey', null],
    ]);

    const serialized = JSON.stringify(parsed.rows);
    expect(serialized).not.toContain('Mike Brown');
    expect(serialized).not.toContain('Tammy Staff');
    expect(serialized).not.toContain('Should Never Be Read');
    expect(serialized).not.toContain('Fake Script');
  });

  it('maps Mayor Pro Tem as Council Member (never a second Mayor) and handles Alderman/Commissioner titles', () => {
    expect(classifyGaGmaTitle('Mayor')).toEqual({
      kind: 'mayor',
      officeTitle: 'Mayor',
      bodyName: 'Office of the Mayor',
      role: null,
      seat: null,
    });
    expect(classifyGaGmaTitle('Mayor Pro Tem')).toEqual({
      kind: 'council',
      officeTitle: 'Council Member',
      bodyName: 'City Council',
      role: 'Mayor Pro Tem',
      seat: null,
    });
    expect(classifyGaGmaTitle('Mayor Pro-Tem, Post 2')).toEqual({
      kind: 'council',
      officeTitle: 'Council Member',
      bodyName: 'City Council',
      role: 'Mayor Pro Tem',
      seat: 'Post 2',
    });
    expect(classifyGaGmaTitle('Vice Mayor')).toEqual({
      kind: 'council',
      officeTitle: 'Council Member',
      bodyName: 'City Council',
      role: 'Vice Mayor',
      seat: null,
    });
    expect(classifyGaGmaTitle('Alderman District 3')).toEqual({
      kind: 'council',
      officeTitle: 'Council Member',
      bodyName: 'City Council',
      role: null,
      seat: 'District 3',
    });
    expect(classifyGaGmaTitle('City Commissioner Post 1')).toEqual({
      kind: 'council',
      officeTitle: 'Council Member',
      bodyName: 'City Council',
      role: null,
      seat: 'Post 1',
    });
    expect(classifyGaGmaTitle('City Council President')).toEqual({
      kind: 'council',
      officeTitle: 'Council Member',
      bodyName: 'City Council',
      role: 'Council President',
      seat: null,
    });
  });

  it('never loads an appointed City Clerk, even when a title combines clerk and council', () => {
    expect(classifyGaGmaTitle('City Clerk')).toBeNull();
    expect(classifyGaGmaTitle('City Clerk / Councilmember')).toBeNull();
    expect(classifyGaGmaTitle('Council Member & City Clerk')).toBeNull();
    expect(classifyGaGmaTitle('Town Clerk/Councilmember')).toBeNull();
    expect(classifyGaGmaTitle('Clerk-Council')).toBeNull();
    expect(classifyGaGmaTitle('Councilmember / City Manager')).toBeNull();

    const abbeville = cityEntry('00184');
    const html = gmaPageHtml('Abbeville', [
      ['Mayor', 'Alice Mayor'],
      ['City Clerk / Councilmember', 'Brenda Clerk'],
      ['Councilmember', 'Carl Council'],
    ]);
    const parsed = parseGaGmaCityHtml(html, abbeville, { readOn: '2026-12-27' });
    expect(parsed?.held).toBe(false);
    expect(parsed?.rows.map((r) => r.holder?.full)).toEqual(['Alice Mayor', 'Carl Council']);
    expect(JSON.stringify(parsed?.rows)).not.toContain('Brenda Clerk');
  });

  it('holds oversized cities, multi-mayor pages, and cities without verified seat counts', () => {
    // Barwick has maxElectedSeats = 6; listing 7 officials must hold the entire city.
    const barwick = cityEntry('05708');
    expect(barwick.maxElectedSeats).toBe(6);
    const oversizedHtml = gmaPageHtml('Barwick', [
      ['Mayor', 'Alan One'],
      ['Councilmember', 'Beth Two'],
      ['Councilmember', 'Carl Three'],
      ['Councilmember', 'Dana Four'],
      ['Councilmember', 'Evan Five'],
      ['Councilmember', 'Fran Six'],
      ['Councilmember', 'Greg Seven'],
    ]);
    const oversized = parseGaGmaCityHtml(oversizedHtml, barwick, { readOn: '2026-12-27' });
    expect(oversized?.held).toBe(true);
    expect(oversized?.holdReason).toBe('oversized_board');
    expect(oversized?.rows).toEqual([]);

    // Danville printing two different mayors must hold the entire city.
    const danville = cityEntry('21688');
    const twoMayorsHtml = gmaPageHtml('Danville', [
      ['Mayor', 'Alice First'],
      ['Mayor', 'Bob Second'],
      ['Councilmember', 'Carol Third'],
    ]);
    const twoMayors = parseGaGmaCityHtml(twoMayorsHtml, danville, { readOn: '2026-12-27' });
    expect(twoMayors?.held).toBe(true);
    expect(twoMayors?.holdReason).toBe('multiple_mayors');
    expect(twoMayors?.rows).toEqual([]);

    // Unified county with null maxElectedSeats holds unless caller supplies verified seat limit.
    const webster = cityEntry('81128');
    expect(webster.maxElectedSeats).toBeNull();
    const websterHtml = gmaPageHtml('Webster County', [
      ['Commissioner', 'Jane One'],
      ['Commissioner', 'John Two'],
    ]);
    const unknownSize = parseGaGmaCityHtml(websterHtml, webster, { readOn: '2026-12-27' });
    expect(unknownSize?.held).toBe(true);
    expect(unknownSize?.holdReason).toBe('unknown_size');
    expect(unknownSize?.rows).toEqual([]);

    const withOverride = parseGaGmaCityHtml(websterHtml, webster, {
      readOn: '2026-12-27',
      maxElectedSeats: 5,
    });
    expect(withOverride?.held).toBe(false);
    expect(withOverride?.rows).toHaveLength(2);
  });

  it('drops any row carrying phones, emails, or street/PO-box addresses (zero PII)', () => {
    const adairsville = cityEntry('00436');
    const html = gmaPageHtml('Adairsville', [
      ['Mayor', 'Jane Clean'],
      ['Councilmember', 'Bob Contact 770-555-0199'],
      ['Councilmember', 'Carol Mail carol@example.org'],
      ['Councilmember', 'Dan Home 123 Main St'],
      ['Councilmember', 'Eve Box PO Box 45'],
      ['Councilmember', 'Frank Safe'],
    ]);
    const parsed = parseGaGmaCityHtml(html, adairsville, { readOn: '2026-12-27' });
    expect(parsed?.held).toBe(false);
    expect(parsed?.rows.map((r) => r.holder?.full)).toEqual(['Jane Clean', 'Frank Safe']);
    expect(parsed?.droppedContact).toBe(4);

    const serialized = JSON.stringify(parsed?.rows);
    expect(serialized).not.toContain('770-555-0199');
    expect(serialized).not.toContain('carol@example.org');
    expect(serialized).not.toContain('123 Main St');
    expect(serialized).not.toContain('PO Box 45');
  });

  it('acts as undated league fallback so official city pages, certified results, and vacancies always win', () => {
    const columbus = cityEntry('19000');
    const gmaHolding = {
      kind: 'directory',
      officeKey: 'ga-columbus-mayor',
      proof: { source_url: columbus.url },
    };
    const cityPageHolding = {
      kind: 'directory',
      officeKey: 'ga-columbus-mayor',
      proof: { source_url: 'https://www.columbusga.gov/mayor' },
    };
    const certifiedResultHolding = {
      kind: 'result',
      officeKey: 'ga-columbus-mayor',
      proof: { source_url: 'https://results.sos.ga.gov/columbus' },
    };

    // City official page beats GMA.
    expect(leagueFallback([gmaHolding, cityPageHolding], [], [])).toEqual([cityPageHolding]);
    // Certified results beat GMA.
    expect(leagueFallback([gmaHolding, certifiedResultHolding], [], [])).toEqual([
      certifiedResultHolding,
    ]);
    // Existing open holder beats GMA.
    expect(
      leagueFallback([gmaHolding], [{ office_key: 'ga-columbus-mayor', until: null }], []),
    ).toEqual([]);
    // Recorded vacancy beats GMA.
    expect(leagueFallback([gmaHolding], [], [{ office_key: 'ga-columbus-mayor' }])).toEqual([]);
    // When nothing else holds the seat, GMA fills it.
    expect(leagueFallback([gmaHolding], [], [])).toEqual([gmaHolding]);
  });
});

describe('readGaGmaCities end-to-end streaming & PeachFile corroboration', () => {
  it('streams pages strictly in memory, holds oversized cities, dates matched rows with PeachFile, and never adds uncorroborated filers', async () => {
    const atlanta = cityEntry('04000');
    const savannah = cityEntry('69000');
    const barwick = cityEntry('05708');

    const pages: Record<string, StubPageResponse> = {
      [atlanta.url]: {
        html: gmaPageHtml('Atlanta', [
          ['Mayor', 'Alice Mercer'],
          ['Mayor', 'Alice Mercer'],
          ['City Council President', 'Devon Brooks'],
          ['Councilmember District 1', 'Jordan Vance'],
        ]),
      },
      [savannah.url]: {
        html: gmaPageHtml('Savannah', [
          ['Mayor', 'Bob Carter'],
          ['Mayor Pro Tem', 'Claire Ellis'],
          ['Alderman District 1', 'Morgan Shaw'],
        ]),
      },
      [barwick.url]: {
        html: gmaPageHtml('Barwick', [
          ['Mayor', 'One Person'],
          ['Councilmember', 'Two Person'],
          ['Councilmember', 'Three Person'],
          ['Councilmember', 'Four Person'],
          ['Councilmember', 'Five Person'],
          ['Councilmember', 'Six Person'],
          ['Councilmember', 'Seven Person'],
        ]),
      },
    };

    const peachFileCsv = [
      'Georgia State Ethics Commission - Local Filings Export',
      'Filer Name,Document Type,Local Filing Office Name,Date Received,Home Address',
      'Alice Mercer,PFDS,City of Atlanta,04/15/2026,100 Fixture Ave',
      'Nonexistent Challenger,PFDS,City of Atlanta,05/01/2026,200 Fixture Ave',
    ].join('\n');
    const parsedPeachFile = parseGaLocalFilingsCsv(peachFileCsv, {
      sourceUrl: GA_PEACHFILE_PORTAL_URL,
      readOn: '2026-12-30',
      filingYear: 2026,
    });
    expect(parsedPeachFile).not.toBeNull();
    if (!parsedPeachFile) return;
    expect(parsedPeachFile.proofs).toHaveLength(2);
    expect(parsedPeachFile.rows.map((row) => row.holder?.full)).toEqual([
      'Alice Mercer',
      'Nonexistent Challenger',
    ]);

    const bucket = createMemoryBucket();
    const fetcher = streamByUrlFetcher(bucket, pages);
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-30T12:00:00Z') });

    expect(GA_GMA_CITIES.terms.decision).toBe('allow');

    const result = await readGaGmaCities(ctx, {
      cities: [atlanta, savannah, barwick],
      peachFileProofs: parsedPeachFile.proofs,
    });

    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;

    expect(result.directory).toBe(GA_GMA_CITIES.key);
    expect(result.counts.documents).toBe(3);
    // Atlanta (3) + Savannah (3), Barwick held (0). PeachFile-only challenger NEVER added.
    expect(result.rows).toHaveLength(6);
    expect(
      result.rows.map((r) => [r.unit.name, r.officeTitle, r.role, r.seat, r.holder?.full, r.asOf]),
    ).toEqual([
      ['Atlanta', 'Mayor', null, null, 'Alice Mercer', '2026-04-15'],
      ['Atlanta', 'Council Member', 'Council President', null, 'Devon Brooks', null],
      ['Atlanta', 'Council Member', null, 'District 1', 'Jordan Vance', null],
      ['Savannah', 'Mayor', null, null, 'Bob Carter', null],
      ['Savannah', 'Council Member', 'Mayor Pro Tem', null, 'Claire Ellis', null],
      ['Savannah', 'Council Member', null, 'District 1', 'Morgan Shaw', null],
    ]);
    expect(JSON.stringify(result.rows)).not.toContain('Nonexistent Challenger');
    expect(result.unreadLines.some((line) => line.includes('Barwick'))).toBe(true);

    // Every request streamed strictly in memory with zero bucket writes.
    expect(fetcher.streamRequests).toHaveLength(3);
    expect(fetcher.streamRequests.every((req) => req.transientStream === true)).toBe(true);
    const keys: string[] = [];
    for await (const entry of bucket.list('')) keys.push(entry.key);
    expect(keys).toEqual([]);
  });

  it('stops immediately and returns refused on a host challenge', async () => {
    const atlanta = cityEntry('04000');
    const savannah = cityEntry('69000');
    const bucket = createMemoryBucket();
    const fetcher = streamByUrlFetcher(bucket, {
      [atlanta.url]: 'challenge',
      [savannah.url]: { html: gmaPageHtml('Savannah', [['Mayor', 'Bob Carter']]) },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-30T12:00:00Z') });

    const result = await readGaGmaCities(ctx, { cities: [atlanta, savannah] });
    expect(result.kind).toBe('refused');
    expect(fetcher.streamRequests).toHaveLength(1);
  });
});
