import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { filingParty } from '../../filings/status-map.ts';
import type { ContestOffice, ParseContext } from '../../filings/types.ts';
import type { PipelineEnv } from '../../env.ts';
import { PartiesFileSchema, loadSources } from '../../lib/data-files.ts';
import { BrowserExportError } from '../../lib/fetch/browser.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { dataDir } from '../../lib/paths.ts';
import { createRunContext } from '../../lib/runner.ts';
import { parseYamlWith } from '../../lib/yaml.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { resolveOffice } from './contest-maps/nd.ts';
import { contestRow } from './contest.ts';
import { carriesCertifiedLabel } from './history.ts';
import { STATE_RESULTS_SOURCES } from './index.ts';
import {
  ND_ENR_CERTIFIED_LABEL,
  ND_ENR_DECLINE_COOKIES,
  ND_ENR_ELECTIONS,
  ND_ENR_FULL_ELECTION,
  ND_ENR_JSON_CONTROL,
  ND_ENR_LIVE_DEPS,
  ND_ENR_MENU,
  ND_ENR_PARTY_NAMES,
  createNdEnrResults,
  ndEnrContestParty,
  ndEnrDownloadUrl,
  ndEnrNameAndArea,
  ndEnrPageUrl,
  ndEnrResults,
  parseNdEnrJson,
} from './nd-enr.ts';
import type { NdEnrSession } from './nd-enr.ts';
import { ndResults } from './nd.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally } from './types.ts';

const DIR = join(import.meta.dirname, '../../__fixtures__/state-results/nd');
const GENERAL = '2026-11-03';
const PRIMARY = '2026-06-09';
const GENERAL_URL = 'https://resultsnd.sos.nd.gov/#election=348';
const GENERAL_DOWNLOAD_URL =
  'https://resultsnd.sos.nd.gov/results/north-dakota/348/FullDataFile.json';

function fixture(date: string): Uint8Array {
  return new Uint8Array(readFileSync(join(DIR, `full-election-${date}-cut.json`)));
}

function json(value: unknown): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(value));
}

function contest(
  list: readonly ContestTally[],
  name: string,
  area: string | null,
  party: string | null = null,
): ContestTally {
  const found = list.filter(
    (t) =>
      t.contestName === name &&
      (t.districtText === area || t.jurisdictionText === area) &&
      t.partyText === party,
  );
  if (found.length !== 1) throw new Error(`not one contest ${name} ${String(area)}`);
  return found[0] as ContestTally;
}

describe('nd-enr-results parse', () => {
  it('reads the general’s contests: names less their areas, statewide totals', () => {
    const list = parseNdEnrJson(fixture(GENERAL), GENERAL);
    expect(list).toHaveLength(8);
    // Hand-checked against the fixture: each entry's choices are the contest's totals.
    const house = contest(list, 'Representative in Congress', null);
    expect(house).toMatchObject({
      jurisdictionText: null,
      districtText: null,
      partyText: null,
      electionLabel: 'General',
      magnitude: 1,
      writeInTotal: 342,
    });
    expect(house.candidates.map((c) => [c.name, c.partyText, c.votes, c.isWinner])).toEqual([
      ['Charles Tuttle', 'IND', 9294, undefined],
      ['Helene Neville', 'IND', 4610, undefined],
      ['Julie Fedorchak', 'REP', 134636, true],
      ['Trygve Hammer', 'DEM', 86088, undefined],
    ]);
    // A legislative district: `District 09` after the name, `09` as the district.
    const senate = contest(list, 'State Senator', 'District 9');
    expect(senate).toMatchObject({ jurisdictionText: null, writeInTotal: 100 });
    expect(senate.candidates.map((c) => c.votes)).toEqual([3241]);
    expect(contest(list, 'State Representative', 'District 9').candidates).toHaveLength(2);
    // A county office: the county after the name.
    expect(contest(list, 'County Sheriff', 'Billings')).toMatchObject({ districtText: null });
    // A county's commissioner district names no county: the contest's one county is its place.
    expect(contest(list, 'County Commissioner By District', 'District 5')).toMatchObject({
      jurisdictionText: 'Traill',
    });
    // A county by its number, and a judicial district by its region.
    expect(contest(list, 'COUNTY MEASURE NO. 1', 'Foster').candidates.map((c) => c.name)).toEqual([
      'No',
      'Yes',
    ]);
    expect(
      contest(list, 'Judge of the District Court No. 2 Unexpired 4-Year Term', 'Northeast Central'),
    ).toMatchObject({ writeInTotal: 62 });
    // A choice the file gives no total (a write-in line with no votes) counts 0.
    expect(contest(list, 'County Recorder', 'Renville').writeInTotal).toBe(0);
  });

  it('derives official IsWinner magnitude for multi-seat county, soil, and Garrison Diversion contests while guarding unofficial and write-in winners', () => {
    const payload = {
      ElectionData: { ElectionID: '348', IsOfficial: true },
      ContestData: [
        {
          ContestID: '30001',
          ContestName: 'County Commissioner At Large At Large',
          DistrictID: 'At Large',
          Choices: [
            { Name: 'Jordan Ellis', PartyID: 'NON', TotalVotes: 8420, IsWinner: true },
            { Name: 'Morgan Reed', PartyID: 'NON', TotalVotes: 7910, IsWinner: true },
            { Name: 'Taylor Brooks', PartyID: 'NON', TotalVotes: 5120, IsWinner: false },
            { Name: '  write-in ', PartyID: 'NON', TotalVotes: 42 },
          ],
          Locations: { '38015': { LocationName: 'Burleigh' } },
        },
        {
          ContestID: '30002',
          ContestName:
            'Supervisor, Soil Conservation District Cass County Soil Conservation District',
          DistrictID: 'Cass County Soil Conservation District',
          Choices: [
            { Name: 'Casey Miller', PartyID: 'NON', TotalVotes: 14200, IsWinner: true },
            { Name: 'Devon Novak', PartyID: 'NON', TotalVotes: 9800, IsWinner: false },
            { Name: '  write-in ', PartyID: 'NON', TotalVotes: 90 },
          ],
          Locations: { '38017': { LocationName: 'Cass' } },
        },
        {
          ContestID: '30003',
          ContestName: 'Director, Garrison Diversion Conservancy',
          DistrictID: '',
          Choices: [
            { Name: 'Avery Lind', PartyID: 'NON', TotalVotes: 16500, IsWinner: true },
            { Name: '  write-in ', PartyID: 'NON', TotalVotes: 110 },
          ],
          Locations: { '38017': { LocationName: 'Cass' } },
        },
        {
          ContestID: '30004',
          ContestName: 'County Sheriff Hettinger',
          DistrictID: 'Hettinger',
          Choices: [{ Name: '  write-in ', PartyID: 'NON', TotalVotes: 240, IsWinner: true }],
          Locations: { '38041': { LocationName: 'Hettinger' } },
        },
      ],
    };

    const official = parseNdEnrJson(json(payload), GENERAL);
    const commission = contest(official, 'County Commissioner At Large', 'Burleigh');
    expect(commission.districtText).toBeNull();
    expect(commission.magnitude).toBe(2);
    expect(commission.candidates.map((c) => [c.name, c.isWinner])).toEqual([
      ['Jordan Ellis', true],
      ['Morgan Reed', true],
      ['Taylor Brooks', false],
    ]);

    const soil = contest(
      official,
      'Supervisor, Soil Conservation District',
      'Cass County Soil Conservation District',
    );
    expect(soil.magnitude).toBe(1);
    expect(soil.candidates.find((c) => c.name === 'Casey Miller')?.isWinner).toBe(true);

    const garrison = contest(official, 'Director, Garrison Diversion Conservancy', 'Cass');
    expect(garrison.magnitude).toBe(1);
    expect(garrison.candidates.find((c) => c.name === 'Avery Lind')?.isWinner).toBe(true);

    // Write-in winner leaves magnitude null so no seat count is guessed.
    const writeInOnly = contest(official, 'County Sheriff', 'Hettinger');
    expect(writeInOnly.candidates).toEqual([]);
    expect(writeInOnly.magnitude).toBeNull();

    // Unofficial exports never trust IsWinner for magnitude.
    const unofficial = parseNdEnrJson(
      json({ ...payload, ElectionData: { ElectionID: '348', IsOfficial: false } }),
      GENERAL,
    );
    expect(contest(unofficial, 'County Commissioner At Large', 'Burleigh').magnitude).toBeNull();
    expect(
      contest(unofficial, 'Director, Garrison Diversion Conservancy', 'Cass').magnitude,
    ).toBeNull();
  });

  it('reads a primary’s party contests and joins a city’s parts in two counties', () => {
    const list = parseNdEnrJson(fixture(PRIMARY), PRIMARY);
    expect(list).toHaveLength(7);
    const dem = contest(list, 'Representative in Congress', null, 'DEM');
    expect(dem).toMatchObject({ electionLabel: 'Primary', writeInTotal: 69 });
    expect(dem.candidates.map((c) => [c.name, c.votes])).toEqual([['Trygve Hammer', 34604]]);
    expect(contest(list, 'Representative in Congress', null, 'REP').candidates).toHaveLength(2);
    // A party with no candidate on its ballot: its write-in line alone.
    expect(contest(list, 'State Senator', 'District 9', 'REP')).toMatchObject({
      candidates: [],
      writeInTotal: 43,
    });
    // Enderlin lies in Ransom and Cass counties: one contest, its parts summed, and final in June.
    const mayor = contest(list, 'Mayor', 'Enderlin');
    expect(mayor.electionLabel).toBe('General');
    expect(mayor.candidates.map((c) => [c.name, c.votes])).toEqual([['Deon Maasjo', 150]]);
    expect(mayor.writeInTotal).toBe(8);
    // A nonpartisan county contest of the primary stays Primary and has no party.
    expect(contest(list, 'County Sheriff', 'Cass')).toMatchObject({
      partyText: null,
      electionLabel: 'Primary',
    });
  });

  it('reads live June 2026 city, park, school, and water finals with multi-county sums and exact IsWinner magnitudes while keeping nominees Primary', () => {
    const raw = new Uint8Array(readFileSync(join(DIR, 'full-election-2026-06-09-local-cut.json')));
    expect(carriesCertifiedLabel(raw, ND_ENR_CERTIFIED_LABEL)).toBe(true);
    expect(ndEnrResults.backfillListedDates).toBe(true);
    const list = parseNdEnrJson(raw, PRIMARY);

    // Multi-county cities and park districts sum cleanly across both county slices.
    const wiltonPres = contest(list, 'Commission President', 'Wilton');
    expect(wiltonPres).toMatchObject({ electionLabel: 'General', magnitude: 1 });
    expect(wiltonPres.candidates.find((c) => c.name === 'Dustin Clausen')).toMatchObject({
      votes: 83,
      isWinner: true,
    });
    const wiltonComm = contest(list, 'Commissioner', 'Wilton');
    expect(wiltonComm).toMatchObject({ electionLabel: 'General', magnitude: 2 });
    expect(wiltonComm.candidates.filter((c) => c.isWinner).map((c) => c.name)).toEqual([
      'James Tooke',
      'Mike Schmit',
    ]);
    const enderlinPark = contest(list, 'Park Board Member', 'Enderlin Park');
    expect(enderlinPark).toMatchObject({ electionLabel: 'General', magnitude: 2 });
    expect(enderlinPark.candidates.filter((c) => c.isWinner)).toHaveLength(2);
    const lehrCouncil = contest(list, 'Council Member', 'Lehr');
    expect(lehrCouncil).toMatchObject({ electionLabel: 'General', magnitude: 2 });

    // Multi-seat city commissions, park boards, school boards, and Southwest Water Authority.
    expect(contest(list, 'Commissioner', 'Fargo')).toMatchObject({
      electionLabel: 'General',
      magnitude: 2,
    });
    expect(contest(list, 'Park Board Commissioner', 'Fargo Park')).toMatchObject({
      electionLabel: 'General',
      magnitude: 3,
    });
    expect(contest(list, 'School Board Member', 'West Fargo School Dist #6')).toMatchObject({
      electionLabel: 'General',
      magnitude: 4,
    });
    expect(contest(list, 'School Board Member', 'Yellowstone SD#14')).toMatchObject({
      electionLabel: 'General',
      magnitude: 2,
    });
    expect(contest(list, 'Director, Southwest Water Authority', 'Morton')).toMatchObject({
      electionLabel: 'General',
      magnitude: 1,
    });
    expect(contest(list, 'Director, Southwest Water Authority', 'Mandan')).toMatchObject({
      electionLabel: 'General',
      magnitude: 1,
    });

    // Primary nominee-only contests (including unexpired statewide/judicial) stay Primary.
    expect(contest(list, 'County Sheriff', 'McKenzie').electionLabel).toBe('Primary');
    expect(
      contest(list, 'Judge of the District Court No. 2 Unexpired 4-Year Term', 'Northeast Central')
        .electionLabel,
    ).toBe('Primary');
    expect(
      contest(list, 'Superintendent of Public Instruction Unexpired 2-Year Term', null)
        .electionLabel,
    ).toBe('Primary');
    expect(
      contest(list, 'Director, Garrison Diversion Conservancy', 'Richland').electionLabel,
    ).toBe('Primary');
  });

  it('a body of another shape is a format error', () => {
    expect(() => parseNdEnrJson(new TextEncoder().encode('ContestName,Votes\n'), GENERAL)).toThrow(
      ResultsFormatError,
    );
    expect(() => parseNdEnrJson(json({ ElectionData: {} }), GENERAL)).toThrow(ResultsFormatError);
    const negative = json({
      ElectionData: { ElectionID: '348', IsOfficial: true },
      ContestData: [
        {
          ContestID: '1',
          ContestName: 'Tax Commissioner',
          DistrictID: '',
          Choices: [{ Name: 'Fixture Person', PartyID: 'NON', TotalVotes: -1 }],
          Locations: {},
        },
      ],
    });
    expect(() => parseNdEnrJson(negative, GENERAL)).toThrow(ResultsFormatError);
  });

  it('splits a name from its area and a party contest from its party', () => {
    expect(ndEnrNameAndArea('State Representative District 09', '09')).toEqual({
      contestName: 'State Representative',
      area: 'District 09',
    });
    expect(ndEnrNameAndArea('County Commissioner District 5', 'District 5')).toEqual({
      contestName: 'County Commissioner',
      area: 'District 5',
    });
    expect(ndEnrNameAndArea('County Auditor Cavalier', 'Cavalier')).toEqual({
      contestName: 'County Auditor',
      area: 'Cavalier',
    });
    expect(ndEnrNameAndArea('Secretary of State', '')).toEqual({
      contestName: 'Secretary of State',
      area: '',
    });
    // A name that does not end with its area keeps its words.
    expect(ndEnrNameAndArea('Mill Levy', 'Foster')).toEqual({
      contestName: 'Mill Levy',
      area: 'Foster',
    });
    expect(ndEnrContestParty('20042REP')).toBe('REP');
    expect(ndEnrContestParty('22055')).toBeNull();
    expect(ND_ENR_PARTY_NAMES['DEM']).toBe('Democratic-NPL');
  });

  it('every party code maps to a party or to none', () => {
    const list = [...parseNdEnrJson(fixture(GENERAL), GENERAL)];
    list.push(...parseNdEnrJson(fixture(PRIMARY), PRIMARY));
    const register = parseYamlWith(
      readFileSync(join(dataDir(), 'parties.yaml'), 'utf8'),
      'parties.yaml',
      PartiesFileSchema,
    );
    const known = new Set(Object.keys(register.aliases));
    const labels = new Set(
      list.flatMap((t) => [t.partyText, ...t.candidates.map((c) => c.partyText)]),
    );
    expect(
      [...labels].filter((label) => {
        const key = filingParty(label);
        return key !== null && !known.has(key);
      }),
    ).toEqual([]);
  });
});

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

/** A fetcher whose direct download fails so browser-fallback tests exercise the browser path. */
function failingDownloadFetcher(
  result: Awaited<ReturnType<Fetcher['download']>> = {
    kind: 'error',
    status: 503,
    reason: 'http_status',
  },
): Fetcher & { urls: string[] } {
  const urls: string[] = [];
  return {
    urls,
    fetch: () => Promise.reject(new Error('unexpected page fetch')),
    download: (req) => {
      urls.push(req.url);
      return Promise.resolve(result);
    },
    stream: () => Promise.reject(new Error('unexpected stream')),
  };
}

/** A session that answers the export with `body` (or throws `error`) and records its steps. */
function fakeSession(body: Uint8Array, error?: Error) {
  const steps: unknown[] = [];
  let closed = 0;
  const session: NdEnrSession = {
    exportAfterChoices(opts) {
      steps.push(opts);
      if (error !== undefined) return Promise.reject(error);
      return Promise.resolve({
        bytes: body,
        suggestedName: '2026_General_Election.json',
        finalUrl: 'blob:https://resultsnd.sos.nd.gov/fixture',
        status: 200,
      });
    },
    close() {
      closed += 1;
      return Promise.resolve();
    },
  };
  return { session, steps, closed: () => closed };
}

function runOf(fetcher: Fetcher = failingDownloadFetcher()) {
  const bucket = createMemoryBucket();
  const ctx = createRunContext({
    env: ENV,
    now: new Date('2026-12-16T15:00:00Z'),
    bucket,
    fetcher,
    log: captureLogger().log,
  });
  return { bucket, ctx };
}

describe('nd-enr-results fetch', () => {
  it('names each recorded election’s page and direct download URL', () => {
    expect(ndEnrPageUrl(GENERAL)).toBe(GENERAL_URL);
    expect(ndEnrPageUrl(PRIMARY)).toBe('https://resultsnd.sos.nd.gov/#election=346');
    expect(ndEnrDownloadUrl(GENERAL)).toBe(GENERAL_DOWNLOAD_URL);
    expect(ndEnrDownloadUrl(PRIMARY)).toBe(
      'https://resultsnd.sos.nd.gov/results/north-dakota/346/FullDataFile.json',
    );
    // The elections before 2026 are on the older site (`nd-results`).
    expect(ndEnrPageUrl('2024-11-05')).toBeNull();
    expect(ndEnrDownloadUrl('2024-11-05')).toBeNull();
    expect(Object.keys(ND_ENR_ELECTIONS)).toEqual([PRIMARY, GENERAL]);
  });

  it('downloads the full election JSON directly without opening a browser session', async () => {
    const body = fixture(GENERAL);
    const bucket = createMemoryBucket();
    const seen: Parameters<Fetcher['download']>[0][] = [];
    const fetcher: Fetcher = {
      fetch: () => Promise.reject(new Error('unexpected page fetch')),
      async download(req, key) {
        seen.push(req);
        const written = await bucket.putBytes(key, body, 'application/json');
        return {
          kind: 'ok',
          finalUrl: req.url,
          status: 200,
          contentType: 'application/json',
          etag: '"nd-v1"',
          lastModified: null,
          sha256: written.sha256,
          bytes: written.bytes,
          cacheKey: key,
        };
      },
      stream: () => Promise.reject(new Error('unexpected stream')),
    };
    const fake = fakeSession(body);
    const source = createNdEnrResults({
      hasBrowser: () => false,
      openSession: () => Promise.resolve(fake.session),
    });
    const ctx = createRunContext({
      env: ENV,
      now: new Date('2026-12-16T15:00:00Z'),
      bucket,
      fetcher,
      log: captureLogger().log,
    });
    const stored = await source.fetchDate(ctx, GENERAL, null);
    expect(fake.steps).toEqual([]);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      url: GENERAL_DOWNLOAD_URL,
      class: 'adapter',
      state: 'ND',
      maxBytes: 200_000_000,
    });
    expect(stored?.url).toBe(GENERAL_DOWNLOAD_URL);
    expect(await bucket.getBytes(stored?.objectKey ?? '')).toEqual(body);
  });

  it('falls back to declining the cookie banner and pressing the JSON export when direct download fails', async () => {
    const fetcher = failingDownloadFetcher();
    const { bucket, ctx } = runOf(fetcher);
    const fake = fakeSession(fixture(GENERAL));
    const source = createNdEnrResults({
      hasBrowser: () => true,
      openSession: () => Promise.resolve(fake.session),
    });
    const stored = await source.fetchDate(ctx, GENERAL, null);
    expect(fetcher.urls).toEqual([GENERAL_DOWNLOAD_URL]);
    expect(fake.steps).toEqual([
      {
        pageUrl: GENERAL_URL,
        state: 'ND',
        choices: [],
        presses: [ND_ENR_DECLINE_COOKIES, ND_ENR_MENU, ND_ENR_FULL_ELECTION],
        buttonText: ND_ENR_JSON_CONTROL,
      },
    ]);
    expect(fake.closed()).toBe(1);
    expect(stored?.url).toBe(GENERAL_URL);
    expect(stored?.objectKey).toBe(
      'datasets/nd-enr-results-20261103/2026-12-16/full-election-2026-11-03.json',
    );
    expect(await bucket.getBytes(stored?.objectKey ?? '')).toEqual(fixture(GENERAL));
    // Same day: daily cap does not re-fetch or re-store.
    await expect(source.fetchDate(ctx, GENERAL, stored)).resolves.toBeNull();
  });

  it('a run with no browser on a 404, or a date the site does not hold, stores nothing', async () => {
    const { ctx } = runOf(
      failingDownloadFetcher({ kind: 'error', status: 404, reason: 'http_status' }),
    );
    const fake = fakeSession(fixture(GENERAL));
    const none = createNdEnrResults({
      hasBrowser: () => false,
      openSession: () => Promise.resolve(fake.session),
    });
    await expect(none.fetchDate(ctx, GENERAL, null)).resolves.toBeNull();
    const live = createNdEnrResults({
      hasBrowser: () => true,
      openSession: () => Promise.resolve(fake.session),
    });
    await expect(live.fetchDate(ctx, '2024-11-05', null)).resolves.toBeNull();
    expect(fake.steps).toEqual([]);
    // The live reader asks whether the run's environment has the browser on (PIPELINE_BROWSER).
    expect(ND_ENR_LIVE_DEPS.hasBrowser(ctx)).toBe(false);
    expect(ND_ENR_LIVE_DEPS.hasBrowser({ ...ctx, env: { ...ENV, PIPELINE_BROWSER: true } })).toBe(
      true,
    );
  });

  it('an export of another election, a body that is not one, or a failed press stores nothing', async () => {
    const { bucket, ctx } = runOf();
    const other = createNdEnrResults({
      hasBrowser: () => true,
      // The site's default election when the page's id is not known: the general.
      openSession: () => Promise.resolve(fakeSession(fixture(GENERAL)).session),
    });
    await expect(other.fetchDate(ctx, PRIMARY, null)).rejects.toThrow(
      new ResultsFetchError('nd-enr-results', 'election_not_on_page', 'resultsnd.sos.nd.gov'),
    );
    const page = createNdEnrResults({
      hasBrowser: () => true,
      openSession: () =>
        Promise.resolve(fakeSession(new TextEncoder().encode('<html></html>')).session),
    });
    await expect(page.fetchDate(ctx, GENERAL, null)).rejects.toThrow(
      new ResultsFetchError('nd-enr-results', 'not_an_export', 'resultsnd.sos.nd.gov'),
    );
    const refused = fakeSession(new Uint8Array(), new BrowserExportError('challenge', 'http_403'));
    const challenged = createNdEnrResults({
      hasBrowser: () => true,
      openSession: () => Promise.resolve(refused.session),
    });
    await expect(challenged.fetchDate(ctx, GENERAL, null)).rejects.toThrow(
      new ResultsFetchError('nd-enr-results', 'challenge:http_403', 'resultsnd.sos.nd.gov'),
    );
    expect(refused.closed()).toBe(1);
    expect(bucket.keys()).toEqual([]);
  });
});

describe('nd-enr-results certified label', () => {
  it('the export’s official flag is the certified label', async () => {
    const entry = (await loadSources()).find((source) => source.id === 'nd-enr-results');
    expect(entry?.certified_label).toBe(ND_ENR_CERTIFIED_LABEL);
    expect(entry?.hosts).toEqual(['resultsnd.sos.nd.gov', 'api.resultsnd.sos.nd.gov']);
    expect(ndEnrResults.certifiedLabel).toBe(entry?.certified_label);
    expect(carriesCertifiedLabel(fixture(GENERAL), ND_ENR_CERTIFIED_LABEL)).toBe(true);
    const unofficial = new TextEncoder().encode(
      new TextDecoder().decode(fixture(GENERAL)).replace('"IsOfficial":true', '"IsOfficial":false'),
    );
    expect(carriesCertifiedLabel(unofficial, ND_ENR_CERTIFIED_LABEL)).toBe(false);
    // The export itself carries the label: no page is read for it.
    expect(ndEnrResults.certifiedLabelUrl).toBeUndefined();
  });

  it('is North Dakota’s second source, after the older site’s', () => {
    expect(STATE_RESULTS_SOURCES.ND?.map((source) => source.id)).toEqual([
      ndResults.id,
      ndEnrResults.id,
    ]);
  });
});

function office(
  slug: string,
  officeTypeId: string,
  jurisdictionKey: string,
  districtKey: string,
): ContestOffice {
  return {
    slug,
    title: `Fixture ${slug}`,
    jurisdictionKey,
    districtKey,
    officeTypeId,
    seats: 1,
    placeholder: false,
  };
}

/** A North Dakota context written for this test, with the keys the expansion and stage 2 give its offices. */
const ndContext: ParseContext = {
  state: 'ND',
  today: '2026-12-16',
  checkedAt: '2026-12-16T00:00:00.000Z',
  jurisdictions: [
    { key: 'state:ND', kind: 'state', name: 'North Dakota', parentKey: null },
    { key: 'census:fixture-billings', kind: 'county', name: 'Billings County', parentKey: null },
    { key: 'census:fixture-burleigh', kind: 'county', name: 'Burleigh County', parentKey: null },
    { key: 'census:fixture-traill', kind: 'county', name: 'Traill County', parentKey: null },
    { key: 'census:fixture-enderlin', kind: 'city', name: 'Enderlin city', parentKey: null },
    {
      key: 'census:fixture-cass-scd',
      kind: 'special_district',
      name: 'Cass County Soil Conservation District',
      parentKey: null,
    },
    {
      key: 'census:fixture-garrison',
      kind: 'special_district',
      name: 'Garrison Diversion Conservancy District',
      parentKey: null,
    },
  ],
  districts: [],
  offices: [
    office('nd-fixture-us-house', 'us-house', 'state:ND', 'tiger:cd:3800'),
    office('nd-fixture-senate-9', 'state-senate', 'state:ND', 'tiger:sldu:38009'),
    office('nd-fixture-sheriff', 'sheriff', 'census:fixture-billings', 'tiger:county:38007'),
    office(
      'nd-fixture-burleigh-commission',
      'county-commission',
      'census:fixture-burleigh',
      'tiger:county:38015',
    ),
    office(
      'nd-fixture-commission-5',
      'county-commission',
      'census:fixture-traill',
      'parent_fallback:census:fixture-traill:district-5',
    ),
    {
      ...office(
        'nd-fixture-cass-soil',
        'soil-water-conservation-board',
        'census:fixture-cass-scd',
        'county_approx:census:fixture-cass-scd',
      ),
      title: 'Cass County Soil Conservation District Supervisor',
      seats: 3,
    },
    {
      ...office(
        'nd-fixture-garrison-cass',
        'special-district-other',
        'census:fixture-garrison',
        'county_approx:census:fixture-garrison',
      ),
      title: 'Garrison Diversion Conservancy District Director, Cass County',
    },
  ],
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('nd-enr-results contest map', () => {
  it('the contests place on offices through North Dakota’s contest map', () => {
    const list = parseNdEnrJson(fixture(GENERAL), GENERAL);
    const placed = (name: string, area: string | null) =>
      resolveOffice(contestRow('ND', contest(list, name, area), GENERAL, GENERAL_URL), ndContext);
    expect(placed('Representative in Congress', null)).toBe('nd-fixture-us-house');
    expect(placed('State Senator', 'District 9')).toBe('nd-fixture-senate-9');
    expect(placed('County Sheriff', 'Billings')).toBe('nd-fixture-sheriff');
    expect(placed('County Commissioner By District', 'District 5')).toBe('nd-fixture-commission-5');
    // An office the context does not hold, and a measure, place nowhere.
    expect(placed('State Representative', 'District 9')).toBeNull();
    expect(placed('COUNTY MEASURE NO. 1', 'Foster')).toBeNull();
  });

  it('places Nov 2026 county at-large, soil conservation, and Garrison Diversion ENR contests', () => {
    const raw = json({
      ElectionData: { ElectionID: '348', IsOfficial: true },
      ContestData: [
        {
          ContestID: '40001',
          ContestName: 'County Commissioner At Large At Large',
          DistrictID: 'At Large',
          Choices: [
            { Name: 'Jordan Ellis', PartyID: 'NON', TotalVotes: 8420, IsWinner: true },
            { Name: 'Morgan Reed', PartyID: 'NON', TotalVotes: 7910, IsWinner: true },
          ],
          Locations: { '38015': { LocationName: 'Burleigh' } },
        },
        {
          ContestID: '40002',
          ContestName:
            'Supervisor, Soil Conservation District Unexpired 2-Year Term Cass County Soil Conservation District',
          DistrictID: 'Cass County Soil Conservation District',
          Choices: [{ Name: 'Casey Miller', PartyID: 'NON', TotalVotes: 14200, IsWinner: true }],
          Locations: { '38017': { LocationName: 'Cass' } },
        },
        {
          ContestID: '40003',
          ContestName: 'Director, Garrison Diversion Conservancy',
          DistrictID: '',
          Choices: [{ Name: 'Avery Lind', PartyID: 'NON', TotalVotes: 16500, IsWinner: true }],
          Locations: { '38017': { LocationName: 'Cass' } },
        },
      ],
    });
    const list = parseNdEnrJson(raw, GENERAL);
    const placed = (name: string, area: string | null) =>
      resolveOffice(contestRow('ND', contest(list, name, area), GENERAL, GENERAL_URL), ndContext);
    expect(placed('County Commissioner At Large', 'Burleigh')).toBe(
      'nd-fixture-burleigh-commission',
    );
    expect(
      placed(
        'Supervisor, Soil Conservation District Unexpired 2-Year Term',
        'Cass County Soil Conservation District',
      ),
    ).toBe('nd-fixture-cass-soil');
    expect(placed('Director, Garrison Diversion Conservancy', 'Cass')).toBe(
      'nd-fixture-garrison-cass',
    );
  });
});
