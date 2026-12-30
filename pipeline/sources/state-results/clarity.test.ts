import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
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
  clarityCountyFromUrl,
  dedupeClarityCountyChildren,
  fetchParticipatingCountyExports,
  clarityExportState,
  clarityLabelFromFoundOn,
  claritySource,
  currentVersionUrl,
  detailXmlUrl,
  electionSettingsUrl,
  enhancedVotingAnswerSite,
  enhancedVotingScope,
  enhancedVotingSource,
  isClarityHost,
  isClaritySite,
  loadClarityElections,
  parseClarityDetailXml,
  parseClarityDetailXmlElectorate,
  parseClaritySummaryCsvElectorate,
  parseClaritySummaryJson,
  parseClaritySummaryZipElectorate,
  parseParticipatingCounties,
  participatingCountyDetailXmlUrl,
  participatingCountySummaryJsonUrl,
  stripLeadingChoiceParty,
  summaryJsonUrl,
  summaryZipUrl,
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
function zzCountyXml(contests: string, election = '2024 Primary'): Uint8Array {
  return Buffer.from(
    '<?xml version="1.0"?>\r\n<ElectionResult>\r\n<Timestamp>1/1/2024 1:00:00 PM EST</Timestamp>\r\n' +
      `<ElectionName>${election}</ElectionName>\r\n<ElectionDate>4/23/2024</ElectionDate>\r\n` +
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
          '<Choice key="1" text="Alex Fixture" party="DEM" totalVotes="5" /></Contest>\r\n',
      ),
    );
    expect(only?.partyText).toBe('Democratic Party');
    expect(only?.electionLabel).toBe('2024 Primary');

    const variants = parseClarityDetailXml(
      zzCountyXml(
        '<Contest key="1" text="Fixture County Auditor - Republican" voteFor="1" isQuestion="false">' +
          '<Choice key="1" text="Alex Fixture" totalVotes="5" /></Contest>\r\n' +
          '<Contest key="2" text="Fixture State Representative (DEM)" voteFor="1" isQuestion="false">' +
          '<Choice key="2" text="Blair Fixture" totalVotes="7" /></Contest>\r\n' +
          '<Contest key="3" text="DEM Fixture Tax Collector" voteFor="1" isQuestion="false">' +
          '<Choice key="3" text="Casey Fixture" totalVotes="9" /></Contest>\r\n' +
          '<Contest key="4" text="Fixture County Recorder" voteFor="1" isQuestion="false">' +
          '<Choice key="4" text="Dana Fixture" party="Libertarian" totalVotes="3" /></Contest>\r\n',
      ),
    );
    expect(variants.map((t) => [t.contestName, t.partyText])).toEqual([
      ['DEM Fixture Tax Collector', 'DEM'],
      ['Fixture County Auditor - Republican', 'Republican'],
      ['Fixture County Recorder', 'Libertarian'],
      ['Fixture State Representative (DEM)', 'DEM'],
    ]);
  });

  it('a joint primary’s contest naming no party takes the one party its candidates carry', () => {
    const list = parseClarityDetailXml(
      zzCountyXml(
        '<Contest key="1" text="Fixture County Judge" voteFor="1" isQuestion="false">' +
          '<Choice key="1" text="Fixture Candidate A" party="REP" totalVotes="5" />' +
          '<Choice key="2" text="Fixture Candidate B" party="REP" totalVotes="4" />' +
          '<Choice key="3" text="Fixture Candidate C (Write-In)" totalVotes="1" /></Contest>\r\n' +
          '<Contest key="2" text="Fixture County Judge" voteFor="1" isQuestion="false">' +
          '<Choice key="4" text="Fixture Candidate D" party="DEM" totalVotes="6" /></Contest>\r\n' +
          '<Contest key="3" text="Fixture School Director" voteFor="1" isQuestion="false">' +
          '<Choice key="5" text="Fixture Candidate E" party="DEM" totalVotes="3" />' +
          '<Choice key="6" text="Fixture Candidate F" party="REP" totalVotes="2" /></Contest>\r\n' +
          '<Contest key="4" text="Fixture Judge of Election" voteFor="1" isQuestion="false">' +
          '<Choice key="7" text="Fixture Candidate G" party="NON" totalVotes="2" /></Contest>\r\n',
      ),
    );
    expect(list.map((t) => [t.contestName, t.partyText])).toEqual([
      ['Fixture County Judge', 'REP'],
      ['Fixture County Judge', 'DEM'],
      // Cross-filed candidates of two parties, or a code that is no party: not read.
      ['Fixture Judge of Election', null],
      ['Fixture School Director', null],
    ]);
  });

  it('a one-party primary’s contest takes the party the election names, and a general’s none', () => {
    const contest =
      '<Contest key="1" text="Fixture Sheriff" voteFor="1" isQuestion="false">' +
      '<Choice key="1" text="Fixture Candidate A" totalVotes="5" /></Contest>\r\n';
    const [republican] = parseClarityDetailXml(zzCountyXml(contest, '2020 Republican Primary'));
    expect(republican?.partyText).toBe('REP');
    const [democratic] = parseClarityDetailXml(zzCountyXml(contest, '2020 DEM Primary Runoff'));
    expect(democratic?.partyText).toBe('DEM');
    const [joint] = parseClarityDetailXml(zzCountyXml(contest, '2020 Primary'));
    expect(joint?.partyText).toBeNull();
    const [general] = parseClarityDetailXml(
      zzCountyXml(
        '<Contest key="1" text="Fixture Sheriff" voteFor="1" isQuestion="false">' +
          '<Choice key="1" text="Fixture Candidate A" party="REP" totalVotes="5" /></Contest>\r\n',
        '2024 General Election',
      ),
    );
    expect(general?.partyText).toBeNull();
  });

  it('skips empty contest names without failing the file and parses -1 seat counts from contest titles', () => {
    let xmlSkipped = 0;
    const xmlTallies = parseClarityDetailXml(
      zzCountyXml(
        '<Contest key="1" text="   " voteFor="1"><Choice key="1" text="Blank" totalVotes="0" /></Contest>\r\n' +
          '<Contest key="2" text="Village of Hinsdale Trustee (Vote for 3)" voteFor="-1">' +
          '<Choice key="1" text="Alice Trustee" totalVotes="120" /></Contest>\r\n' +
          '<Contest key="3" text="Park District Commissioner - Elect Two" voteFor="-1">' +
          '<Choice key="1" text="Bob Comm" totalVotes="90" /></Contest>\r\n' +
          '<Contest key="4" text="School Board Member (4)" voteFor="-1">' +
          '<Choice key="1" text="Cara Member" totalVotes="75" /></Contest>\r\n',
        '2021 Consolidated Election',
      ),
      'county',
      'clarity',
      {
        onSkippedEmpty(count) {
          xmlSkipped = count;
        },
      },
    );
    expect(xmlSkipped).toBe(1);
    expect(xmlTallies.map((t) => [t.contestName, t.magnitude])).toEqual([
      ['Park District Commissioner - Elect Two', 2],
      ['School Board Member (4)', 4],
      ['Village of Hinsdale Trustee (Vote for 3)', 3],
    ]);

    let jsonSkipped = 0;
    const summaryRaw = Buffer.from(
      JSON.stringify([
        { C: '', VF: -1, CH: ['Empty'], V: [0] },
        { C: '   ', VF: 1, CH: ['Whitespace'], V: [0] },
        {
          C: 'City of Naperville Council Member (Vote for 4)',
          VF: -1,
          CH: ['Dana Council'],
          P: ['NON'],
          V: [250],
        },
        {
          C: 'County Clerk',
          VF: 'Vote for One',
          CH: ['Evan Clerk'],
          P: ['DEM'],
          V: [500],
        },
      ]),
      'utf8',
    );
    const jsonTallies = parseClaritySummaryJson(summaryRaw, 'clarity', null, 'DuPage', {
      onSkippedEmpty(count) {
        jsonSkipped = count;
      },
    });
    expect(jsonSkipped).toBe(2);
    expect(jsonTallies.map((t) => [t.contestName, t.magnitude, t.jurisdictionText])).toEqual([
      ['City of Naperville Council Member (Vote for 4)', 4, 'DuPage'],
      ['County Clerk', 1, 'DuPage'],
    ]);
  });

  it('splits joint Governor / Lieutenant Governor tickets cleanly in detail XML and summary JSON and refuses malformed cells', () => {
    const xml = zzCountyXml(
      [
        '<Contest key="1" text="Governor and Lieutenant Governor" voteFor="1">',
        '  <Choice key="1" text="Jared Polis / Dianne Primavera" party="DEM" totalVotes="1200" />',
        '  <Choice key="2" text="Heidi Ganahl&#10;Danny Moore" party="REP" totalVotes="800" />',
        '</Contest>',
        '<Contest key="2" text="Governor / Lieutenant Governor (Bad)" voteFor="1">',
        '  <Choice key="1" text="Polis / Primavera" party="DEM" totalVotes="1200" />',
        '</Contest>',
      ].join(''),
    );
    const xmlTallies = parseClarityDetailXml(xml, 'county');
    expect(xmlTallies.map((t) => t.contestName)).toEqual([
      'Governor and Lieutenant Governor',
      'Lieutenant Governor',
    ]);
    expect(xmlTallies[0]?.candidates.map((c) => [c.name, c.votes, c.partyText])).toEqual([
      ['Heidi Ganahl', 800, 'REP'],
      ['Jared Polis', 1200, 'DEM'],
    ]);
    expect(xmlTallies[1]?.candidates.map((c) => [c.name, c.votes, c.partyText])).toEqual([
      ['Danny Moore', 800, 'REP'],
      ['Dianne Primavera', 1200, 'DEM'],
    ]);

    const summary = Buffer.from(
      JSON.stringify([
        {
          C: 'Governor / Lt. Governor',
          VF: 1,
          CH: ['Josh Shapiro & Austin Davis', 'Doug Mastriano and Carrie DelRosso'],
          P: ['DEM', 'REP'],
          V: [1500, 1000],
        },
      ]),
      'utf8',
    );
    const jsonTallies = parseClaritySummaryJson(summary, 'clarity', null, 'Allegheny');
    expect(jsonTallies.map((t) => t.contestName)).toEqual([
      'Governor / Lt. Governor',
      'Lieutenant Governor',
    ]);
    expect(jsonTallies[0]?.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Doug Mastriano', 1000],
      ['Josh Shapiro', 1500],
    ]);
    expect(jsonTallies[1]?.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Carrie DelRosso', 1000],
      ['Austin Davis', 1500],
    ]);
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
      objectKey: 'datasets/pa-clarity-enr-20241105/2026-12-06/42003-122424-detailxml.zip',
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
    expect(claritySource('IA', 'statewide', elections).id).toBe('ia-clarity-results');
    expect(claritySource('PA', 'county', elections).id).toBe('clarity-enr');
    expect(() => claritySource('PA', 'statewide', elections)).toThrow();
  });

  it('an export without the certified label gives certified false', async () => {
    // No certified label is recorded for either source, as data/sources.yaml says.
    const sources = await loadSources();
    for (const id of ['co-sos-results', 'ia-clarity-results', 'clarity-enr'] as const) {
      const entry = sources.find((s) => s.id === id);
      expect(entry?.certified_label ?? null).toBe(CLARITY_CERTIFIED_LABELS[id]);
      expect(
        claritySource(
          id === 'ia-clarity-results' ? 'IA' : 'CO',
          id === 'clarity-enr' ? 'county' : 'statewide',
        ).certifiedLabel,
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
    expect(
      list.some(
        (e) =>
          e.state === 'TX' &&
          e.county_fips === '48141' &&
          e.election_date === '2026-12-12' &&
          e.site_url === 'https://results.enr.clarityelections.com/TX/El_Paso/127876/',
      ),
    ).toBe(true);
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
      objectKey:
        'datasets/ca-enhanced-voting-20221108/2026-12-06/06067-sacramento-county-ca-2022-General-data.json',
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

  it('the scope of a stored answer is its client: a state code, a state name, or a county', () => {
    expect(enhancedVotingScope(SACRAMENTO_DATA)).toBe('county');
    expect(
      enhancedVotingScope(
        'https://app.enhancedvoting.com/results/public/api/elections/cuyahoga-county-oh/2024General/data',
      ),
    ).toBe('county');
    expect(
      enhancedVotingScope(
        'https://results.voteidaho.gov/results/public/api/elections/id/nov2026/data',
      ),
    ).toBe('statewide');
    expect(
      enhancedVotingScope(
        'https://app.enhancedvoting.com/results/public/api/elections/Arizona/2024General/data',
      ),
    ).toBe('statewide');
    expect(
      enhancedVotingScope(
        'https://results.arizona.vote/results/public/api/elections/arizona/2024General/data',
      ),
    ).toBe('statewide');
    expect(() =>
      enhancedVotingScope(
        'https://app.enhancedvoting.com/results/public/api/elections/notastate/x/data',
      ),
    ).toThrow(ResultsFormatError);
    expect(() => enhancedVotingScope('https://example.test/other')).toThrow(ResultsFormatError);
  });

  it('validates statewide state-name and county Enhanced Voting entries in ClarityElectionsSchema', () => {
    const azStatewide: ClarityElection = {
      state: 'AZ',
      county_fips: null,
      election_date: '2024-11-05',
      kind: 'General Election',
      site_url: 'https://app.enhancedvoting.com/results/public/Arizona/elections/2024General',
      found_on: 'https://example.test/az-results',
      found_on_read: '2026-12-21',
    };
    const azLowerOnAgency: ClarityElection = {
      ...azStatewide,
      site_url: 'https://results.arizona.vote/results/public/arizona/elections/2024General',
    };
    const cuyahoga: ClarityElection = {
      state: 'OH',
      county_fips: '39035',
      election_date: '2024-11-05',
      kind: 'General Election',
      site_url:
        'https://app.enhancedvoting.com/results/public/cuyahoga-county-oh/elections/2024General',
      found_on: 'https://boe.cuyahogacounty.gov/',
      found_on_read: '2026-12-21',
    };
    expect(ClarityElectionsSchema.safeParse([azStatewide, cuyahoga]).success).toBe(true);
    expect(ClarityElectionsSchema.safeParse([azLowerOnAgency]).success).toBe(true);
    // Same election with different client casing or host is rejected as listed twice.
    expect(ClarityElectionsSchema.safeParse([azStatewide, azLowerOnAgency]).success).toBe(false);
    // Statewide client with a county code is refused.
    expect(
      ClarityElectionsSchema.safeParse([{ ...azStatewide, county_fips: '04013' }]).success,
    ).toBe(false);
  });
});

// --- sources that serve several states ------------------------------------------------------------
// Made-up sites and answers: Franklin County is a county of Washington and of Idaho, Washington
// County one of Pennsylvania and of Texas, and every site below holds the election id `nov2024`.

const NOV_2024 = '2024-11-05';

function evEntry(
  state: ClarityElection['state'],
  countyFips: string | null,
  siteUrl: string,
): ClarityElection {
  return {
    state,
    county_fips: countyFips,
    election_date: NOV_2024,
    kind: 'General Election',
    site_url: siteUrl,
    found_on: 'https://example.test/past-elections',
    found_on_read: '2026-12-14',
  };
}

const WA_STATE = evEntry(
  'WA',
  null,
  'https://results.votewa.gov/results/public/wa/elections/nov2024',
);
const ID_STATE = evEntry(
  'ID',
  null,
  'https://results.voteidaho.gov/results/public/id/elections/nov2024',
);
const WA_FRANKLIN = evEntry(
  'WA',
  '53021',
  'https://app.enhancedvoting.com/results/public/franklin-county-wa/elections/nov2024',
);
const ID_FRANKLIN = evEntry(
  'ID',
  '16041',
  'https://results.voteidaho.gov/results/public/franklin-county-id/elections/nov2024',
);
// A city's site in Franklin County, Washington: the same county code and election id as the county's.
const WA_PASCO = evEntry(
  'WA',
  '53021',
  'https://app.enhancedvoting.com/results/public/city-of-pasco-wa/elections/nov2024',
);
const SHARED_SITES = [WA_STATE, ID_STATE, WA_FRANKLIN, ID_FRANKLIN, WA_PASCO];

/** A made-up `/data` answer: one contest in `place` with one candidate. */
function madeUpAnswer(place: string, contest: string, candidate: string): Uint8Array {
  const text = (value: string) => [{ languageId: 'en', text: value }];
  return Buffer.from(
    JSON.stringify({
      jurisdiction: { name: text(place) },
      election: {
        name: text('General Election'),
        electionDate: '2024-11-05T00:00:00',
        isOfficialResults: true,
      },
      ballotItems: [
        {
          name: text(contest),
          voteFor: text('Vote for 1'),
          contestType: null,
          partyName: null,
          summaryResults: {
            ballotOptions: [
              {
                name: text(candidate),
                voteCount: 12,
                party: null,
                isWriteIn: false,
                isQualifiedWriteIn: false,
              },
            ],
          },
        },
      ],
    }),
    'utf8',
  );
}

/** The answer of each made-up site, by its `/data` URL. */
const ANSWERS: ReadonlyMap<string, Uint8Array> = new Map([
  [
    'https://results.votewa.gov/results/public/api/elections/wa/nov2024/data',
    madeUpAnswer('Washington', 'Fixture Statewide Measure', 'Yes'),
  ],
  [
    'https://results.voteidaho.gov/results/public/api/elections/id/nov2024/data',
    madeUpAnswer('Idaho', 'Fixture Statewide Measure', 'No'),
  ],
  [
    'https://app.enhancedvoting.com/results/public/api/elections/franklin-county-wa/nov2024/data',
    madeUpAnswer('Franklin County', 'County Commissioner District 1', 'Ada Washingfixture'),
  ],
  [
    'https://results.voteidaho.gov/results/public/api/elections/franklin-county-id/nov2024/data',
    madeUpAnswer('Franklin County', 'County Commissioner District 1', 'Bo Idafixture'),
  ],
  [
    'https://app.enhancedvoting.com/results/public/api/elections/city-of-pasco-wa/nov2024/data',
    madeUpAnswer('City of Pasco', 'City Council Position 1', 'Cy Pascofixture'),
  ],
]);

/** Answers each download with the made-up answer or archive of its URL; a page with `version`. */
function byUrlFetcher(
  bucket: DataBucket,
  bodies: ReadonlyMap<string, Uint8Array>,
  version = '1',
): Fetcher & { requests: FetchRequest[] } {
  const requests: FetchRequest[] = [];
  return {
    requests,
    async fetch(req) {
      requests.push(req);
      const key = `cache/raw/${String(requests.length)}-current-ver.txt`;
      const written = await bucket.putBytes(key, Buffer.from(version), 'text/plain');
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
      const body = bodies.get(req.url);
      if (body === undefined) return { kind: 'error', status: 404, reason: 'http_status' };
      const written = await bucket.putBytes(key, body, 'application/octet-stream');
      return {
        kind: 'ok',
        finalUrl: req.url,
        status: 200,
        contentType: 'application/octet-stream',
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

/** Every candidate name of a state's tallies of the date, sorted. */
async function candidatesRead(
  ctx: ReturnType<typeof runOf>,
  source: ReturnType<typeof enhancedVotingSource>,
  date: string,
): Promise<string[]> {
  const { read, failed } = await readDateTallies(
    ctx,
    source,
    date,
    await listStoredExports(ctx, source),
  );
  expect(failed).toEqual([]);
  return read.flatMap((r) => r.tallies.flatMap((t) => t.candidates.map((c) => c.name))).sort();
}

describe('a results source that serves several states', () => {
  it("two states with a county of one name never see each other's contests", async () => {
    const bucket = createMemoryBucket();
    const ctx = runOf(bucket, byUrlFetcher(bucket, ANSWERS));
    const elections = () => Promise.resolve([WA_FRANKLIN, ID_FRANKLIN]);
    const wa = enhancedVotingSource('WA', elections);
    const id = enhancedVotingSource('ID', elections);
    await wa.fetchDate(ctx, NOV_2024, null);
    await id.fetchDate(ctx, NOV_2024, null);

    // Each state lists its own county's export alone, under its own key.
    expect((await listStoredExports(ctx, wa)).map((s) => s.objectKey)).toEqual([
      'datasets/wa-enhanced-voting-20241105/2026-12-06/53021-franklin-county-wa-nov2024-data.json',
    ]);
    expect((await listStoredExports(ctx, id)).map((s) => s.objectKey)).toEqual([
      'datasets/id-enhanced-voting-20241105/2026-12-06/16041-franklin-county-id-nov2024-data.json',
    ]);
    // Both contests are in "Franklin County"; each state reads its own candidate only.
    for (const [source, own] of [
      [wa, 'Ada Washingfixture'],
      [id, 'Bo Idafixture'],
    ] as const) {
      const { read } = await readDateTallies(
        ctx,
        source,
        NOV_2024,
        await listStoredExports(ctx, source),
      );
      expect(read.flatMap((r) => r.tallies.map((t) => t.jurisdictionText))).toEqual([
        'Franklin County',
      ]);
      expect(await candidatesRead(ctx, source, NOV_2024)).toEqual([own]);
    }
    // Each state's cache holds its own export alone.
    for (const state of ['WA', 'ID'] as const) {
      const cached = await bucket.getBytes(`pipeline-state/results/${state}/${NOV_2024}.json.gz`);
      expect(cached).not.toBeNull();
      const text = gunzipSync(cached ?? new Uint8Array()).toString('utf8');
      expect(text).toContain(`${state.toLowerCase()}-enhanced-voting-20241105`);
      expect(text).not.toContain(`${(state === 'WA' ? 'ID' : 'WA').toLowerCase()}-enhanced-voting`);
    }
  });

  it('two sites with one election id on one date are two stored files', async () => {
    const bucket = createMemoryBucket();
    const ctx = runOf(bucket, byUrlFetcher(bucket, ANSWERS));
    const elections = () => Promise.resolve(SHARED_SITES);
    const wa = enhancedVotingSource('WA', elections);
    const id = enhancedVotingSource('ID', elections);
    await wa.fetchDate(ctx, NOV_2024, null);
    await id.fetchDate(ctx, NOV_2024, null);

    const waStored = await listStoredExports(ctx, wa);
    const idStored = await listStoredExports(ctx, id);
    // Two statewide sites of two states, and a county's and a city's site of one county.
    expect(waStored.map((s) => s.objectKey.split('/').at(-1))).toEqual([
      '53021-city-of-pasco-wa-nov2024-data.json',
      '53021-franklin-county-wa-nov2024-data.json',
      'state-wa-nov2024-data.json',
    ]);
    expect(idStored.map((s) => s.objectKey.split('/').at(-1))).toEqual([
      '16041-franklin-county-id-nov2024-data.json',
      'state-id-nov2024-data.json',
    ]);
    // No file overwrote another: each holds the answer of its own URL.
    for (const stored of [...waStored, ...idStored]) {
      expect(Buffer.from((await bucket.getBytes(stored.objectKey)) ?? [])).toEqual(
        Buffer.from(ANSWERS.get(stored.url) ?? []),
      );
    }
    expect(await candidatesRead(ctx, wa, NOV_2024)).toEqual([
      'Ada Washingfixture',
      'Cy Pascofixture',
      'Yes',
    ]);
    expect(await candidatesRead(ctx, id, NOV_2024)).toEqual(['Bo Idafixture', 'No']);
  });

  it("a county Clarity site of one name in two states: each state reads its own county's contests", async () => {
    const site = (state: string, id: string) =>
      `https://results.enr.clarityelections.com/${state}/Washington/${id}/`;
    const entry = (state: 'PA' | 'TX', fips: string, id: string): ClarityElection => ({
      state,
      county_fips: fips,
      election_date: NOV_2024,
      site_url: site(state, id),
      found_on: 'https://example.test/past-elections',
      found_on_read: '2026-12-14',
    });
    const zipOf = (candidate: string) =>
      new Uint8Array(
        storedZip([
          {
            name: 'detail.xml',
            data: zzCountyXml(
              '<Contest key="1" text="County Commissioner" voteFor="1" isQuestion="false">' +
                `<Choice key="1" text="${candidate}" party="NON" totalVotes="7" /></Contest>\r\n`,
            ),
          },
        ]),
      );
    const bucket = createMemoryBucket();
    // One election id in both states' sites, as two counties' sites may hold.
    const fetcher = byUrlFetcher(
      bucket,
      new Map([
        [detailXmlUrl(site('PA', '120000'), '1'), zipOf('Dee Pennfixture')],
        [detailXmlUrl(site('TX', '120000'), '1'), zipOf('Eli Texfixture')],
      ]),
    );
    const ctx = runOf(bucket, fetcher);
    const elections = () =>
      Promise.resolve([entry('PA', '42125', '120000'), entry('TX', '48477', '120000')]);
    const pa = claritySource('PA', 'county', elections);
    const tx = claritySource('TX', 'county', elections);
    await pa.fetchDate(ctx, NOV_2024, null);
    await tx.fetchDate(ctx, NOV_2024, null);
    for (const [source, key, own] of [
      [
        pa,
        'datasets/pa-clarity-enr-20241105/2026-12-06/42125-120000-detailxml.zip',
        'Dee Pennfixture',
      ],
      [
        tx,
        'datasets/tx-clarity-enr-20241105/2026-12-06/48477-120000-detailxml.zip',
        'Eli Texfixture',
      ],
    ] as const) {
      const stored = await listStoredExports(ctx, source);
      expect(stored.map((s) => s.objectKey)).toEqual([key]);
      const { read } = await readDateTallies(ctx, source, NOV_2024, stored);
      expect(read.flatMap((r) => r.tallies.map((t) => t.jurisdictionText))).toEqual(['Fixture']);
      expect(
        read.flatMap((r) => r.tallies.flatMap((t) => t.candidates.map((c) => c.name))),
      ).toEqual([own]);
    }
  });

  it('accepts official county/state custom Clarity hosts and preserves county on summary JSON files', async () => {
    const dupage: ClarityElection = {
      state: 'IL',
      county_fips: '17043',
      election_date: '2025-04-01',
      kind: 'Consolidated Election',
      site_url: 'https://www.dupageresults.gov/IL/DuPage/123485/',
      found_on: 'https://www.dupagecounty.gov/elected_officials/election_and_voter_information/',
      found_on_read: '2026-12-23',
    };
    const sc: ClarityElection = {
      state: 'SC',
      county_fips: null,
      election_date: '2024-11-05',
      kind: 'General Election',
      site_url: 'https://www.enr-scvotes.org/SC/122436/',
      found_on: 'https://scvotes.gov/elections-statistics/election-results/',
      found_on_read: '2026-12-23',
    };
    const ia: ClarityElection = {
      state: 'IA',
      county_fips: null,
      election_date: '2025-11-04',
      kind: 'City/School Election',
      site_url: 'https://electionresults.iowa.gov/IA/124196/',
      found_on: 'https://sos.iowa.gov/',
      found_on_read: '2026-12-23',
    };
    expect(isClarityHost('www.dupageresults.gov')).toBe(true);
    expect(isClarityHost('www.enr-scvotes.org')).toBe(true);
    expect(isClarityHost('electionresults.iowa.gov')).toBe(true);
    expect(isClarityHost('example.org')).toBe(false);
    expect(isClaritySite(dupage.site_url)).toBe(true);
    expect(isClaritySite(sc.site_url)).toBe(true);
    expect(isClaritySite(ia.site_url)).toBe(true);
    // Enhanced Voting on a .gov host is NOT misclassified as Clarity.
    expect(isClaritySite(SACRAMENTO_SITE)).toBe(false);
    expect(ClarityElectionsSchema.safeParse([dupage, sc, ia]).success).toBe(true);
    expect(
      clarityExportState(
        'https://www.dupageresults.gov/IL/DuPage/123485/355869/json/en/summary.json',
      ),
    ).toBe('IL');
    expect(
      clarityCountyFromUrl(
        'https://results.enr.clarityelections.com/CO/Arapahoe/122424/355869/json/en/summary.json',
      ),
    ).toBe('Arapahoe');
    expect(
      clarityCountyFromUrl(
        'https://results.enr.clarityelections.com/NJ/Monmouth/122424/355869/json/en/summary.json',
      ),
    ).toBe('Monmouth');
    expect(
      clarityCountyFromUrl(
        'https://results.enr.clarityelections.com/CO/El_Paso/122424/355869/json/en/summary.json',
      ),
    ).toBe('El Paso');
    expect(
      clarityCountyFromUrl(
        'https://electionresults.iowa.gov/IA/124196/366738/json/en/summary.json',
      ),
    ).toBeNull();
    expect(
      clarityCountyFromUrl(
        "https://electionresults.iowa.gov/IA/O'Brien/127148/386554/json/en/summary.json",
      ),
    ).toBe("O'Brien");
    expect(
      clarityCountyFromUrl(
        'https://electionresults.iowa.gov/IA/O%27Brien/127148/386554/json/en/summary.json',
      ),
    ).toBe("O'Brien");
    expect(isClaritySite("https://electionresults.iowa.gov/IA/O'Brien/127148/")).toBe(true);
    expect(
      clarityExportState(
        "https://electionresults.iowa.gov/IA/O'Brien/127148/386554/json/en/summary.json",
      ),
    ).toBe('IA');
    expect(
      ClarityElectionsSchema.safeParse([
        {
          state: 'IA',
          county_fips: '19141',
          election_date: '2026-11-03',
          kind: '2026 General Election',
          site_url: "https://electionresults.iowa.gov/IA/O'Brien/127148/",
          found_on:
            'https://electionresults.iowa.gov/IA/127077/387428/json/en/electionsettings.json',
          found_on_read: '2026-12-26',
        },
      ]).success,
    ).toBe(true);

    // End-to-end summary.json fallback for county sites preserves county jurisdiction (Arapahoe CO, Monmouth NJ).
    const arapahoeSite = 'https://results.enr.clarityelections.com/CO/Arapahoe/122424/';
    const monmouthSite = 'https://results.enr.clarityelections.com/NJ/Monmouth/122425/';
    const arapahoeEntry: ClarityElection = {
      state: 'CO',
      county_fips: '08005',
      election_date: NOV_2024,
      site_url: arapahoeSite,
      found_on: 'https://www.arapahoeco.gov/',
      found_on_read: '2026-12-23',
    };
    const monmouthEntry: ClarityElection = {
      state: 'NJ',
      county_fips: '34025',
      election_date: NOV_2024,
      site_url: monmouthSite,
      found_on: 'https://www.monmouthcountyvotes.com/',
      found_on_read: '2026-12-23',
    };
    const summaryPayload = Buffer.from(
      JSON.stringify([{ C: 'County Clerk', VF: 1, CH: ['Ada County'], P: ['DEM'], V: [1200] }]),
      'utf8',
    );
    const bucket = createMemoryBucket();
    const fetcher = byUrlFetcher(
      bucket,
      new Map([
        [summaryJsonUrl(arapahoeSite, '1'), summaryPayload],
        [summaryJsonUrl(monmouthSite, '1'), summaryPayload],
      ]),
    );
    const ctx = runOf(bucket, fetcher);
    const coCounty = claritySource('CO', 'county', () => Promise.resolve([arapahoeEntry]));
    const njCounty = claritySource('NJ', 'county', () => Promise.resolve([monmouthEntry]));
    await coCounty.fetchDate(ctx, NOV_2024, null);
    await njCounty.fetchDate(ctx, NOV_2024, null);
    const coRead = await readDateTallies(
      ctx,
      coCounty,
      NOV_2024,
      await listStoredExports(ctx, coCounty),
    );
    const njRead = await readDateTallies(
      ctx,
      njCounty,
      NOV_2024,
      await listStoredExports(ctx, njCounty),
    );
    expect(coRead.read[0]?.tallies[0]?.jurisdictionText).toBe('Arapahoe');
    expect(njRead.read[0]?.tallies[0]?.jurisdictionText).toBe('Monmouth');
  });

  it('passes YAML kind and found_on election slug into summary.json tallies', async () => {
    expect(
      clarityLabelFromFoundOn(
        'https://www.tarrantcountytx.gov/en/elections/june-13--2026--joint-run-off-election-results.html',
      ),
    ).toBe('june 13 2026 joint run off election results');
    expect(
      clarityLabelFromFoundOn(
        'https://www.alleghenycounty.us/Government/Elections/Election-Results',
      ),
    ).toBeNull();

    const tarrantSite = 'https://results.enr.clarityelections.com/TX/Tarrant/127500/';
    const tarrantEntry: ClarityElection = {
      state: 'TX',
      county_fips: '48439',
      election_date: '2026-06-13',
      kind: null,
      site_url: tarrantSite,
      found_on:
        'https://www.tarrantcountytx.gov/en/elections/june-13--2026--joint-run-off-election-results.html',
      found_on_read: '2026-12-24',
    };
    const payload = Buffer.from(
      JSON.stringify([{ C: 'Mayor', VF: '1', CH: ['Jane Candidate'], V: [100] }]),
    );
    const source = claritySource('TX', 'county', () => Promise.resolve([tarrantEntry]));
    if (!source.parseStored) throw new Error('claritySource must expose parseStored');
    const tallies = await source.parseStored(
      {
        date: '2026-06-13',
        objectKey: 'cache/raw/48439-127500-summary.json',
        url: summaryJsonUrl(tarrantSite, '1'),
        sha256: '0'.repeat(64),
        fetchedAt: '2026-12-24T00:00:00.000Z',
        etag: null,
        lastModified: null,
      },
      new Uint8Array(payload),
    );
    expect(tallies[0]?.electionLabel).toBe('june 13 2026 joint run off election results');
    expect(tallies[0]?.jurisdictionText).toBe('Tarrant');
  });

  it("a stored export's URL names its state", () => {
    expect(
      clarityExportState(
        'https://results.enr.clarityelections.com/PA/Allegheny/122424/355869/reports/detailxml.zip',
      ),
    ).toBe('PA');
    expect(
      clarityExportState('https://results.enr.clarityelections.com/PA/Allegheny/122424/'),
    ).toBe(null);
    expect(clarityExportState('https://example.test/PA/Allegheny/1/2/reports/detailxml.zip')).toBe(
      null,
    );
    expect(enhancedVotingAnswerSite(SACRAMENTO_DATA)).toEqual({
      client: 'sacramento-county-ca',
      election: '2022-General',
      state: 'CA',
    });
    expect(
      enhancedVotingAnswerSite(
        'https://results.voteidaho.gov/results/public/api/elections/id/nov2026/data',
      ),
    ).toEqual({ client: 'id', election: 'nov2026', state: 'ID' });
    expect(
      enhancedVotingAnswerSite(
        'https://app.enhancedvoting.com/results/public/api/elections/Arizona/2024General/data',
      ),
    ).toEqual({ client: 'Arizona', election: '2024General', state: 'AZ' });
    expect(
      enhancedVotingAnswerSite(
        'https://app.enhancedvoting.com/results/public/api/elections/cuyahoga-county-oh/2024General/data',
      ),
    ).toEqual({ client: 'cuyahoga-county-oh', election: '2024General', state: 'OH' });
    expect(
      enhancedVotingAnswerSite(
        'https://app.enhancedvoting.com/results/public/api/elections/somewhere-zz/x/data',
      ),
    ).toBeNull();
    expect(enhancedVotingAnswerSite('https://example.test/other')).toBeNull();
  });

  it('extracts leading/trailing primary party prefixes and parenthesized party markers without mistagging generals', () => {
    const primaryXml = zzCountyXml(
      '<Contest text="DEM - Mayor Fixture" voteFor="1"><Choice text="Alex Fixture" party="" totalVotes="10" /></Contest>' +
        '<Contest text="Republican - Supervisor Fixture" voteFor="1"><Choice text="Blair Fixture" party="" totalVotes="12" /></Contest>' +
        '<Contest text="(D) Auditor Fixture" voteFor="1"><Choice text="Casey Fixture" party="" totalVotes="8" /></Contest>' +
        '<Contest text="Sheriff (R)" voteFor="1"><Choice text="Drew Fixture" party="" totalVotes="15" /></Contest>' +
        '<Contest text="Commissioner \u2013 Democratic" voteFor="1"><Choice text="Erin Fixture" party="" totalVotes="9" /></Contest>' +
        '<Contest text="Nonpartisan School Director" voteFor="1"><Choice text="Fran Fixture" party="" totalVotes="7" /></Contest>',
      '2025 Municipal Primary',
    );
    const primaryTallies = parseClarityDetailXml(primaryXml, 'county');
    expect(contest(primaryTallies, 'DEM - Mayor Fixture').partyText).toBe('DEM');
    expect(contest(primaryTallies, 'Republican - Supervisor Fixture').partyText).toBe('Republican');
    expect(contest(primaryTallies, '(D) Auditor Fixture').partyText).toBe('D');
    expect(contest(primaryTallies, 'Sheriff (R)').partyText).toBe('R');
    expect(contest(primaryTallies, 'Commissioner \u2013 Democratic').partyText).toBe('Democratic');
    expect(contest(primaryTallies, 'Nonpartisan School Director').partyText).toBeNull();

    // A general election does not treat a leading party word as a primary ballot party.
    const generalXml = zzCountyXml(
      '<Contest text="Democratic Committee Member" voteFor="1"><Choice text="Pat Fixture" party="" totalVotes="10" /></Contest>',
      '2024 General Election',
    );
    const generalTallies = parseClarityDetailXml(generalXml, 'county');
    expect(contest(generalTallies, 'Democratic Committee Member').partyText).toBeNull();
  });

  it('lists the verified NY Enhanced Voting counties (including the 2023-2026 backfill) and enables backfillListedDates', async () => {
    const nySource = enhancedVotingSource('NY');
    expect(nySource.backfillListedDates).toBe(true);
    const clarityIa = claritySource('IA', 'county');
    expect(clarityIa.backfillListedDates).toBe(true);
    expect(clarityIa.backfillLimit).toBe(1);
    const list = await loadClarityElections();
    const ny2026 = new Set(
      list
        .filter((entry) => entry.state === 'NY' && entry.election_date === '2026-11-03')
        .map((entry) => entry.county_fips),
    );
    for (const fips of [
      '36007',
      '36009',
      '36015',
      '36019',
      '36021',
      '36045',
      '36051',
      '36053',
      '36055',
      '36071',
      '36079',
      '36083',
      '36103',
      '36105',
      '36117',
    ]) {
      expect(ny2026.has(fips), fips).toBe(true);
    }
    // Verified official 2023 Enhanced Voting counties (including Broome and Chemung).
    const ny2023 = new Set(
      list
        .filter((entry) => entry.state === 'NY' && entry.election_date === '2023-11-07')
        .map((entry) => entry.county_fips),
    );
    for (const fips of ['36007', '36015', '36019', '36045', '36053', '36065', '36069', '36087']) {
      expect(ny2023.has(fips), fips).toBe(true);
    }
    const nyUrls = new Set(list.filter((e) => e.state === 'NY').map((e) => e.site_url));
    for (const expectedUrl of [
      'https://app.enhancedvoting.com/results/public/broome-county-ny/elections/GE23',
      'https://app.enhancedvoting.com/results/public/broome-county-ny/elections/GE25',
      'https://app.enhancedvoting.com/results/public/broome-county-ny/elections/GE2026_20261028105146',
      'https://app.enhancedvoting.com/results/public/chemung-county-ny/elections/2023GeneralElection',
      'https://app.enhancedvoting.com/results/public/chemung-county-ny/elections/GE25',
      'https://app.enhancedvoting.com/results/public/monroe-county-ny/elections/GE25',
      'https://app.enhancedvoting.com/results/public/monroe-county-ny/elections/GE2026',
      'https://app.enhancedvoting.com/results/public/rensselaer-county-ny/elections/GE25',
      'https://app.enhancedvoting.com/results/public/suffolk-county-ny/elections/GE25',
      'https://app.enhancedvoting.com/results/public/suffolk-county-ny/elections/GE2026_20261028145605',
      'https://app.enhancedvoting.com/results/public/wayne-county-ny/elections/GE2026',
    ]) {
      expect(nyUrls.has(expectedUrl), expectedUrl).toBe(true);
    }
    // Orange County 2023 and 2025 stay excluded until official status is confirmed.
    expect(
      list.some(
        (entry) =>
          entry.state === 'NY' &&
          entry.county_fips === '36071' &&
          (entry.election_date === '2023-11-07' || entry.election_date === '2025-11-04'),
      ),
    ).toBe(false);
    // Dutchess is unofficial on Enhanced Voting and must not be registered.
    expect(list.some((entry) => entry.state === 'NY' && entry.county_fips === '36027')).toBe(false);
  });

  it('registers verified MI Enhanced Voting elections including St. Joseph County while keeping unofficial flags non-certified', async () => {
    const list = await loadClarityElections();
    const mi = list.filter((entry) => entry.state === 'MI');
    expect(
      mi.some(
        (entry) =>
          entry.county_fips === '26149' &&
          entry.site_url ===
            'https://app.enhancedvoting.com/results/public/st.-joseph-county-mi/elections/11052024',
      ),
    ).toBe(true);
    // Registered 2024/2026 Michigan Enhanced Voting elections are tracked in clarity-elections.yaml
    // while `certifiedStored` keeps any payload with `isOfficialResults === false` non-certified.
    const registeredUrls = [
      'https://app.enhancedvoting.com/results/public/berrien-county-mi/elections/November_3_2026_General_Election',
      'https://app.enhancedvoting.com/results/public/berrien-county-mi/elections/NovemberGeneral11052024',
      'https://app.enhancedvoting.com/results/public/branch-county-mi/elections/2024generalelection',
      'https://app.enhancedvoting.com/results/public/clare-county-mi/elections/2026_General_ClareCounty_Results',
      'https://app.enhancedvoting.com/results/public/ingham-county-mi/elections/NovemberElection11032026',
      'https://app.enhancedvoting.com/results/public/ingham-county-mi/elections/general11052024',
      'https://app.enhancedvoting.com/results/public/leelanau-county-mi/elections/November2024General',
    ];
    for (const url of registeredUrls) {
      expect(
        mi.some((entry) => entry.site_url === url),
        url,
      ).toBe(true);
    }
    const miSource = enhancedVotingSource('MI');
    const unofficialPayload = Buffer.from(
      JSON.stringify({
        jurisdiction: { name: [{ languageId: 'en', text: 'Branch County' }] },
        election: {
          name: [{ languageId: 'en', text: '2024 November General Election' }],
          electionDate: '2024-11-05',
          isOfficialResults: false,
        },
        ballotItems: [],
      }),
      'utf8',
    );
    expect(
      await miSource.certifiedStored?.(
        {
          date: '2024-11-05',
          url: 'https://app.enhancedvoting.com/results/public/api/elections/branch-county-mi/2024generalelection/data',
          objectKey:
            'datasets/enhanced-voting-20241105/2026-12-27/26023-branch-county-mi-2024generalelection-data.json',
          fetchedAt: '2026-12-27T12:00:00.000Z',
          sha256: '0'.repeat(64),
          etag: null,
          lastModified: null,
        },
        unofficialPayload,
      ),
    ).toBe(false);
  });

  it('parses statewide electionsettings.json participatingcounties and builds county summary/detail URLs', () => {
    const siteUrl = 'https://electionresults.iowa.gov/IA/127077/';
    expect(electionSettingsUrl(siteUrl, '387428')).toBe(
      'https://electionresults.iowa.gov/IA/127077/387428/json/en/electionsettings.json',
    );
    const payload = Buffer.from(
      JSON.stringify({
        settings: {
          electiondetails: {
            participatingcounties: [
              "O'Brien|127148|386554|11/10/2026 09:00:00 AM|Final",
              'Black_Hawk|127084|386389|11/10/2026 09:15:00 AM|Final',
              'Black_Hawk|127084|386389|11/10/2026 09:15:00 AM|Final',
              'BadLineWithoutVersion|127000|',
            ],
          },
        },
      }),
      'utf8',
    );
    const counties = parseParticipatingCounties(new Uint8Array(payload));
    expect(counties).toEqual([
      {
        county: 'Black Hawk',
        rawCounty: 'Black_Hawk',
        electionId: '127084',
        version: '386389',
        updatedAt: '11/10/2026 09:15:00 AM',
      },
      {
        county: "O'Brien",
        rawCounty: "O'Brien",
        electionId: '127148',
        version: '386554',
        updatedAt: '11/10/2026 09:00:00 AM',
      },
    ]);
    const obrien = counties[1];
    expect(obrien).toBeDefined();
    if (obrien !== undefined) {
      expect(participatingCountySummaryJsonUrl(siteUrl, obrien)).toBe(
        'https://electionresults.iowa.gov/IA/O%27Brien/127148/386554/json/en/summary.json',
      );
      expect(participatingCountyDetailXmlUrl(siteUrl, obrien)).toBe(
        'https://electionresults.iowa.gov/IA/O%27Brien/127148/386554/reports/detailxml.zip',
      );
    }
    expect(() => parseParticipatingCounties(new Uint8Array(Buffer.from('not-json')))).toThrow(
      ResultsFormatError,
    );
  });

  it('strips leading uppercase NON or matching choice party prefix without altering real names', () => {
    expect(stripLeadingChoiceParty('NON Jordan Sample', null)).toBe('Jordan Sample');
    expect(stripLeadingChoiceParty('NON Morgan Sample', 'NON')).toBe('Morgan Sample');
    expect(stripLeadingChoiceParty('DEM Alex Sample', 'DEM')).toBe('Alex Sample');
    expect(stripLeadingChoiceParty('Non Sample', null)).toBe('Non Sample');
    expect(stripLeadingChoiceParty('DEM Alex Sample', 'REP')).toBe('DEM Alex Sample');
    expect(stripLeadingChoiceParty('DEM Alex Sample', null)).toBe('DEM Alex Sample');

    const xml = Buffer.from(
      `<?xml version="1.0" encoding="utf-8"?>
      <ElectionResult>
        <Region>Sample County</Region>
        <ElectionName>General Election</ElectionName>
        <Contest text="Board of Education" voteFor="2">
          <Choice text="NON Jordan Sample" party="NON" totalVotes="512" />
          <Choice text="NON Avery Sample" party="" totalVotes="488" />
          <Choice text="DEM Casey Sample" party="DEM" totalVotes="310" />
          <Choice text="Non Example" party="" totalVotes="120" />
        </Contest>
      </ElectionResult>`,
      'utf8',
    );
    const tallies = parseClarityDetailXml(xml, 'county');
    expect(tallies).toHaveLength(1);
    expect(tallies[0]?.candidates.map((c) => c.name)).toEqual([
      'Avery Sample',
      'Casey Sample',
      'Jordan Sample',
      'Non Example',
    ]);
  });

  it('supports Illinois WRC/Winnebago Clarity paths, prefer_summary, backfillListedDates, empty-version skipping, and live IL fixtures', async () => {
    const winnebagoSite = 'https://results.enr.clarityelections.com/WRC/Winnebago/123547/';
    const dupage2023Site = 'https://www.dupageresults.gov/IL/DuPage/117398/';
    const dupage2025Site = 'https://www.dupageresults.gov/IL/DuPage/123485/';
    expect(isClaritySite(winnebagoSite)).toBe(true);
    expect(isClaritySite('https://results.enr.clarityelections.com/WRC/Other/123547/')).toBe(false);
    expect(
      clarityCountyFromUrl(
        'https://results.enr.clarityelections.com/WRC/Winnebago/123547/357594/reports/detailxml.zip',
      ),
    ).toBe('Winnebago');
    expect(
      clarityExportState(
        'https://results.enr.clarityelections.com/WRC/Winnebago/123547/357594/reports/detailxml.zip',
      ),
    ).toBe('IL');

    const entries: readonly ClarityElection[] = [
      {
        state: 'IL',
        county_fips: '17043',
        election_date: '2023-04-04',
        kind: '2023 Consolidated Election',
        prefer_summary: true,
        site_url: dupage2023Site,
        found_on: 'https://www.dupageresults.gov/IL/DuPage/elections.json',
        found_on_read: '2026-12-27',
      },
      {
        state: 'IL',
        county_fips: '17201',
        election_date: '2023-04-04',
        kind: 'Consolidated Election April 2023',
        site_url: winnebagoSite,
        found_on: 'https://results.enr.clarityelections.com/WRC/Winnebago/elections.json',
        found_on_read: '2026-12-27',
      },
    ];
    expect(ClarityElectionsSchema.safeParse(entries).success).toBe(true);

    const ilFixtures = join(import.meta.dirname, '__fixtures__');
    const dupage2025Zip = bytes(join(ilFixtures, 'il-dupage-2025-04-01-detailxml-cut.zip'));
    const dupage2023Sum = bytes(join(ilFixtures, 'il-dupage-2023-04-04-summary-cut.json'));
    const mchenry2025Zip = bytes(join(ilFixtures, 'il-mchenry-2025-04-01-detailxml-cut.zip'));
    const winnebago2025Zip = bytes(join(ilFixtures, 'il-winnebago-2025-04-01-detailxml-cut.zip'));

    const ilSource = claritySource('IL', 'county', () => Promise.resolve(entries));
    expect(ilSource.backfillListedDates).toBe(true);
    expect(await ilSource.expectedSitePrefixes?.('2023-04-04')).toEqual([
      dupage2023Site,
      winnebagoSite,
    ]);

    // Empty `current_ver.txt` from Winnebago must be skipped as unread without blocking DuPage's prefer_summary fetch.
    const bucket = createMemoryBucket();
    const requests: FetchRequest[] = [];
    const mixedFetcher: Fetcher = {
      async fetch(req) {
        requests.push(req);
        const body = req.url.startsWith(winnebagoSite) ? '' : '317563\r\n';
        const key = `cache/raw/${String(requests.length)}.txt`;
        const written = await bucket.putBytes(key, Buffer.from(body, 'utf8'), 'text/plain');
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
        const written = await bucket.putBytes(key, dupage2023Sum, 'application/json');
        return {
          kind: 'ok',
          finalUrl: req.url,
          status: 200,
          contentType: 'application/json',
          etag: '"dupage-2023"',
          lastModified: null,
          sha256: written.sha256,
          bytes: written.bytes,
          cacheKey: key,
        };
      },
      stream: () => Promise.reject(new Error('unused')),
    };
    const ctx = runOf(bucket, mixedFetcher);
    const stored = await ilSource.fetchDate(ctx, '2023-04-04', null);
    expect(stored?.url).toBe(summaryJsonUrl(dupage2023Site, '317563'));
    if (stored === null) throw new Error('expected stored DuPage 2023 export');
    const parsed2023 = await ilSource.parseStored?.(stored, dupage2023Sum);
    expect(parsed2023?.length).toBeGreaterThanOrEqual(5);
    expect(parsed2023?.[0]?.jurisdictionText).toBe('DuPage');
    expect(
      parsed2023?.find((t) => t.contestName === 'Village Of Addison Village Trustee')?.magnitude,
    ).toBe(3);

    // Real 2025 Illinois Clarity fixtures parse cleanly with county jurisdictions and Vote For counts.
    const dupage2025Tallies = await ilSource.parse(dupage2025Zip, '2025-04-01');
    expect(
      dupage2025Tallies.find((t) => t.contestName === 'Village of Addison Village Trustee')
        ?.magnitude,
    ).toBe(3);
    expect(dupage2025Tallies[0]?.jurisdictionText).toBe('DuPage');
    expect(clarityCountyFromUrl(detailXmlUrl(dupage2025Site, '357747'))).toBe('DuPage');

    const mchenryTallies = await ilSource.parse(mchenry2025Zip, '2025-04-01');
    expect(mchenryTallies[0]?.jurisdictionText).toBe('McHenry');
    expect(mchenryTallies.some((t) => t.magnitude === 3 || t.magnitude === 4)).toBe(true);

    const winnebagoTallies = await ilSource.parse(winnebago2025Zip, '2025-04-01');
    expect(winnebagoTallies[0]?.jurisdictionText).toBe('Winnebago');
    expect(
      winnebagoTallies.some((t) => t.contestName === 'ALDERPERSON CITY OF LOVES PARK WARD ONE'),
    ).toBe(true);
  });

  it('fetches participating county children with each child’s own version and dedupes duplicates against statewide tallies', async () => {
    const bucket = createMemoryBucket();
    const requests: FetchRequest[] = [];
    const stateSite = 'https://www.enr-scvotes.org/SC/115412/';
    const settingsBody = Buffer.from(
      JSON.stringify({
        settings: {
          electiondetails: {
            participatingcounties: [
              'Abbeville|115413|313486|11/14/2022 02:34:36 PM|Final',
              'Aiken|115414|313500|11/14/2022 02:40:00 PM|Final',
            ],
          },
        },
      }),
    );
    const abbevilleSummary = Buffer.from(
      JSON.stringify([
        { C: 'Governor', VF: '1', CH: ['Alex Sample'], P: ['REP'], V: [4200] },
        { C: 'Town Council Due West', VF: '2', CH: ['Blair Sample'], P: ['NON'], V: [310] },
      ]),
    );
    const aikenSummary = Buffer.from(
      JSON.stringify([
        { C: 'City Council Aiken', VF: '1', CH: ['Casey Sample'], P: ['NON'], V: [900] },
      ]),
    );
    const fetcher: Fetcher = {
      async fetch(req) {
        requests.push(req);
        if (req.url === electionSettingsUrl(stateSite, '313728')) {
          const key = 'cache/raw/sc-settings.json';
          const w = await bucket.putBytes(key, settingsBody, 'application/json');
          return {
            kind: 'ok',
            finalUrl: req.url,
            status: 200,
            contentType: 'application/json',
            etag: null,
            lastModified: null,
            sha256: w.sha256,
            bytes: w.bytes,
            cacheKey: key,
          };
        }
        // Abbeville publishes a fresher child current_ver.txt (313999); Aiken 404s and falls back to 313500 (never 313728).
        if (req.url === 'https://www.enr-scvotes.org/SC/Abbeville/115413/current_ver.txt') {
          const key = 'cache/raw/abbeville-ver.txt';
          const w = await bucket.putBytes(key, Buffer.from('313999\r\n'), 'text/plain');
          return {
            kind: 'ok',
            finalUrl: req.url,
            status: 200,
            contentType: 'text/plain',
            etag: null,
            lastModified: null,
            sha256: w.sha256,
            bytes: w.bytes,
            cacheKey: key,
          };
        }
        return { kind: 'error', status: 404, reason: 'http_status' };
      },
      async download(req, key) {
        requests.push(req);
        const body = req.url.includes('/Abbeville/115413/313999/')
          ? abbevilleSummary
          : req.url.includes('/Aiken/115414/313500/')
            ? aikenSummary
            : null;
        if (body === null) return { kind: 'error', status: 404, reason: 'http_status' };
        const w = await bucket.putBytes(key, body, 'application/json');
        return {
          kind: 'ok',
          finalUrl: req.url,
          status: 200,
          contentType: 'application/json',
          etag: null,
          lastModified: null,
          sha256: w.sha256,
          bytes: w.bytes,
          cacheKey: key,
        };
      },
      stream: () => Promise.reject(new Error('unused')),
    };

    const ctx = runOf(bucket, fetcher);
    const children = await fetchParticipatingCountyExports(
      ctx,
      { id: 'sc-results', state: 'SC' },
      {
        date: '2022-11-08',
        siteUrl: stateSite,
        stateVersion: '313728',
        previous: null,
      },
    );
    expect(children.map((c) => c.url)).toEqual([
      'https://www.enr-scvotes.org/SC/Abbeville/115413/313999/json/en/summary.json',
      'https://www.enr-scvotes.org/SC/Aiken/115414/313500/json/en/summary.json',
    ]);
    // Never requests state version 313728 for a county child.
    expect(requests.some((r) => r.url.includes('/Abbeville/') && r.url.includes('/313728/'))).toBe(
      false,
    );

    const stateTally: ContestTally = {
      contestName: 'Governor',
      jurisdictionText: null,
      districtText: null,
      partyText: null,
      electionLabel: '2022 General',
      magnitude: 1,
      candidates: [{ name: 'Alex Sample', partyText: 'REP', votes: 988501, writeIn: false }],
      writeInTotal: 0,
    };
    const [firstChild] = children;
    if (firstChild === undefined) throw new Error('expected Abbeville child export');
    const childTallies = parseClaritySummaryJson(abbevilleSummary, 'sc-results', null, 'Abbeville');
    const deduped = dedupeClarityCountyChildren([
      {
        stored: {
          date: '2022-11-08',
          objectKey: 'state/115412-detailxml.zip',
          url: detailXmlUrl(stateSite, '313728'),
          sha256: 'a'.repeat(64),
          etag: null,
          lastModified: null,
          fetchedAt: '2026-12-06T00:00:00.000Z',
        },
        tallies: [stateTally],
        certifiedStated: true,
      },
      {
        stored: firstChild,
        tallies: childTallies,
        certifiedStated: true,
      },
    ]);
    expect(deduped[0]?.tallies.map((t) => t.contestName)).toEqual(['Governor']);
    expect(deduped[1]?.tallies.map((t) => t.contestName)).toEqual(['Town Council Due West']);

    // Multi-county summing across county children when mergeMultiCountyChildren is enabled
    const merged = dedupeClarityCountyChildren(
      [
        {
          stored: {
            date: '2025-11-04',
            objectKey: 'co/county-adams-summary.json',
            url: 'https://results.enr.clarityelections.com/CO/Adams/124412/367255/json/en/summary.json',
            sha256: 'b'.repeat(64),
            etag: null,
            lastModified: null,
            fetchedAt: '2026-12-29T00:00:00.000Z',
          },
          tallies: [
            {
              contestName: 'Joint District 28J Board of Directors',
              districtText: null,
              jurisdictionText: 'Adams',
              partyText: null,
              electionLabel: '2025 Coordinated',
              magnitude: 3,
              candidates: [
                { name: 'Morgan Sample', partyText: null, votes: 200, writeIn: false },
                { name: 'Riley Sample', partyText: null, votes: 300, writeIn: false },
              ],
              writeInTotal: 2,
            },
          ],
          certifiedStated: false,
        },
        {
          stored: {
            date: '2025-11-04',
            objectKey: 'co/county-arapahoe-summary.json',
            url: 'https://results.enr.clarityelections.com/CO/Arapahoe/124411/367256/json/en/summary.json',
            sha256: 'c'.repeat(64),
            etag: null,
            lastModified: null,
            fetchedAt: '2026-12-29T00:00:00.000Z',
          },
          tallies: [
            {
              contestName: 'Joint District 28J Board of Directors',
              districtText: null,
              jurisdictionText: 'Arapahoe',
              partyText: null,
              electionLabel: '2025 Coordinated',
              magnitude: 3,
              candidates: [
                { name: 'Morgan Sample', partyText: null, votes: 500, writeIn: false },
                { name: 'Riley Sample', partyText: null, votes: 150, writeIn: false },
              ],
              writeInTotal: 5,
            },
          ],
          certifiedStated: false,
        },
      ],
      { mergeMultiCountyChildren: true },
    );
    const combinedTallies = merged.flatMap((m) => m.tallies);
    expect(combinedTallies).toHaveLength(1);
    expect(combinedTallies[0]?.jurisdictionText).toBeNull();
    expect(combinedTallies[0]?.writeInTotal).toBe(7);
    expect(combinedTallies[0]?.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Morgan Sample', 700],
      ['Riley Sample', 450],
    ]);
  });

  it('extracts local contest registered voters and ballots cast from county detail.xml and summary.zip while refusing statewide files', async () => {
    expect(summaryZipUrl(SITE, '355869')).toBe(
      'https://results.enr.clarityelections.com/PA/Allegheny/122424/355869/reports/summary.zip',
    );

    const countyXml = Buffer.from(
      `<?xml version="1.0" encoding="utf-8"?>
      <ElectionResult>
        <Region>Maple County</Region>
        <ElectionName>2026 General Election</ElectionName>
        <VoterTurnout totalVoters="1000" ballotsCast="650">
          <Precincts>
            <Precinct name="P1" totalVoters="300" ballotsCast="200" />
            <Precinct name="P2" totalVoters="250" ballotsCast="150" />
            <Precinct name="P3" totalVoters="450" ballotsCast="300" />
            <Precinct name="P4" totalVoters="0" ballotsCast="0" />
          </Precincts>
        </VoterTurnout>
        <Contest text="County Commissioner District 1 (Vote For 1)" voteFor="1">
          <Choice text="Avery Pine" totalVotes="210">
            <VoteType name="Election Day" votes="150">
              <Precinct name="P1" votes="90" />
              <Precinct name="P2" votes="60" />
            </VoteType>
            <VoteType name="Absentee" votes="60">
              <Precinct name="P1" votes="40" />
              <Precinct name="P2" votes="20" />
            </VoteType>
          </Choice>
        </Contest>
        <Contest text="County Sheriff" voteFor="1">
          <Choice text="Blair Oak" totalVotes="500">
            <VoteType name="Election Day" votes="500">
              <Precinct name="P1" votes="160" />
              <Precinct name="P2" votes="120" />
              <Precinct name="P3" votes="220" />
            </VoteType>
          </Choice>
        </Contest>
        <Contest text="Unsupplied Local Board" voteFor="1">
          <Choice text="Casey Zero" totalVotes="0">
            <VoteType name="Election Day" votes="0">
              <Precinct name="P4" votes="0" />
            </VoteType>
          </Choice>
        </Contest>
      </ElectionResult>`,
      'utf8',
    );

    const xmlElectorate = parseClarityDetailXmlElectorate(countyXml, 'county');
    expect(xmlElectorate).toEqual([
      {
        contestName: 'County Commissioner District 1',
        county: 'Maple County',
        registeredVoters: 550,
        ballotsCast: 350,
        countyRegistered: 1000,
        precinctCount: 2,
        isSubCounty: true,
        basis: 'at_most',
      },
      {
        contestName: 'County Sheriff',
        county: 'Maple County',
        registeredVoters: 1000,
        ballotsCast: 650,
        countyRegistered: 1000,
        precinctCount: 3,
        isSubCounty: false,
        basis: 'at_most',
      },
    ]);

    // Statewide detail.xml (with <ElectionVoterTurnout>) MUST return empty — never use statewide totals!
    const statewideXml = Buffer.from(
      `<?xml version="1.0" encoding="utf-8"?>
      <ElectionResult>
        <ElectionName>2026 General Election</ElectionName>
        <ElectionVoterTurnout totalVoters="2000000" ballotsCast="1200000" />
        <Contest text="State Representative District 1" voteFor="1">
          <Choice text="Dana State" totalVotes="5000" />
        </Contest>
      </ElectionResult>`,
      'utf8',
    );
    expect(parseClarityDetailXmlElectorate(statewideXml, 'county')).toEqual([]);
    expect(parseClarityDetailXmlElectorate(countyXml, 'statewide')).toEqual([]);

    // County summary.zip / summary.csv extraction and statewide refusal.
    const summaryCsv = [
      'contest name,registered voters,ballots cast',
      'County Sheriff,1000,650',
      'Maple School Board District 2 (Vote For 1),420,275',
      'Zero Supplied Contest,0,0',
    ].join('\n');
    const summaryZip = storedZip([{ name: 'summary.csv', data: Buffer.from(summaryCsv, 'utf8') }]);
    const zipElectorate = await parseClaritySummaryZipElectorate(
      new Uint8Array(summaryZip),
      'county',
      'Maple',
    );
    expect(zipElectorate).toEqual([
      {
        contestName: 'County Sheriff',
        county: 'Maple',
        registeredVoters: 1000,
        ballotsCast: 650,
        countyRegistered: 1000,
        precinctCount: null,
        isSubCounty: false,
        basis: 'at_most',
      },
      {
        contestName: 'Maple School Board District 2',
        county: 'Maple',
        registeredVoters: 420,
        ballotsCast: 275,
        countyRegistered: 1000,
        precinctCount: null,
        isSubCounty: true,
        basis: 'at_most',
      },
    ]);
    expect(parseClaritySummaryCsvElectorate(summaryCsv, 'statewide', null)).toEqual([]);
    expect(
      await parseClaritySummaryZipElectorate(new Uint8Array(summaryZip), 'statewide', null),
    ).toEqual([]);
  });
});
