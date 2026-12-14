// TEST-records-local, the stage cases: `runRecordsLocal` over the saved Seattle replies and the
// made-up fixture-city meeting, served by a scripted fetcher on a memory bucket kept across runs,
// with the fixture people published as a full bundle and the fixture data tree of
// `__fixtures__/local/`.
import { gunzipSync } from 'node:zlib';
import { splitTagDocument } from '@citizenrun/ai';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { Answer } from '../__fixtures__/s09/zz-s09.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { LoadedRecordsFiles } from '../lib/data-files.ts';
import { readStageMeta, readStageRows } from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  JSON_TYPE,
  LOCAL_NOW,
  fixtureBody,
  fromReplies,
  legistarJson,
  legistarText,
  seattleReplies,
} from './__fixtures__/local/zz-local.ts';
import {
  MATTER_500_TEXT,
  fixtureCityReplies,
  person,
  publishLocalPeople,
  readyState,
  seedClients,
  stageHarness,
  stageRoot,
} from './__fixtures__/local/zz-local-stage.ts';
import { bodyCoverage } from './bodies.ts';
import { readPreviousReport } from './io.ts';
import {
  LOCAL_STAGE,
  LocalScopeError,
  localTagJobs,
  readLocalOutput,
  runRecordsLocal,
} from './local.ts';
import type { LocalOutput } from './local.ts';
import { readClientsState } from './local-state.ts';
import { FullBundleMissingError } from './own-words-people.ts';
import {
  LocalSourceItemRowSchema,
  LocalSourceVoteRowSchema,
  RECORDS_INGEST_FILES,
} from './rows.ts';

const CITY = 'legistar:fixture-city';
const SEATTLE = 'legistar:seattle';
const { files } = stageRoot();

type Errors = Record<string, { status: number; body: string }>;

async function errorAnswer(name: string): Promise<Answer> {
  const errors = JSON.parse(await legistarText('zz-errors.json')) as Errors;
  const error = errors[name];
  if (error === undefined) throw new Error(`no fixture error ${name}`);
  return { body: error.body, contentType: JSON_TYPE, status: error.status };
}

function plusDays(instant: string, days: number): string {
  return new Date(Date.parse(instant) + days * 86_400_000).toISOString();
}

/** The output of `state`, which the test expects to exist. */
async function output(ctx: RunContext, state: string): Promise<LocalOutput> {
  const out = await readLocalOutput(ctx, state);
  if (out === null) throw new Error(`no local output for ${state}`);
  return out;
}

async function sourceRows(ctx: RunContext, state: string) {
  const items = [];
  for await (const row of readStageRows(
    ctx.bucket,
    LOCAL_STAGE,
    state,
    RECORDS_INGEST_FILES.sourceItems,
    LocalSourceItemRowSchema,
  )) {
    items.push(row);
  }
  const votes = [];
  for await (const row of readStageRows(
    ctx.bucket,
    LOCAL_STAGE,
    state,
    RECORDS_INGEST_FILES.sourceVotes,
    LocalSourceVoteRowSchema,
  )) {
    votes.push(row);
  }
  return { items, votes };
}

function bodyRows(out: LocalOutput, body: string) {
  return {
    rollCalls: out.rollCalls.filter((row) => row.body_key === body),
    memberVotes: out.memberVotes.filter((row) => row.roll_call_key.startsWith(`${body}:`)),
    service: out.service.filter((row) => row.body_key === body),
    measures: out.measures.filter((row) => row.body_key === body),
    versions: out.versions.filter((row) => row.measure_key.startsWith(`${body}:`)),
    selection: out.selection.filter((row) => row.body_key === body),
  };
}

function statusOf(out: LocalOutput, body: string) {
  const row = out.bodyStatus.find((entry) => entry.body_key === body);
  if (row === undefined) throw new Error(`no status row for ${body}`);
  return row;
}

/** The stage's own `stage.done` line of a state (the one with counts; the runner's has fileRows). */
function doneLine(lines: readonly { parsed: Record<string, unknown> }[], state: string) {
  return lines
    .map((line) => line.parsed)
    .find((line) => line['event'] === 'stage.done' && line['state'] === state && 'clients' in line);
}

/** A first run of the fixture city at LOCAL_NOW on a new bucket. */
async function cityFirstRun(opts: { files?: LoadedRecordsFiles } = {}) {
  const bucket = createMemoryBucket();
  const first = stageHarness(bucket, fromReplies(fixtureCityReplies()));
  await publishLocalPeople(bucket);
  await seedClients(first.ctx, { 'fixture-city': readyState('1') });
  const result = await runRecordsLocal(first.ctx, { states: ['ZZ'], files: opts.files ?? files() });
  return { bucket, first, result };
}

describe('runRecordsLocal (TEST-records-local)', () => {
  it('a saved Seattle meeting runs end to end', async () => {
    const bucket = createMemoryBucket();
    const h = stageHarness(bucket, fromReplies(await seattleReplies()));
    await publishLocalPeople(bucket);
    await seedClients(h.ctx, { seattle: readyState('138') });
    const result = await runRecordsLocal(h.ctx, { states: ['WA'], files: files() });
    expect(result.checks).toEqual([{ name: 'local_output:WA', passed: true, detail: 'done' }]);
    const out = await output(h.ctx, 'WA');
    expect(statusOf(out, SEATTLE)).toMatchObject({ status: 'ok', reason: null });
    const split = out.rollCalls.find((row) => row.source_key === 'legistar:seattle:81003');
    expect(split).toMatchObject({ kind: 'passage', measure_key: 'legistar:seattle:17002' });
    expect(out.selection).toContainEqual(
      expect.objectContaining({
        measure_key: 'legistar:seattle:17002',
        selected: true,
        basis: 'local_dissent',
      }),
    );
    const version = out.versions.find((row) => row.measure_key === 'legistar:seattle:17002');
    expect(version?.text_sha256).toMatch(/^[0-9a-f]{64}$/);
    const doc = await bucket.getBytes(bucketKeys.textCache(version?.text_sha256 ?? ''));
    expect(doc).not.toBeNull();
    const parts = splitTagDocument(gunzipSync(doc ?? new Uint8Array()).toString('utf8'));
    expect(parts.title).toBe('Fixture matter 3');
    expect(parts.text).toContain('Fixture text 1.');
    // No WA alias table: no vote links, and every name of the saved Votes reply is queued.
    expect(out.memberVotes).toEqual([]);
    expect(out.service).toEqual([]);
    const saved = (await legistarJson('zz-seattle-votes-split.json')) as {
      VotePersonName: string;
    }[];
    const queued = new Set(out.personMatches.map((row) => row.source_name));
    for (const { VotePersonName } of saved) {
      expect(queued).toContain(VotePersonName);
    }
    const state = await readClientsState(h.ctx);
    expect(state.clients['seattle']).toMatchObject({
      main_body_id: '138',
      processed_on: '2025-12-20',
      head_marks: [{ event_id: '6501', last_modified: '2025-12-10T22:05:41.200Z' }],
    });
  });

  it('a client returning HTTP 500 is not a client', async () => {
    const bucket = createMemoryBucket();
    const notClient = await errorAnswer('not_client');
    const h = stageHarness(bucket, () => notClient);
    await publishLocalPeople(bucket);
    await seedClients(h.ctx, { seattle: readyState('138') });
    const result = await runRecordsLocal(h.ctx, { states: ['WA'], files: files() });
    // A client's failure is never a failed check of the stage.
    expect(result.checks.every((check) => check.passed)).toBe(true);
    const out = await output(h.ctx, 'WA');
    expect(statusOf(out, SEATTLE)).toMatchObject({ status: 'failed', reason: 'not_a_client' });
    expect(bodyRows(out, SEATTLE)).toEqual({
      rollCalls: [],
      memberVotes: [],
      service: [],
      measures: [],
      versions: [],
      selection: [],
    });
    expect(out.personMatches).toEqual([]);
  });

  it("a failing client's body becomes no_vote_data", async () => {
    const { bucket, first } = await cityFirstRun();
    const before = await output(first.ctx, 'ZZ');
    expect(bodyRows(before, CITY).rollCalls.length).toBeGreaterThan(0);
    const sourceBefore = await sourceRows(first.ctx, 'ZZ');
    expect(sourceBefore.items.length).toBeGreaterThan(0);

    const badGateway = await errorAnswer('bad_gateway');
    const second = stageHarness(bucket, () => badGateway);
    const result = await runRecordsLocal(second.ctx, { states: ['ZZ'], files: files() });
    expect(result.checks.every((check) => check.passed)).toBe(true);
    const out = await output(second.ctx, 'ZZ');
    const status = statusOf(out, CITY);
    expect(status).toMatchObject({ status: 'failed', reason: 'adapter_error' });
    expect(bodyRows(out, CITY)).toEqual({
      rollCalls: [],
      memberVotes: [],
      service: [],
      measures: [],
      versions: [],
      selection: [],
    });
    expect(out.personMatches).toEqual([]);
    const failure = status.reason === null ? null : { reason: status.reason };
    expect(bodyCoverage(fixtureBody(CITY), { rollCallsWithMemberVotes: 0, failure })).toEqual({
      coverage: 'no_vote_data',
      reason: 'adapter_error',
    });
    // The snapshot stays, so a recovered client needs no new backfill.
    expect(await sourceRows(second.ctx, 'ZZ')).toEqual(sourceBefore);
  });

  it('a client not refreshed for 16 days fails with not_refreshed; for 14 days it keeps its rows', async () => {
    const { bucket, first } = await cityFirstRun();
    const before = await output(first.ctx, 'ZZ');
    for (const [days, kept] of [
      [14, true],
      [16, false],
    ] as const) {
      const later = stageHarness(
        bucket,
        fromReplies(fixtureCityReplies()),
        plusDays(LOCAL_NOW, days),
      );
      // No request is allowed, so the head pass cannot complete.
      await runRecordsLocal(later.ctx, { states: ['ZZ'], files: files(), requestBudget: 0 });
      expect(later.fetcher.requests).toEqual([]);
      const out = await output(later.ctx, 'ZZ');
      if (kept) {
        expect(statusOf(out, CITY)).toEqual(statusOf(before, CITY));
        expect(bodyRows(out, CITY)).toEqual(bodyRows(before, CITY));
        expect(out.personMatches).toEqual(before.personMatches);
      } else {
        expect(statusOf(out, CITY)).toMatchObject({ status: 'failed', reason: 'not_refreshed' });
        expect(bodyRows(out, CITY).rollCalls).toEqual([]);
        expect(bodyRows(out, CITY).memberVotes).toEqual([]);
      }
      expect((await readClientsState(later.ctx)).clients['fixture-city']?.processed_on).toBe(
        '2025-12-20',
      );
    }
  });

  it('no local row carries a direction, a count or a category', async () => {
    const bucket = createMemoryBucket();
    const replies = new Map([...(await seattleReplies()), ...fixtureCityReplies()]);
    const h = stageHarness(bucket, fromReplies(replies));
    await publishLocalPeople(bucket);
    await seedClients(h.ctx, { seattle: readyState('138'), 'fixture-city': readyState('1') });
    await runRecordsLocal(h.ctx, { states: 'all', files: files() });
    let rollCalls = 0;
    for (const state of ['WA', 'ZZ']) {
      const meta = await readStageMeta(bucket, LOCAL_STAGE, state);
      expect(meta).not.toBeNull();
      for (const file of meta?.files ?? []) {
        const rows: unknown[] = [];
        if (file.name === 'report.json') {
          rows.push(await readPreviousReport(h.ctx, LOCAL_STAGE, state));
        } else {
          for await (const row of readStageRows(
            bucket,
            LOCAL_STAGE,
            state,
            file.name,
            z.unknown(),
          )) {
            rows.push(row);
          }
        }
        expect(JSON.stringify(rows), `${state} ${file.name}`).not.toMatch(
          /yes_means|category|advances|k_side/,
        );
      }
      const out = await output(h.ctx, state);
      for (const row of out.rollCalls) {
        rollCalls += 1;
        expect(row.fast_track_statute).toBeNull();
        expect(['passage', 'unknown']).toContain(row.kind);
      }
    }
    expect(rollCalls).toBeGreaterThan(2);
  });

  it('aliases are allowed for current holders and reviewed earlier-office persons only', async () => {
    const { first } = await cityFirstRun();
    const out = await output(first.ctx, 'ZZ');
    // Fixture Members 1 to 3 hold the city's seats; 6 has a reviewed earlier-office link.
    expect([...new Set(out.memberVotes.map((row) => row.person_key))].sort()).toEqual(
      [person(1), person(2), person(3), person(6)].sort(),
    );
    expect(out.service.map((row) => row.person_key).sort()).toEqual([]);
    // Fixture Member 7 holds a seat of another city: counted, never linked.
    expect(statusOf(out, CITY).counts).toMatchObject({ alias_not_in_body: 1, names_linked: 4 });
    // Fixture Members 4 and 5 have no alias: queued with the body's holders as candidates.
    const fm4 = out.personMatches.find((row) => row.source_name === 'Fixture Member 4');
    const fm5 = out.personMatches.find((row) => row.source_name === 'Fixture Member 5');
    expect(fm4?.candidates.map((candidate) => candidate.person)).toContain(person(4));
    expect(fm5?.votes).toBe(1);
    expect(fm4?.source_person_id).toBe('904');
    for (const linked of [1, 2, 3, 6]) {
      expect(out.personMatches.map((row) => row.source_name)).not.toContain(
        `Fixture Member ${String(linked)}`,
      );
    }
  });

  it('a body whose coverage is not votes is not fetched', async () => {
    const base = files();
    const documentsOnly: LoadedRecordsFiles = {
      ...base,
      bodies: (base.bodies ?? []).map((body) =>
        body.key === CITY
          ? { ...body, coverage: 'documents_only', coverage_reason: 'minutes only' }
          : body,
      ),
    };
    const bucket = createMemoryBucket();
    const h = stageHarness(bucket, fromReplies(fixtureCityReplies()));
    await publishLocalPeople(bucket);
    await runRecordsLocal(h.ctx, { states: ['ZZ'], files: documentsOnly });
    expect(h.fetcher.requests).toEqual([]);
    const out = await output(h.ctx, 'ZZ');
    expect(statusOf(out, CITY)).toMatchObject({ status: 'ok', reason: null, counts: {} });
    expect(out.rollCalls).toEqual([]);
    expect(out.measures).toEqual([]);
    expect(out.versions).toEqual([]);
    expect(out.selection).toEqual([]);
    expect(out.memberVotes).toEqual([]);
    expect(out.personMatches).toEqual([]);
  });

  it('localTagJobs lists only selected versions with text', async () => {
    const { first } = await cityFirstRun();
    const out = await output(first.ctx, 'ZZ');
    const jobs = localTagJobs(out, CITY);
    expect(jobs).toHaveLength(1);
    const [job] = jobs;
    const version = out.versions.find((row) => row.source_key === job?.versionKey);
    expect(version?.measure_key).toBe('legistar:fixture-city:500');
    expect(job).toEqual({
      body: CITY,
      versionKey: version?.source_key,
      textSha256: version?.text_sha256,
      textChars: version?.text_chars,
      lastVoteOn: '2025-12-02',
    });
    const doc = await first.ctx.bucket.getBytes(bucketKeys.textCache(job?.textSha256 ?? ''));
    expect(splitTagDocument(gunzipSync(doc ?? new Uint8Array()).toString('utf8')).text).toContain(
      MATTER_500_TEXT,
    );
    // An unselected measure's version and a selected one with no text are not listed.
    const unselected: LocalOutput = {
      ...out,
      selection: out.selection.map((row) => ({ ...row, selected: false })),
    };
    expect(localTagJobs(unselected, CITY)).toEqual([]);
    const noText: LocalOutput = {
      ...out,
      versions: out.versions.map((row) => ({ ...row, text_sha256: null, text_chars: null })),
    };
    expect(localTagJobs(noText, CITY)).toEqual([]);
    expect(localTagJobs(out, SEATTLE)).toEqual([]);
  });

  it('requests stay inside the budget', async () => {
    const bucket = createMemoryBucket();
    const replies = new Map([...(await seattleReplies()), ...fixtureCityReplies()]);
    const h = stageHarness(bucket, fromReplies(replies));
    await publishLocalPeople(bucket);
    await seedClients(h.ctx, { seattle: readyState('138'), 'fixture-city': readyState('1') });
    await runRecordsLocal(h.ctx, { states: ['WA', 'ZZ'], files: files(), requestBudget: 10 });
    expect(h.fetcher.requests).toHaveLength(10);
    const wa = await output(h.ctx, 'WA');
    const zz = await output(h.ctx, 'ZZ');
    // Seattle's head pass completed; the fixture city's was cut and has never completed.
    expect(statusOf(wa, SEATTLE)).toMatchObject({ status: 'ok' });
    expect(statusOf(zz, CITY)).toMatchObject({ status: 'failed', reason: 'not_refreshed' });
    for (const state of ['WA', 'ZZ']) {
      expect(doneLine(h.lines, state)).toMatchObject({
        budget_exhausted: 1,
        requests: { 'webapi.legistar.com': 10 },
      });
      const report = await readPreviousReport(h.ctx, LOCAL_STAGE, state);
      expect(report).toMatchObject({
        stage: LOCAL_STAGE,
        scope: state,
        transport: 'fetch',
        counts: { budget_exhausted: 1 },
      });
    }
  });

  it('a named state with no local body exits 2 with records.unknown_scope', async () => {
    const bucket = createMemoryBucket();
    const h = stageHarness(bucket, () => undefined);
    await publishLocalPeople(bucket);
    await expect(runRecordsLocal(h.ctx, { states: ['NC'], files: files() })).rejects.toBeInstanceOf(
      LocalScopeError,
    );
    await expect(
      runRecordsLocal(h.ctx, { states: ['ZZ', 'NC'], files: files() }),
    ).rejects.toMatchObject({ code: 'records.unknown_scope' });
    expect(h.fetcher.requests).toEqual([]);
    expect(await readStageMeta(bucket, LOCAL_STAGE, 'ZZ')).toBeNull();
  });

  it('a missing full bundle stops with full_bundle_missing', async () => {
    const bucket = createMemoryBucket();
    const h = stageHarness(bucket, () => undefined);
    await expect(runRecordsLocal(h.ctx, { states: ['ZZ'], files: files() })).rejects.toBeInstanceOf(
      FullBundleMissingError,
    );
    expect(h.fetcher.requests).toEqual([]);
    expect(await readStageMeta(bucket, LOCAL_STAGE, 'ZZ')).toBeNull();
  });
});
