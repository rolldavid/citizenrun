import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../../env.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import { createRunContext } from '../../lib/runner.ts';
import { storedZip } from '../../lib/zip.fixtures.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  CLARITY_CERTIFIED_LABELS,
  ClarityElectionsSchema,
  carriesCertifiedLabel,
  claritySource,
  currentVersionUrl,
  detailXmlUrl,
  enhancedVotingScope,
  enhancedVotingSource,
  isClaritySite,
  loadClarityElections,
  parseClarityDetailXml,
} from './clarity.ts';
import { listStoredExports, readDateTallies } from './store.ts';
import type { ClarityElection } from './clarity.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally } from './types.ts';

const FIXTURES = join(import.meta.dirname, '../../__fixtures__/state-results');
const EV_FIXTURES = join(import.meta.dirname, '../__fixtures__/enhanced-voting');
const COUNTY_ZIP = join(FIXTURES, 'clarity/allegheny-detailxml-2024-11-05-cut.zip');
const STATEWIDE_ZIP = join(FIXTURES, 'co/detailxml-2024-11-05-cut.zip');

function bytes(path: string): Uint8Array {
  return new Uint8Array(readFileSync(path));
}

function contest(list: readonly ContestTally[], name: string): ContestTally {
  const found = list.find((t) => t.contestName === name);
  if (found === undefined) throw new Error(`no contest ${name}`);
  return found;
}

const SITE = 'https://results.enr.clarityelections.com/PA/Allegheny/122424/';
const COUNTY_ENTRY: ClarityElection = {
  state: 'PA',
  county_fips: '42003',
  election_date: '2024-11-05',
  site_url: SITE,
  found_on: 'https://www.alleghenycounty.us/Government/Elections/Election-Results',
  found_on_read: '2026-12-06',
};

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

/** A fetcher that answers `current_ver.txt` with `version` and every download with the county fixture zip, recording each URL. */
function fixtureFetcher(
  bucket: DataBucket,
  version: string | null,
): Fetcher & { requests: FetchRequest[] } {
  const requests: FetchRequest[] = [];
  return {
    requests,
    async fetch(req) {
      requests.push(req);
      if (version === null) return { kind: 'error', status: 404, reason: 'http_status' };
      const key = 'cache/raw/fixture-current-ver.txt';
      const written = await bucket.putBytes(key, Buffer.from(`${version}\r\n`), 'text/plain');
      return {
        kind: 'ok',
        finalUrl: req.url,
        status: 200,
        contentType: 'text/plain',
        etag: null,
        lastModified: null,
        sha256: written.sha256,
        bytes: written.bytes,
        cacheKey: key,
      };
    },
    async download(req, key) {
      requests.push(req);
      const written = await bucket.putBytes(key, bytes(COUNTY_ZIP), 'application/zip');
      return {
        kind: 'ok',
        finalUrl: req.url,
        status: 200,
        contentType: 'application/zip',
        etag: '"fixture-etag"',
        lastModified: null,
        sha256: written.sha256,
        bytes: written.bytes,
        cacheKey: key,
      };
    },
    stream: () => Promise.reject(new Error('the source streams nothing')),
  };
}

function runOf(bucket: DataBucket, fetcher: Fetcher) {
  return createRunContext({
    env: ENV,
    now: new Date('2026-12-06T12:00:00.000Z'),
    bucket,
    fetcher,
    log: captureLogger().log,
  });
}

/** A made-up detail.xml of a county site, for the cases the saved file does not show. */
function zzCountyXml(contests: string): Uint8Array {
  return Buffer.from(
    '<?xml version="1.0"?>\r\n<ElectionResult>\r\n<Timestamp>1/1/2024 1:00:00 PM EST</Timestamp>\r\n' +
      '<ElectionName>2024 Primary</ElectionName>\r\n<ElectionDate>4/23/2024</ElectionDate>\r\n' +
      '<Region>Fixture</Region>\r\n<VoterTurnout totalVoters="10" ballotsCast="5" voterTurnout="50.00"><Precincts /></VoterTurnout>\r\n' +
      contests +
      '</ElectionResult>\r\n',
    'utf8',
  );
}

describe('the Clarity detail XML', () => {
  it('a saved detail XML parses to hand-counted tallies', async () => {
    const list = await claritySource('PA', 'county', () => Promise.resolve([])).parse(
      bytes(COUNTY_ZIP),
      '2024-11-05',
    );
    expect(list.map((t) => t.contestName)).toEqual([
      'Government Study Commissioner - Duquesne',
      'Government Study Commissioner - Jefferson Hills',
      'Representative in the General Assembly District 46',
      'Special Election Question - City of Duquesne',
    ]);
    // Hand-counted from the file: each total is its Election Day, Absentee and Provisional votes.
    const house = contest(list, 'Representative in the General Assembly District 46');
    expect(house).toEqual({
      contestName: 'Representative in the General Assembly District 46',
      jurisdictionText: 'Allegheny',
      districtText: null,
      partyText: null,
      electionLabel: '2024 General',
      magnitude: 1,
      candidates: [
        { name: 'Alex Taylor', partyText: 'DEM', votes: 2711 + 1894 + 41, writeIn: false },
        { name: 'Jason Ortitay', partyText: 'REP', votes: 5281 + 1511 + 68, writeIn: false },
      ],
      writeInTotal: 10 + 4 + 0,
    });
    const statewide = await claritySource('CO', 'statewide', () => Promise.resolve([])).parse(
      bytes(STATEWIDE_ZIP),
      '2024-11-05',
    );
    expect(contest(statewide, 'State Representative - District 2').candidates).toEqual([
      { name: 'Michael F. DiManna', partyText: 'REP', votes: 13501, writeIn: false },
      { name: 'Steven Woodrow', partyText: 'DEM', votes: 38829, writeIn: false },
    ]);
    // A numeric party code indexes the site's colours: no party.
    const rtd = contest(statewide, 'Regional Transportation District Director - District A');
    expect(rtd.candidates.map((c) => [c.name, c.partyText, c.votes])).toEqual([
      ['Bob Dinegar', null, 842 + 13742],
      ['Chris Nicholson', null, 1766 + 38595],
      ['Kiel Brunner', null, 1272 + 22577],
    ]);
  });

  it('vote for gives the magnitude', async () => {
    const county = await claritySource('PA', 'county', () => Promise.resolve([])).parse(
      bytes(COUNTY_ZIP),
      '2024-11-05',
    );
    const duquesne = contest(county, 'Government Study Commissioner - Duquesne');
    expect(duquesne.magnitude).toBe(7);
    expect(duquesne.candidates).toHaveLength(4);
    expect(duquesne.writeInTotal).toBe(957);
    const statewide = await claritySource('CO', 'statewide', () => Promise.resolve([])).parse(
      bytes(STATEWIDE_ZIP),
      '2024-11-05',
    );
    expect(contest(statewide, 'Town of Erie Council Member - District 2').magnitude).toBe(2);
  });

  it('a county site sets jurisdictionText', async () => {
    const county = await claritySource('PA', 'county', () => Promise.resolve([])).parse(
      bytes(COUNTY_ZIP),
      '2024-11-05',
    );
    expect(new Set(county.map((t) => t.jurisdictionText))).toEqual(new Set(['Allegheny']));
    const statewide = await claritySource('CO', 'statewide', () => Promise.resolve([])).parse(
      bytes(STATEWIDE_ZIP),
      '2024-11-05',
    );
    // A statewide site names the county only when one county holds every vote of the contest.
    expect(contest(statewide, 'State Representative - District 2').jurisdictionText).toBe('Denver');
    expect(contest(statewide, 'Adams County Court Judge - Ivey').jurisdictionText).toBe('Adams');
    expect(
      contest(statewide, 'Regional Transportation District Director - District A').jurisdictionText,
    ).toBeNull();
    expect(
      contest(statewide, 'Town of Erie Council Member - District 2').jurisdictionText,
    ).toBeNull();
  });

  it('a candidate total is its choice total, never its vote types added again', () => {
    const [only] = parseClarityDetailXml(
      zzCountyXml(
        '<Contest key="1" text="Fixture Council" voteFor="1" isQuestion="false">' +
          '<Choice key="1" text="Fixture Candidate A" party="NON" totalVotes="10">' +
          '<VoteType name="Election Day" votes="6"><Precinct name="P1" votes="6" /></VoteType>' +
          '<VoteType name="Absentee" votes="4"><Precinct name="P1" votes="4" /></VoteType></Choice>' +
          '<Choice key="2" text="Fixture Candidate B (Write-In)" party="NON" totalVotes="3" />' +
          '</Contest>\r\n',
      ),
    );
    expect(only?.candidates).toEqual([
      { name: 'Fixture Candidate A', partyText: 'NON', votes: 10, writeIn: false },
      { name: 'Fixture Candidate B', partyText: 'NON', votes: 3, writeIn: true },
    ]);
  });

  it('a primary contest carries its party as the contest text ends', () => {
    const [only] = parseClarityDetailXml(
      zzCountyXml(
        '<Contest key="1" text="Fixture County Sheriff - Democratic Party" voteFor="1" isQuestion="false">' +
          '<Choice key="1" text="Fixture Candidate A" party="DEM" totalVotes="5" /></Contest>\r\n',
      ),
    );
    expect(only?.partyText).toBe('Democratic Party');
    expect(only?.electionLabel).toBe('2024 Primary');
  });

  it('a file that is not a detail XML, or of the other scope, is refused', async () => {
    expect(() => parseClarityDetailXml(Buffer.from('<Other />', 'utf8'))).toThrow(
      ResultsFormatError,
    );
    expect(() =>
      parseClarityDetailXml(
        zzCountyXml(
          '<Contest key="1" text="Fixture" voteFor="1"><Choice key="1" text="A" totalVotes="x" /></Contest>',
        ),
      ),
    ).toThrow(ResultsFormatError);
    await expect(
      claritySource('PA', 'county', () => Promise.resolve([])).parse(
        bytes(STATEWIDE_ZIP),
        '2024-11-05',
      ),
    ).rejects.toThrow(ResultsFormatError);
    const noDetail = storedZip([{ name: 'summary.csv', data: Buffer.from('a,b\r\n', 'utf8') }]);
    await expect(
      claritySource('PA', 'county', () => Promise.resolve([])).parse(
        new Uint8Array(noDetail),
        '2024-11-05',
      ),
    ).rejects.toThrow(ResultsFormatError);
  });
});

describe('the Clarity sources', () => {
  it('only current_ver.txt and detailxml.zip are requested', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fixtureFetcher(bucket, '355869');
    const ctx = runOf(bucket, fetcher);
    const source = claritySource('PA', 'county', () => Promise.resolve([COUNTY_ENTRY]));
    const stored = await source.fetchDate(ctx, '2024-11-05', null);
    expect(fetcher.requests.map((r) => r.url)).toEqual([
      'https://results.enr.clarityelections.com/PA/Allegheny/122424/current_ver.txt',
      'https://results.enr.clarityelections.com/PA/Allegheny/122424/355869/reports/detailxml.zip',
    ]);
    expect(fetcher.requests.every((r) => r.class === 'adapter' && r.state === 'PA')).toBe(true);
    expect(stored).toMatchObject({
      date: '2024-11-05',
      objectKey: 'datasets/clarity-enr-20241105/2026-12-06/42003-122424-detailxml.zip',
      url: detailXmlUrl(SITE, '355869'),
    });
    // The stored export parses as the saved one does.
    const raw = await bucket.getBytes(stored?.objectKey ?? '');
    expect(raw).not.toBeNull();
    const tallies = await source.parse(raw ?? new Uint8Array(), '2024-11-05');
    expect(tallies).toHaveLength(4);
  });

  it('a date with no listed site, or a site with no version, gives nothing', async () => {
    const bucket = createMemoryBucket();
    const quiet = fixtureFetcher(bucket, '1');
    const source = claritySource('PA', 'county', () => Promise.resolve([COUNTY_ENTRY]));
    expect(await source.fetchDate(runOf(bucket, quiet), '2024-04-23', null)).toBeNull();
    expect(quiet.requests).toEqual([]);
    const missing = fixtureFetcher(bucket, null);
    expect(await source.fetchDate(runOf(bucket, missing), '2024-11-05', null)).toBeNull();
    expect(missing.requests.map((r) => r.url)).toEqual([currentVersionUrl(SITE)]);
  });

  it('the listed dates come from the election list alone', async () => {
    const statewide: ClarityElection = {
      ...COUNTY_ENTRY,
      state: 'CO',
      county_fips: null,
      site_url: 'https://results.enr.clarityelections.com/CO/122598/',
    };
    const elections = () => Promise.resolve([COUNTY_ENTRY, statewide]);
    const bucket = createMemoryBucket();
    const fetcher = fixtureFetcher(bucket, '1');
    const ctx = runOf(bucket, fetcher);
    expect(await claritySource('PA', 'county', elections).listDates(ctx)).toEqual(['2024-11-05']);
    expect(await claritySource('CO', 'statewide', elections).listDates(ctx)).toEqual([
      '2024-11-05',
    ]);
    expect(await claritySource('CO', 'county', elections).listDates(ctx)).toEqual([]);
    expect(fetcher.requests).toEqual([]);
    expect(claritySource('CO', 'statewide', elections).id).toBe('co-sos-results');
    expect(claritySource('PA', 'county', elections).id).toBe('clarity-enr');
    expect(() => claritySource('PA', 'statewide', elections)).toThrow();
  });

  it('an export without the certified label gives certified false', async () => {
    // No certified label is recorded for either source, as data/sources.yaml says.
    const sources = await loadSources();
    for (const id of ['co-sos-results', 'clarity-enr'] as const) {
      const entry = sources.find((s) => s.id === id);
      expect(entry?.certified_label ?? null).toBe(CLARITY_CERTIFIED_LABELS[id]);
      expect(
        claritySource('CO', id === 'clarity-enr' ? 'county' : 'statewide').certifiedLabel,
      ).toBe(CLARITY_CERTIFIED_LABELS[id]);
    }
    const detail = zzCountyXml('');
    expect(carriesCertifiedLabel(detail, CLARITY_CERTIFIED_LABELS['clarity-enr'])).toBe(false);
    expect(carriesCertifiedLabel(detail, 'Official Results')).toBe(false);
    // A made-up label the made-up file prints is found, case kept.
    expect(carriesCertifiedLabel(detail, '2024 Primary')).toBe(true);
    expect(carriesCertifiedLabel(detail, '2024 PRIMARY')).toBe(false);
  });

  it('the election list parses and an unknown field is refused', async () => {
    const list = await loadClarityElections();
    expect(list.length).toBeGreaterThan(0);
    expect(list.some((e) => e.state === 'CO' && e.county_fips === null)).toBe(true);
    const today = new Date().toISOString().slice(0, 10);
    expect(list.every((e) => e.found_on_read <= today)).toBe(true);
    // The file lists Enhanced Voting sites beside Clarity's.
    expect(list.some((e) => !isClaritySite(e.site_url))).toBe(true);
    expect(ClarityElectionsSchema.safeParse([COUNTY_ENTRY]).success).toBe(true);
    expect(ClarityElectionsSchema.safeParse([{ ...COUNTY_ENTRY, note: 'x' }]).success).toBe(false);
    // A county site needs its county code, a statewide one none, and the host is Clarity's.
    expect(ClarityElectionsSchema.safeParse([{ ...COUNTY_ENTRY, county_fips: null }]).success).toBe(
      false,
    );
    expect(
      ClarityElectionsSchema.safeParse([
        { ...COUNTY_ENTRY, site_url: 'https://example.org/PA/Allegheny/122424/' },
      ]).success,
    ).toBe(false);
    expect(ClarityElectionsSchema.safeParse([{ ...COUNTY_ENTRY, state: 'OH' }]).success).toBe(
      false,
    );
    expect(ClarityElectionsSchema.safeParse([COUNTY_ENTRY, COUNTY_ENTRY]).success).toBe(false);
    // The page's name for the election is kept; null when it names none.
    expect(
      ClarityElectionsSchema.safeParse([{ ...COUNTY_ENTRY, kind: 'General Election' }]).success,
    ).toBe(true);
    expect(ClarityElectionsSchema.safeParse([{ ...COUNTY_ENTRY, kind: null }]).success).toBe(true);
  });

  it('an Enhanced Voting site is listed once whichever host serves it, in its own state', () => {
    expect(ClarityElectionsSchema.safeParse([SACRAMENTO_ENTRY]).success).toBe(true);
    const onOwnHost = {
      ...SACRAMENTO_ENTRY,
      site_url:
        'https://app.enhancedvoting.com/results/public/sacramento-county-ca/elections/2022-General',
    };
    expect(ClarityElectionsSchema.safeParse([onOwnHost]).success).toBe(true);
    expect(ClarityElectionsSchema.safeParse([SACRAMENTO_ENTRY, onOwnHost]).success).toBe(false);
    expect(ClarityElectionsSchema.safeParse([{ ...SACRAMENTO_ENTRY, state: 'NV' }]).success).toBe(
      false,
    );
    expect(
      ClarityElectionsSchema.safeParse([{ ...SACRAMENTO_ENTRY, county_fips: null }]).success,
    ).toBe(false);
  });

  it('a county Clarity source reads the Clarity sites alone and keeps one export per site', async () => {
    const elections = () => Promise.resolve([COUNTY_ENTRY, SACRAMENTO_ENTRY]);
    const ctx = runOf(createMemoryBucket(), fixtureFetcher(createMemoryBucket(), '1'));
    expect(await claritySource('CA', 'county', elections).listDates(ctx)).toEqual([]);
    expect(claritySource('PA', 'county', elections).severalPerDate).toBe(true);
    expect(claritySource('CO', 'statewide', elections).severalPerDate).toBe(false);
    // A label given in place of the recorded one is the one the source reads.
    expect(claritySource('PA', 'county', elections, 'Official Results').certifiedLabel).toBe(
      'Official Results',
    );
  });
});

const SACRAMENTO_SITE =
  'https://results.saccounty.gov/results/public/sacramento-county-ca/elections/2022-General';
const SACRAMENTO_ENTRY: ClarityElection = {
  state: 'CA',
  county_fips: '06067',
  election_date: '2022-11-08',
  kind: 'General Election',
  site_url: SACRAMENTO_SITE,
  found_on: 'https://example.test/past-elections',
  found_on_read: '2026-12-14',
};
const SACRAMENTO_DATA =
  'https://results.saccounty.gov/results/public/api/elections/sacramento-county-ca/2022-General/data';

/** Answers every download with the saved Enhanced Voting answer `file`. */
function answerFetcher(bucket: DataBucket, file: string): Fetcher & { requests: FetchRequest[] } {
  const requests: FetchRequest[] = [];
  return {
    requests,
    fetch: () => Promise.reject(new Error('the source fetches no page')),
    async download(req, key) {
      requests.push(req);
      const written = await bucket.putBytes(
        key,
        bytes(join(EV_FIXTURES, file)),
        'application/json',
      );
      return {
        kind: 'ok',
        finalUrl: req.url,
        status: 200,
        contentType: 'application/json',
        etag: null,
        lastModified: null,
        sha256: written.sha256,
        bytes: written.bytes,
        cacheKey: key,
      };
    },
    stream: () => Promise.reject(new Error('the source streams nothing')),
  };
}

describe('the Enhanced Voting source', () => {
  it("stores each listed site's data answer and lists its dates without a request", async () => {
    const bucket = createMemoryBucket();
    const fetcher = answerFetcher(bucket, 'sacramento-county-ca-2022-General-data-cut.json');
    const ctx = runOf(bucket, fetcher);
    const source = enhancedVotingSource('CA', () =>
      Promise.resolve([COUNTY_ENTRY, SACRAMENTO_ENTRY]),
    );
    expect(source.id).toBe('enhanced-voting');
    expect(source.severalPerDate).toBe(true);
    expect(await source.listDates(ctx)).toEqual(['2022-11-08']);
    expect(fetcher.requests).toEqual([]);
    const stored = await source.fetchDate(ctx, '2022-11-08', null);
    expect(fetcher.requests.map((r) => [r.url, r.class, r.state])).toEqual([
      [SACRAMENTO_DATA, 'adapter', 'CA'],
    ]);
    expect(stored).toMatchObject({
      date: '2022-11-08',
      objectKey: 'datasets/enhanced-voting-20221108/2026-12-06/06067-2022-General-data.json',
      url: SACRAMENTO_DATA,
    });
    expect((await listStoredExports(ctx, source)).map((s) => s.objectKey)).toEqual([
      stored?.objectKey,
    ]);
  });

  it('a county answer is read in its county and its official flag is the certified status', async () => {
    const bucket = createMemoryBucket();
    const ctx = runOf(
      bucket,
      answerFetcher(bucket, 'sacramento-county-ca-2022-General-data-cut.json'),
    );
    const source = enhancedVotingSource('CA', () => Promise.resolve([SACRAMENTO_ENTRY]));
    const stored = await source.fetchDate(ctx, '2022-11-08', null);
    if (stored === null) throw new Error('not stored');
    const { read, failed } = await readDateTallies(ctx, source, '2022-11-08', [stored]);
    expect(failed).toEqual([]);
    expect(read[0]?.certifiedStated).toBe(true);
    const governor = read[0]?.tallies.find((t) => t.contestName === 'Governor');
    expect(governor?.jurisdictionText).toBe('Sacramento County');
    // Read without its stored URL, the answer's scope is not known: no county is named.
    const raw = await bucket.getBytes(stored.objectKey);
    const loose = await source.parse(raw ?? new Uint8Array(), '2022-11-08');
    expect(loose.find((t) => t.contestName === 'Governor')?.jurisdictionText).toBeNull();
  });

  it('an answer the site does not mark official is not certified', async () => {
    const bucket = createMemoryBucket();
    const ctx = runOf(bucket, answerFetcher(bucket, 'shoshone-county-id-nov2026-data-cut.json'));
    const entry: ClarityElection = {
      ...SACRAMENTO_ENTRY,
      state: 'ID',
      county_fips: '16079',
      election_date: '2026-11-03',
      site_url: 'https://results.voteidaho.gov/results/public/shoshone-county-id/elections/nov2026',
    };
    const source = enhancedVotingSource('ID', () => Promise.resolve([entry]));
    const stored = await source.fetchDate(ctx, '2026-11-03', null);
    if (stored === null) throw new Error('not stored');
    const { read } = await readDateTallies(ctx, source, '2026-11-03', [stored]);
    expect(read[0]?.certifiedStated).toBe(false);
  });

  it('the scope of a stored answer is its client: a state code, or a county', () => {
    expect(enhancedVotingScope(SACRAMENTO_DATA)).toBe('county');
    expect(
      enhancedVotingScope(
        'https://results.voteidaho.gov/results/public/api/elections/id/nov2026/data',
      ),
    ).toBe('statewide');
    expect(() => enhancedVotingScope('https://example.test/other')).toThrow(ResultsFormatError);
  });
});
