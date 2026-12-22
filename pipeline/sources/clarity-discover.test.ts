import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../env.ts';
import type { CrawlRegistryEntry } from '../crawl/registry-schema.ts';
import { siteBounds } from '../crawl/bounds.ts';
import type { DataBucket } from '../lib/bucket.ts';
import type { FetchRequest, FetchResult, Fetcher } from '../lib/fetch/types.ts';
import { createRunContext } from '../lib/runner.ts';
import { storedZip } from '../lib/zip.fixtures.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  ArchiveElectionsSchema,
  archiveLinksOnPage,
  archiveSiteOf,
  clarityDateFromExport,
  enhancedVotingDate,
  countByStateYear,
  countyIndex,
  countyKey,
  dateFromExports,
  entriesFromLinks,
  kindIn,
  loadArchiveElections,
  mergeArchiveElections,
  renderArchiveElections,
  resultsLinksOnPage,
  runClarityDiscover,
  singleDate,
  singleYear,
  walkAuthority,
} from './clarity-discover.ts';
import type {
  ArchiveElection,
  FoundArchive,
  PageArchiveLink,
  SiteDate,
} from './clarity-discover.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__/clarity-discover');
const PAGE_URL = 'https://elections.fixture-county.gov/past-results';
const ARCHIVE_PAGE = readFileSync(join(FIXTURES, 'zz-archive-page.html'), 'utf8');
const CLARITY = 'https://results.enr.clarityelections.com';
const SAC_SITE =
  'https://results.saccounty.gov/results/public/sacramento-county-ca/elections/2022-General';
const IDAHO_SITE = 'https://app.enhancedvoting.com/results/public/id/elections/nov2026';
const EV_API = 'https://app.enhancedvoting.com/results/public/api/elections';

const ENV: PipelineEnv = Object.freeze({
  DATA_BUCKET: 'fixture',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'fixture',
  DATA_SECRET_ACCESS_KEY: 'fixture',
  S3_FORCE_PATH_STYLE: true,
  LOG_LEVEL: 'error',
  PIPELINE_RUN_ID: 'fixture-run',
  FEC_API_KEY: null,
  PIPELINE_SCRATCH_URL: null,
  ANTHROPIC_API_KEY: null,
  AI_BUDGET_USD: null,
  AI_LABELS_BUDGET_USD: null,
  isCi: false,
});

type Answer =
  { readonly body: string | Uint8Array; readonly type: string } | { readonly result: FetchResult };

/** A fetcher that answers each URL from `answers` (404 otherwise), keeping bodies in the bucket's cache. */
function scriptedFetcher(
  bucket: DataBucket,
  answers: Readonly<Record<string, Answer>>,
): Fetcher & { requests: FetchRequest[] } {
  const requests: FetchRequest[] = [];
  let n = 0;
  return {
    requests,
    async fetch(req) {
      requests.push(req);
      const answer = answers[req.url];
      if (answer === undefined) return { kind: 'error', status: 404, reason: 'http_status' };
      if ('result' in answer) return answer.result;
      n += 1;
      const key = `cache/raw/fixture-${String(n)}.bin`;
      const body = typeof answer.body === 'string' ? Buffer.from(answer.body) : answer.body;
      const written = await bucket.putBytes(key, body, answer.type);
      return {
        kind: 'ok',
        finalUrl: req.url,
        status: 200,
        contentType: answer.type,
        etag: null,
        lastModified: null,
        sha256: written.sha256,
        bytes: written.bytes,
        cacheKey: key,
      };
    },
    download: () => Promise.reject(new Error('discovery downloads nothing')),
    stream: () => Promise.reject(new Error('discovery streams nothing')),
  };
}

function runOf(bucket: DataBucket, fetcher: Fetcher) {
  return createRunContext({
    env: ENV,
    now: new Date('2026-12-14T12:00:00.000Z'),
    bucket,
    fetcher,
    log: captureLogger().log,
  });
}

const HTML = 'text/html; charset=utf-8';

function authority(over: Partial<CrawlRegistryEntry> = {}): CrawlRegistryEntry {
  return {
    key: 'mi-fixture-county-elections',
    state: 'MI',
    name: 'Fixture County election officials',
    site: 'https://elections.fixture-county.gov/',
    pages: [],
    listed_by: {
      source: 'usagov-election-offices',
      page: 'https://www.usa.gov/state-election-office',
    },
    read_on: '2026-12-05',
    terms: { url: null, read_on: '2026-12-05', decision: 'no_terms_found' },
    ...over,
  };
}

/** The made-up county names of the fixture page's sites. */
const COUNTIES = countyIndex([
  { state: 'MI', fips: '26125', name: 'Oakland County' },
  { state: 'TX', fips: '48439', name: 'TARRANT COUNTY' },
  { state: 'GA', fips: '13121', name: 'Fulton County' },
  { state: 'CA', fips: '06067', name: 'SACRAMENTO COUNTY' },
]);

function detailZip(electionDate: string): Uint8Array {
  return storedZip([
    {
      name: 'detail.xml',
      data: Buffer.from(
        `<?xml version="1.0"?>\r\n<ElectionResult>\r\n<Timestamp>1/1/2023 1:00:00 PM EST</Timestamp>\r\n<ElectionName>Fixture Election</ElectionName>\r\n<ElectionDate>${electionDate}</ElectionDate>\r\n<Region>Fixture</Region>\r\n</ElectionResult>\r\n`,
      ),
    },
  ]);
}

function link(list: readonly PageArchiveLink[], siteUrl: string): PageArchiveLink {
  const found = list.find((entry) => entry.siteUrl === siteUrl);
  if (found === undefined) throw new Error(`no link to ${siteUrl}`);
  return found;
}

describe('dates and kinds as a page writes them', () => {
  it('reads one date in each written form and refuses two different dates', () => {
    expect(singleDate('November 8, 2022')).toBe('2022-11-08');
    expect(singleDate('Nov. 8th 2022 General')).toBe('2022-11-08');
    expect(singleDate('8 November 2022')).toBe('2022-11-08');
    expect(singleDate('2022-11-08')).toBe('2022-11-08');
    expect(singleDate('11/08/2022')).toBe('2022-11-08');
    expect(singleDate('6/18/19: results')).toBe('2019-06-18');
    expect(singleDate('11-8-2022 and November 8, 2022')).toBe('2022-11-08');
    expect(singleDate('from 12/6/2022, compared with 11/8/2022')).toBeNull();
    expect(singleDate('2022 General Election')).toBeNull();
    expect(singleDate('February 30, 2022')).toBeNull();
    expect(singleDate('Precinct 12/04/31-A')).toBeNull();
  });

  it('reads the one year a text names', () => {
    expect(singleYear('2021 Special Primary Election')).toBe(2021);
    expect(singleYear('2021 and 2022')).toBeNull();
    expect(singleYear('Official Election Results')).toBeNull();
  });

  it('names the kind as the page does, without its date or a trailing Results', () => {
    expect(kindIn('11/06/2018 General Election Results')).toBe('General Election');
    expect(kindIn('March 14, 2026 Special Runoff - City of Grand Prairie')).toBe('Special Runoff');
    expect(kindIn('Joint General and Special Election Results (May 7, 2022)')).toBe(
      'Joint General and Special Election',
    );
    expect(kindIn('Official Election Results')).toBeNull();
    expect(kindIn('Primary Runoff, 6/18/19: results')).toBe('Primary Runoff');
    expect(kindIn('Consolidated Spring Election')).toBe('Consolidated Spring Election');
  });
});

describe('archive sites', () => {
  it('reduces each Clarity link to its election site and refuses the host index', () => {
    expect(archiveSiteOf(`${CLARITY}/MI/Oakland/124349/web.345435/#/summary`)).toEqual({
      host: 'clarity',
      siteUrl: `${CLARITY}/MI/Oakland/124349/`,
      pathState: 'MI',
      place: 'Oakland',
    });
    expect(archiveSiteOf(`${CLARITY}//TX/92172/Web02-state.221451/#/`)?.siteUrl).toBe(
      `${CLARITY}/TX/92172/`,
    );
    expect(archiveSiteOf(`${CLARITY}/GA/Fulton/96071/229024/en/summary.html`)?.siteUrl).toBe(
      `${CLARITY}/GA/Fulton/96071/`,
    );
    expect(archiveSiteOf(`${CLARITY}/MI/Oakland/`)).toBeNull();
    expect(archiveSiteOf(`${SAC_SITE}/`)).toEqual({
      host: 'enhanced_voting',
      siteUrl: SAC_SITE,
      pathState: 'CA',
      place: 'sacramento-county',
    });
    expect(archiveSiteOf('https://app.enhancedvoting.com/results/public/id/nov2026#x')).toEqual({
      host: 'enhanced_voting',
      siteUrl: IDAHO_SITE,
      pathState: 'ID',
      place: null,
    });
    expect(
      archiveSiteOf('https://app.enhancedvoting.com/results/public/Arizona/elections/2024General'),
    ).toEqual({
      host: 'enhanced_voting',
      siteUrl: 'https://app.enhancedvoting.com/results/public/Arizona/elections/2024General',
      pathState: 'AZ',
      place: null,
    });
    expect(
      archiveSiteOf(
        'https://app.enhancedvoting.com/results/public/cuyahoga-county-oh/elections/2024General',
      ),
    ).toEqual({
      host: 'enhanced_voting',
      siteUrl:
        'https://app.enhancedvoting.com/results/public/cuyahoga-county-oh/elections/2024General',
      pathState: 'OH',
      place: 'cuyahoga-county',
    });
    expect(
      archiveSiteOf('https://app.enhancedvoting.com/results/public/Arizona/elections'),
    ).toBeNull();
    expect(
      archiveSiteOf(
        'https://results.saccounty.gov/results/public/api/elections/sacramento-county-ca/2022-General',
      ),
    ).toBeNull();
    expect(
      archiveSiteOf('https://results.saccounty.gov/results/public/main-4UDKLPLS.js'),
    ).toBeNull();
    expect(
      archiveSiteOf('https://www.example.gov/results/public/sacramento-county-zz/elections/x'),
    ).toBeNull();
    expect(archiveSiteOf(`${CLARITY}/ZZ/1234/`)).toBeNull();
    expect(archiveSiteOf('https://www.example.gov/MI/Oakland/124349/')).toBeNull();
  });
});

describe('an archive page with several years and kinds', () => {
  const links = archiveLinksOnPage(ARCHIVE_PAGE, PAGE_URL);

  it('lists each linked election site once', () => {
    expect(links.map((entry) => entry.siteUrl).sort()).toEqual(
      [
        `${CLARITY}/AR/111694/`,
        `${CLARITY}/GA/Fulton/115465/`,
        `${CLARITY}/GA/Fulton/96071/`,
        `${CLARITY}/MI/Oakland/104189/`,
        `${CLARITY}/MI/Oakland/115636/`,
        `${CLARITY}/MI/Oakland/92111/`,
        `${CLARITY}/TX/92172/`,
        `${CLARITY}/TX/Tarrant/112555/`,
        `${CLARITY}/TX/Tarrant/126013/`,
        SAC_SITE,
        IDAHO_SITE,
      ].sort(),
    );
  });

  it('dates a link from its anchor, then its row, and names the kind the page gives', () => {
    expect(link(links, `${CLARITY}/MI/Oakland/115636/`)).toMatchObject({
      electionDate: '2022-11-08',
      kind: null,
      statedYear: 2022,
    });
    expect(link(links, `${CLARITY}/MI/Oakland/104189/`).electionDate).toBe('2020-08-04');
    expect(link(links, `${CLARITY}/TX/92172/`)).toMatchObject({
      electionDate: '2018-11-06',
      kind: 'General Election',
      pathState: 'TX',
      place: null,
    });
    expect(link(links, `${CLARITY}/TX/Tarrant/126013/`)).toMatchObject({
      electionDate: '2026-03-14',
      kind: 'Special Runoff',
    });
    expect(link(links, `${CLARITY}/TX/Tarrant/112555/`)).toMatchObject({
      electionDate: '2022-05-07',
      kind: 'Joint General and Special Election',
    });
    expect(link(links, `${CLARITY}/GA/Fulton/96071/`)).toMatchObject({
      electionDate: '2019-06-18',
      kind: 'Primary Runoff',
    });
  });

  it('drops zero-width characters from the text it reads', () => {
    const [only] = archiveLinksOnPage(
      `<ul><li>November 3, 2020 \u200b<a href="${SAC_SITE}">Presidential\u200b General Election\u200b</a></li></ul>`,
      PAGE_URL,
    );
    expect(only).toMatchObject({
      electionDate: '2020-11-03',
      kind: 'Presidential General Election',
    });
  });

  it('reads Enhanced Voting links on any host that serves its paths', () => {
    expect(link(links, SAC_SITE)).toMatchObject({
      host: 'enhanced_voting',
      electionDate: '2022-11-08',
      kind: 'General Election',
      pathState: 'CA',
      place: 'sacramento-county',
    });
    expect(link(links, IDAHO_SITE)).toMatchObject({
      electionDate: null,
      statedYear: 2026,
      place: null,
    });
  });

  it('leaves undated a link whose page gives a year only, or two dates', () => {
    expect(link(links, `${CLARITY}/AR/111694/`)).toMatchObject({
      electionDate: null,
      kind: '2021 Special Primary Election for State Senate District 7',
      statedYear: 2021,
    });
    expect(link(links, `${CLARITY}/GA/Fulton/115465/`)).toMatchObject({
      electionDate: null,
      kind: '2022 runoff',
      statedYear: 2022,
    });
  });

  it('dates a page linking one site from its title when nothing nearer does', () => {
    const page =
      '<html><head><title>May 2, 2026 Joint Election Results</title></head><body>' +
      `<a href="${CLARITY}/TX/Tarrant/126069/">View results</a></body></html>`;
    expect(archiveLinksOnPage(page, PAGE_URL)).toEqual([
      {
        host: 'clarity',
        siteUrl: `${CLARITY}/TX/Tarrant/126069/`,
        pathState: 'TX',
        place: 'Tarrant',
        electionDate: '2026-05-02',
        kind: 'Joint Election',
        statedYear: null,
      },
    ]);
  });

  it('follows in-bounds links toward past results only', () => {
    const bounds = siteBounds({ host: 'elections.fixture-county.gov', pages: [] });
    expect(resultsLinksOnPage(ARCHIVE_PAGE, PAGE_URL, bounds).map((l) => l.url)).toEqual([
      'https://elections.fixture-county.gov/elections/past-results-2019',
      'https://elections.fixture-county.gov/elections/spring-election-history',
    ]);
  });
});

describe('entries from the links found', () => {
  const found = (over: Partial<FoundArchive>): FoundArchive => ({
    host: 'clarity',
    siteUrl: `${CLARITY}/MI/Oakland/115636/`,
    pathState: 'MI',
    place: 'Oakland',
    electionDate: '2022-11-08',
    kind: null,
    statedYear: 2022,
    foundOn: PAGE_URL,
    authorityKey: 'mi-fixture-county-elections',
    authorityState: 'MI',
    ...over,
  });

  it('matches county names however a path writes them', () => {
    expect(countyKey('St_Louis_County')).toBe(countyKey('SAINT LOUIS COUNTY'));
    expect(countyKey('Miami-Dade')).toBe(countyKey('Miami Dade County'));
    expect(countyKey('Tarrant')).toBe(countyKey('TARRANT COUNTY'));
    const shared = countyIndex([
      { state: 'VA', fips: '51159', name: 'Richmond County' },
      { state: 'VA', fips: '51760', name: 'Richmond city' },
    ]);
    expect(shared.resolve('VA', 'Richmond')).toBe('51159');
    expect(shared.resolve('VA', 'Richmond City')).toBe('51760');
    const twice = countyIndex([
      { state: 'ZZ', fips: '99001', name: 'Fixture' },
      { state: 'ZZ', fips: '99003', name: 'Fixture County' },
    ]);
    expect(twice.resolve('ZZ', 'Fixture')).toBeNull();
  });

  it('keeps elections from 2018 to today with their county, and lists what it cannot date or place', () => {
    const { entries, problems } = entriesFromLinks(
      [
        found({}),
        found({ siteUrl: `${CLARITY}/MI/Oakland/92111/`, electionDate: '2017-11-07' }),
        found({ siteUrl: `${CLARITY}/MI/Oakland/130001/`, electionDate: '2027-05-04' }),
        found({
          siteUrl: `${CLARITY}/AR/111694/`,
          pathState: 'AR',
          place: null,
          electionDate: null,
        }),
        found({
          siteUrl: `${CLARITY}/AR/111694/`,
          pathState: 'AR',
          place: null,
          electionDate: null,
          foundOn: `${PAGE_URL}/2`,
        }),
        found({
          siteUrl: `${CLARITY}/AR/60001/`,
          pathState: 'AR',
          place: null,
          electionDate: null,
          statedYear: 2016,
        }),
        found({
          siteUrl: `${CLARITY}/TX/92172/`,
          pathState: 'TX',
          place: null,
          electionDate: null,
          statedYear: 2018,
          foundOn: `${PAGE_URL}/3`,
        }),
        found({
          siteUrl: `${CLARITY}/MI/Nowhere/120000/`,
          place: 'Nowhere',
          electionDate: '2023-05-02',
        }),
        found({
          siteUrl: `${CLARITY}/TX/92172/`,
          pathState: 'TX',
          place: null,
          electionDate: '2018-11-06',
          kind: 'General Election',
        }),
        found({
          siteUrl: `${CLARITY}/TX/92172/`,
          pathState: 'TX',
          place: null,
          electionDate: '2018-11-06',
          kind: null,
          foundOn: `${PAGE_URL}/2`,
        }),
        found({
          siteUrl: `${CLARITY}/GA/Fulton/115465/`,
          pathState: 'GA',
          place: 'Fulton',
          electionDate: '2022-12-06',
        }),
        found({
          siteUrl: `${CLARITY}/GA/Fulton/115465/`,
          pathState: 'GA',
          place: 'Fulton',
          electionDate: '2022-11-08',
        }),
      ],
      { counties: COUNTIES, fromYear: 2018, today: '2026-12-14' },
    );
    expect(entries).toEqual([
      {
        state: 'MI',
        county_fips: '26125',
        election_date: '2022-11-08',
        kind: null,
        site_url: `${CLARITY}/MI/Oakland/115636/`,
        found_on: PAGE_URL,
        found_on_read: '2026-12-14',
      },
      {
        state: 'TX',
        county_fips: null,
        election_date: '2018-11-06',
        kind: 'General Election',
        site_url: `${CLARITY}/TX/92172/`,
        found_on: PAGE_URL,
        found_on_read: '2026-12-14',
      },
    ]);
    expect(problems.map((p) => [p.site_url, p.reason])).toEqual([
      [`${CLARITY}/AR/111694/`, 'undated'],
      [`${CLARITY}/MI/Nowhere/120000/`, 'county_unknown'],
      [`${CLARITY}/GA/Fulton/115465/`, 'dates_disagree'],
    ]);
    expect(ArchiveElectionsSchema.safeParse(entries).success).toBe(true);
  });

  it('lists an Enhanced Voting election once, on the agency host when one serves it', () => {
    const ev = (siteUrl: string, foundOn: string, kind: string | null): FoundArchive =>
      found({
        host: 'enhanced_voting',
        siteUrl,
        pathState: 'ID',
        place: null,
        electionDate: '2026-11-03',
        kind,
        statedYear: 2026,
        foundOn,
      });
    const { entries, problems } = entriesFromLinks(
      [
        ev(IDAHO_SITE, `${PAGE_URL}/1`, 'General Election'),
        ev(
          'https://results.voteidaho.gov/results/public/id/elections/nov2026',
          `${PAGE_URL}/2`,
          null,
        ),
        ev(IDAHO_SITE.replace('/elections/', '/'), `${PAGE_URL}/3`, null),
        found({
          host: 'enhanced_voting',
          siteUrl: 'https://results.voteidaho.gov/results/public/id/elections/may2026',
          pathState: 'ID',
          place: null,
          electionDate: null,
          statedYear: 2026,
        }),
      ],
      { counties: COUNTIES, fromYear: 2018, today: '2026-12-14' },
    );
    expect(entries).toEqual([
      {
        state: 'ID',
        county_fips: null,
        election_date: '2026-11-03',
        kind: 'General Election',
        site_url: 'https://results.voteidaho.gov/results/public/id/elections/nov2026',
        found_on: `${PAGE_URL}/2`,
        found_on_read: '2026-12-14',
      },
    ]);
    expect(problems.map((p) => p.reason)).toEqual(['undated']);
    const twice = ArchiveElectionsSchema.safeParse([
      ...entries,
      { ...entries[0], site_url: IDAHO_SITE },
    ]);
    expect(twice.success).toBe(false);
    expect(
      mergeArchiveElections(entries, [{ ...entries[0], site_url: IDAHO_SITE } as ArchiveElection])
        .added,
    ).toBe(0);
  });

  it('keeps every listed entry as it is and adds only sites not listed', () => {
    const listed: ArchiveElection = {
      state: 'MI',
      county_fips: '26125',
      election_date: '2022-11-08',
      site_url: `${CLARITY}/MI/Oakland/115636/`,
      found_on: 'https://elections.fixture-county.gov/older-page',
      found_on_read: '2026-12-06',
    };
    const fresh: ArchiveElection = {
      ...listed,
      election_date: '2020-08-04',
      kind: null,
      site_url: `${CLARITY}/MI/Oakland/104189/`,
      found_on: PAGE_URL,
      found_on_read: '2026-12-14',
    };
    const merged = mergeArchiveElections(
      [listed],
      [{ ...listed, kind: 'General', found_on: PAGE_URL }, fresh],
    );
    expect(merged.added).toBe(1);
    expect(merged.entries).toEqual([fresh, listed]);
    expect(countByStateYear(merged.entries)).toEqual({ MI: { '2020': 1, '2022': 1 } });
  });
});

describe('the file', () => {
  it('refuses a county site without its county, a county of another state and a site listed twice', () => {
    const entry: ArchiveElection = {
      state: 'MI',
      county_fips: '26125',
      election_date: '2022-11-08',
      site_url: `${CLARITY}/MI/Oakland/115636/`,
      found_on: PAGE_URL,
      found_on_read: '2026-12-14',
    };
    expect(ArchiveElectionsSchema.safeParse([entry]).success).toBe(true);
    expect(ArchiveElectionsSchema.safeParse([{ ...entry, county_fips: null }]).success).toBe(false);
    expect(ArchiveElectionsSchema.safeParse([{ ...entry, county_fips: '48439' }]).success).toBe(
      false,
    );
    expect(ArchiveElectionsSchema.safeParse([entry, entry]).success).toBe(false);
    expect(
      ArchiveElectionsSchema.safeParse([{ ...entry, site_url: 'https://www.example.gov/MI/1/' }])
        .success,
    ).toBe(false);
  });

  it('the repository file validates, lists no election before 2018 among the new entries and renders unchanged', async () => {
    const entries = await loadArchiveElections();
    expect(entries.length).toBeGreaterThan(0);
    for (const entry of entries.filter((e) => e.kind !== undefined)) {
      expect(entry.election_date >= '2018-01-01').toBe(true);
    }
    const text = await readFile(
      join(import.meta.dirname, '../../data/clarity-elections.yaml'),
      'utf8',
    );
    expect(renderArchiveElections(entries)).toBe(text);
  });
});

describe('the walk and the run', () => {
  const dirs: string[] = [];
  afterEach(async () => {
    await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it('walks from the site to its results page and keeps the archive links', async () => {
    const bucket = createMemoryBucket();
    const fetcher = scriptedFetcher(bucket, {
      'https://elections.fixture-county.gov/': {
        body: '<html><body><a href="/past-results">Past Election Results</a><a href="/jury">Jury duty</a></body></html>',
        type: HTML,
      },
      [PAGE_URL]: { body: ARCHIVE_PAGE, type: HTML },
    });
    const walk = await walkAuthority(runOf(bucket, fetcher), authority());
    expect(fetcher.requests.map((r) => r.url)).toEqual([
      'https://elections.fixture-county.gov/',
      PAGE_URL,
      'https://elections.fixture-county.gov/elections/past-results-2019',
      'https://elections.fixture-county.gov/elections/spring-election-history',
    ]);
    expect(fetcher.requests.every((r) => r.class === 'crawl' && r.state === 'MI')).toBe(true);
    expect(walk.found).toHaveLength(11);
    expect(walk.found.every((f) => f.foundOn === PAGE_URL)).toBe(true);
    expect(walk.stopped).toBeNull();
  });

  it('ends the walk at a challenge and names the page for a hand save', async () => {
    const bucket = createMemoryBucket();
    const fetcher = scriptedFetcher(bucket, {
      'https://elections.fixture-county.gov/': { result: { kind: 'challenge', status: 403 } },
    });
    const walk = await walkAuthority(
      runOf(bucket, fetcher),
      authority({ pages: [{ url: PAGE_URL, page_kind: 'notice' }] }),
    );
    expect(walk).toEqual({
      found: [],
      requests: 1,
      challenged: 'https://elections.fixture-county.gov/',
      stopped: 'challenge',
    });
  });

  it('a host refused for unread terms ends the walk without a hand save', async () => {
    const bucket = createMemoryBucket();
    const fetcher = scriptedFetcher(bucket, {
      'https://elections.fixture-county.gov/': {
        result: { kind: 'disallowed', reason: 'terms_unread' },
      },
    });
    const walk = await walkAuthority(runOf(bucket, fetcher), authority());
    expect(walk.challenged).toBeNull();
    expect(walk.stopped).toBe('disallowed:terms_unread');
  });

  it('dates an Enhanced Voting site from the election answer its page reads', async () => {
    const bucket = createMemoryBucket();
    const fetcher = scriptedFetcher(bucket, {
      [`${EV_API}/id/nov2026`]: {
        body: JSON.stringify({
          name: [{ languageId: 'en', text: '2026 General' }],
          electionDate: '2026-11-03T00:00:00',
          isOfficialResults: false,
        }),
        type: 'application/json',
      },
    });
    const ctx = runOf(bucket, fetcher);
    expect(await enhancedVotingDate(ctx, IDAHO_SITE)).toEqual({
      date: '2026-11-03',
      refused: null,
    });
    expect(fetcher.requests).toMatchObject([{ class: 'adapter', state: 'ID' }]);
    expect(await enhancedVotingDate(ctx, `${IDAHO_SITE}x`)).toEqual({ date: null, refused: null });
  });

  it('dates a Clarity site from its own export when the page gives a year only, if the years agree', async () => {
    const bucket = createMemoryBucket();
    const site = `${CLARITY}/GA/Fulton/115465/`;
    const fetcher = scriptedFetcher(bucket, {
      [`${site}current_ver.txt`]: { body: '330421\r\n', type: 'text/plain' },
      [`${site}330421/reports/detailxml.zip`]: {
        body: detailZip('12/6/2022'),
        type: 'application/zip',
      },
      [`${CLARITY}/GA/Fulton/2/current_ver.txt`]: { result: { kind: 'challenge', status: 403 } },
    });
    const ctx = runOf(bucket, fetcher);
    expect(await clarityDateFromExport(ctx, site, 'GA')).toEqual({
      date: '2022-12-06',
      refused: null,
    });
    expect(fetcher.requests.every((r) => r.class === 'adapter' && r.state === 'GA')).toBe(true);
    expect(await clarityDateFromExport(ctx, `${CLARITY}/GA/Fulton/1/`, 'GA')).toEqual({
      date: null,
      refused: null,
    });
    expect(await clarityDateFromExport(ctx, `${CLARITY}/GA/Fulton/2/`, 'GA')).toEqual({
      date: null,
      refused: 'challenge',
    });

    const base: FoundArchive = {
      host: 'clarity',
      siteUrl: site,
      pathState: 'GA',
      place: 'Fulton',
      electionDate: null,
      kind: '2022 runoff',
      statedYear: 2022,
      foundOn: PAGE_URL,
      authorityKey: 'ga-fixture',
      authorityState: 'GA',
    };
    const asked: string[] = [];
    const dateOf = (link: FoundArchive): Promise<SiteDate> => {
      asked.push(link.siteUrl);
      return Promise.resolve(
        link.siteUrl === site
          ? { date: '2022-12-06', refused: null }
          : { date: '2021-01-05', refused: 'challenge' },
      );
    };
    const dated = await dateFromExports(
      ctx,
      [
        base,
        { ...base, foundOn: `${PAGE_URL}/again` },
        { ...base, siteUrl: `${CLARITY}/GA/1/`, statedYear: 2020 },
        { ...base, siteUrl: `${CLARITY}/GA/2/`, statedYear: 2016 },
        { ...base, siteUrl: `${CLARITY}/GA/3/`, electionDate: '2023-11-07' },
      ],
      2018,
      dateOf,
    );
    expect(asked).toEqual([site, `${CLARITY}/GA/1/`]);
    expect(dated.refused).toEqual([{ site_url: `${CLARITY}/GA/1/`, reason: 'challenge' }]);
    expect(dated.found.map((f) => f.electionDate)).toEqual([
      '2022-12-06',
      '2022-12-06',
      null,
      null,
      '2023-11-07',
    ]);
  });

  it('adds the sites found to the file, keeps the listed ones and lists challenged pages', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'clarity-discover-'));
    dirs.push(dir);
    const listed: ArchiveElection = {
      state: 'MI',
      county_fips: '26125',
      election_date: '2022-11-08',
      site_url: `${CLARITY}/MI/Oakland/115636/`,
      found_on: 'https://elections.fixture-county.gov/older-page',
      found_on_read: '2026-12-06',
    };
    await writeFile(join(dir, 'clarity-elections.yaml'), renderArchiveElections([listed]));
    const bucket = createMemoryBucket();
    const fetcher = scriptedFetcher(bucket, {
      'https://elections.fixture-county.gov/': { body: ARCHIVE_PAGE, type: HTML },
      'https://www.blocked-county.gov/': { result: { kind: 'challenge', status: 403 } },
      [`${EV_API}/id/nov2026`]: {
        body: JSON.stringify({ name: null, electionDate: '2026-11-03', isOfficialResults: false }),
        type: 'application/json',
      },
      [`${CLARITY}/AR/111694/current_ver.txt`]: { result: { kind: 'challenge', status: 403 } },
    });
    const result = await runClarityDiscover(runOf(bucket, fetcher), {
      states: ['MI', 'TX'],
      dir,
      counties: COUNTIES,
      authorities: [
        authority(),
        authority({
          key: 'tx-blocked-county-elections',
          state: 'TX',
          site: 'https://www.blocked-county.gov/',
        }),
        authority({
          key: 'ga-fixture-county-elections',
          state: 'GA',
          site: 'https://www.ga-fixture.gov/',
        }),
      ],
    });
    expect(fetcher.requests.some((r) => r.url.includes('ga-fixture'))).toBe(false);
    expect(result.challenged).toEqual([
      { state: 'TX', key: 'tx-blocked-county-elections', url: 'https://www.blocked-county.gov/' },
    ]);
    const written = await loadArchiveElections(dir);
    expect(written.map((e) => [e.site_url, e.election_date, e.kind])).toEqual([
      [SAC_SITE, '2022-11-08', 'General Election'],
      [`${CLARITY}/GA/Fulton/96071/`, '2019-06-18', 'Primary Runoff'],
      [IDAHO_SITE, '2026-11-03', '2026 General Election'],
      [`${CLARITY}/MI/Oakland/104189/`, '2020-08-04', null],
      [`${CLARITY}/MI/Oakland/115636/`, '2022-11-08', undefined],
      [`${CLARITY}/TX/92172/`, '2018-11-06', 'General Election'],
      [`${CLARITY}/TX/Tarrant/112555/`, '2022-05-07', 'Joint General and Special Election'],
      [`${CLARITY}/TX/Tarrant/126013/`, '2026-03-14', 'Special Runoff'],
    ]);
    expect(result).toMatchObject({ authorities: 2, added: 7, kept: 1, total: 8, askedExports: 3 });
    expect(result.refusedSites).toEqual([
      { site_url: `${CLARITY}/AR/111694/`, reason: 'challenge' },
    ]);
    expect(result.byStateYear).toEqual({
      CA: { '2022': 1 },
      GA: { '2019': 1 },
      ID: { '2026': 1 },
      MI: { '2020': 1, '2022': 1 },
      TX: { '2018': 1, '2022': 1, '2026': 1 },
    });
    expect(result.problems.map((p) => [p.site_url, p.reason])).toEqual([
      [`${CLARITY}/AR/111694/`, 'undated'],
      [`${CLARITY}/GA/Fulton/115465/`, 'undated'],
    ]);
  });

  it('writes nothing on a dry run', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'clarity-discover-'));
    dirs.push(dir);
    const before = renderArchiveElections([]);
    await writeFile(join(dir, 'clarity-elections.yaml'), before);
    const bucket = createMemoryBucket();
    const fetcher = scriptedFetcher(bucket, {
      'https://elections.fixture-county.gov/': { body: ARCHIVE_PAGE, type: HTML },
    });
    const result = await runClarityDiscover(runOf(bucket, fetcher), {
      states: 'all',
      dir,
      counties: COUNTIES,
      authorities: [authority()],
      dryRun: true,
    });
    expect(result.added).toBe(7);
    expect(result.total).toBe(7);
    expect(await readFile(join(dir, 'clarity-elections.yaml'), 'utf8')).toBe(before);
  });
});
