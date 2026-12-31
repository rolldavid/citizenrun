// The export store of the state results exports: one export per site of a date for a county
// source, each state's exports of a source that serves several states under that state's own key,
// the tallies of a date's exports cached together, and the certified status an export states
// (amendment A1). The exports are made-up fixtures.
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../../env.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { NO_FETCHER, createRunContext } from '../../lib/runner.ts';
import type { RunContext } from '../../lib/runner.ts';
import { storedZip } from '../../lib/zip.fixtures.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  CANDIDATE_NAME_MAX,
  CONTEST_NAME_MAX,
  ExportSidecarSchema,
  TalliesFileSchema,
  carriesLabel,
  downloadExport,
  exportKey,
  exportKeyParts,
  exportsByDate,
  listStoredExports,
  readDateTallies,
  readTallies,
  statesCertified,
  storeIdOf,
  verifiedAtOf,
} from './store.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, ResultsState, StateResultsSource, StoredExport } from './types.ts';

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

const DATE = '2022-11-08';

function context(bucket: DataBucket): RunContext {
  return createRunContext({
    env: ENV,
    now: new Date('2026-12-14T12:00:00.000Z'),
    bucket,
    fetcher: NO_FETCHER,
    log: captureLogger().log,
  });
}

/** A made-up tally per export: the contest is named by the export's text. */
function tallyOf(text: string): ContestTally {
  return {
    contestName: text,
    jurisdictionText: null,
    districtText: null,
    partyText: null,
    electionLabel: null,
    magnitude: 1,
    candidates: [{ name: 'Fixture Candidate', partyText: null, votes: 1, writeIn: false }],
    writeInTotal: 0,
  };
}

/** A made-up source whose export is its contest's name as text; `bad` fails to parse. */
function fakeSource(
  id: 'clarity-enr' | 'enhanced-voting',
  opts: {
    several?: boolean;
    label?: string | null;
    parses?: { n: number };
    state?: ResultsState;
  } = {},
): StateResultsSource {
  return {
    id,
    state: opts.state ?? 'PA',
    status: 'export',
    resolver: 'inventory',
    certifiedLabel: opts.label ?? null,
    ...(opts.several === true ? { severalPerDate: true } : {}),
    parserVersion: 1,
    listDates: () => Promise.resolve([]),
    fetchDate: () => Promise.resolve(null),
    parse(raw) {
      if (opts.parses !== undefined) opts.parses.n += 1;
      const text = Buffer.from(raw).toString('utf8');
      if (text === 'bad') return Promise.reject(new ResultsFormatError(id, 'not of its format'));
      return Promise.resolve([tallyOf(text)]);
    },
  };
}

/** Stores `body` as `file` of `id`'s export of DATE in `state` (PA by default), downloaded on `downloadedOn`. */
async function store(
  bucket: DataBucket,
  id: 'clarity-enr' | 'enhanced-voting',
  file: string,
  downloadedOn: string,
  body: string,
  state: ResultsState = 'PA',
): Promise<string> {
  const key = exportKey({ id, state }, DATE, downloadedOn, file);
  const written = await bucket.putBytes(key, Buffer.from(body, 'utf8'), 'application/octet-stream');
  await bucket.putJson(
    `${key}.json`,
    {
      url: `https://example.test/${file}`,
      fetched_at: `${downloadedOn}T12:00:00.000Z`,
      sha256: written.sha256,
      etag: null,
      last_modified: null,
      bytes: written.bytes,
    },
    ExportSidecarSchema,
  );
  return key;
}

describe('listStoredExports', () => {
  it('a county source keeps the newest download of each site of a date', async () => {
    const bucket = createMemoryBucket();
    await store(bucket, 'clarity-enr', '42001-detail.zip', '2022-11-10', 'A old');
    await store(bucket, 'clarity-enr', '42001-detail.zip', '2022-11-20', 'A new');
    // Not modified on the later download: its earlier copy stands.
    await store(bucket, 'clarity-enr', '42003-detail.zip', '2022-11-10', 'B');
    const ctx = context(bucket);
    const several = await listStoredExports(ctx, fakeSource('clarity-enr', { several: true }));
    expect(several.map((s) => s.objectKey)).toEqual([
      'datasets/pa-clarity-enr-20221108/2022-11-20/42001-detail.zip',
      'datasets/pa-clarity-enr-20221108/2022-11-10/42003-detail.zip',
    ]);
    // A source with one export per date keeps the newest download of the date.
    const one = await listStoredExports(ctx, fakeSource('clarity-enr'));
    expect(one.map((s) => s.objectKey)).toEqual([
      'datasets/pa-clarity-enr-20221108/2022-11-20/42001-detail.zip',
    ]);
    expect([...exportsByDate(several).keys()]).toEqual([DATE]);
  });

  it('an export that is itself JSON is not taken for a sidecar', async () => {
    const bucket = createMemoryBucket();
    await store(bucket, 'enhanced-voting', '06067-2022-General-data.json', '2022-12-09', 'A');
    const stored = await listStoredExports(
      context(bucket),
      fakeSource('enhanced-voting', { several: true }),
    );
    expect(stored.map((s) => s.objectKey)).toEqual([
      'datasets/pa-enhanced-voting-20221108/2022-12-09/06067-2022-General-data.json',
    ]);
  });

  it("a source of several states lists only its own state's exports", async () => {
    const bucket = createMemoryBucket();
    // One file name in two states, on one election date and one download date.
    await store(bucket, 'enhanced-voting', 'state-nov2022-data.json', '2022-11-20', 'WA', 'WA');
    await store(bucket, 'enhanced-voting', 'state-nov2022-data.json', '2022-11-20', 'ID', 'ID');
    await store(bucket, 'clarity-enr', '42125-1001-detailxml.zip', '2022-11-20', 'PA', 'PA');
    await store(bucket, 'clarity-enr', '48477-1001-detailxml.zip', '2022-11-20', 'TX', 'TX');
    const ctx = context(bucket);
    for (const [id, state, body] of [
      ['enhanced-voting', 'WA', 'WA'],
      ['enhanced-voting', 'ID', 'ID'],
      ['clarity-enr', 'PA', 'PA'],
      ['clarity-enr', 'TX', 'TX'],
    ] as const) {
      const source = fakeSource(id, { several: true, state });
      const stored = await listStoredExports(ctx, source);
      expect(stored.map((s) => exportKeyParts(s.objectKey)?.storeId)).toEqual([
        `${state.toLowerCase()}-${id}`,
      ]);
      const { read } = await readDateTallies(ctx, source, DATE, stored);
      expect(read.map((r) => r.tallies[0]?.contestName)).toEqual([body]);
    }
    // Nothing is listed for a state with no export of its own.
    expect(
      await listStoredExports(ctx, fakeSource('enhanced-voting', { several: true, state: 'FL' })),
    ).toEqual([]);
    expect(
      await listStoredExports(ctx, fakeSource('clarity-enr', { several: true, state: 'IL' })),
    ).toEqual([]);
  });

  it('a key stored under the dataset id that named no state is not listed', async () => {
    const bucket = createMemoryBucket();
    const key = 'datasets/enhanced-voting-20221108/2022-11-20/53021-nov2022-data.json';
    const written = await bucket.putBytes(key, Buffer.from('WA'), 'application/json');
    await bucket.putJson(
      `${key}.json`,
      {
        url: 'https://example.test/x',
        fetched_at: '2022-11-20T12:00:00.000Z',
        sha256: written.sha256,
        etag: null,
        last_modified: null,
        bytes: written.bytes,
      },
      ExportSidecarSchema,
    );
    for (const state of ['WA', 'ID'] as const) {
      expect(
        await listStoredExports(
          context(bucket),
          fakeSource('enhanced-voting', { several: true, state }),
        ),
      ).toEqual([]);
    }
  });
});

describe('storeIdOf', () => {
  it("a state's own source keeps its id; a source of several states takes the state's code", () => {
    expect(storeIdOf({ id: 'wa-results', state: 'WA' })).toBe('wa-results');
    expect(storeIdOf({ id: 'ca-county-results', state: 'CA' })).toBe('ca-county-results');
    expect(storeIdOf({ id: 'md-sbe-results-dem', state: 'MD' })).toBe('md-sbe-results-dem');
    expect(storeIdOf({ id: 'clarity-enr', state: 'IL' })).toBe('il-clarity-enr');
    expect(storeIdOf({ id: 'enhanced-voting', state: 'WA' })).toBe('wa-enhanced-voting');
    expect(exportKey({ id: 'enhanced-voting', state: 'ID' }, DATE, '2022-11-20', 'x.json')).toBe(
      'datasets/id-enhanced-voting-20221108/2022-11-20/x.json',
    );
    expect(exportKeyParts('datasets/id-enhanced-voting-20221108/2022-11-20/x.json')).toEqual({
      storeId: 'id-enhanced-voting',
      date: DATE,
      download: '2022-11-20',
      file: 'x.json',
    });
    expect(exportKeyParts('pipeline-state/results/ID/2022-11-08.json.gz')).toBeNull();
  });
});

describe('readDateTallies', () => {
  it('reads every export of the date once, caches them together and keeps the other sources', async () => {
    const bucket = createMemoryBucket();
    await store(bucket, 'clarity-enr', '42001-detail.zip', '2022-11-10', 'A');
    await store(bucket, 'clarity-enr', '42003-detail.zip', '2022-11-10', 'B');
    await store(bucket, 'enhanced-voting', '42005-data.json', '2022-11-10', 'C');
    const ctx = context(bucket);
    const parses = { n: 0 };
    const county = fakeSource('clarity-enr', { several: true, parses });
    const other = fakeSource('enhanced-voting', { several: true, parses });
    const exports = await listStoredExports(ctx, county);
    const first = await readDateTallies(ctx, county, DATE, exports);
    expect(first.read.map((r) => r.tallies[0]?.contestName)).toEqual(['A', 'B']);
    await readDateTallies(ctx, other, DATE, await listStoredExports(ctx, other));
    expect(parses.n).toBe(3);
    // Both sources' entries sit in the date's one file; a second read parses nothing.
    const again = await readDateTallies(ctx, county, DATE, exports);
    expect(parses.n).toBe(3);
    expect(again.read).toEqual(first.read);
    const file = TalliesFileSchema.parse(
      JSON.parse(
        gunzipSync(
          (await bucket.getBytes('pipeline-state/results/PA/2022-11-08.json.gz')) ??
            new Uint8Array(),
        ).toString('utf8'),
      ),
    );
    expect(file.exports.map((e) => [e.source_id, e.object_key.split('/').at(-1)])).toEqual([
      ['clarity-enr', '42001-detail.zip'],
      ['clarity-enr', '42003-detail.zip'],
      ['enhanced-voting', '42005-data.json'],
    ]);
    // A new parser version parses again.
    await readDateTallies(ctx, { ...county, parserVersion: 2 }, DATE, exports);
    expect(parses.n).toBe(5);
  });

  it('an export not of its format is listed and the others are read', async () => {
    const bucket = createMemoryBucket();
    await store(bucket, 'clarity-enr', '42001-detail.zip', '2022-11-10', 'A');
    await store(bucket, 'clarity-enr', '42003-detail.zip', '2022-11-10', 'bad');
    const ctx = context(bucket);
    const county = fakeSource('clarity-enr', { several: true });
    const exports = await listStoredExports(ctx, county);
    const { read, failed } = await readDateTallies(ctx, county, DATE, exports);
    expect(read.map((r) => r.tallies[0]?.contestName)).toEqual(['A']);
    expect(failed.map((f) => f.stored.objectKey.split('/').at(-1))).toEqual(['42003-detail.zip']);
    // One export read alone rejects when it is not of its format.
    const bad = exports.find((s) => s.objectKey.endsWith('42003-detail.zip')) as StoredExport;
    await expect(readTallies(ctx, county, bad)).rejects.toThrow(ResultsFormatError);
  });

  it('accepts optional jointContestKey in ContestTallySchema and caches it cleanly', async () => {
    const bucket = createMemoryBucket();
    await store(bucket, 'clarity-enr', '30001-joint.html', '2022-11-10', 'MT', 'MT');
    const source: StateResultsSource = {
      ...fakeSource('clarity-enr', { state: 'MT' }),
      parse: () =>
        Promise.resolve([
          {
            ...tallyOf('Clerk and Recorder'),
            jointContestKey: 'Clerk and Recorder / Surveyor',
          },
          {
            ...tallyOf('Surveyor'),
            jointContestKey: 'Clerk and Recorder / Surveyor',
          },
        ]),
    };
    const ctx = context(bucket);
    const exports = await listStoredExports(ctx, source);
    const first = await readDateTallies(ctx, source, DATE, exports);
    expect(first.failed).toEqual([]);
    expect(first.read[0]?.tallies.map((t) => [t.contestName, t.jointContestKey])).toEqual([
      ['Clerk and Recorder', 'Clerk and Recorder / Surveyor'],
      ['Surveyor', 'Clerk and Recorder / Surveyor'],
    ]);
    // Cache hit reads back jointContestKey without re-parsing.
    const second = await readDateTallies(ctx, source, DATE, exports);
    expect(second.read[0]?.tallies[0]?.jointContestKey).toBe('Clerk and Recorder / Surveyor');
  });

  it('holds individual contests whose name exceeds 500 chars with a structured warning instead of failing the state', async () => {
    const bucket = createMemoryBucket();
    await store(bucket, 'clarity-enr', '17001-ballot.csv', '2022-11-10', 'IL', 'IL');
    const longName = `Referendum ${'X'.repeat(CONTEST_NAME_MAX + 50)}`;
    const source: StateResultsSource = {
      ...fakeSource('clarity-enr', { state: 'IL' }),
      parse: () =>
        Promise.resolve([tallyOf('County Clerk'), tallyOf(longName), tallyOf('Sheriff')]),
    };
    const captured = captureLogger();
    const ctx = createRunContext({
      env: ENV,
      now: new Date('2026-12-14T12:00:00.000Z'),
      bucket,
      fetcher: NO_FETCHER,
      log: captured.log,
    });
    const exports = await listStoredExports(ctx, source);
    const result = await readDateTallies(ctx, source, DATE, exports);
    expect(result.failed).toEqual([]);
    expect(result.read[0]?.tallies.map((t) => t.contestName)).toEqual(['County Clerk', 'Sheriff']);
    expect(
      captured.lines.some(
        (line) =>
          line.parsed['level'] === 'warn' &&
          line.parsed['event'] === 'results_export.contest_name_too_long' &&
          line.parsed['state'] === 'IL' &&
          line.parsed['held'] === 1 &&
          line.parsed['max_length'] === CONTEST_NAME_MAX,
      ),
    ).toBe(true);
  });

  it('drops a contest with a >300-char candidate name with hash warning and fails red when >2 in 100 contests are skipped', async () => {
    const bucket = createMemoryBucket();
    await store(bucket, 'clarity-enr', 'mt-results.csv', '2026-12-28', 'mt-body', 'MT');
    const badCandidateName = `Candidate ${'X'.repeat(400)}`;
    const badContest: ContestTally = {
      ...tallyOf('Ballot Measure Corrupted Row'),
      candidates: [{ name: badCandidateName, partyText: null, votes: 12, writeIn: false }],
    };
    const goodContests = Array.from({ length: 99 }, (_, i) => tallyOf(`District ${String(i + 1)}`));
    const source: StateResultsSource = {
      ...fakeSource('clarity-enr', { state: 'MT' }),
      parse: () => Promise.resolve([...goodContests, badContest]),
    };
    const captured = captureLogger();
    const ctx = createRunContext({
      env: ENV,
      now: new Date('2026-12-29T12:00:00.000Z'),
      bucket,
      fetcher: NO_FETCHER,
      log: captured.log,
    });
    const exports = await listStoredExports(ctx, source);
    const okResult = await readDateTallies(ctx, source, DATE, exports);
    expect(okResult.failed).toEqual([]);
    expect(okResult.read[0]?.tallies).toHaveLength(99);
    // Never truncates the oversized candidate name; leaves the whole contest out.
    expect(
      okResult.read[0]?.tallies.some((t) => t.contestName === 'Ballot Measure Corrupted Row'),
    ).toBe(false);
    expect(
      captured.lines.some(
        (line) =>
          line.parsed['level'] === 'warn' &&
          line.parsed['event'] === 'results_export.contest_skipped' &&
          typeof line.parsed['item_hash'] === 'string' &&
          /^[0-9a-f]{16}$/u.test(line.parsed['item_hash']),
      ),
    ).toBe(true);

    // More than 2 skipped contests in 100 must turn the export red.
    const bucketRed = createMemoryBucket();
    await store(bucketRed, 'clarity-enr', 'mt-red.csv', '2026-12-28', 'mt-red', 'MT');
    const threeBad: ContestTally[] = [1, 2, 3].map((n) => ({
      ...tallyOf(`Bad ${String(n)}`),
      countyVotes: [
        {
          county: 'Fixture',
          candidates: [{ name: `Merged ${'Y'.repeat(350)}`, votes: 5 }],
        },
      ],
    }));
    const redSource: StateResultsSource = {
      ...fakeSource('clarity-enr', { state: 'MT' }),
      parse: () => Promise.resolve([...goodContests.slice(0, 97), ...threeBad]),
    };
    const redCtx = createRunContext({
      env: ENV,
      now: new Date('2026-12-29T12:00:00.000Z'),
      bucket: bucketRed,
      fetcher: NO_FETCHER,
      log: captureLogger().log,
    });
    const redExports = await listStoredExports(redCtx, redSource);
    const redResult = await readDateTallies(redCtx, redSource, DATE, redExports);
    expect(redResult.failed).toHaveLength(1);
    expect(redResult.failed[0]?.error).toBeInstanceOf(ResultsFormatError);
  });

  it('quarantines a single malformed contest (such as >300-char candidate name) with a structured warning instead of crashing the state', async () => {
    const bucket = createMemoryBucket();
    await store(bucket, 'clarity-enr', '30047-ballot.html', '2026-11-10', 'MT', 'MT');
    const badCandidateName = `FOR fire services ${'detail '.repeat(50)}`;
    expect(badCandidateName.length).toBeGreaterThan(CANDIDATE_NAME_MAX);
    const source: StateResultsSource = {
      ...fakeSource('clarity-enr', { state: 'MT' }),
      parse: () =>
        Promise.resolve([
          tallyOf('County Commissioner'),
          {
            ...tallyOf('REVISED FIRE SERVICES (SUB-OPTION 5)'),
            candidates: [
              { name: 'FOR keeping existing system', partyText: null, votes: 100, writeIn: false },
              { name: badCandidateName, partyText: null, votes: 200, writeIn: false },
            ],
          },
          tallyOf('Sheriff'),
        ]),
    };
    const captured = captureLogger();
    const ctx = createRunContext({
      env: ENV,
      now: new Date('2026-12-29T12:00:00.000Z'),
      bucket,
      fetcher: NO_FETCHER,
      log: captured.log,
    });
    const exports = await listStoredExports(ctx, source);
    const result = await readDateTallies(ctx, source, DATE, exports);
    expect(result.failed).toEqual([]);
    expect(result.read[0]?.tallies.map((t) => t.contestName)).toEqual([
      'County Commissioner',
      'Sheriff',
    ]);
    expect(
      captured.lines.some(
        (line) =>
          line.parsed['level'] === 'warn' &&
          line.parsed['event'] === 'results_export.contest_quarantined' &&
          line.parsed['state'] === 'MT' &&
          line.parsed['quarantined'] === 1 &&
          line.parsed['first_issue_path'] === 'candidates.1.name' &&
          line.parsed['first_issue_code'] === 'too_big',
      ),
    ).toBe(true);
    // Single-export readTallies also succeeds without throwing a ZodError.
    const firstExport = exports[0];
    expect(firstExport).toBeDefined();
    if (firstExport !== undefined) {
      const single = await readTallies(ctx, source, firstExport);
      expect(single.map((t) => t.contestName)).toEqual(['County Commissioner', 'Sheriff']);
    }
  });

  it('accepts noBallotCandidate tallies without failing strict ContestTallySchema validation', async () => {
    const bucket = createMemoryBucket();
    const key = exportKey(
      { id: 'nj-county-results', state: 'NJ' },
      DATE,
      '2026-12-31',
      'sussex.pdf',
    );
    await bucket.putBytes(key, Buffer.from('stub'), 'application/pdf');
    await bucket.putJson(
      `${key}.json`,
      {
        url: 'https://example.test/sussex.pdf',
        fetched_at: '2026-12-31T00:00:00.000Z',
        sha256: 'a'.repeat(64),
        etag: null,
        last_modified: null,
        bytes: 4,
      },
      ExportSidecarSchema,
    );
    const source: StateResultsSource = {
      ...fakeSource('clarity-enr', { state: 'NJ' }),
      id: 'nj-county-results',
      parse: () =>
        Promise.resolve([
          {
            contestName: 'Membership to BOE - Kittatinny Rgnl HS / Fredon Township',
            jurisdictionText: 'Sussex County',
            districtText: null,
            partyText: null,
            electionLabel: '2026 General Election',
            magnitude: 1,
            candidates: [],
            writeInTotal: 14,
            noBallotCandidate: true,
          },
        ]),
    };
    const ctx = createRunContext({
      env: ENV,
      now: new Date('2026-12-31T12:00:00.000Z'),
      bucket,
      fetcher: NO_FETCHER,
      log: captureLogger().log,
    });
    const exports = await listStoredExports(ctx, source);
    const result = await readDateTallies(ctx, source, DATE, exports);
    expect(result.failed).toEqual([]);
    expect(result.read).toHaveLength(1);
    expect(result.read[0]?.tallies[0]?.noBallotCandidate).toBe(true);
  });
});

describe('statesCertified', () => {
  const stored: StoredExport = {
    date: DATE,
    objectKey: 'datasets/pa-clarity-enr-20221108/2022-11-10/x',
    url: 'https://example.test/x',
    sha256: '0'.repeat(64),
    etag: null,
    lastModified: null,
    fetchedAt: '2022-11-10T12:00:00.000Z',
  };

  it("the source's recorded label, in the bytes or in a file of the archive", async () => {
    const labelled = fakeSource('clarity-enr', { label: 'Official Results' });
    const text = Buffer.from('<ElectionName>2022 General - Official Results</ElectionName>');
    expect(await statesCertified(labelled, stored, text)).toBe(true);
    const zip = storedZip([
      { name: 'summary.csv', data: Buffer.from('a,b') },
      { name: 'detail.xml', data: text },
    ]);
    expect(await statesCertified(labelled, stored, new Uint8Array(zip))).toBe(true);
    expect(await carriesLabel('clarity-enr', new Uint8Array(zip), 'official results')).toBe(false);
    // No label recorded: the export states nothing.
    expect(await statesCertified(fakeSource('clarity-enr'), stored, text)).toBe(false);
  });

  it("a source's own reading of the export wins over its label", async () => {
    const own: StateResultsSource = {
      ...fakeSource('enhanced-voting', { label: 'Official Results' }),
      certifiedStored: () => Promise.resolve(false),
    };
    expect(await statesCertified(own, stored, Buffer.from('Official Results', 'utf8'))).toBe(false);
  });
});

describe('downloadExport verification tracking on HTTP 304', () => {
  it('records verified_at on the existing sidecar when the host answers not_modified', async () => {
    const bucket = createMemoryBucket();
    const source = fakeSource('clarity-enr');
    const url = 'https://example.test/results.csv';
    const key = exportKey(source, DATE, '2026-12-28', 'results.csv');
    const written = await bucket.putBytes(key, Buffer.from('A', 'utf8'), 'text/csv');
    await bucket.putJson(
      `${key}.json`,
      {
        url,
        fetched_at: '2026-12-28T12:00:00.000Z',
        sha256: written.sha256,
        etag: '"v1"',
        last_modified: null,
        bytes: written.bytes,
      },
      ExportSidecarSchema,
    );
    const [previous] = await listStoredExports(context(bucket), source);
    expect(previous).toBeDefined();
    expect(previous?.verifiedAt).toBeUndefined();

    const notModifiedFetcher: Fetcher = {
      fetch: () => Promise.reject(new Error('unused')),
      download: () => Promise.resolve({ kind: 'not_modified', finalUrl: url }),
      stream: () => Promise.reject(new Error('unused')),
    };
    const nextCtx = createRunContext({
      env: ENV,
      now: new Date('2026-12-29T14:00:00.000Z'),
      bucket,
      fetcher: notModifiedFetcher,
      log: captureLogger().log,
    });
    const result = await downloadExport(nextCtx, source, {
      date: DATE,
      url,
      fileName: 'results.csv',
      previous: previous ?? null,
    });
    expect(result).toBeNull();

    const [updated] = await listStoredExports(nextCtx, source);
    expect(updated?.fetchedAt).toBe('2026-12-28T12:00:00.000Z');
    expect(updated?.verifiedAt).toBe('2026-12-29T14:00:00.000Z');
    expect(updated !== undefined ? verifiedAtOf(updated) : null).toBe('2026-12-29T14:00:00.000Z');
  });
});
