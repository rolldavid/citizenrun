import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../../env.ts';
import type { ContestOffice, ParseContext } from '../../filings/types.ts';
import { loadParties, loadSources } from '../../lib/data-files.ts';
import { BrowserExportError } from '../../lib/fetch/browser.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { dataDir } from '../../lib/paths.ts';
import { normaliseParty } from '../../lib/party.ts';
import { createRunContext } from '../../lib/runner.ts';
import { readFirstSheetSync } from '../../lib/xlsx-sync.ts';
import { parseYaml } from '../../lib/yaml.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  AR_CERTIFIED_LABEL,
  AR_ELECTION_LIST_URL,
  AR_ENR_ELECTIONS,
  AR_ENR_LIVE_DEPS,
  AR_PRECINCT_COLUMNS,
  AR_PRECINCT_WORKBOOKS,
  SOURCE,
  SOURCE_IDS,
  arEnrDownloadUrl,
  arEnrPageUrl,
  arEnrPageUrlById,
  arEnrPartyAndName,
  arEventKey,
  createArResults,
  extractArSingleCandidateContests,
  parseArElectionList,
  parseArEnrJson,
  parseArRows,
  reconcileArElectionList,
} from './ar.ts';
import { arkansasWinnerThreshold, tallyToResult } from './aggregate.ts';
import {
  AR_CONTEST_RULES,
  arContestRuleOf,
  parseArCouncilContest,
  resolveOffice,
  resolveOfficeWithSeat,
} from './contest-maps/ar.ts';
import {
  ND_ENR_DECLINE_COOKIES,
  ND_ENR_FULL_ELECTION,
  ND_ENR_JSON_CONTROL,
  ND_ENR_MENU,
} from './nd-enr.ts';
import type { NdEnrSession } from './nd-enr.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StoredExport } from './types.ts';

const DIR = join(import.meta.dirname, '../../__fixtures__/state-results/ar');
const WORKBOOK = join(DIR, 'precinct-2024-11-05-cut.xlsx');
const ENR_2026 = join(DIR, 'full-election-2026-11-03-cut.json');
const DATE_2024 = '2024-11-05';
const DATE_2026 = '2026-11-03';
const ENR_2026_URL =
  'https://arkansas.tally-enr.com/#election=11b07106-031e-4d7c-911a-d01fb473d6dd';
const ENR_2026_DOWNLOAD_URL =
  'https://results.tally-enr.com/results/arkansas/11b07106-031e-4d7c-911a-d01fb473d6dd/FullDataFile.json';

function workbookBytes(): Uint8Array {
  return new Uint8Array(readFileSync(WORKBOOK));
}

function enr2026Bytes(): Uint8Array {
  return new Uint8Array(readFileSync(ENR_2026));
}

function contest(list: readonly ContestTally[], name: string, place?: string): ContestTally {
  const found = list.find(
    (t) => t.contestName === name && (place === undefined || t.jurisdictionText === place),
  );
  if (found === undefined) throw new Error(`no contest ${name}`);
  return found;
}

function votes(tally: ContestTally): readonly (readonly [string, number])[] {
  return tally.candidates.map((c) => [c.name, c.votes] as const);
}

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

function downloadFetcher(
  bucket: ReturnType<typeof createMemoryBucket>,
  handler: (
    req: Parameters<Fetcher['download']>[0],
    key: string,
  ) => Promise<Awaited<ReturnType<Fetcher['download']>>>,
): Fetcher & { readonly requests: Parameters<Fetcher['download']>[0][] } {
  const requests: Parameters<Fetcher['download']>[0][] = [];
  return {
    requests,
    fetch: () => Promise.reject(new Error('unexpected page fetch call')),
    async download(req, key) {
      requests.push(req);
      return handler(req, key);
    },
    stream: () => Promise.reject(new Error('unexpected stream call')),
  };
}

function failingDownloadFetcher(
  result: Awaited<ReturnType<Fetcher['download']>> = {
    kind: 'error',
    status: 503,
    reason: 'http_status',
  },
): Fetcher & { readonly urls: string[] } {
  const urls: string[] = [];
  return {
    urls,
    fetch: () => Promise.reject(new Error('unexpected page fetch call')),
    download: (req) => {
      urls.push(req.url);
      return Promise.resolve(result);
    },
    stream: () => Promise.reject(new Error('unexpected stream call')),
  };
}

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
        finalUrl: 'blob:https://arkansas.tally-enr.com/fixture',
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

function runOf(
  fetcher: Fetcher = failingDownloadFetcher(),
  now = new Date('2026-12-26T15:00:00Z'),
) {
  const bucket = createMemoryBucket();
  const captured = captureLogger();
  const ctx = createRunContext({
    env: ENV,
    now,
    bucket,
    fetcher,
    log: captured.log,
  });
  return { bucket, ctx, captured };
}

describe('ar-results 2024 workbook parse', () => {
  it('parses the certified 2024 precinct workbook', async () => {
    const list = await SOURCE.parse(workbookBytes(), DATE_2024);
    // Hand-summed from the saved workbook's `total votes` over the contest's precincts.
    const house = contest(list, 'U.S. Congress District 04');
    expect(votes(house)).toEqual([
      ['Congressman Bruce Westerman', 197046],
      ['Risie Howard', 73207],
    ]);
    expect(house).toMatchObject({
      jurisdictionText: null,
      magnitude: null,
      writeInTotal: 0,
      electionLabel: AR_PRECINCT_WORKBOOKS[DATE_2024]?.linkText,
    });
    const senate = contest(list, 'State Senate District 01');
    expect(votes(senate)).toEqual([
      ['Asher Williams', 6713],
      ['Senator Ben Gilmore', 22933],
    ]);
    expect(senate.candidates.map((c) => c.partyText)).toEqual(['LIB', 'REP']);
    // A county office: its one county is its jurisdiction.
    const clerk = contest(list, 'Circuit Clerk', 'LINCOLN');
    expect(votes(clerk)).toEqual([['Cindy Glover', 3108]]);
    expect(votes(contest(list, 'Justice of the Peace District 3', 'POPE'))).toEqual([
      ['DEM Rollin Wycoff', 245],
      ['REP Tim Whittenburg', 1820],
    ]);
  });

  it('an unknown header fails', () => {
    const rows = readFirstSheetSync(workbookBytes());
    const [header, ...body] = rows;
    expect(header).toEqual(AR_PRECINCT_COLUMNS);
    const renamed = [
      header?.map((cell) => (cell === 'total votes' ? 'Total' : cell)) ?? [],
      ...body,
    ];
    expect(() => parseArRows(renamed, null)).toThrow(ResultsFormatError);
  });

  it('a total that is not the sum of its voting methods fails', () => {
    const [header, first] = readFirstSheetSync(workbookBytes());
    const changed = [...(first ?? [])];
    changed[9] = String(Number(changed[9] ?? '0') + 1);
    expect(() => parseArRows([header ?? [], changed], null)).toThrow(ResultsFormatError);
  });

  it('party labels are known to data/parties.yaml across 2024 workbook and 2026 ENR JSON', async () => {
    const parties = await loadParties();
    const known = new Set(Object.keys(parties.aliases));
    const labels = new Set([
      ...(await SOURCE.parse(workbookBytes(), DATE_2024)).flatMap((t) =>
        t.candidates.map((c) => c.partyText ?? ''),
      ),
      ...(await SOURCE.parse(enr2026Bytes(), DATE_2026)).flatMap((t) =>
        t.candidates.map((c) => c.partyText ?? ''),
      ),
    ]);
    const unknown = [...labels].filter((label) => {
      const key = normaliseParty(label, parties);
      return key !== null && !known.has(key);
    });
    expect(unknown.sort()).toEqual([]);
  });
});

describe('ar-results 2026 Tally ENR parse and fetch', () => {
  it('parses the live-shape 2026 ENR JSON export, strips party prefixes, and sets single-county jurisdiction', async () => {
    const list = await SOURCE.parse(enr2026Bytes(), DATE_2026);
    expect(list).toHaveLength(23);

    // Multi-county legislative contest: jurisdictionText is null; party UUIDs map to DEM/REP and prefixes are stripped.
    const hd35 = contest(list, 'State Representative District 35');
    expect(hd35).toMatchObject({
      jurisdictionText: null,
      electionLabel: 'General',
      magnitude: null,
      writeInTotal: 0,
    });
    expect(hd35.candidates.map((c) => [c.name, c.partyText, c.votes])).toEqual([
      ['Audrey P. Willis', 'DEM', 4231],
      ['Robert Thorne, Jr.', 'REP', 3100],
    ]);

    // Single-county JP with county prefix in contest name.
    const sebJp5 = contest(list, 'Sebastian County Justice of the Peace District 5', 'Sebastian');
    expect(sebJp5.candidates.map((c) => [c.name, c.partyText, c.votes])).toEqual([
      ['Saber Woodard', 'REP', 1032],
      ['Victoria Longoria', 'DEM', 858],
    ]);

    // Single-county municipal council contest with IND party UUID and prefix stripped.
    const hwh = contest(list, 'HWH-Alderman-Ward 3 Position 2-At Large', 'Phillips');
    expect(hwh.candidates.map((c) => [c.name, c.partyText, c.votes])).toEqual([
      ['Don Etherly', 'IND', 1294],
      ['Nacolius Ward', 'IND', 871],
    ]);

    // Nonpartisan municipal mayor (no party prefix).
    const hackett = contest(list, 'Mayor Hackett', 'Sebastian');
    expect(hackett.candidates.map((c) => [c.name, c.partyText, c.votes])).toEqual([
      ['Louis E. Kirkendall', null, 156],
    ]);
  });

  it('resolves party UUIDs, plain codes, and unknown UUIDs safely', () => {
    expect(arEnrPartyAndName('4c1a540e-cfe4-4ba0-8435-1dd7c3eeb1e6', 'REP Jane Doe')).toEqual({
      partyText: 'REP',
      choiceName: 'Jane Doe',
    });
    expect(arEnrPartyAndName('a96c4f25-7aca-4dbe-bb4f-e8a2f5d7b0fb', 'I JASON BRAZIEL')).toEqual({
      partyText: 'IND',
      choiceName: 'JASON BRAZIEL',
    });
    expect(arEnrPartyAndName('c13d01d1-663b-4cdb-b379-743d9f8e6990', 'R. Smith')).toEqual({
      partyText: null,
      choiceName: 'R. Smith',
    });
    expect(arEnrPartyAndName('00000000-0000-0000-0000-000000000000', 'DEM Alex Roe')).toEqual({
      partyText: 'DEM',
      choiceName: 'Alex Roe',
    });
  });

  it('strips embedded job titles from ENR ballot names across mixed and upper case', async () => {
    const nonPartisan = 'c13d01d1-663b-4cdb-b379-743d9f8e6990';
    const rep = '4c1a540e-cfe4-4ba0-8435-1dd7c3eeb1e6';
    const ind = 'c51b7bb8-dfe1-4c24-b9aa-e79a014c9fae';
    expect(arEnrPartyAndName(nonPartisan, 'City Council Member Jordan Vance')).toEqual({
      partyText: null,
      choiceName: 'Jordan Vance',
    });
    expect(arEnrPartyAndName(ind, 'IND Council Mbr Avery Brooks')).toEqual({
      partyText: 'IND',
      choiceName: 'Avery Brooks',
    });
    expect(arEnrPartyAndName(rep, 'REP State Representative Morgan Lane')).toEqual({
      partyText: 'REP',
      choiceName: 'Morgan Lane',
    });
    expect(arEnrPartyAndName(rep, 'REP Justice of the Peace Taylor Cole')).toEqual({
      partyText: 'REP',
      choiceName: 'Taylor Cole',
    });
    expect(arEnrPartyAndName(rep, 'REP JUSTICE OF THE PEACE CASEY PARKER')).toEqual({
      partyText: 'REP',
      choiceName: 'CASEY PARKER',
    });
    expect(arEnrPartyAndName(nonPartisan, 'Mayor Riley Quinn')).toEqual({
      partyText: null,
      choiceName: 'Riley Quinn',
    });
    expect(arEnrPartyAndName(nonPartisan, 'Judge Samira Ellis')).toEqual({
      partyText: null,
      choiceName: 'Samira Ellis',
    });

    // No candidate parsed from the saved 2026 ENR fixture retains a leading office title.
    const list = await SOURCE.parse(enr2026Bytes(), DATE_2026);
    const allNames = list.flatMap((t) => t.candidates.map((c) => c.name));
    expect(
      allNames.filter((name) =>
        /^(?:city\s+council\s+member|council\s+(?:member|mbr\.?)|justice\s+of\s+the\s+peace|state\s+representative|mayor|judge)\s+/iu.test(
          name,
        ),
      ),
    ).toEqual([]);
  });

  it('rejects malformed ENR JSON payloads', () => {
    expect(() => parseArEnrJson(new TextEncoder().encode('{bad'), DATE_2026)).toThrow(
      ResultsFormatError,
    );
    expect(() =>
      parseArEnrJson(new TextEncoder().encode(JSON.stringify({ ElectionData: {} })), DATE_2026),
    ).toThrow(ResultsFormatError);
  });

  it('downloads the 2026 FullDataFile.json directly with 200 MB limit, caps checks to once a day, and keeps unchanged hashes', async () => {
    expect(arEnrPageUrl(DATE_2026)).toBe(ENR_2026_URL);
    expect(arEnrPageUrl(DATE_2024)).toBeNull();
    expect(arEnrDownloadUrl(DATE_2026)).toBe(ENR_2026_DOWNLOAD_URL);
    expect(arEnrDownloadUrl(DATE_2024)).toBeNull();
    expect(Object.keys(AR_ENR_ELECTIONS)).toEqual([DATE_2026]);

    const body = enr2026Bytes();
    const bucket = createMemoryBucket();
    const fetcher = downloadFetcher(bucket, async (req, key) => {
      const written = await bucket.putBytes(key, body, 'application/json');
      return {
        kind: 'ok',
        finalUrl: req.url,
        status: 200,
        contentType: 'application/json',
        etag: '"ar-v1"',
        lastModified: null,
        sha256: written.sha256,
        bytes: written.bytes,
        cacheKey: key,
      };
    });
    const fake = fakeSession(body);
    const source = createArResults({
      hasBrowser: () => false,
      openSession: () => Promise.resolve(fake.session),
    });

    const ctxDay1 = createRunContext({
      env: ENV,
      now: new Date('2026-12-26T15:00:00Z'),
      bucket,
      fetcher,
      log: captureLogger().log,
    });
    const stored = await source.fetchDate(ctxDay1, DATE_2026, null);
    expect(fake.steps).toEqual([]);
    expect(fetcher.requests).toHaveLength(1);
    expect(fetcher.requests[0]).toMatchObject({
      url: ENR_2026_DOWNLOAD_URL,
      class: 'adapter',
      state: 'AR',
      maxBytes: 200_000_000,
    });
    expect(stored?.url).toBe(ENR_2026_DOWNLOAD_URL);
    expect(stored?.objectKey).toBe(
      'datasets/ar-results-20261103/2026-12-26/full-election-2026-11-03.json',
    );
    expect(await bucket.getBytes(stored?.objectKey ?? '')).toEqual(body);

    // Same day: daily cap skips asking the host again.
    await expect(source.fetchDate(ctxDay1, DATE_2026, stored)).resolves.toBeNull();
    expect(fetcher.requests).toHaveLength(1);

    // Next day with unchanged hash: asks once with conditional validator, keeps existing export.
    const ctxDay2 = createRunContext({
      env: ENV,
      now: new Date('2026-12-27T15:00:00Z'),
      bucket,
      fetcher,
      log: captureLogger().log,
    });
    await expect(source.fetchDate(ctxDay2, DATE_2026, stored)).resolves.toBeNull();
    expect(fetcher.requests).toHaveLength(2);
    expect(fetcher.requests[1]?.conditional).toEqual({ etag: '"ar-v1"', lastModified: null });
    expect(bucket.keys().filter((k) => k.endsWith('.json.json'))).toEqual([
      'datasets/ar-results-20261103/2026-12-26/full-election-2026-11-03.json.json',
    ]);
  });

  it('falls back to the Tally ENR browser session only when direct download fails, and returns null on 404 without a browser', async () => {
    const fetcher = failingDownloadFetcher({ kind: 'error', status: 503, reason: 'http_status' });
    const { bucket, ctx } = runOf(fetcher);
    const fake = fakeSession(enr2026Bytes());
    const source = createArResults({
      hasBrowser: () => true,
      openSession: () => Promise.resolve(fake.session),
    });

    const stored = await source.fetchDate(ctx, DATE_2026, null);
    expect(fetcher.urls).toEqual([ENR_2026_DOWNLOAD_URL]);
    expect(fake.steps).toEqual([
      {
        pageUrl: ENR_2026_URL,
        state: 'AR',
        choices: [],
        presses: [ND_ENR_DECLINE_COOKIES, ND_ENR_MENU, ND_ENR_FULL_ELECTION],
        buttonText: ND_ENR_JSON_CONTROL,
      },
    ]);
    expect(fake.closed()).toBe(1);
    expect(stored?.url).toBe(ENR_2026_URL);
    expect(stored?.objectKey).toBe(
      'datasets/ar-results-20261103/2026-12-26/full-election-2026-11-03.json',
    );
    expect(await bucket.getBytes(stored?.objectKey ?? '')).toEqual(enr2026Bytes());

    // Without a browser: 404 means not posted yet (returns null); 503 throws ResultsFetchError with host.
    const notPosted = createArResults({
      hasBrowser: () => false,
      openSession: () => Promise.resolve(fake.session),
    });
    const run404 = runOf(
      failingDownloadFetcher({ kind: 'error', status: 404, reason: 'http_status' }),
    );
    await expect(notPosted.fetchDate(run404.ctx, DATE_2026, null)).resolves.toBeNull();
    await expect(notPosted.fetchDate(ctx, DATE_2026, null)).rejects.toMatchObject({
      name: 'ResultsFetchError',
      reason: 'http_status',
      host: 'results.tally-enr.com',
    });
    expect(AR_ENR_LIVE_DEPS.hasBrowser(ctx)).toBe(false);
    expect(AR_ENR_LIVE_DEPS.hasBrowser({ ...ctx, env: { ...ENV, PIPELINE_BROWSER: true } })).toBe(
      true,
    );
  });

  it('rejects wrong election id, non-JSON export, or browser challenge without storing bytes', async () => {
    const { bucket, ctx } = runOf();
    const wrongElection = new TextEncoder().encode(
      new TextDecoder()
        .decode(enr2026Bytes())
        .replace('11b07106-031e-4d7c-911a-d01fb473d6dd', '99999999-0000-0000-0000-000000000000'),
    );
    const mismatchSource = createArResults({
      hasBrowser: () => true,
      openSession: () => Promise.resolve(fakeSession(wrongElection).session),
    });
    await expect(mismatchSource.fetchDate(ctx, DATE_2026, null)).rejects.toThrow(
      new ResultsFetchError('ar-results', 'election_not_on_page', 'arkansas.tally-enr.com'),
    );

    const htmlSource = createArResults({
      hasBrowser: () => true,
      openSession: () =>
        Promise.resolve(fakeSession(new TextEncoder().encode('<html></html>')).session),
    });
    await expect(htmlSource.fetchDate(ctx, DATE_2026, null)).rejects.toThrow(
      new ResultsFetchError('ar-results', 'not_an_export', 'arkansas.tally-enr.com'),
    );

    const refused = fakeSession(new Uint8Array(), new BrowserExportError('challenge', 'http_403'));
    const challenged = createArResults({
      hasBrowser: () => true,
      openSession: () => Promise.resolve(refused.session),
    });
    await expect(challenged.fetchDate(ctx, DATE_2026, null)).rejects.toThrow(
      new ResultsFetchError('ar-results', 'challenge:http_403', 'arkansas.tally-enr.com'),
    );
    expect(refused.closed()).toBe(1);
    expect(bucket.keys()).toEqual([]);
  });

  it('applies county >50% and municipal 40%+20pt runoff thresholds on the live-shape 2026 fixture', async () => {
    const list = await SOURCE.parse(enr2026Bytes(), DATE_2026);
    const build = (name: string, officeSlug: string, officeTypeId: string, place?: string) =>
      tallyToResult({
        tally: contest(list, name, place),
        officeSlug,
        officeTypeId,
        electionDate: DATE_2026,
        kind: 'general',
        party: null,
        magnitude: 1,
        electionKey: null,
        turnoutClass: 'midterm_general',
        certified: true,
        sourceUrl: ENR_2026_URL,
        checkedAt: '2026-12-26T15:00:00.000Z',
        winnerThreshold: arkansasWinnerThreshold('AR', DATE_2026, 'general', officeTypeId),
      });

    // Strict majority winners (>50%): winner is marked.
    const desArc = build(
      'Des Arc Alderman Ward 3 Position 2',
      'ar-des-arc-ward-3-pos-2',
      'city-council',
      'Prairie',
    );
    expect('skipped' in desArc).toBe(false);
    if (!('skipped' in desArc)) {
      expect(desArc.winner_votes).toBe(289);
      expect(desArc.candidates?.find((c) => c.winner)?.name).toBe('James Rowton');
    }

    const ashleyJudge = build('Ashley County Judge', 'ar-ashley-judge', 'county-executive');
    expect('skipped' in ashleyJudge).toBe(false);
    if (!('skipped' in ashleyJudge)) {
      expect(ashleyJudge.winner_votes).toBe(2597);
      expect(ashleyJudge.candidates?.find((c) => c.winner)?.name).toBe('Jim Wells');
    }

    // Municipal 40%+20pt outright winner: Blytheville 481/969 (49.64%) vs 251/969 (25.90%),
    // a 23.74-point lead (>=20pt) with >=40% share -> Tammy Swanson wins outright!
    const blytheville = build(
      'Blytheville City Council Ward 2, Position 2',
      'ar-blytheville-w2-p2',
      'city-council',
    );
    expect('skipped' in blytheville).toBe(false);
    if (!('skipped' in blytheville)) {
      expect(blytheville.winner_votes).toBe(481);
      expect(blytheville.margin_votes).toBe(230);
      expect(blytheville.candidates?.filter((c) => c.winner).map((c) => c.name)).toEqual([
        'Tammy Swanson',
      ]);
    }

    // Held for runoff: Ouachita Judge 2732/6418 (42.6% county), Washington JP 15 3227/6594
    // (48.9% county), Conway CC 8194/16941 (48.37% vs 30.28%, lead 18.09pt < 20pt municipal).
    for (const [name, slug, typeId] of [
      ['Ouachita County Judge', 'ar-ouachita-judge', 'county-executive'],
      ['Washington County Justice of the Peace District 15', 'ar-wash-jp-15', 'county-commission'],
      ['City of Conway, CC Ward Four, Pos. Two', 'ar-conway-w4-p2', 'city-council'],
    ] as const) {
      const held = build(name, slug, typeId);
      expect('skipped' in held, name).toBe(false);
      if (!('skipped' in held)) {
        expect(held.winner_votes, name).toBeNull();
        expect(held.margin_votes, name).toBeNull();
        expect(
          held.candidates?.every((c) => !c.winner),
          name,
        ).toBe(true);
      }
    }

    // Exact 50/50 tie (Trumann 106 vs 106): skipped as tie.
    expect(
      build(
        'Council Member Ward 1 Position 2 City of Trumann',
        'ar-trumann-w1-p2',
        'city-council',
        'Poinsett',
      ),
    ).toEqual({ skipped: 'tie' });
  });
});

describe('ar-results source metadata and certification', () => {
  it('lists both the 2024 workbook and the 2026 ENR general election', async () => {
    expect(await SOURCE.listDates({} as never)).toEqual([DATE_2024, DATE_2026]);
  });

  it('validates source registry hosts, certifiedLabel, and certifiedStored for JSON and XLSX', async () => {
    const entry = (await loadSources()).find((s) => s.id === SOURCE_IDS[0]);
    expect(entry).toMatchObject({ state: 'AR', results_host: true });
    expect(entry?.certified_label).toBe(AR_CERTIFIED_LABEL);
    expect(SOURCE).toMatchObject({
      id: 'ar-results',
      status: 'export',
      certifiedLabel: AR_CERTIFIED_LABEL,
    });
    expect(entry?.hosts).toContain(new URL(AR_PRECINCT_WORKBOOKS[DATE_2024]?.url ?? '').host);
    expect(entry?.hosts).toContain(new URL(ENR_2026_URL).host);

    const stored2026: StoredExport = {
      date: DATE_2026,
      objectKey: 'datasets/ar-results-20261103/2026-12-26/full-election-2026-11-03.json',
      url: ENR_2026_URL,
      sha256: '0'.repeat(64),
      etag: null,
      lastModified: null,
      fetchedAt: '2026-12-26T15:00:00.000Z',
    };
    expect(await SOURCE.certifiedStored?.(stored2026, enr2026Bytes())).toBe(true);
    const unofficial2026 = new TextEncoder().encode(
      new TextDecoder().decode(enr2026Bytes()).replace('"IsOfficial": true', '"IsOfficial": false'),
    );
    expect(await SOURCE.certifiedStored?.(stored2026, unofficial2026)).toBe(false);

    const stored2024: StoredExport = {
      date: DATE_2024,
      objectKey: 'datasets/ar-results-20241105/2026-12-26/2024.xlsx',
      url: AR_PRECINCT_WORKBOOKS[DATE_2024]?.url ?? '',
      sha256: '1'.repeat(64),
      etag: null,
      lastModified: null,
      fetchedAt: '2026-12-26T15:00:00.000Z',
    };
    expect(await SOURCE.certifiedStored?.(stored2024, workbookBytes())).toBe(true);
    expect(
      await SOURCE.certifiedStored?.(
        { ...stored2024, url: 'https://example.test/other.xlsx' },
        workbookBytes(),
      ),
    ).toBe(false);
  });

  it('gives every Arkansas county and township office in counties.yaml a January 1 term_start (2027-01-01)', () => {
    const raw = parseYaml(
      readFileSync(join(dataDir(), 'templates/ar/counties.yaml'), 'utf8'),
      'templates/ar/counties.yaml',
    ) as {
      government_types: readonly {
        key: string;
        offices: readonly {
          key: string;
          term_start?: {
            value: { month: number; day: number; nth_weekday: null; year_offset: number };
          };
        }[];
      }[];
    };
    const countyBlock = raw.government_types.find((gt) => gt.key === 'county');
    expect(countyBlock).toBeDefined();
    expect(countyBlock?.offices.length).toBeGreaterThanOrEqual(15);
    for (const entry of countyBlock?.offices ?? []) {
      expect(entry.term_start?.value, entry.key).toEqual({
        month: 1,
        day: 1,
        nth_weekday: null,
        year_offset: 1,
      });
    }
  });
});

// --- the contest map ------------------------------------------------------------------------------

/** A fixture office of the made-up parse context below. */
function office(
  slug: string,
  title: string,
  officeTypeId: string,
  districtKey: string,
  jurisdictionKey = 'state:AR',
  seats = 1,
): ContestOffice {
  return { slug, title, officeTypeId, districtKey, jurisdictionKey, seats, placeholder: false };
}

/** A made-up parse context: one office per rule (two U.S. Senate classes, told apart by their elections). */
const PARSE: ParseContext = {
  state: 'AR',
  today: '2026-12-26',
  checkedAt: '2026-12-26T00:00:00.000Z',
  jurisdictions: [
    { key: 'census:050001', kind: 'city', name: 'Fayetteville city', parentKey: 'state:AR' },
    { key: 'census:050003', kind: 'city', name: 'Bryant city', parentKey: 'state:AR' },
    { key: 'census:050004', kind: 'city', name: 'Des Arc city', parentKey: 'state:AR' },
    { key: 'census:050005', kind: 'city', name: 'Sherwood city', parentKey: 'state:AR' },
    { key: 'census:050006', kind: 'city', name: 'Little Rock city', parentKey: 'state:AR' },
    { key: 'census:050007', kind: 'city', name: 'Crawfordsville town', parentKey: 'state:AR' },
    { key: 'census:050008', kind: 'city', name: 'Helena-West Helena city', parentKey: 'state:AR' },
    { key: 'census:050009', kind: 'city', name: 'Conway city', parentKey: 'state:AR' },
    { key: 'census:050010', kind: 'city', name: 'Searcy city', parentKey: 'state:AR' },
    { key: 'census:050011', kind: 'city', name: 'Corning city', parentKey: 'state:AR' },
    { key: 'census:050012', kind: 'city', name: 'Morrilton city', parentKey: 'state:AR' },
    { key: 'census:050013', kind: 'city', name: 'Hot Springs city', parentKey: 'state:AR' },
    { key: 'census:050014', kind: 'city', name: 'Clarksville city', parentKey: 'state:AR' },
    { key: 'census:050015', kind: 'city', name: 'Hazen city', parentKey: 'state:AR' },
    { key: 'census:050016', kind: 'city', name: 'Marked Tree city', parentKey: 'state:AR' },
    {
      key: 'census:050002',
      kind: 'school_district',
      name: 'Fayetteville School District',
      parentKey: 'state:AR',
    },
  ],
  districts: [],
  offices: [
    office('fixture-us-senator-class-2', 'U.S. Senator, Class 2', 'us-senate', 'tiger:state:05'),
    office('fixture-us-senator-class-3', 'U.S. Senator, Class 3', 'us-senate', 'tiger:state:05'),
    office('fixture-us-house-4', 'U.S. Representative, District 4', 'us-house', 'tiger:cd:0504'),
    office(
      'fixture-state-senate-1',
      'State Senator, District 1',
      'state-senate',
      'tiger:sldu:05001',
    ),
    office(
      'fixture-state-house-84',
      'State Representative, District 84',
      'state-house',
      'tiger:sldl:05084',
    ),
    office(
      'fixture-state-house-10',
      'State Representative, District 10',
      'state-house',
      'tiger:sldl:05010',
    ),
    office(
      'fixture-state-treasurer',
      'Treasurer of State of Arkansas',
      'state-treasurer',
      'tiger:state:05',
    ),
    office(
      'fixture-chief-justice',
      'Chief Justice of the Arkansas Supreme Court',
      'state-appellate-judge',
      'tiger:state:05',
    ),
    office(
      'fixture-associate-justice-2',
      'Associate Justice of the Arkansas Supreme Court, Position 2',
      'state-appellate-judge',
      'tiger:state:05',
    ),
    office(
      'fixture-coa-5',
      'Judge of the Arkansas Court of Appeals, District 5',
      'state-appellate-judge',
      'tiger:state:05',
    ),
    office(
      'fixture-pa-8n',
      'Prosecuting Attorney, Eighth Judicial District-North',
      'district-attorney',
      'tiger:state:05',
    ),
    office('fixture-sdj-1', 'State District Judge, District 1', 'trial-judge', 'tiger:state:05'),
    office(
      'fixture-cj-15',
      'Circuit Judge, Fifteenth Judicial Circuit',
      'trial-judge',
      'tiger:state:05',
    ),
    office(
      'fixture-lincoln-circuit-clerk',
      'Lincoln County Circuit Clerk',
      'county-clerk',
      'tiger:county:05079',
      'tiger:county:05079',
    ),
    office(
      'fixture-ashley-judge',
      'Ashley County Judge',
      'county-executive',
      'tiger:county:05003',
      'tiger:county:05003',
    ),
    office(
      'fixture-baxter-circuit-clerk',
      'Baxter County Circuit Clerk',
      'county-row-other',
      'tiger:county:05005',
      'tiger:county:05005',
    ),
    office(
      'fixture-mississippi-clerk',
      'Mississippi County Clerk',
      'county-clerk',
      'tiger:county:05093',
      'tiger:county:05093',
    ),
    office(
      'fixture-howard-sheriff',
      'Howard County Sheriff',
      'sheriff',
      'tiger:county:05061',
      'tiger:county:05061',
    ),
    office(
      'fixture-conway-assessor',
      'Conway County Assessor',
      'county-assessor',
      'tiger:county:05029',
      'tiger:county:05029',
    ),
    office(
      'fixture-perry-collector',
      'Perry County Collector of Taxes',
      'county-row-other',
      'tiger:county:05105',
      'tiger:county:05105',
    ),
    office(
      'fixture-arkansas-treasurer',
      'Arkansas County Treasurer',
      'county-treasurer',
      'tiger:county:05001',
      'tiger:county:05001',
    ),
    office(
      'fixture-pope-jp-3',
      'Pope County Justice of the Peace, District 3',
      'county-commission',
      'fixture:pope-jp-3',
      'tiger:county:05115',
    ),
    office(
      'fixture-sebastian-jp-5',
      'Sebastian County Justice of the Peace, District 5',
      'county-commission',
      'fixture:sebastian-jp-5',
      'tiger:county:05131',
    ),
    office(
      'fixture-drew-jp-8',
      'Drew County Justice of the Peace, District 8',
      'county-commission',
      'fixture:drew-jp-8',
      'tiger:county:05043',
    ),
    office(
      'fixture-st-francis-jp-3',
      'St. Francis County Justice of the Peace, District 3',
      'county-commission',
      'fixture:st-francis-jp-3',
      'tiger:county:05123',
    ),
    office(
      'fixture-fayetteville-mayor',
      'Fayetteville city Mayor',
      'mayor',
      'tiger:place:0523290',
      'census:050001',
    ),
    office(
      'fixture-hazen-mayor',
      'Hazen city Mayor',
      'mayor',
      'tiger:place:0530970',
      'census:050015',
    ),
    office(
      'fixture-fayetteville-clerk',
      'Fayetteville city City Clerk',
      'city-officer',
      'tiger:place:0523290',
      'census:050001',
    ),
    office(
      'fixture-marked-tree-clerk',
      'Marked Tree city Recorder-Treasurer',
      'city-officer',
      'tiger:place:0544240',
      'census:050016',
    ),
    // Single-seat council offices alongside whole-board council offices to verify single-seat targeting.
    office(
      'fixture-fayetteville-council-board',
      'Fayetteville city City Council',
      'city-council',
      'tiger:place:0523290',
      'census:050001',
      8,
    ),
    office(
      'fixture-fayetteville-council-w1-p2',
      'Fayetteville city City Council, Ward 1 Position 2',
      'city-council',
      'parent_fallback:census:050001:ward-1-position-2',
      'census:050001',
      1,
    ),
    office(
      'fixture-fayetteville-council-w4-p1',
      'Fayetteville city City Council, Ward 4 Position 1',
      'city-council',
      'parent_fallback:census:050001:ward-4-position-1',
      'census:050001',
      1,
    ),
    office(
      'fixture-bryant-council-w4-p1',
      'Bryant city City Council, Ward 4, Position 1',
      'city-council',
      'parent_fallback:census:050003:ward-4-position-1',
      'census:050003',
      1,
    ),
    office(
      'fixture-des-arc-council-w3-p2',
      'Des Arc city City Council, Ward 3 Position 2',
      'city-council',
      'parent_fallback:census:050004:ward-3-position-2',
      'census:050004',
      1,
    ),
    office(
      'fixture-sherwood-council-w1-p1',
      'Sherwood city City Council, Ward 1 Position 1',
      'city-council',
      'parent_fallback:census:050005:ward-1-position-1',
      'census:050005',
      1,
    ),
    office(
      'fixture-little-rock-ward-2',
      'Little Rock city Board of Directors, Ward 2',
      'city-council',
      'ward:0541000:ward-2',
      'census:050006',
      1,
    ),
    office(
      'fixture-crawfordsville-pos-4',
      'Crawfordsville town Town Council, Position 4',
      'city-council',
      'parent_fallback:census:050007:position-4',
      'census:050007',
      1,
    ),
    office(
      'fixture-hwh-w3-p2',
      'Helena-West Helena city City Council, Ward 3 Position 2',
      'city-council',
      'parent_fallback:census:050008:ward-3-position-2',
      'census:050008',
      1,
    ),
    office(
      'fixture-conway-w4-p2',
      'Conway city City Council, Ward 4 Position 2',
      'city-council',
      'parent_fallback:census:050009:ward-4-position-2',
      'census:050009',
      1,
    ),
    office(
      'fixture-searcy-w1-p2',
      'Searcy city City Council, Ward 1 Position 2',
      'city-council',
      'parent_fallback:census:050010:ward-1-position-2',
      'census:050010',
      1,
    ),
    office(
      'fixture-corning-north-p2',
      'Corning city City Council, North Ward Position 2',
      'city-council',
      'parent_fallback:census:050011:north-ward-position-2',
      'census:050011',
      1,
    ),
    // Morrilton has ONLY a whole-board 8-seat council office (no single-seat splits).
    office(
      'fixture-morrilton-council-board',
      'Morrilton city City Council',
      'city-council',
      'tiger:place:0546940',
      'census:050012',
      8,
    ),
    office(
      'fixture-hot-springs-dist-5',
      'Hot Springs city Board of Directors, District 5',
      'city-council',
      'parent_fallback:census:050013:district-5',
      'census:050013',
      1,
    ),
    office(
      'fixture-clarksville-d2-p2',
      'Clarksville city City Council, District 2 Position 2',
      'city-council',
      'parent_fallback:census:050014:district-2-position-2',
      'census:050014',
      1,
    ),
    office(
      'fixture-fayetteville-school',
      'Fayetteville School District Board of Directors',
      'school-board',
      'tiger:unsd:0506150',
      'census:050002',
    ),
  ],
  elections: [
    {
      key: 'fixture-us-senator-class-2|2026-11-03|general|',
      officeSlug: 'fixture-us-senator-class-2',
      date: '2026-11-03',
      kind: 'general',
      party: null,
    },
  ],
  tracks: [],
  officeholders: [],
};

function row(officeName: string, county: string | null, date = DATE_2024): AllowedFilingRow {
  return {
    name: 'Fixture Candidate',
    first_name: null,
    middle_name: null,
    last_name: null,
    suffix: null,
    office_text: officeName,
    district_text: null,
    jurisdiction_text: county,
    party: null,
    filed_on: null,
    status: 'filed',
    election_date: date,
    source_url: AR_PRECINCT_WORKBOOKS[DATE_2024]?.url ?? '',
  };
}

/** One case per rule: the contest name as Arkansas exports write it and the fixture office it places. */
const CASES: readonly {
  rule: string;
  office: string;
  county: string | null;
  date?: string;
  slug: string;
}[] = [
  {
    rule: 'us-senate',
    office: 'U.S. Senate',
    county: null,
    date: '2026-11-03',
    slug: 'fixture-us-senator-class-2',
  },
  {
    rule: 'us-house',
    office: 'U.S. Congress District 04',
    county: null,
    slug: 'fixture-us-house-4',
  },
  {
    rule: 'state-senate',
    office: 'State Senate District 01',
    county: null,
    slug: 'fixture-state-senate-1',
  },
  {
    rule: 'state-house',
    office: 'State Representative District 84',
    county: null,
    slug: 'fixture-state-house-84',
  },
  { rule: 'statewide', office: 'State Treasurer', county: null, slug: 'fixture-state-treasurer' },
  {
    rule: 'supreme-court-chief-justice',
    office: 'State Supreme Court Chief Justice',
    county: null,
    slug: 'fixture-chief-justice',
  },
  {
    rule: 'supreme-court-associate-justice',
    office: 'State Supreme Court Associate Justice Position 2',
    county: null,
    slug: 'fixture-associate-justice-2',
  },
  {
    rule: 'court-of-appeals',
    office: 'Court of Appeals Associate Judge District 5',
    county: null,
    slug: 'fixture-coa-5',
  },
  {
    rule: 'prosecuting-attorney',
    office: 'Prosecuting Attorney, District 8 North',
    county: null,
    slug: 'fixture-pa-8n',
  },
  {
    rule: 'state-district-judge',
    office: 'State District Judge District 01',
    county: null,
    slug: 'fixture-sdj-1',
  },
  {
    rule: 'circuit-judge',
    office: 'Circuit Judge, District 15',
    county: null,
    slug: 'fixture-cj-15',
  },
  {
    rule: 'county-office',
    office: 'Circuit Clerk',
    county: 'LINCOLN',
    slug: 'fixture-lincoln-circuit-clerk',
  },
  {
    rule: 'justice-of-the-peace',
    office: 'Justice of  the Peace District 03',
    county: 'POPE',
    slug: 'fixture-pope-jp-3',
  },
  {
    rule: 'municipal-mayor',
    office: 'Fayetteville Mayor',
    county: 'WASHINGTON',
    slug: 'fixture-fayetteville-mayor',
  },
  {
    rule: 'municipal-officer',
    office: 'Fayetteville City Clerk',
    county: 'WASHINGTON',
    slug: 'fixture-fayetteville-clerk',
  },
  {
    rule: 'municipal-council',
    office: 'Fayetteville City Council Ward 1 Position 2',
    county: 'WASHINGTON',
    slug: 'fixture-fayetteville-council-w1-p2',
  },
  {
    rule: 'school-board',
    office: 'Fayetteville School District',
    county: 'WASHINGTON',
    slug: 'fixture-fayetteville-school',
  },
];

describe('ar contest map', () => {
  it('has one case per rule', () => {
    expect(CASES.map((c) => c.rule)).toEqual(AR_CONTEST_RULES.map((r) => r.id));
  });

  it('contest names map to offices', () => {
    for (const c of CASES) {
      expect(arContestRuleOf(c.office)?.rule.id, c.office).toBe(c.rule);
      expect(resolveOffice(row(c.office, c.county, c.date), PARSE), c.office).toBe(c.slug);
    }
  });

  it('accepts county-prefixed county officer and justice of the peace titles', () => {
    expect(resolveOffice(row('Ashley County Judge', 'Ashley', DATE_2026), PARSE)).toBe(
      'fixture-ashley-judge',
    );
    expect(resolveOffice(row('Ashley County Judge', null, DATE_2026), PARSE)).toBe(
      'fixture-ashley-judge',
    );
    expect(
      resolveOffice(row('Baxter County Circuit and County Clerk', 'Baxter', DATE_2026), PARSE),
    ).toBe('fixture-baxter-circuit-clerk');
    expect(resolveOffice(row('Mississippi County Clerk', 'Mississippi', DATE_2026), PARSE)).toBe(
      'fixture-mississippi-clerk',
    );
    expect(resolveOffice(row('Sheriff/Collector', 'Howard', DATE_2026), PARSE)).toBe(
      'fixture-howard-sheriff',
    );
    expect(resolveOffice(row('Sheriff - Tax Collector', 'Howard', DATE_2026), PARSE)).toBe(
      'fixture-howard-sheriff',
    );
    expect(resolveOffice(row('Conway County Tax Assessor', 'Conway', DATE_2026), PARSE)).toBe(
      'fixture-conway-assessor',
    );
    expect(resolveOffice(row('Perry County Collector', 'Perry', DATE_2026), PARSE)).toBe(
      'fixture-perry-collector',
    );
    expect(resolveOffice(row('County Treasurer/Tax Collector', 'Arkansas', DATE_2026), PARSE)).toBe(
      'fixture-arkansas-treasurer',
    );

    // County-prefixed JP titles with District and Position forms.
    expect(
      resolveOffice(
        row('Sebastian County Justice of the Peace District 5', 'Sebastian', DATE_2026),
        PARSE,
      ),
    ).toBe('fixture-sebastian-jp-5');
    expect(
      resolveOffice(
        row('Sebastian County Justice of the Peace District 5', null, DATE_2026),
        PARSE,
      ),
    ).toBe('fixture-sebastian-jp-5');
    expect(
      resolveOffice(row('Drew County Justice of the Peace Position 8', 'Drew', DATE_2026), PARSE),
    ).toBe('fixture-drew-jp-8');
    expect(
      resolveOffice(
        row('St. Francis County Justice of the Peace District 3', 'St. Francis', DATE_2026),
        PARSE,
      ),
    ).toBe('fixture-st-francis-jp-3');

    // Bare `Clerk` or `Judge` without county prefix must never match `county-office`.
    expect(arContestRuleOf('Judge')).toBeNull();
    expect(arContestRuleOf('Clerk')).toBeNull();
    expect(arContestRuleOf('Searcy Clerk')).toBeNull();
  });

  it('maps municipal council seats across City Council, Alderman, Council Member, and C.M. forms to their single seat only', () => {
    expect(
      resolveOffice(
        row('Fayetteville City Council Ward 1 Position 2', 'Washington', DATE_2026),
        PARSE,
      ),
    ).toBe('fixture-fayetteville-council-w1-p2');
    expect(
      resolveOffice(row('CITY COUNCIL MEMBER WARD 4 POS.1 FAY', 'Washington', DATE_2026), PARSE),
    ).toBe('fixture-fayetteville-council-w4-p1');
    expect(
      resolveOffice(row('City of Bryant, C.M. Ward 4, Pos. 1', 'Saline', DATE_2026), PARSE),
    ).toBe('fixture-bryant-council-w4-p1');
    expect(
      resolveOffice(row('Des Arc Alderman Ward 3 Position 2', 'Prairie', DATE_2026), PARSE),
    ).toBe('fixture-des-arc-council-w3-p2');
    expect(
      resolveOffice(row('Sherwood Council Member Ward 1 Position 1', 'Pulaski', DATE_2026), PARSE),
    ).toBe('fixture-sherwood-council-w1-p1');
    expect(
      resolveOffice(row('Little Rock City Director Ward 2', 'Pulaski', DATE_2026), PARSE),
    ).toBe('fixture-little-rock-ward-2');
    expect(
      resolveOffice(row('City of Crawfordsville, C.M., Pos. 4', 'Crittenden', DATE_2026), PARSE),
    ).toBe('fixture-crawfordsville-pos-4');
    expect(
      resolveOffice(row('HWH-Alderman-Ward 3 Position 2-At Large', 'Phillips', DATE_2026), PARSE),
    ).toBe('fixture-hwh-w3-p2');
    expect(
      resolveOffice(row('City of Conway, CC Ward Four, Pos. Two', 'Faulkner', DATE_2026), PARSE),
    ).toBe('fixture-conway-w4-p2');
    expect(
      resolveOffice(row('Searcy Council Member W-1 P-2 Searcy Ward 1', 'White', DATE_2026), PARSE),
    ).toBe('fixture-searcy-w1-p2');
    expect(
      resolveOffice(
        row('Council Member North Ward Position 2 City of Corning', 'Clay', DATE_2026),
        PARSE,
      ),
    ).toBe('fixture-corning-north-p2');
    expect(resolveOffice(row('HOT SPRINGS DIRECTOR DIST 5', 'Garland', DATE_2026), PARSE)).toBe(
      'fixture-hot-springs-dist-5',
    );
    expect(
      resolveOffice(
        row('City Council - Clarksville District 2 Position 2', 'Johnson', DATE_2026),
        PARSE,
      ),
    ).toBe('fixture-clarksville-d2-p2');

    // 1. A ward/position contest for a city whose sole council office is a multi-seat board
    //    resolves onto that board while carrying its canonical seat label.
    expect(
      resolveOfficeWithSeat(
        row('Morrilton City Council Ward 1 Position 1', 'Conway', DATE_2026),
        PARSE,
      ),
    ).toEqual({
      officeSlug: 'fixture-morrilton-council-board',
      seatLabel: 'ward-1-position-1',
    });
    // 2. A board-wide contest with no seat specifier returns null.
    expect(parseArCouncilContest('Morrilton City Council')).toBeNull();
    expect(resolveOffice(row('Morrilton City Council', 'Conway', DATE_2026), PARSE)).toBeNull();
    // 3. A ward/position contest whose specific seat is absent never falls back to the whole board.
    expect(
      resolveOffice(
        row('Fayetteville City Council Ward 2 Position 2', 'Washington', DATE_2026),
        PARSE,
      ),
    ).toBeNull();
    // 4. Even an unlabeled seats=1 council office on a whole-city districtKey never matches a specific ward/pos contest.
    const wholeBoardOnlyParse: ParseContext = {
      ...PARSE,
      offices: [
        office(
          'fixture-morrilton-unlabeled-council',
          'Morrilton city City Council',
          'city-council',
          'tiger:place:0546940',
          'census:050012',
          1,
        ),
      ],
    };
    expect(
      resolveOffice(
        row('Morrilton City Council Ward 1 Position 1', 'Conway', DATE_2026),
        wholeBoardOnlyParse,
      ),
    ).toBeNull();
  });

  it('a contest no rule places, or no single office fits, gets null', () => {
    expect(resolveOffice(row('U.S. President', null), PARSE)).toBeNull();
    expect(resolveOffice(row('CITY MAYOR SPRINGDALE', 'WASHINGTON'), PARSE)).toBeNull();
    // Two Senate classes and no election on the date: neither is picked.
    expect(resolveOffice(row('U.S. Senate', null), PARSE)).toBeNull();
    // A county office without a county.
    expect(resolveOffice(row('Circuit Clerk', null), PARSE)).toBeNull();
    // Ballot measures and non-council districts never match municipal-council.
    expect(parseArCouncilContest('ISSUE NO. 1')).toBeNull();
    expect(parseArCouncilContest('NGCWD POSITION 1 AT LARGE')).toBeNull();
    expect(parseArCouncilContest('Board of Directors Position 5 Water District')).toBeNull();
    expect(parseArCouncilContest('Board of Directors Zone 1 Dardanelle ISD')).toBeNull();
  });

  it('places legislative comma/DIST variants, comma-separated JP districts, Chief Justice Position 1, and varied municipal mayor and officer formats', () => {
    expect(
      resolveOffice(row('State Representative, District 10', 'Benton', DATE_2026), PARSE),
    ).toBe('fixture-state-house-10');
    expect(resolveOffice(row('STATE REPRESENTATIVE DIST 84', null, DATE_2026), PARSE)).toBe(
      'fixture-state-house-84',
    );
    expect(resolveOffice(row('Justice of the Peace, District 3', 'POPE'), PARSE)).toBe(
      'fixture-pope-jp-3',
    );
    expect(resolveOffice(row('Justice of the Peace District 3 dist 3', 'POPE'), PARSE)).toBe(
      'fixture-pope-jp-3',
    );
    expect(resolveOffice(row('State Supreme Court Chief Justice Position 1', null), PARSE)).toBe(
      'fixture-chief-justice',
    );
    expect(resolveOffice(row('CITY MAYOR FAYETTEVILLE', 'WASHINGTON'), PARSE)).toBe(
      'fixture-fayetteville-mayor',
    );
    expect(resolveOffice(row('City of Fayetteville, Mayor', 'WASHINGTON'), PARSE)).toBe(
      'fixture-fayetteville-mayor',
    );
    expect(resolveOffice(row('Mayor - Hazen', 'Prairie', DATE_2026), PARSE)).toBe(
      'fixture-hazen-mayor',
    );
    expect(resolveOffice(row('Hazen-Mayor', 'Prairie', DATE_2026), PARSE)).toBe(
      'fixture-hazen-mayor',
    );
    expect(resolveOffice(row('Mayor Fayetteville', 'WASHINGTON'), PARSE)).toBe(
      'fixture-fayetteville-mayor',
    );
    expect(
      resolveOffice(row('Mayor of Fayetteville City of Fayetteville', 'WASHINGTON'), PARSE),
    ).toBe('fixture-fayetteville-mayor');
    expect(resolveOffice(row('City of Fayetteville, City Clerk', 'WASHINGTON'), PARSE)).toBe(
      'fixture-fayetteville-clerk',
    );
    expect(
      resolveOffice(
        row('CITY CLERK, CITY OF FAYETTEVILLE City of Fayetteville', 'WASHINGTON'),
        PARSE,
      ),
    ).toBe('fixture-fayetteville-clerk');
    expect(
      resolveOffice(row('City Clerk-Treasurer City of Marked Tree', 'Poinsett', DATE_2026), PARSE),
    ).toBe('fixture-marked-tree-clerk');
  });

  it('ingests opaque 4-digit and UUID GetElectionList IDs keyed by (publisher, jurisdiction, eventId) without same-day overwrites', () => {
    expect(AR_ELECTION_LIST_URL).toContain('GetElectionList?cid=arkansas');
    const raw = Buffer.from(
      JSON.stringify([
        {
          id: '4211',
          electionDate: '2026-03-03',
          name: '2026 Preferential Primary Election',
          scope: 'statewide',
          isOfficial: true,
        },
        {
          id: 'a2c91b04-5f32-4411-9c12-1094e870a111',
          electionDate: '2026-03-03',
          name: '2026 Special General Election',
          scope: 'special',
          isOfficial: true,
        },
        {
          id: '11b07106-031e-4d7c-911a-d01fb473d6dd',
          electionDate: '2026-11-03',
          name: '2026 General Election',
          scope: 'statewide',
          isOfficial: true,
        },
        {
          id: '4399',
          electionDate: '2026-12-15',
          name: '2026 Special General Election - State Senate District 18',
          scope: 'district',
          isOfficial: true,
        },
      ]),
      'utf8',
    );
    const parsed = parseArElectionList(raw);
    expect(parsed).toHaveLength(4);
    expect(parsed.map((e) => [e.date, e.eventId])).toEqual([
      ['2026-03-03', '4211'],
      ['2026-03-03', 'a2c91b04-5f32-4411-9c12-1094e870a111'],
      ['2026-11-03', '11b07106-031e-4d7c-911a-d01fb473d6dd'],
      ['2026-12-15', '4399'],
    ]);
    expect(arEnrPageUrlById('4211')).toBe('https://arkansas.tally-enr.com/#election=4211');

    // Reconciling a later snapshot preserves both March 3 events and flags title changes on Nov 3.
    const updated = parseArElectionList([
      ...parsed.filter((e) => e.eventId !== '11b07106-031e-4d7c-911a-d01fb473d6dd'),
      {
        id: '11b07106-031e-4d7c-911a-d01fb473d6dd',
        electionDate: '2026-11-03',
        name: '2026 General Election and Nonpartisan Judicial Runoff',
        scope: 'statewide',
        isOfficial: true,
      },
    ]);
    const reconciled = reconcileArElectionList(parsed, updated);
    expect(reconciled.byDate.get('2026-03-03')).toHaveLength(2);
    expect(reconciled.byDate.get('2026-12-01')).toBeUndefined();
    expect(reconciled.changedTitlesOrScopes).toHaveLength(1);
    expect(reconciled.changedTitlesOrScopes[0]).toMatchObject({
      key: arEventKey({
        publisher: 'enr-results-api.totalresults.com',
        jurisdiction: 'arkansas',
        eventId: '11b07106-031e-4d7c-911a-d01fb473d6dd',
      }),
      previousTitle: '2026 General Election',
      currentTitle: '2026 General Election and Nonpartisan Judicial Runoff',
    });
  });

  it('extracts single-candidate certified winners (including unopposed mayors) and keeps zero-filer seats open without labeling them vacant', () => {
    const res = extractArSingleCandidateContests([
      {
        contestName: 'City of Sampletown Mayor',
        jurisdictionText: 'Greene',
        districtText: 'Sampletown',
        partyText: null,
        electionLabel: '2026 General Election',
        magnitude: 1,
        writeInTotal: 0,
        candidates: [{ name: 'Mayor Avery Vance', partyText: null, votes: 412, writeIn: false }],
      },
      {
        contestName: 'City of Sampletown Alderman Ward 1 Position 1',
        jurisdictionText: 'Greene',
        districtText: 'Ward 1 Position 1',
        partyText: null,
        electionLabel: '2026 General Election',
        magnitude: 1,
        writeInTotal: 0,
        candidates: [
          { name: 'Council Member Jordan Mercer', partyText: null, votes: 380, writeIn: false },
        ],
      },
      {
        contestName: 'City of Sampletown Alderman Ward 2 Position 2',
        jurisdictionText: 'Greene',
        districtText: 'Ward 2 Position 2',
        partyText: null,
        electionLabel: '2026 General Election',
        magnitude: 1,
        writeInTotal: 0,
        candidates: [{ name: 'No Candidate Filed', partyText: null, votes: 0, writeIn: false }],
      },
      {
        contestName: 'City of Sampletown Alderman Ward 3 Position 1',
        jurisdictionText: 'Greene',
        districtText: 'Ward 3 Position 1',
        partyText: null,
        electionLabel: '2026 General Election',
        magnitude: 1,
        writeInTotal: 0,
        candidates: [
          { name: 'Elena Brooks', partyText: null, votes: 240, writeIn: false },
          { name: 'Devon Caldwell', partyText: null, votes: 195, writeIn: false },
        ],
      },
      {
        contestName: 'Issue No. 1 Sales and Use Tax',
        jurisdictionText: 'Greene',
        districtText: null,
        partyText: null,
        electionLabel: '2026 General Election',
        magnitude: 1,
        writeInTotal: 0,
        candidates: [{ name: 'FOR', partyText: null, votes: 900, writeIn: false }],
      },
    ]);

    expect(res.mayorCount).toBe(1);
    expect(res.winners).toHaveLength(2);
    expect(res.winners[0]).toMatchObject({
      candidateName: 'Avery Vance',
      isMayor: true,
      termStart: '2027-01-01',
    });
    expect(res.winners[1]).toMatchObject({
      candidateName: 'Jordan Mercer',
      isMayor: false,
      termStart: '2027-01-01',
    });
    expect(res.unfiledContests).toEqual([
      {
        contest: 'City of Sampletown Alderman Ward 2 Position 2',
        district: 'Ward 2 Position 2',
        county: 'Greene',
        reason: 'no_candidate_filed',
      },
    ]);
  });
});
