import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BOfficeholderSchema, BPersonAliasSchema, BPersonSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { DataBucket } from '../lib/bucket.ts';
import type { FetchRequest } from '../lib/fetch/types.ts';
import { FactSchema } from '../lib/facts.ts';
import { readStageMeta, readStageRows, runStage } from '../lib/runner.ts';
import type { RunContext, StageModule, StageResult } from '../lib/runner.ts';
import { LISTING_DATASET } from '../sources/census-gus.ts';
import { parseLocalHolders } from '../sources/wikidata-local.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { s09Context, scriptFetcher } from '../__fixtures__/s09/zz-s09.ts';
import type { Answer } from '../__fixtures__/s09/zz-s09.ts';
import { VacancyRowSchema } from './local/holders.ts';
import { clientStateKey, readClientState } from './local/state.ts';
import { OFFICE_REFS_FILE } from './shared/office-ref.ts';
import {
  COUNCIL,
  EDITION,
  JURISDICTION,
  MAYOR,
  STATE,
  cityRef,
  client,
  discovery,
  has,
  legistarPaths,
  localAnswers,
  seedLocalInputs,
} from './local/zz-local.fixtures.ts';
import {
  LOCAL_REQUEST_BUDGET,
  listingEdition,
  localConflictsReportKey,
  localRunCounts,
  makeS09Local,
  withRequestBudget,
} from './s09-local.ts';

const DAY_1 = '2026-11-26T03:17:00.000Z'; // a Thursday

async function rows<T>(bucket: DataBucket, file: string, schema: z.ZodType<T>) {
  const out: T[] = [];
  for await (const row of readStageRows(bucket, 's09-local', STATE, file, schema)) {
    out.push(row);
  }
  return out;
}

async function wikidataHolders(): Promise<number> {
  const text = await readFile(
    join(import.meta.dirname, '../sources/__fixtures__/wikidata-local/wa.json'),
    'utf8',
  );
  return parseLocalHolders(JSON.parse(text)).length;
}

async function setup(now: string, bucket: DataBucket = createMemoryBucket()) {
  const fetcher = scriptFetcher(bucket, await localAnswers());
  const ctx = s09Context(bucket, fetcher, { now, runId: `zz-local-${now.slice(0, 10)}` });
  return { bucket, fetcher, ctx };
}

describe('withRequestBudget', () => {
  it('counts only the host and refuses the request past the budget', async () => {
    const bucket = createMemoryBucket();
    const inner = scriptFetcher(bucket, () => ({ body: '[]', contentType: 'application/json' }));
    const budget = withRequestBudget(inner, 'webapi.legistar.com', 2);
    await budget.fetcher.fetch({ url: 'https://webapi.legistar.com/v1/a/Bodies', class: 'api' });
    await budget.fetcher.fetch({ url: 'https://query.wikidata.org/sparql', class: 'api' });
    await budget.fetcher.fetch({ url: 'https://webapi.legistar.com/v1/a/Events', class: 'api' });
    expect(budget.used()).toBe(2);
    expect(() =>
      budget.fetcher.fetch({ url: 'https://webapi.legistar.com/v1/a/Persons/1', class: 'api' }),
    ).toThrow('budget');
    expect(inner.requests).toHaveLength(3);
    expect(LOCAL_REQUEST_BUDGET).toBe(700);
  });
});

describe('s09-local', () => {
  it('writes the holders, vacancy, meeting times and counts hand-computed from the replies', async () => {
    const { bucket, fetcher, ctx } = await setup(DAY_1);
    await seedLocalInputs(ctx);
    const module = makeS09Local({
      loadDiscovery: () => Promise.resolve(discovery([client('seattle')])),
      budget: LOCAL_REQUEST_BUDGET,
    });
    const result = await runStage(module, ctx, [STATE], { dryRun: false });
    expect(result.exitCode).toBe(0);

    // Bodies, every body's events (for the main body), the main body's records, five persons.
    expect(legistarPaths(fetcher.requests)).toEqual([
      'seattle/Bodies',
      'seattle/Events',
      'seattle/Bodies/138/OfficeRecords',
      'seattle/Persons/764',
      'seattle/Persons/810',
      'seattle/Persons/523',
      'seattle/Persons/844',
      'seattle/Persons/889',
    ]);
    const placedElsewhere = (await wikidataHolders()) - 1;
    const meta = await readStageMeta(bucket, 's09-local', STATE);
    expect(meta?.checks.find((check) => check.name === 'local')?.detail).toBe(
      'clients=1 clients_read=1 holders_legistar=4 holders_wikidata=0 holders_both=0 ' +
        'holder_conflict=1 seat_unknown=0 no_office=0 vacancy_statements=1 meeting_times=2 ' +
        'photos=0 requests_legistar=8 past_holders=1 non_member=0 clients_failed=0 ' +
        `main_body_unknown=0 wikidata_no_office=${String(placedElsewhere)} wikidata_ambiguous=0 ` +
        'holder_conflict_refused=0 stopped=no',
    );
    expect(meta?.datasets).toMatchObject({
      legistar: { edition: '2026-11-26', source_url: 'https://webapi.legistar.com/' },
      wikidata: { edition: '2026-11-26' },
    });
    expect(localRunCounts(ctx)).toMatchObject({
      clients_read: 1,
      holders_legistar: 4,
      requests_legistar: 8,
    });

    const holders = await rows(bucket, 'officeholders', BOfficeholderSchema);
    expect(
      holders.map((row) => [row.office_key, row.person_key, row.since, row.until, row.term_end]),
    ).toEqual([
      [COUNCIL, 'legistar:seattle:523', '2025-07-28', '2026-11-24', null],
      [COUNCIL, 'legistar:seattle:764', '2024-01-02', null, '2027-12-31'],
      [COUNCIL, 'legistar:seattle:810', '2024-11-26', null, null],
      [COUNCIL, 'legistar:seattle:844', '2026-01-01', null, '2029-12-31'],
      [MAYOR, 'legistar:seattle:889', '2026-11-24', null, '2027-12-31'],
    ]);
    const mayor = holders.find((row) => row.office_key === MAYOR);
    expect(mayor?.field_meta.person).toMatchObject({
      source_url: 'https://webapi.legistar.com/v1/seattle/Bodies/138/OfficeRecords',
      quote: 'Fixture Member 3, Mayor, 2026-11-24 to 2027-12-31',
      confidence: 'medium',
      conflict: [
        expect.objectContaining({
          value: 'Katie Wilson',
          source_url: 'https://www.wikidata.org/wiki/Q135927619',
        }),
      ],
    });
    const people = await rows(bucket, 'people', BPersonSchema);
    expect(
      people.map((person) => [person.source_key, person.first_name, person.last_name]),
    ).toEqual([
      ['legistar:seattle:523', 'Fixture', 'Member 2'],
      ['legistar:seattle:764', 'Fixture', 'Member 1'],
      ['legistar:seattle:810', 'Fixture', 'Member 6'],
      ['legistar:seattle:844', 'Fixture', 'Member 4'],
      ['legistar:seattle:889', 'Fixture', 'Member 3'],
    ]);
    expect(await rows(bucket, 'person_aliases', BPersonAliasSchema)).toHaveLength(5);
    expect(await rows(bucket, 'vacancies', VacancyRowSchema)).toEqual([
      expect.objectContaining({
        office_key: COUNCIL,
        seat_label: null,
        start: '2026-11-25',
        end: '2027-12-31',
      }),
    ]);
    const facts = await rows(bucket, 'facts', FactSchema);
    expect(facts.map((fact) => [fact.key, fact.field, fact.value, fact.origin])).toEqual([
      [COUNCIL, 'meeting_times', ['evenings'], 's09-local'],
      [MAYOR, 'meeting_times', ['evenings'], 's09-local'],
    ]);
    expect(facts[0]?.evidence).toMatchObject({
      kind: 'dataset',
      source_url: 'https://webapi.legistar.com/v1/seattle/Events?$filter=EventBodyId%20eq%20138',
      quote:
        '8 regular meetings of City Council from 2025-11-27 to 2026-11-26: daytime 0, evenings 8, weekends 0',
    });
    expect(await rows(bucket, 'assets', z.unknown())).toEqual([]);

    // The client's state, the review list and the conflicts file.
    const state = await readClientState(ctx, 'seattle');
    expect(state).toMatchObject({
      main_body_id: '138',
      bodies_checked_on: '2026-11-26',
      records_full_on: '2026-11-26',
      events_full_on: '2026-11-26',
      processed_on: '2026-11-26',
      processed_at: DAY_1,
      records_modified_since: DAY_1,
    });
    expect(state.records).toHaveLength(7);
    expect(state.events).toHaveLength(9);
    expect(JSON.stringify(state)).not.toContain('@');
    expect(await has(bucket, localConflictsReportKey('2026-11-26', STATE))).toBe(true);
    expect(await has(bucket, 'reports/conflicts/s09-local/WA.ndjson.gz')).toBe(true);
    expect(JURISDICTION).toBe('census:990001');
  });

  it('the run stops at its budget and resumes with the oldest client next', async () => {
    const bucket = createMemoryBucket();
    const module = makeS09Local({
      loadDiscovery: () =>
        Promise.resolve(discovery([client('seattle'), client('fixtureville', 'census:990009')])),
      budget: 9,
    });
    const day = async (now: string): Promise<{ ctx: RunContext; paths: string[] }> => {
      const { ctx, fetcher } = await setup(now, bucket);
      if (now === DAY_1) await seedLocalInputs(ctx);
      const result = await runStage(module, ctx, [STATE], { dryRun: false });
      expect(result.exitCode).toBe(0);
      return { ctx, paths: legistarPaths(fetcher.requests) };
    };

    // Day 1: neither was read; fixtureville comes first by name (3 requests: its records hold
    // no office, so no person is read), then seattle runs out of budget after 6 and keeps nothing.
    const first = await day(DAY_1);
    expect(first.paths.filter((path) => path.startsWith('fixtureville/'))).toHaveLength(3);
    expect(first.paths.filter((path) => path.startsWith('seattle/'))).toHaveLength(6);
    expect(localRunCounts(first.ctx)).toMatchObject({
      clients: 2,
      clients_read: 1,
      requests_legistar: 9,
    });
    expect((await readClientState(first.ctx, 'seattle')).processed_on).toBeNull();
    expect((await readClientState(first.ctx, 'fixtureville')).processed_on).toBe('2026-11-26');
    // Until seattle's records are read, Wikidata alone names its mayor.
    expect(
      (await rows(bucket, 'officeholders', BOfficeholderSchema)).map((row) => row.person_key),
    ).toEqual(['wikidata:Q135927619']);
    const meta = await readStageMeta(bucket, 's09-local', STATE);
    expect(meta?.checks.find((check) => check.name === 'local')?.detail).toContain(
      'stopped=budget',
    );

    // Day 2: seattle, never read, goes first and is read whole; fixtureville stops at the budget.
    const second = await day('2026-11-27T03:17:00.000Z');
    expect(second.paths[0]).toBe('seattle/Bodies');
    expect(second.paths.filter((path) => path.startsWith('seattle/'))).toHaveLength(8);
    expect((await readClientState(second.ctx, 'seattle')).processed_on).toBe('2026-11-27');
    expect((await readClientState(second.ctx, 'fixtureville')).processed_on).toBe('2026-11-26');
    expect(await rows(bucket, 'officeholders', BOfficeholderSchema)).toHaveLength(5);

    // Day 3: fixtureville, read longest ago, goes first; both read only their changes.
    const third = await day('2026-11-28T03:17:00.000Z');
    expect(third.paths).toEqual([
      'fixtureville/Bodies/138/OfficeRecords',
      'fixtureville/Events',
      'seattle/Bodies/138/OfficeRecords',
      'seattle/Events',
    ]);
    expect(localRunCounts(third.ctx)).toMatchObject({ clients_read: 2, requests_legistar: 4 });
  });

  it('a dry run writes no client state', async () => {
    const { bucket, ctx } = await setup(DAY_1);
    await seedLocalInputs(ctx);
    const module = makeS09Local({
      loadDiscovery: () => Promise.resolve(discovery([client('seattle')])),
      budget: LOCAL_REQUEST_BUDGET,
    });
    const result = await runStage(module, ctx, [STATE], { dryRun: true });
    expect(result.exitCode).toBe(0);
    expect(await has(bucket, clientStateKey('seattle'))).toBe(false);
    expect(localRunCounts(ctx)).toMatchObject({ clients_read: 1, holders_legistar: 4 });
  });

  it('with no client and no office a state writes empty files and makes no request', async () => {
    const { fetcher, ctx } = await setup(DAY_1);
    const module = makeS09Local({
      loadDiscovery: () => Promise.resolve(discovery([])),
      budget: LOCAL_REQUEST_BUDGET,
    });
    const result = await runStage(module, ctx, ['WA'], { dryRun: true });
    expect(result.exitCode).toBe(0);
    expect(result.summaries[0]?.files.map((file) => [file.name, file.rows])).toEqual([
      ['people', 0],
      ['person_aliases', 0],
      ['officeholders', 0],
      ['facts', 0],
      ['vacancies', 0],
      ['assets', 0],
    ]);
    expect(fetcher.requests).toEqual([]);
  });
});

const LISTING_ENTRY = {
  [LISTING_DATASET]: {
    edition: EDITION,
    downloaded_on: '2026-11-01',
    source_url: 'https://www.census.gov/',
  },
};

/** Writes `stage`'s meta for WA again: stage 1 with no file, stage 4 with the two office refs. */
async function rewriteMeta(
  ctx: RunContext,
  stage: 's01-base' | 's04-expand',
  datasets: StageResult['datasets'],
): Promise<void> {
  const module: StageModule = {
    id: stage,
    milestone: 2,
    blockingChecks: [],
    states: () => Promise.resolve([STATE]),
    async run(_ctx, _state, opts) {
      const files =
        stage === 's04-expand'
          ? [
              await opts.out.writeRows(OFFICE_REFS_FILE, [
                cityRef(COUNCIL, 'city-council', 9),
                cityRef(MAYOR, 'mayor'),
              ]),
            ]
          : [];
      return { files, checks: [], datasets };
    },
  };
  expect((await runStage(module, ctx, [STATE], { dryRun: false })).exitCode).toBe(0);
}

function wikidataCheck(meta: Awaited<ReturnType<typeof readStageMeta>>) {
  return meta?.checks.find((check) => check.name === 'wikidata');
}

describe('s09-local Wikidata holders and the Census listing edition', () => {
  const noClients = makeS09Local({
    loadDiscovery: () => Promise.resolve(discovery([])),
    budget: LOCAL_REQUEST_BUDGET,
  });

  it('reads the edition stage 1 records in s01-base/_meta.json and places the Wikidata mayor', async () => {
    const { bucket, fetcher, ctx } = await setup(DAY_1);
    await seedLocalInputs(ctx);
    // Stage 4 records no listing edition of its own; stage 1's is the one read.
    expect((await readStageMeta(bucket, 's04-expand', STATE))?.datasets).toEqual({});
    expect(await listingEdition(ctx, STATE)).toBe(EDITION);

    const result = await runStage(noClients, ctx, [STATE], { dryRun: false });
    expect(result.exitCode).toBe(0);
    const meta = await readStageMeta(bucket, 's09-local', STATE);
    expect(wikidataCheck(meta)).toMatchObject({ passed: true });
    expect(meta?.datasets['wikidata']).toMatchObject({ edition: '2026-11-26' });
    expect(fetcher.requests.map((request) => new URL(request.req.url).hostname)).toContain(
      'query.wikidata.org',
    );
    const holders = await rows(bucket, 'officeholders', BOfficeholderSchema);
    expect(holders.map((row) => [row.office_key, row.person_key])).toEqual([
      [MAYOR, 'wikidata:Q135927619'],
    ]);
    expect(localRunCounts(ctx)).toMatchObject({ holders_wikidata: 1, requests_legistar: 0 });
  });

  it("reads s04-expand/_meta.json when stage 1's meta names no listing edition", async () => {
    const { bucket, ctx } = await setup(DAY_1);
    await seedLocalInputs(ctx);
    await rewriteMeta(ctx, 's01-base', {});
    await rewriteMeta(ctx, 's04-expand', LISTING_ENTRY);
    expect(await listingEdition(ctx, STATE)).toBe(EDITION);

    expect((await runStage(noClients, ctx, [STATE], { dryRun: false })).exitCode).toBe(0);
    const meta = await readStageMeta(bucket, 's09-local', STATE);
    expect(wikidataCheck(meta)).toMatchObject({ passed: true });
    expect(
      (await rows(bucket, 'officeholders', BOfficeholderSchema)).map((row) => row.person_key),
    ).toEqual(['wikidata:Q135927619']);
  });

  it('with no listing edition in either meta, Wikidata is not asked and the check says why', async () => {
    const { bucket, fetcher, ctx } = await setup(DAY_1);
    await seedLocalInputs(ctx);
    await rewriteMeta(ctx, 's01-base', {});
    expect(await listingEdition(ctx, STATE)).toBeUndefined();

    expect((await runStage(noClients, ctx, [STATE], { dryRun: false })).exitCode).toBe(0);
    const meta = await readStageMeta(bucket, 's09-local', STATE);
    expect(wikidataCheck(meta)).toMatchObject({ passed: false, detail: 'listing_missing' });
    expect(fetcher.requests).toEqual([]);
    expect(await rows(bucket, 'officeholders', BOfficeholderSchema)).toEqual([]);
  });
});

describe('s09-local when Legistar does not answer for events', () => {
  const module = makeS09Local({
    loadDiscovery: () => Promise.resolve(discovery([client('seattle')])),
    budget: LOCAL_REQUEST_BUDGET,
  });
  const FORBIDDEN: Answer = {
    kind: 'error',
    status: 403,
    reason: 'http_status',
    bodyHead: 'Forbidden',
  };
  const TOKEN: Answer = {
    kind: 'error',
    status: 403,
    reason: 'http_status',
    bodyHead: '{"Message":"Token is required"}',
  };
  const NOT_PUBLIC: Answer = {
    kind: 'error',
    status: 400,
    reason: 'http_status',
    bodyHead: '{"Message":"Agenda Draft Status is not set"}',
  };
  const BAD_REQUEST: Answer = {
    kind: 'error',
    status: 400,
    reason: 'http_status',
    bodyHead: 'Bad Request',
  };

  /** The fixture's answers, with every `/Events` request answered by `events`. */
  async function answersWithEvents(
    events: Answer,
  ): Promise<(req: FetchRequest) => Answer | undefined> {
    const base = await localAnswers();
    return (req) => (new URL(req.url).pathname.endsWith('/Events') ? events : base(req));
  }

  const EXPECTED_HOLDERS = [
    [COUNCIL, 'legistar:seattle:523'],
    [COUNCIL, 'legistar:seattle:764'],
    [COUNCIL, 'legistar:seattle:810'],
    [COUNCIL, 'legistar:seattle:844'],
    [MAYOR, 'legistar:seattle:889'],
  ];

  it.each([
    ['a 403', FORBIDDEN],
    ['a 403 that asks for a token', TOKEN],
    ['a 400 for events not public', NOT_PUBLIC],
    ['a plain 400', BAD_REQUEST],
  ])('on the first read %s keeps the office records and their holders', async (_name, events) => {
    const bucket = createMemoryBucket();
    const fetcher = scriptFetcher(bucket, await answersWithEvents(events));
    const ctx = s09Context(bucket, fetcher, { now: DAY_1, runId: 'zz-local-events' });
    await seedLocalInputs(ctx);
    const result = await runStage(module, ctx, [STATE], { dryRun: false });
    expect(result.exitCode).toBe(0);

    // Events are asked once: the main body is chosen by its name, and they are not asked again.
    expect(legistarPaths(fetcher.requests)).toEqual([
      'seattle/Bodies',
      'seattle/Events',
      'seattle/Bodies/138/OfficeRecords',
      'seattle/Persons/764',
      'seattle/Persons/810',
      'seattle/Persons/523',
      'seattle/Persons/844',
      'seattle/Persons/889',
    ]);
    const holders = await rows(bucket, 'officeholders', BOfficeholderSchema);
    expect(holders.map((row) => [row.office_key, row.person_key])).toEqual(EXPECTED_HOLDERS);
    expect(await rows(bucket, 'people', BPersonSchema)).toHaveLength(5);
    // Meeting times stay unknown.
    expect(await rows(bucket, 'facts', FactSchema)).toEqual([]);
    const detail = (await readStageMeta(bucket, 's09-local', STATE))?.checks.find(
      (check) => check.name === 'local',
    )?.detail;
    expect(detail).toContain('clients_read=1 ');
    expect(detail).toContain('holders_legistar=4 ');
    expect(detail).toContain('clients_failed=0 ');
    expect(detail).toContain('meeting_times=0 ');

    const state = await readClientState(ctx, 'seattle');
    expect(state).toMatchObject({
      main_body_id: '138',
      records_full_on: '2026-11-26',
      events_full_on: null,
      events_modified_since: null,
      processed_on: '2026-11-26',
    });
    expect(state.records).toHaveLength(7);
    expect(state.events).toEqual([]);
  });

  it('a 403 on a later run keeps the stored records and reads their changes', async () => {
    const bucket = createMemoryBucket();
    const first = await setup(DAY_1, bucket);
    await seedLocalInputs(first.ctx);
    expect((await runStage(module, first.ctx, [STATE], { dryRun: false })).exitCode).toBe(0);
    const before = await readClientState(first.ctx, 'seattle');
    expect(before.events).toHaveLength(9);

    const day2 = '2026-11-27T03:17:00.000Z';
    const fetcher = scriptFetcher(bucket, await answersWithEvents(FORBIDDEN));
    const ctx = s09Context(bucket, fetcher, { now: day2, runId: 'zz-local-2026-11-27' });
    expect((await runStage(module, ctx, [STATE], { dryRun: false })).exitCode).toBe(0);
    expect(legistarPaths(fetcher.requests)).toEqual([
      'seattle/Bodies/138/OfficeRecords',
      'seattle/Events',
    ]);
    const holders = await rows(bucket, 'officeholders', BOfficeholderSchema);
    expect(holders.map((row) => [row.office_key, row.person_key])).toEqual(EXPECTED_HOLDERS);
    expect(localRunCounts(ctx)).toMatchObject({ clients_read: 1, holders_legistar: 4 });
    const after = await readClientState(ctx, 'seattle');
    expect(after).toMatchObject({
      processed_on: '2026-11-27',
      records_modified_since: day2,
      // The events not answered today are asked again from the last answered read.
      events_modified_since: DAY_1,
    });
    expect(after.records).toHaveLength(7);
    expect(after.events).toEqual(before.events);
  });
});
