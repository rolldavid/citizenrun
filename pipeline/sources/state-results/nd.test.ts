import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { filingParty } from '../../filings/status-map.ts';
import type { ContestOffice, ParseContext } from '../../filings/types.ts';
import type { PipelineEnv } from '../../env.ts';
import { bucketKeys } from '../../lib/bucket.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import { PartiesFileSchema, loadSources } from '../../lib/data-files.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { dataDir } from '../../lib/paths.ts';
import { createRunContext } from '../../lib/runner.ts';
import { parseYamlWith } from '../../lib/yaml.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { ND_RESULTS_RULES, ndContestText, resolveOffice } from './contest-maps/nd.ts';
import { contestRow } from './contest.ts';
import { carriesCertifiedLabel } from './history.ts';
import { certifiedPageSeen } from './store.ts';
import {
  ND_CERTIFIED_LABEL,
  ND_ELECTIONS,
  ND_EXPORT_CONTROL,
  ND_FORMAT_CHOICE,
  ND_LIVE_DEPS,
  ND_RESULTS_COLUMNS,
  createNdResults,
  isNdJuneFinalContest,
  ndArea,
  ndCertifiedLabel,
  ndContestElectionLabel,
  ndElectionLabel,
  ndExportPageUrl,
  ndPageElection,
  ndResults,
  parseNdText,
} from './nd.ts';
import type { NdResultsSession } from './nd.ts';
import { decodeText } from './read.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally } from './types.ts';

const DIR = join(import.meta.dirname, '../../__fixtures__/state-results/nd');
const CSV = 'all-contests-2022-11-08-cut.csv';
const CSV_JUNE_2024 = 'all-contests-2024-06-11-cut.csv';
const PAGE = 'export-2022-11-08-cut.html';
const PAGE_JUNE_2024 = 'export-2024-06-11-cut.html';
const PAGE_URL = 'https://results.sos.nd.gov/ResultsExport.aspx?eid=vxUYQ0lrpP4.';

function bytes(file: string): Uint8Array {
  return new Uint8Array(readFileSync(join(DIR, file)));
}

function contest(list: readonly ContestTally[], name: string, area: string | null) {
  const found = list.filter(
    (t) => t.contestName === name && (t.districtText === area || t.jurisdictionText === area),
  );
  if (found.length !== 1) throw new Error(`not one contest ${name} ${String(area)}`);
  return found[0] as ContestTally;
}

describe('nd-results parse', () => {
  it('parses the certified file', async () => {
    const list = await ndResults.parse(bytes(CSV), '2022-11-08');
    expect(list).toHaveLength(17);
    // Hand-checked against the fixture: the export's rows are the contests' totals.
    const house = contest(list, 'State Representative', 'District 9A');
    expect(house).toMatchObject({ jurisdictionText: null, magnitude: 1, writeInTotal: 4 });
    expect(house.candidates.map((c) => [c.name, c.partyText, c.votes])).toEqual([
      ['Brenda Malo', 'REP', 476],
      ['Jayme M Davis', 'DEM', 1049],
    ]);
    const sheriff = contest(list, 'County Sheriff', 'Billings');
    expect(sheriff).toMatchObject({ districtText: null, writeInTotal: 0 });
    expect(sheriff.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Dean Wyckoff', 334],
      ['John Tczap', 191],
    ]);
    const commissioner = contest(list, 'County Commissioner', 'Benson');
    expect(commissioner.districtText).toBe('District 1');
    // A contest name the export breaks over two lines reads as one line.
    const levy = contest(
      list,
      'Continuation of Previously Authorized Mill Levy for NDSU Extension Activities',
      'McIntosh',
    );
    expect(levy.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['No', 416],
      ['Yes', 659],
    ]);
  });

  it('an unknown header fails', () => {
    const text = decodeText(bytes(CSV)).replace('ContestName', 'Contest');
    expect(() => parseNdText(text, '2022-11-08')).toThrow(ResultsFormatError);
  });

  it('a county breakdown is summed over its counties, and never mixed with totals', () => {
    // The default election's export: every row a county's, ending with an empty cell.
    const header = ND_RESULTS_COLUMNS.join(',');
    const rows = [
      '"Fixture Office","REP","","Fixture Person A",1,10,60.00%,1/1,"Adams",',
      '"Fixture Office","DEM","","Fixture Person B",1,7,40.00%,1/1,"Adams",',
      '"Fixture Office","REP","","Fixture Person A",1,5,50.00%,2/2,"Billings",',
      '"Fixture Office","DEM","","Fixture Person B",1,5,50.00%,2/2,"Billings",',
    ];
    const [summed] = parseNdText(`${header}\n${rows.join('\n')}\n`, '2024-11-05');
    expect(summed?.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Fixture Person A', 15],
      ['Fixture Person B', 12],
    ]);
    const mixed = `${header}\n${rows[0] ?? ''}\n"Fixture Office","DEM","","Fixture Person B",1,7,40.00%,1/1,\n`;
    expect(() => parseNdText(mixed, '2024-11-05')).toThrow(ResultsFormatError);
    const wide = `${header}\n"Fixture Office","REP","","Fixture Person A",1,10,60.00%,1/1,"Adams","x"\n`;
    expect(() => parseNdText(wide, '2024-11-05')).toThrow(ResultsFormatError);
  });

  it('a primary is one contest per party, and an unexpired seat one of its own', () => {
    const header = ND_RESULTS_COLUMNS.join(',');
    const rows = [
      '"State Senator","REP","District 1","Fixture Person A",1,90,90.00%,1/1,',
      '"State Senator","REP","District 1","write-in ",1,10,10.00%,1/1,',
      '"State Senator","DEM","District 1","Fixture Person B",1,40,100.00%,1/1,',
      '"Council Member","NON","Fixture City","Fixture Person C",2,30,40.00%,1/1,',
      '"Council Member","NON","Fixture City","Fixture Person D",2,25,33.00%,1/1,',
      '"Council Member","NON","Fixture City","Fixture Person E",1,20,100.00%,1/1,',
    ];
    const list = parseNdText(`${header}\n${rows.join('\n')}\n`, '2024-06-11');
    expect(
      list.map((t) => [
        t.contestName,
        t.partyText,
        t.electionLabel,
        t.magnitude,
        t.candidates.length,
      ]),
    ).toEqual([
      ['Council Member', null, 'General', 2, 2],
      ['Council Member', null, 'General', 1, 1],
      ['State Senator', 'REP', 'Primary', 1, 1],
      ['State Senator', 'DEM', 'Primary', 1, 1],
    ]);
    // A general's parties are its candidates', never the contest's.
    const general = parseNdText(`${header}\n${rows.slice(0, 3).join('\n')}\n`, '2024-11-05');
    expect(general.map((t) => [t.partyText, t.electionLabel, t.candidates.length])).toEqual([
      [null, 'General', 2],
    ]);
  });

  it('classifies June 2024 city, park, school, municipal judge, and Southwest Water contests as General and keeps county/court/legislative/Garrison rows Primary', async () => {
    expect(isNdJuneFinalContest('Council Member', 'NON')).toBe(true);
    expect(isNdJuneFinalContest('Commissioner', 'NON')).toBe(true);
    expect(isNdJuneFinalContest('Commission President', 'NON')).toBe(true);
    expect(isNdJuneFinalContest('Alderperson Unexpired 2-Year Term', 'NON')).toBe(true);
    expect(isNdJuneFinalContest('Park Board Member', 'NON')).toBe(true);
    expect(isNdJuneFinalContest('Park Board Commissioner', 'NON')).toBe(true);
    expect(isNdJuneFinalContest('School Board Member', 'NON')).toBe(true);
    expect(isNdJuneFinalContest('Director, Southwest Water Authority', 'NON')).toBe(true);
    expect(isNdJuneFinalContest('Municipal Judge', 'NON')).toBe(true);

    // County, judicial, legislative, statewide, and Garrison Diversion contests stay Primary in June.
    expect(isNdJuneFinalContest('County Commissioner', 'NON')).toBe(false);
    expect(isNdJuneFinalContest('County Sheriff Unexpired 2-Year Term', 'NON')).toBe(false);
    expect(
      isNdJuneFinalContest('Judge of the District Court No. 6 Unexpired 2-Year Term', 'NON'),
    ).toBe(false);
    expect(isNdJuneFinalContest('Director, Garrison Diversion Conservancy', 'NON')).toBe(false);
    expect(isNdJuneFinalContest('Public Service Commissioner', 'REP')).toBe(false);
    expect(isNdJuneFinalContest('State Senator', 'DEM')).toBe(false);
    expect(isNdJuneFinalContest('Publication of School Board Minutes', '')).toBe(false);
    expect(ndContestElectionLabel('2024-06-11', 'Park Board Member', 'NON')).toBe('General');
    expect(ndContestElectionLabel('2024-06-11', 'County Commissioner', 'NON')).toBe('Primary');
    expect(ndContestElectionLabel('2024-11-05', 'County Commissioner', 'NON')).toBe('General');

    const list = await ndResults.parse(bytes(CSV_JUNE_2024), '2024-06-11');
    expect(list.length).toBeGreaterThanOrEqual(20);
    // Final June local contests carry electionLabel 'General' with exact VoteFor magnitudes.
    expect(contest(list, 'Council Member', 'Bottineau')).toMatchObject({
      electionLabel: 'General',
      magnitude: 4,
    });
    expect(contest(list, 'Commissioner', 'Fargo')).toMatchObject({
      electionLabel: 'General',
      magnitude: 2,
    });
    expect(contest(list, 'Commissioner', 'Valley City')).toMatchObject({
      electionLabel: 'General',
      magnitude: 2,
    });
    expect(contest(list, 'Commission President', 'Underwood')).toMatchObject({
      electionLabel: 'General',
      magnitude: 1,
    });
    expect(contest(list, 'Alderperson', 'Springbrook')).toMatchObject({
      electionLabel: 'General',
      magnitude: 1,
    });
    expect(contest(list, 'Park Board Member', 'Arnegard Park')).toMatchObject({
      electionLabel: 'General',
      magnitude: 2,
    });
    expect(contest(list, 'Park Board Commissioner', 'Dickinson Park')).toMatchObject({
      electionLabel: 'General',
      magnitude: 2,
    });
    expect(contest(list, 'School Board Member', 'West Fargo School Dist #6')).toMatchObject({
      electionLabel: 'General',
      magnitude: 3,
    });
    expect(contest(list, 'School Board Member', 'Yellowstone SD#14')).toMatchObject({
      electionLabel: 'General',
      magnitude: 2,
    });
    expect(contest(list, 'Director, Southwest Water Authority', 'Oliver')).toMatchObject({
      electionLabel: 'General',
      magnitude: 1,
    });
    expect(contest(list, 'Director, Southwest Water Authority', 'Dickinson')).toMatchObject({
      electionLabel: 'General',
      magnitude: 1,
    });
    expect(contest(list, 'Mayor', 'Stanton')).toMatchObject({
      electionLabel: 'General',
      magnitude: 1,
    });
    expect(contest(list, 'Municipal Judge', 'Fargo')).toMatchObject({
      electionLabel: 'General',
      magnitude: 1,
    });

    // Primary nominee-only contests keep electionLabel 'Primary'.
    expect(contest(list, 'County Commissioner', 'Cass')).toMatchObject({
      electionLabel: 'Primary',
      districtText: 'District 1',
    });
    expect(contest(list, 'County Sheriff Unexpired 2-Year Term', 'Cavalier')).toMatchObject({
      electionLabel: 'Primary',
    });
    expect(
      contest(list, 'Judge of the District Court No. 6 Unexpired 2-Year Term', 'East Central'),
    ).toMatchObject({
      electionLabel: 'Primary',
    });
    expect(contest(list, 'Director, Garrison Diversion Conservancy', 'Burleigh')).toMatchObject({
      electionLabel: 'Primary',
    });

    // June 2024 HTML export page carries both the hidden date and Official 2024 Primary heading.
    expect(ndPageElection(decodeText(bytes(PAGE_JUNE_2024)))).toEqual({
      type: 'Primary',
      date: '2024-06-11',
    });
    expect(carriesCertifiedLabel(bytes(PAGE_JUNE_2024), ndCertifiedLabel('2024-06-11') ?? '')).toBe(
      true,
    );
    expect(ndResults.backfillListedDates).toBe(true);
  });

  it('reads an area as a district and a place', () => {
    expect(ndArea('District 09a')).toEqual({ districtText: 'District 9A', jurisdictionText: null });
    expect(ndArea('Benson - District 1')).toEqual({
      districtText: 'District 1',
      jurisdictionText: 'Benson',
    });
    expect(ndArea('26 - McIntosh')).toEqual({ districtText: null, jurisdictionText: 'McIntosh' });
    expect(ndArea('Northeast')).toEqual({ districtText: null, jurisdictionText: 'Northeast' });
    expect(ndArea('')).toEqual({ districtText: null, jurisdictionText: null });
  });

  it('party labels are known to the party register', async () => {
    const list = await ndResults.parse(bytes(CSV), '2022-11-08');
    const register = parseYamlWith(
      readFileSync(join(dataDir(), 'parties.yaml'), 'utf8'),
      'parties.yaml',
      PartiesFileSchema,
    );
    const known = new Set(Object.keys(register.aliases));
    const labels = new Set(list.flatMap((t) => t.candidates.map((c) => c.partyText)));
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

/** A fetcher that answers every page request with `page`. */
function pageFetcher(bucket: DataBucket, page: Uint8Array): Fetcher & { urls: string[] } {
  const urls: string[] = [];
  return {
    urls,
    async fetch(req) {
      urls.push(req.url);
      const sha256 = createHash('sha256').update(page).digest('hex');
      const cacheKey = bucketKeys.rawCache(sha256, 'html');
      await bucket.putBytes(cacheKey, page, 'text/html');
      return {
        kind: 'ok',
        finalUrl: req.url,
        status: 200,
        contentType: 'text/html',
        etag: null,
        lastModified: null,
        sha256,
        bytes: page.byteLength,
        cacheKey,
      };
    },
    download: () => Promise.reject(new Error('the export is pressed, not downloaded')),
    stream: () => Promise.reject(new Error('the export streams nothing')),
  };
}

/** A session that answers the export with `csv` and records its steps. */
function fakeSession(csv: Uint8Array) {
  const steps: unknown[] = [];
  let closed = 0;
  const session: NdResultsSession = {
    exportAfterChoices(opts) {
      steps.push(opts);
      return Promise.resolve({
        bytes: csv,
        suggestedName: 'All Contests.csv',
        finalUrl: opts.pageUrl,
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

describe('nd-results fetch', () => {
  it('names each recorded election’s export page', () => {
    expect(ndExportPageUrl('2022-11-08')).toBe(PAGE_URL);
    expect(ndExportPageUrl('2024-11-05')).toBe('https://results.sos.nd.gov/ResultsExport.aspx');
    expect(ndExportPageUrl('2022-06-14')).toBe(
      'https://results.sos.nd.gov/ResultsExport.aspx?eid=Next2sICxjI.',
    );
    // The 2026 elections are on another site, read by nd-enr-results.
    expect(ndExportPageUrl('2026-11-03')).toBeNull();
    expect(Object.keys(ND_ELECTIONS)).toEqual([
      '2018-06-12',
      '2018-11-06',
      '2020-06-09',
      '2020-11-03',
      '2022-06-14',
      '2022-11-08',
      '2024-06-11',
      '2024-11-05',
    ]);
    expect(ndElectionLabel('2024-06-11')).toBe('Primary');
    expect(ndElectionLabel('2024-11-05')).toBe('General');
    expect(ndPageElection(decodeText(bytes(PAGE)))).toEqual({
      type: 'General',
      date: '2022-11-08',
    });
  });

  it('presses the CSV export of every contest and stores it', async () => {
    const bucket = createMemoryBucket();
    const fetcher = pageFetcher(bucket, bytes(PAGE));
    const ctx = createRunContext({
      env: ENV,
      now: new Date('2026-12-15T15:00:00Z'),
      bucket,
      fetcher,
      log: captureLogger().log,
    });
    const fake = fakeSession(bytes(CSV));
    const source = createNdResults({
      hasBrowser: () => true,
      openSession: () => Promise.resolve(fake.session),
    });
    const stored = await source.fetchDate(ctx, '2022-11-08', null);
    expect(fetcher.urls).toEqual([PAGE_URL]);
    expect(fake.steps).toEqual([
      {
        pageUrl: PAGE_URL,
        state: 'ND',
        choices: [],
        presses: [ND_FORMAT_CHOICE],
        buttonText: ND_EXPORT_CONTROL,
      },
    ]);
    expect(fake.closed()).toBe(1);
    expect(stored?.url).toBe(PAGE_URL);
    expect(stored?.objectKey).toBe(
      'datasets/nd-results-20221108/2026-12-15/all-contests-2022-11-08.csv',
    );
    const saved = await bucket.getBytes(stored?.objectKey ?? '');
    expect(saved).toEqual(bytes(CSV));
    // The same answer again is not stored again.
    await expect(source.fetchDate(ctx, '2022-11-08', stored)).resolves.toBeNull();
  });

  it('a run with no browser asks for nothing, so its stored export is read', async () => {
    const bucket = createMemoryBucket();
    const fetcher = pageFetcher(bucket, bytes(PAGE));
    const ctx = createRunContext({
      env: ENV,
      now: new Date('2026-12-15T15:00:00Z'),
      bucket,
      fetcher,
      log: captureLogger().log,
    });
    const fake = fakeSession(bytes(CSV));
    const source = createNdResults({
      hasBrowser: () => false,
      openSession: () => Promise.resolve(fake.session),
    });
    await expect(source.fetchDate(ctx, '2022-11-08', null)).resolves.toBeNull();
    expect(fetcher.urls).toEqual([]);
    expect(fake.steps).toEqual([]);
    // The live reader asks whether the run's environment has the browser on (PIPELINE_BROWSER).
    expect(ND_LIVE_DEPS.hasBrowser(ctx)).toBe(false);
    expect(ND_LIVE_DEPS.hasBrowser({ ...ctx, env: { ...ENV, PIPELINE_BROWSER: true } })).toBe(true);
  });

  it('a page of another election is refused before the export', async () => {
    const bucket = createMemoryBucket();
    const ctx = createRunContext({
      env: ENV,
      now: new Date('2026-12-15T15:00:00Z'),
      bucket,
      fetcher: pageFetcher(bucket, bytes(PAGE)),
      log: captureLogger().log,
    });
    const fake = fakeSession(bytes(CSV));
    const source = createNdResults({
      hasBrowser: () => true,
      openSession: () => Promise.resolve(fake.session),
    });
    await expect(source.fetchDate(ctx, '2024-11-05', null)).rejects.toThrow(ResultsFetchError);
    expect(fake.steps).toEqual([]);
  });
});

describe('nd-results certified label', () => {
  it('the certified label sets certified for a past election', async () => {
    const entry = (await loadSources()).find((source) => source.id === 'nd-results');
    expect(entry?.certified_label).toBe(ND_CERTIFIED_LABEL);
    expect(ndResults.certifiedLabel).toBe(entry?.certified_label);
    // The export page's heading: `<h1><span>Official</span> 2022 General Election Results</h1>`.
    expect(carriesCertifiedLabel(bytes(PAGE), ND_CERTIFIED_LABEL)).toBe(true);
    expect(carriesCertifiedLabel(bytes(CSV), ND_CERTIFIED_LABEL)).toBe(false);
    const stored = {
      date: '2022-11-08',
      objectKey: 'datasets/nd-results-20221108/2026-12-15/all-contests-2022-11-08.csv',
      url: PAGE_URL,
      sha256: 'a'.repeat(64),
      etag: null,
      lastModified: null,
      fetchedAt: '2026-12-15T00:00:00.000Z',
    };
    expect(ndResults.certifiedLabelUrl?.(stored)).toBe(PAGE_URL);
  });

  it('matches Official <year> General or Primary Election Results across all election years and rejects mismatches', async () => {
    expect(ndCertifiedLabel('2018-06-12')).toBe('Official 2018 Primary Election Results');
    expect(ndCertifiedLabel('2018-11-06')).toBe('Official 2018 General Election Results');
    expect(ndCertifiedLabel('2020-06-09')).toBe('Official 2020 Primary Election Results');
    expect(ndCertifiedLabel('2020-11-03')).toBe('Official 2020 General Election Results');
    expect(ndCertifiedLabel('2022-06-14')).toBe('Official 2022 Primary Election Results');
    expect(ndCertifiedLabel('2022-11-08')).toBe('Official 2022 General Election Results');
    expect(ndCertifiedLabel('2024-06-11')).toBe('Official 2024 Primary Election Results');
    expect(ndCertifiedLabel('2024-11-05')).toBe('Official 2024 General Election Results');
    expect(ndCertifiedLabel('bad-date')).toBeNull();

    const stored2024 = {
      date: '2024-11-05',
      objectKey: 'datasets/nd-results-20241105/2026-12-15/all-contests-2024-11-05.csv',
      url: 'https://results.sos.nd.gov/ResultsExport.aspx',
      sha256: 'b'.repeat(64),
      etag: null,
      lastModified: null,
      fetchedAt: '2026-12-15T00:00:00.000Z',
    };
    expect(ndResults.certifiedLabelFor?.(stored2024)).toBe(
      'Official 2024 General Election Results',
    );

    const checkPage = async (html: string): Promise<boolean> => {
      const bucket = createMemoryBucket();
      const ctx = createRunContext({
        env: ENV,
        now: new Date('2026-12-15T15:00:00Z'),
        bucket,
        fetcher: pageFetcher(bucket, new TextEncoder().encode(html)),
        log: captureLogger().log,
      });
      return certifiedPageSeen(ctx, ndResults, stored2024);
    };

    expect(await checkPage('<h1><span>Official</span> 2024 General Election Results</h1>')).toBe(
      true,
    );
    // Reject unofficial heading, wrong election kind, and wrong year.
    expect(await checkPage('<h1><span>Unofficial</span> 2024 General Election Results</h1>')).toBe(
      false,
    );
    expect(await checkPage('<h1><span>Official</span> 2024 Primary Election Results</h1>')).toBe(
      false,
    );
    expect(await checkPage('<h1><span>Official</span> 2022 General Election Results</h1>')).toBe(
      false,
    );
  });
});

/** An office written for this test: North Dakota has no template yet, so no saved context holds one. */
function office(
  slug: string,
  title: string,
  officeTypeId: string,
  jurisdictionKey: string,
  districtKey: string,
): ContestOffice {
  return { slug, title, jurisdictionKey, districtKey, officeTypeId, seats: 1, placeholder: false };
}

const FIXTURE_COUNTY = 'census:fixture-adams';

/** A North Dakota context written for this test, with the keys the expansion gives its offices. */
const ndContext: ParseContext = {
  state: 'ND',
  today: '2026-12-15',
  checkedAt: '2026-12-15T00:00:00.000Z',
  jurisdictions: [
    { key: 'state:ND', kind: 'state', name: 'North Dakota', parentKey: null },
    { key: FIXTURE_COUNTY, kind: 'county', name: 'Adams County', parentKey: null },
    { key: 'census:fixture-gladstone', kind: 'city', name: 'Gladstone city', parentKey: null },
    { key: 'census:fixture-harmony', kind: 'township', name: 'Harmony township', parentKey: null },
    {
      key: 'census:fixture-mouse-river',
      kind: 'special_district',
      name: 'Mouse River Soil Conservation District',
      parentKey: null,
    },
    {
      key: 'census:fixture-bismarck-park',
      kind: 'special_district',
      name: 'Bismarck Park District',
      parentKey: null,
    },
    {
      key: 'census:fixture-fargo-school',
      kind: 'school_district',
      name: 'Fargo Public School District 1',
      parentKey: null,
    },
    {
      key: 'census:fixture-swa',
      kind: 'special_district',
      name: 'Southwest Water Authority',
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
    office(
      'nd-fixture-us-senate',
      'Fixture U.S. Senator',
      'us-senate',
      'state:ND',
      'tiger:state:38',
    ),
    office(
      'nd-fixture-us-house',
      'Fixture U.S. Representative',
      'us-house',
      'state:ND',
      'tiger:cd:3800',
    ),
    office('nd-fixture-governor', 'Fixture Governor', 'governor', 'state:ND', 'tiger:state:38'),
    office(
      'nd-fixture-lt-governor',
      'Lieutenant Governor of North Dakota',
      'statewide-executive-other',
      'state:ND',
      'tiger:state:38',
    ),
    office(
      'nd-fixture-sos',
      'Fixture Secretary of State',
      'secretary-of-state',
      'state:ND',
      'tiger:state:38',
    ),
    office(
      'nd-fixture-ag',
      'Fixture Attorney General',
      'attorney-general',
      'state:ND',
      'tiger:state:38',
    ),
    office(
      'nd-fixture-agriculture',
      'Fixture Agriculture Commissioner',
      'statewide-executive-other',
      'state:ND',
      'tiger:state:38',
    ),
    office(
      'nd-fixture-tax',
      'Fixture Tax Commissioner',
      'statewide-executive-other',
      'state:ND',
      'tiger:state:38',
    ),
    office(
      'nd-fixture-psc',
      'Fixture Public Service Commissioner',
      'utility-commission',
      'state:ND',
      'tiger:state:38',
    ),
    office(
      'nd-fixture-justice',
      'Fixture Justice of the Supreme Court',
      'state-appellate-judge',
      'state:ND',
      'tiger:state:38',
    ),
    office(
      'nd-fixture-auditor',
      'State Auditor of North Dakota',
      'statewide-executive-other',
      'state:ND',
      'tiger:state:38',
    ),
    office(
      'nd-fixture-treasurer',
      'State Treasurer of North Dakota',
      'state-treasurer',
      'state:ND',
      'tiger:state:38',
    ),
    office(
      'nd-fixture-insurance',
      'Insurance Commissioner of North Dakota',
      'insurance-commissioner',
      'state:ND',
      'tiger:state:38',
    ),
    office(
      'nd-fixture-spi',
      'Superintendent of Public Instruction',
      'state-education-board',
      'state:ND',
      'tiger:state:38',
    ),
    office(
      'nd-fixture-district-judge-ne-1',
      'District Judge, Northeast Judicial District, Judgeship No. 1',
      'trial-judge',
      'state:ND',
      'county_union:ND:judicial-northeast',
    ),
    office(
      'nd-fixture-senate-10',
      'Fixture State Senate District 10',
      'state-senate',
      'state:ND',
      'tiger:sldu:38010',
    ),
    office(
      'nd-fixture-house-9a',
      'Fixture State House Subdistrict 9A',
      'state-house',
      'state:ND',
      'tiger:sldl:3809A',
    ),
    office(
      'nd-fixture-sheriff',
      'Fixture Adams County Sheriff',
      'sheriff',
      FIXTURE_COUNTY,
      'tiger:county:38001',
    ),
    office(
      'nd-fixture-sa',
      "Fixture Adams County State's Attorney",
      'district-attorney',
      FIXTURE_COUNTY,
      'tiger:county:38001',
    ),
    office(
      'nd-fixture-aud-treas',
      'Fixture Adams County Auditor/Treasurer',
      'county-clerk',
      FIXTURE_COUNTY,
      'tiger:county:38001',
    ),
    office(
      'nd-fixture-treas-rec-clerk',
      'Fixture Adams County Treasurer/Recorder/Clerk of District Court',
      'county-row-other',
      FIXTURE_COUNTY,
      'tiger:county:38001',
    ),
    office(
      'nd-fixture-commission-at-large',
      'Fixture Adams County Commission, At Large',
      'county-commission',
      FIXTURE_COUNTY,
      'tiger:county:38001',
    ),
    office(
      'nd-fixture-commission-1',
      'Fixture Adams County Commission, District 1',
      'county-commission',
      FIXTURE_COUNTY,
      `parent_fallback:${FIXTURE_COUNTY}:district-1`,
    ),
    office(
      'nd-fixture-mayor',
      'Gladstone city Mayor',
      'mayor',
      'census:fixture-gladstone',
      'tiger:place:3800000',
    ),
    office(
      'nd-fixture-council',
      'Fixture Gladstone City Council',
      'city-council',
      'census:fixture-gladstone',
      'tiger:place:3800000',
    ),
    office(
      'nd-fixture-twp-sup',
      'Harmony township Board of Supervisors',
      'township-board',
      'census:fixture-harmony',
      'tiger:cousub:3800000000',
    ),
    office(
      'nd-fixture-twp-clerk',
      'Harmony township Clerk',
      'township-officer',
      'census:fixture-harmony',
      'tiger:cousub:3800000000',
    ),
    office(
      'nd-fixture-twp-treas',
      'Harmony township Treasurer',
      'township-officer',
      'census:fixture-harmony',
      'tiger:cousub:3800000000',
    ),
    office(
      'nd-fixture-twp-assessor',
      'Harmony township Assessor',
      'township-officer',
      'census:fixture-harmony',
      'tiger:cousub:3800000000',
    ),
    office(
      'nd-fixture-swcd',
      'Mouse River Soil Conservation District Supervisor',
      'soil-water-conservation-board',
      'census:fixture-mouse-river',
      'census:fixture-mouse-river',
    ),
    office(
      'nd-fixture-park',
      'Bismarck Park District Commissioner',
      'special-district-other',
      'census:fixture-bismarck-park',
      'census:fixture-bismarck-park',
    ),
    office(
      'nd-fixture-school',
      'Fargo Public School District 1 School Board',
      'school-board',
      'census:fixture-fargo-school',
      'census:fixture-fargo-school',
    ),
    office(
      'nd-fixture-swa-adams',
      'Southwest Water Authority Director, Adams County',
      'water-district-board',
      'census:fixture-swa',
      'census:fixture-swa',
    ),
    office(
      'nd-fixture-garrison-adams',
      'Garrison Diversion Conservancy District Director, Adams County',
      'special-district-other',
      'census:fixture-garrison',
      'census:fixture-garrison',
    ),
  ],
  elections: [],
  tracks: [],
  officeholders: [],
};

/**
 * One case per rule: the export's contest name and area and the slug it places. The county rules
 * whose title-only test is a part of a combined office's are checked on a context of their own.
 */
const CASES: readonly { rule: string; name: string; area: string; slug: string }[] = [
  { rule: 'us-senate', name: 'United States Senator', area: '', slug: 'nd-fixture-us-senate' },
  { rule: 'us-house', name: 'Representative in Congress', area: '', slug: 'nd-fixture-us-house' },
  { rule: 'governor', name: 'Governor and Lt. Governor', area: '', slug: 'nd-fixture-governor' },
  {
    rule: 'lieutenant-governor',
    name: 'Lieutenant Governor',
    area: '',
    slug: 'nd-fixture-lt-governor',
  },
  { rule: 'secretary-of-state', name: 'Secretary of State', area: '', slug: 'nd-fixture-sos' },
  { rule: 'attorney-general', name: 'Attorney General', area: '', slug: 'nd-fixture-ag' },
  { rule: 'state-auditor', name: 'State Auditor', area: '', slug: 'nd-fixture-auditor' },
  { rule: 'state-treasurer', name: 'State Treasurer', area: '', slug: 'nd-fixture-treasurer' },
  {
    rule: 'insurance-commissioner',
    name: 'Insurance Commissioner',
    area: '',
    slug: 'nd-fixture-insurance',
  },
  {
    rule: 'superintendent-of-public-instruction',
    name: 'Superintendent of Public Instruction',
    area: '',
    slug: 'nd-fixture-spi',
  },
  {
    rule: 'agriculture-commissioner',
    name: 'Agriculture Commissioner',
    area: '',
    slug: 'nd-fixture-agriculture',
  },
  { rule: 'tax-commissioner', name: 'Tax Commissioner', area: '', slug: 'nd-fixture-tax' },
  {
    rule: 'public-service-commissioner',
    name: 'Public Service Commissioner Unexpired 4-Year Term',
    area: '',
    slug: 'nd-fixture-psc',
  },
  {
    rule: 'supreme-court-justice',
    name: 'Justice of the Supreme Court',
    area: '',
    slug: 'nd-fixture-justice',
  },
  {
    rule: 'district-court-judge',
    name: 'Judge of the District Court No. 1',
    area: 'Northeast',
    slug: 'nd-fixture-district-judge-ne-1',
  },
  {
    rule: 'state-senate',
    name: 'State Senator Unexpired 2-Year Term',
    area: 'District 10',
    slug: 'nd-fixture-senate-10',
  },
  {
    rule: 'state-house',
    name: 'State Representative',
    area: 'District 09a',
    slug: 'nd-fixture-house-9a',
  },
  { rule: 'county-sheriff', name: 'County Sheriff', area: 'Adams', slug: 'nd-fixture-sheriff' },
  {
    rule: 'county-states-attorney',
    name: "County State's Attorney",
    area: 'Adams',
    slug: 'nd-fixture-sa',
  },
  {
    rule: 'county-auditor-treasurer',
    name: 'County Auditor/Treasurer',
    area: 'Adams',
    slug: 'nd-fixture-aud-treas',
  },
  {
    rule: 'county-treasurer-recorder-clerk',
    name: 'County Treasurer/Recorder/Clerk of District Court',
    area: 'Adams',
    slug: 'nd-fixture-treas-rec-clerk',
  },
  {
    rule: 'county-treasurer-recorder',
    name: 'County Treasurer/Recorder',
    area: 'Adams',
    slug: 'nd-fixture-single',
  },
  {
    rule: 'county-recorder-clerk',
    name: 'County Recorder/Clerk of District Court',
    area: 'Adams',
    slug: 'nd-fixture-single',
  },
  { rule: 'county-auditor', name: 'County Auditor', area: 'Adams', slug: 'nd-fixture-single' },
  { rule: 'county-treasurer', name: 'County Treasurer', area: 'Adams', slug: 'nd-fixture-single' },
  { rule: 'county-recorder', name: 'County Recorder', area: 'Adams', slug: 'nd-fixture-single' },
  {
    rule: 'county-clerk-of-district-court',
    name: 'County Clerk of District Court',
    area: 'Adams',
    slug: 'nd-fixture-single',
  },
  {
    rule: 'county-commissioner',
    name: 'County Commissioner',
    area: 'Adams - District 1',
    slug: 'nd-fixture-commission-1',
  },
  {
    rule: 'city-mayor',
    name: 'President of City Commission',
    area: 'Gladstone',
    slug: 'nd-fixture-mayor',
  },
  { rule: 'city-council', name: 'Council Member', area: 'Gladstone', slug: 'nd-fixture-council' },
  {
    rule: 'township-supervisor',
    name: 'Township Supervisor',
    area: 'Harmony',
    slug: 'nd-fixture-twp-sup',
  },
  {
    rule: 'township-clerk',
    name: 'Township Clerk',
    area: 'Harmony Township',
    slug: 'nd-fixture-twp-clerk',
  },
  {
    rule: 'township-treasurer',
    name: 'Township Treasurer',
    area: 'Harmony',
    slug: 'nd-fixture-twp-treas',
  },
  {
    rule: 'township-assessor',
    name: 'Township Assessor',
    area: 'Harmony',
    slug: 'nd-fixture-twp-assessor',
  },
  {
    rule: 'soil-conservation-supervisor',
    name: 'Supervisor, Soil Conservation District',
    area: 'Mouse River District',
    slug: 'nd-fixture-swcd',
  },
  {
    rule: 'park-commissioner',
    name: 'Park Commissioner',
    area: 'Bismarck Park District',
    slug: 'nd-fixture-park',
  },
  {
    rule: 'school-board',
    name: 'School Board Member',
    area: 'Fargo',
    slug: 'nd-fixture-school',
  },
  {
    rule: 'southwest-water-authority',
    name: 'Southwest Water Authority Director',
    area: 'Adams',
    slug: 'nd-fixture-swa-adams',
  },
  {
    rule: 'garrison-diversion-conservancy',
    name: 'Director, Garrison Diversion Conservancy',
    area: 'Adams',
    slug: 'nd-fixture-garrison-adams',
  },
];

/** The fixture context with one office of a single county role, titled as the rule reads it. */
function singleOffice(title: string): ParseContext {
  return {
    ...ndContext,
    offices: [
      office(
        'nd-fixture-single',
        `Fixture Adams County ${title}`,
        'county-row-other',
        FIXTURE_COUNTY,
        'tiger:county:38001',
      ),
    ],
  };
}

const SINGLE_TITLES: Readonly<Record<string, string>> = {
  'county-treasurer-recorder': 'Treasurer/Recorder',
  'county-recorder-clerk': 'Recorder/Clerk of District Court',
  'county-auditor': 'Auditor',
  'county-treasurer': 'Treasurer',
  'county-recorder': 'Recorder',
  'county-clerk-of-district-court': 'Clerk of District Court',
};

function rowOf(name: string, area: string) {
  const tally: ContestTally = {
    contestName: name,
    ...ndArea(area),
    partyText: null,
    electionLabel: 'General',
    magnitude: 1,
    candidates: [{ name: 'Fixture Person', partyText: null, votes: 1, writeIn: false }],
    writeInTotal: 0,
  };
  return contestRow('ND', tally, '2022-11-08', PAGE_URL);
}

describe('nd-results contest map', () => {
  it('contest names map to offices', () => {
    expect(CASES.map((c) => c.rule)).toEqual(ND_RESULTS_RULES.map((rule) => rule.id));
    for (const { rule, name, area, slug } of CASES) {
      const single = SINGLE_TITLES[rule];
      const ctx = single === undefined ? ndContext : singleOffice(single);
      expect({ rule, slug: resolveOffice(rowOf(name, area), ctx) }).toEqual({ rule, slug });
    }
  });

  it('a U.S. Senator contest on a date with no Senate election is the seat of the year’s class', () => {
    const seats: ParseContext = {
      ...ndContext,
      offices: [
        office(
          'nd-fixture-class-1',
          'U.S. Senator, Class 1',
          'us-senate',
          'state:ND',
          'tiger:state:38',
        ),
        office(
          'nd-fixture-class-3',
          'U.S. Senator, Class 3',
          'us-senate',
          'state:ND',
          'tiger:state:38',
        ),
      ],
    };
    const row = (date: string) => ({ ...rowOf('United States Senator', ''), election_date: date });
    expect(resolveOffice(row('2018-11-06'), seats)).toBe('nd-fixture-class-1');
    expect(resolveOffice(row('2022-06-14'), seats)).toBe('nd-fixture-class-3');
    // A year with no Senate class up, or a date with a Senate election the stages list, places none.
    expect(resolveOffice(row('2021-11-02'), seats)).toBeNull();
    const dated: ParseContext = {
      ...seats,
      elections: [
        {
          key: 'fixture-election',
          officeSlug: 'nd-fixture-class-1',
          date: '2018-11-06',
          kind: 'general',
          party: null,
        },
        {
          key: 'fixture-election-3',
          officeSlug: 'nd-fixture-class-3',
          date: '2018-11-06',
          kind: 'general',
          party: null,
        },
      ],
    };
    expect(resolveOffice(row('2018-11-06'), dated)).toBeNull();
  });

  it('a commissioner at large is the county’s seat without a district', () => {
    expect(resolveOffice(rowOf('County Commissioner at Large', 'Adams'), ndContext)).toBe(
      'nd-fixture-commission-at-large',
    );
  });

  it('a contest no rule places gets null', () => {
    expect(ndContestText('State Senator Unexpired 2-Year Term')).toBe('state senator');
    expect(resolveOffice(rowOf('Initiated Statutory Measure No. 2', ''), ndContext)).toBeNull();
    expect(resolveOffice(rowOf('County Sheriff', 'Billings'), ndContext)).toBeNull();
  });

  it('places unexpired district court judgeships and refuses missing areas', () => {
    const extended: ParseContext = {
      ...ndContext,
      offices: [
        ...ndContext.offices,
        office(
          'nd-district-judge-northeast-central-2',
          'District Judge, Northeast Central Judicial District, Judgeship No. 2',
          'trial-judge',
          'state:ND',
          'county_union:ND:judicial-northeast-central',
        ),
      ],
    };
    expect(
      resolveOffice(
        rowOf('Judge of the District Court No. 2 Unexpired 4-Year Term', 'Northeast Central'),
        extended,
      ),
    ).toBe('nd-district-judge-northeast-central-2');
    expect(resolveOffice(rowOf('Judge of the District Court No. 1', ''), extended)).toBeNull();
    expect(
      resolveOffice(rowOf('Judge of the District Court No. 9', 'Northeast'), extended),
    ).toBeNull();
  });

  it('places term-length variants, combined county separators, and local district spellings', () => {
    expect(ndContestText('Council Member 2-Year Term')).toBe('council member');
    expect(ndContestText('County Commissioner (4-Year Term)')).toBe('county commissioner');
    expect(resolveOffice(rowOf('Council Member', 'City of Gladstone'), ndContext)).toBe(
      'nd-fixture-council',
    );
    expect(
      resolveOffice(rowOf('City Council Member Ward 1', 'Gladstone - Ward 1'), ndContext),
    ).toBe('nd-fixture-council');
    expect(resolveOffice(rowOf('County Commissioner District 1', 'Adams'), ndContext)).toBe(
      'nd-fixture-commission-1',
    );
    expect(resolveOffice(rowOf('County Auditor-Treasurer', 'Adams'), ndContext)).toBe(
      'nd-fixture-aud-treas',
    );
    expect(
      resolveOffice(rowOf('District Court Judge No. 1', 'Northeast Judicial District'), ndContext),
    ).toBe('nd-fixture-district-judge-ne-1');
    expect(resolveOffice(rowOf('Park Board Member', 'Bismarck Park'), ndContext)).toBe(
      'nd-fixture-park',
    );
    expect(resolveOffice(rowOf('School Board - Rural', 'Fargo PSD #1'), ndContext)).toBe(
      'nd-fixture-school',
    );
    expect(
      resolveOffice(
        rowOf('Soil & Water Conservation District Supervisor', 'Mouse River SCD'),
        ndContext,
      ),
    ).toBe('nd-fixture-swcd');
    expect(ndContestText('County Commissioner - Nonpartisan - Unexpired 2-Year Term')).toBe(
      'county commissioner',
    );
    expect(
      resolveOffice(
        rowOf('Judge of the District Court - Judgeship #1', 'Northeast Judicial District'),
        ndContext,
      ),
    ).toBe('nd-fixture-district-judge-ne-1');
    expect(resolveOffice(rowOf('County Treasurer/Auditor', 'Adams'), ndContext)).toBe(
      'nd-fixture-aud-treas',
    );
    expect(resolveOffice(rowOf('Board of Park Commissioners', 'Bismarck Park'), ndContext)).toBe(
      'nd-fixture-park',
    );
    expect(resolveOffice(rowOf('Rural School Board Member', 'Fargo PSD #1'), ndContext)).toBe(
      'nd-fixture-school',
    );
  });
});
