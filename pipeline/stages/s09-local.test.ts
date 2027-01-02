import { DC_ANC, ancTitle } from '../sources/state-local-rosters/dc-anc.ts';
import { txCourtQuote, txElectedPage } from '../sources/state-local-rosters/tx-courts.ts';
import { WI_CIRCUIT_CLERKS } from '../sources/state-local-rosters/wi-circuit.ts';
import { kySources } from '../sources/state-local-rosters/ky.ts';
import { arCounties, arQuote } from '../sources/state-local-rosters/ar.ts';
import { indexCertifiedWinnersByOffice } from './local/roster-retention.ts';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  BElectionSchema,
  BOfficeholderSchema,
  BPersonAliasSchema,
  BPersonSchema,
  BResultSchema,
  nameKey,
} from '@citizenrun/shared';
import type { BJurisdiction } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import {
  ensurePageIndexSnapshot,
  readPageIndexSnapshot,
  writePageIndex,
} from '../crawlers/page-index.ts';
import type { PageIndexRow } from '../extract/stage6-files.ts';
import type { FetchRequest } from '../lib/fetch/types.ts';
import { FactSchema } from '../lib/facts.ts';
import { readStageMeta, readStageRows, runStage } from '../lib/runner.ts';
import type { RunContext, StageModule, StageResult } from '../lib/runner.ts';
import {
  ATTEMPTS_FILE,
  AttemptSchema,
  evidenceDigest,
  fieldDigest,
  zeroYieldDigest,
} from '../ops/collection/attempts.ts';
import { outcomes, reconcile } from '../ops/collection/feedback.ts';
import { learn } from '../ops/collection/learning.ts';
import { LISTING_DATASET } from '../sources/census-gus.ts';
import { SdHolderRowSchema, linkSdHolders } from '../sources/sd-rosters.ts';
import type { SdDistrict, SdOffice, SdUnit } from '../sources/sd-rosters.ts';
import { SOURCE_IDS as CO_SPECIAL_DISTRICT_IDS } from '../sources/state-local-rosters/co-special-district-boards.ts';
import { localPastHoldersUrl, parseLocalHolders } from '../sources/wikidata-local.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { s09Context, scriptFetcher } from '../__fixtures__/s09/zz-s09.ts';
import type { Answer } from '../__fixtures__/s09/zz-s09.ts';
import { VacancyRowSchema } from './local/holders.ts';
import { kyCertifiedNov2026WinnersByOffice } from './local/kentucky.ts';
import { meCertifiedNov2026WinnersByOffice } from './local/maine.ts';
import {
  MAX_SITE_CANDIDATE_PAGES,
  SiteCandidatesSchema,
  clientStateKey,
  readClientState,
} from './local/state.ts';
import type { DirectoryHolder } from './local/state.ts';
import {
  HELD_COUNTY_LOCAL_DIRECTORIES,
  countyLocalDirectories,
  readCountyLocalDirectory,
} from '../sources/state-local-rosters/county-local-directories.ts';
import { OFFICE_REFS_FILE } from './shared/office-ref.ts';
import type { OfficeRefRow } from './shared/office-ref.ts';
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
  BODY_FIXTURES,
  bodyFixtureHtml,
} from '../crawlers/parsers/bodies/__fixtures__/zz-bodies.ts';
import type { GoverningBodyRow } from '../crawl/registry-schema.ts';
import {
  jurisdiction as rowJurisdiction,
  office as rowOffice,
  officeRef,
} from '../bundle/testing/rows.ts';
import { directoryRow as makeDirectoryRow } from '../sources/state-local-rosters/types.ts';
import type { DirectoryRead, DirectoryRow } from '../sources/state-local-rosters/types.ts';
import { VA_ELECT_SCHEDULES } from '../sources/state-local-rosters/va.ts';
import { WA_PDC_OFFICIALS } from '../sources/state-local-rosters/wa-pdc-officials.ts';
import { WA_RACE_LIST } from '../sources/state-local-rosters/wa-race-list.ts';
import { TX_OCA_ATTORNEYS } from '../sources/state-local-rosters/tx-oca-attorneys.ts';
import { TX_DALLAS_DEMOCRATIC_CHAIRS } from '../sources/state-local-rosters/tx-party-batch5.ts';
import {
  TX_TCEQ_WATER_REPORTS,
  readTxTceqWaterReports,
  tceqDistrictNumberOfRow,
  tceqDistrictReportUrl,
} from '../sources/state-local-rosters/tx-tceq-water-reports.ts';
import type { TexasWaterRow } from '../sources/tx-water.ts';
import { Readable } from 'node:stream';
import { writeStageOutput } from '../testing/filings.ts';
import { bodyOfficeOf } from './local/bodies.ts';
import { StoredDirectoriesSchema, readRosterState } from './local/state.ts';
import {
  ListedHolderRowSchema,
  LOCAL_DIRECTORY_HOSTS_IN_FLIGHT,
  LOCAL_ROSTERS,
  LOCAL_TERM_END_HOLD_DAYS,
  PARTY_COMMITTEE_PLACEHOLDER_MAX_SEATS,
  PARTY_PRECINCT_MAX_PER_DISTRICT,
  ROSTER_KEEP_DAYS,
  ROSTER_REFRESH_DAYS,
  buildRecentTermStarts,
  collectPartyPrecinctOffices,
  directoryHolderOf,
  gatedPartyDirectoryRefreshDue,
  reconcileWaRaceListAndDisclosureHoldings,
  directoryRole,
  directoryUnit,
  discoveryCandidates,
  districtHoldings,
  withoutMoSosCountyRows,
  evaluateLocalTermHold,
  LOCAL_REQUEST_BUDGET,
  listingEdition,
  localConflictsReportKey,
  localRunCounts,
  makeS09Local,
  partyCommitteePlaceholderLimit,
  placeDirectoryRows,
  refreshLocalCharters,
  rosterPageHoldings,
  preferOnBoardOverCtRegister,
  rosterPersonKey,
  runHostPool,
  mergeRosterHolders,
  PARTIAL_DIRECTORIES,
  directoryCoverageOf,
  withRequestBudget,
  withoutContactData,
} from './s09-local.ts';
import type { LocalRosterDeps, RosterHolding } from './s09-local.ts';
import { personalDataCheck } from '../bundle/checks.ts';
import { applyLocalRosters } from './s09-people.ts';
import { DEPS, result } from './derive/zz-derive.fixtures.ts';
import { makeS10Derive } from './s10-derive.ts';
import { S06_EXTRACT_FILES } from '../extract/stage6-files.ts';
import type { HolderRow } from '../extract/stage6-files.ts';
import type { HoldersOutput } from './people/holders.ts';

const DAY_1 = '2026-11-26T03:17:00.000Z'; // a Thursday

async function rows<T>(
  bucket: DataBucket,
  file: string,
  schema: z.ZodType<T>,
  state: string = STATE,
) {
  const out: T[] = [];
  for await (const row of readStageRows(bucket, 's09-local', state, file, schema)) {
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

describe('serial charter cache', () => {
  it('runs ordered unique states with one writer and leaves no stage outputs', async () => {
    const { bucket, ctx } = await setup(DAY_1);
    const reader = rosterDeps({ count: 0 });
    const calls: string[] = [];
    let pending = 0;
    const deps: Pick<LocalRosterDeps, 'refreshDays' | 'charters'> = {
      refreshDays: reader.refreshDays,
      charters: async (context, state, previous) => {
        expect(pending++).toBe(0);
        calls.push(state);
        const pass = await reader.charters(context, state, previous);
        pending--;
        return { ...pass, stopped: null };
      },
    };
    const states = ['WA', 'WA', 'NY'];
    const first = await refreshLocalCharters(ctx, states, false, deps);
    expect(first).toMatchObject({ states: 2, refreshed: 2, failed: 0 });
    expect(calls).toEqual(['WA', 'NY']);
    expect(await readStageMeta(bucket, 's09-local', 'WA')).toBeNull();
    const next = await setup('2026-11-27T03:17:00.000Z', bucket);
    expect(await refreshLocalCharters(next.ctx, states, false, deps)).toMatchObject({
      refreshed: 0,
      failed: 0,
    });
    const due = await setup('2026-12-03T03:17:00.000Z', bucket);
    expect(await refreshLocalCharters(due.ctx, states, false, deps)).toMatchObject({
      refreshed: 2,
      failed: 0,
    });
    expect(calls).toEqual(['WA', 'NY', 'WA', 'NY']);
  });
  it.each(['no_key', 'cap', 'stopped'] as const)(
    'stops on %s without advancing the state date',
    async (reason) => {
      const { ctx } = await setup(DAY_1);
      const reader = rosterDeps({ count: 0 });
      const states = ['WA', 'NY'];
      const first = await refreshLocalCharters(ctx, states, false, {
        refreshDays: reader.refreshDays,
        charters: async (...args) => ({ ...(await reader.charters(...args)), stopped: reason }),
      });
      expect(first).toMatchObject({ states: 1, refreshed: 0 });
      expect(await refreshLocalCharters(ctx, states, false, reader)).toMatchObject({
        states: 1,
        refreshed: 0,
      });
    },
  );
  it('stops on storage uncertainty, but a state budget does not cancel other readers', async () => {
    const { ctx } = await setup(DAY_1);
    const reader = rosterDeps({ count: 0 });
    const states = ['WA', 'NY'];
    expect(
      await refreshLocalCharters(ctx, states, false, {
        refreshDays: 7,
        charters: () => Promise.reject(new Error('fixture read failure')),
      }),
    ).toMatchObject({ states: 1, refreshed: 0, failed: 1 });
    expect(
      await refreshLocalCharters(ctx, states, false, {
        refreshDays: 7,
        charters: async (...args) => ({ ...(await reader.charters(...args)), stopped: 'budget' }),
      }),
    ).toMatchObject({ states: 2, refreshed: 0, failed: 0 });
  });
});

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

    // Bodies, every body's events (for the main body), the main body's records, six persons (one a past holder since 2018).
    expect(legistarPaths(fetcher.requests)).toEqual([
      'seattle/Bodies',
      'seattle/Events',
      'seattle/Bodies/138/OfficeRecords',
      'seattle/Persons/225',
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
        'photos=0 requests_legistar=9 past_holders=2 non_member=0 clients_failed=0 ' +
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
      requests_legistar: 9,
    });

    const holders = await rows(bucket, 'officeholders', BOfficeholderSchema);
    expect(
      holders.map((row) => [row.office_key, row.person_key, row.since, row.until, row.term_end]),
    ).toEqual([
      // ended 2023-12-31, on or after the 2018 floor: a past holder
      [COUNCIL, 'legistar:seattle:225', '2020-01-01', '2023-12-31', null],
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
      ['legistar:seattle:225', 'Fixture', 'Member 5'],
      ['legistar:seattle:523', 'Fixture', 'Member 2'],
      ['legistar:seattle:764', 'Fixture', 'Member 1'],
      ['legistar:seattle:810', 'Fixture', 'Member 6'],
      ['legistar:seattle:844', 'Fixture', 'Member 4'],
      ['legistar:seattle:889', 'Fixture', 'Member 3'],
    ]);
    expect(await rows(bucket, 'person_aliases', BPersonAliasSchema)).toHaveLength(6);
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
    expect(second.paths.filter((path) => path.startsWith('seattle/'))).toHaveLength(9);
    expect((await readClientState(second.ctx, 'seattle')).processed_on).toBe('2026-11-27');
    expect((await readClientState(second.ctx, 'fixtureville')).processed_on).toBe('2026-11-26');
    expect(await rows(bucket, 'officeholders', BOfficeholderSchema)).toHaveLength(6);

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

  async function seedMayor() {
    const { bucket, ctx } = await setup(DAY_1);
    await seedLocalInputs(ctx);
    const ref = cityRef(MAYOR, 'mayor');
    await writeStageOutput(bucket, 's04-expand', STATE, {
      [OFFICE_REFS_FILE]: [ref],
      offices: [
        rowOffice(MAYOR, {
          title: 'Mayor',
          office_type_id: 'mayor',
          jurisdiction_key: JURISDICTION,
          district_key: ref.district_key,
        }),
      ],
    });
    const answer = await localAnswers();
    const run = async (now: string, handler: (req: FetchRequest) => Answer | undefined) => {
      const fetcher = scriptFetcher(bucket, handler);
      const context = s09Context(bucket, fetcher, {
        now,
        runId: 'zz-mayor-' + now.replace(/\D/g, ''),
      });
      expect((await runStage(noClients, context, [STATE], { dryRun: false })).exitCode).toBe(0);
      return {
        holders: await rows(bucket, 'officeholders', BOfficeholderSchema),
        meta: await readStageMeta(bucket, 's09-local', STATE),
      };
    };
    return { run, answer, bucket };
  }

  const timeout: Answer = { kind: 'error', reason: 'timeout', status: null };

  it('keeps the successful current query and reports a separate timeout on history', async () => {
    const { run, answer } = await seedMayor();
    const { holders, meta } = await run(DAY_1, (req) =>
      req.url === localPastHoldersUrl('53') ? timeout : answer(req),
    );
    expect(holders).toHaveLength(1);
    expect(holders[0]?.field_meta['person']?.checked_at).toBe(DAY_1);
    expect(wikidataCheck(meta)?.passed).toBe(true);
    expect(meta?.checks).toContainEqual({
      name: 'wikidata_history',
      passed: false,
      detail: 'timeout',
    });
  });

  it('retains a single proven pair through a missed daily read without advancing its clock', async () => {
    const { run, answer, bucket } = await seedMayor();
    const prior = await run(DAY_1, answer);
    expect(prior.holders).toHaveLength(1);
    const retry = await run('2026-11-27T04:17:00.000Z', () => timeout);
    expect(retry.holders).toEqual(prior.holders);
    expect(wikidataCheck(retry.meta)).toMatchObject({ passed: false, detail: 'timeout' });
    expect(retry.meta?.datasets['wikidata']).toBeUndefined();
    expect(await rows(bucket, 'people', BPersonSchema)).toHaveLength(1);
    expect((await run('2026-11-27T09:17:00.001Z', () => timeout)).holders).toEqual([]);
  });

  it.each(['empty', 'refusal', 'format', 'identity'] as const)(
    'clears the earlier pair on %s',
    async (kind) => {
      const { run, answer, bucket } = await seedMayor();
      expect((await run(DAY_1, answer)).holders).toHaveLength(1);
      if (kind === 'identity') {
        const ref = cityRef(MAYOR, 'mayor');
        await writeStageOutput(bucket, 's04-expand', STATE, {
          [OFFICE_REFS_FILE]: [{ ...ref, identity: ref.identity + '-changed' }],
          offices: [
            rowOffice(MAYOR, {
              title: 'Mayor',
              office_type_id: 'mayor',
              jurisdiction_key: JURISDICTION,
              district_key: ref.district_key,
            }),
          ],
        });
      }
      const failed = await run('2026-11-27T03:17:00.000Z', () =>
        kind === 'identity'
          ? timeout
          : kind === 'refusal'
            ? { kind: 'disallowed', reason: 'blocked_host' }
            : {
                body: kind === 'format' ? '{}' : '{"results":{"bindings":[]}}',
                contentType: 'application/json',
              },
      );
      expect(failed.holders).toEqual([]);
      expect((await run('2026-11-27T04:17:00.000Z', () => timeout)).holders).toEqual([]);
    },
  );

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
    [COUNCIL, 'legistar:seattle:225'],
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
      'seattle/Persons/225',
      'seattle/Persons/764',
      'seattle/Persons/810',
      'seattle/Persons/523',
      'seattle/Persons/844',
      'seattle/Persons/889',
    ]);
    const holders = await rows(bucket, 'officeholders', BOfficeholderSchema);
    expect(holders.map((row) => [row.office_key, row.person_key])).toEqual(EXPECTED_HOLDERS);
    expect(await rows(bucket, 'people', BPersonSchema)).toHaveLength(6);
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

// --- the roster sources (B4) ---

const R_CITY = 'census:990104';
const R_SITE = 'https://www.fixturecity.example.gov/';
const R_DIRECTORY = 'https://www.sos.wa.gov/fixture-local-officials';
const R_READ_AT = '2026-11-26T03:17:00.000Z';
const R_COUNCIL = (n: number) => `wa-fixture-city-council-district-${String(n)}`;

/** Stage 1's unit and stage 4's four district seats of the fixture city (made up). */
async function seedRosterInputs(bucket: DataBucket): Promise<void> {
  await writeStageOutput(bucket, 's01-base', STATE, {
    jurisdictions: [
      rowJurisdiction(R_CITY, {
        kind: 'city',
        name: 'Fixture City',
        state: STATE,
        website: R_SITE,
      }),
    ],
  });
  await writeStageOutput(bucket, 's04-expand', STATE, {
    [OFFICE_REFS_FILE]: [1, 2, 3, 4].map((n) =>
      officeRef(R_COUNCIL(n), {
        identity: `${R_CITY}|city-council|${String(n)}`,
        office_type_id: 'city-council',
        jurisdiction_key: R_CITY,
        jurisdiction_kind: 'city',
        district_key: `fixture:${R_COUNCIL(n)}`,
      }),
    ),
    offices: [1, 2, 3, 4].map((n) =>
      rowOffice(R_COUNCIL(n), {
        jurisdiction_key: R_CITY,
        office_type_id: 'city-council',
        title: `Fixture City Council District ${String(n)}`,
      }),
    ),
  });
}

function directoryRow(fields: Partial<DirectoryRow> & Pick<DirectoryRow, 'quote'>): DirectoryRow {
  return {
    directory: 'wa-fixture-directory',
    unit: { state: STATE, name: 'Fixture', kind: 'city', county: null },
    officeTitle: null,
    bodyName: null,
    seat: null,
    holder: null,
    role: null,
    party: null,
    termStart: null,
    termEnd: null,
    termYears: null,
    staggered: null,
    selection: null,
    electionMonth: null,
    electionYears: [],
    seatsByYear: null,
    electionMethod: null,
    electedFrom: null,
    formOfGovernment: null,
    bodySize: null,
    meetingSchedule: null,
    unitSite: null,
    bodyPage: null,
    officePage: null,
    sourceUrl: R_DIRECTORY,
    readOn: '2026-11-26',
    asOf: null,
    ...fields,
  };
}

function holderName(full: string, first: string, last: string) {
  return { full, first, middle: null, last, suffix: null, nickname: null };
}

/** A made-up state directory: two council members by district, and the council's size. */
const DIRECTORY: DirectoryRead = {
  kind: 'ok',
  directory: 'wa-fixture-directory',
  rows: [
    directoryRow({
      officeTitle: 'City Council',
      seat: 'District 1',
      holder: holderName('Avery Quill', 'Avery', 'Quill'),
      unitSite: R_SITE,
      quote: 'Fixture | City Council | District 1 | Avery Quill',
    }),
    directoryRow({
      officeTitle: 'City Council',
      seat: 'District 4',
      holder: holderName('Rowan Vale', 'Rowan', 'Vale'),
      quote: 'Fixture | City Council | District 4 | Rowan Vale',
    }),
    directoryRow({
      bodyName: 'City Council',
      bodySize: 4,
      quote: 'Fixture | City Council | 4 members',
    }),
  ],
  counts: { documents: 1, rows: 3, holders: 2, droppedContact: 0, unread: 0 },
  refused: [],
  failed: [],
  unreadLines: [],
};

/** The council's members page (the made-up Legistar department page of the body parsers). */
const BODY: GoverningBodyRow = {
  unit_key: R_CITY,
  office_type_ids: ['city-council'],
  name: 'City Council',
  site: R_SITE,
  platform: 'other',
  pages: [{ url: BODY_FIXTURES.legistar.url, role: 'members', page_kind: 'roster' }],
  found_via: 'unit_website',
  read_on: '2026-11-20',
  terms: { url: null, read_on: '2026-11-20', decision: 'no_terms_found' },
};

function rosterDeps(directoryReads: { count: number }): LocalRosterDeps {
  return {
    judges: () => Promise.resolve({ entries: [], counts: {}, edition: null }),
    directories: () => {
      directoryReads.count += 1;
      return Promise.resolve([DIRECTORY]);
    },
    specialDistricts: () => Promise.resolve(null),
    bodies: () =>
      Promise.resolve({
        bodies: [BODY],
        pages: new Map([
          [
            BODY_FIXTURES.legistar.url,
            {
              url: BODY_FIXTURES.legistar.url,
              html: bodyFixtureHtml('legistar'),
              checkedAt: '2026-11-25T06:00:00.000Z',
            },
          ],
        ]),
      }),
    charters: (_ctx, _state, previous) =>
      Promise.resolve({
        records: previous,
        counts: { due: 0, read: 0, hydrated: 0, no_charter: 0, skipped_failed: 0, calls: 0 },
        stopped: 'no_key',
      }),
    elections: () => Promise.resolve([]),
    refreshDays: 7,
  };
}

describe('s09-local roster sources (B4)', () => {
  it('holds unresolved district directors with proof, keeps site discovery and rechecks the inventory on cached reads', async () => {
    const { bucket, ctx } = await setup(DAY_1);
    const unit = 'census:990007';
    const slug = 'tx-fixture-district';
    const district = {
      source: 'tx-spdpid',
      state: 'TX',
      district_id: '3007',
      name: 'Fixture District',
      kind: null,
      county_geoids: ['48001', '48003'],
      website: R_SITE,
      website_quote: 'Fixture District ' + R_SITE,
      report_year: 2026,
      source_url: 'https://fixture.example.gov/districts.csv',
    } as const;
    const proofUrl = 'https://fixture.example.gov/board.csv';
    const holder = {
      source: district.source,
      state: district.state,
      district_id: district.district_id,
      district_name: district.name,
      first_name: 'Avery',
      middle_name: null,
      last_name: 'Quill',
      full_name: 'Avery Quill',
      suffix: null,
      title: 'Director',
      seat: null,
      term_start: null,
      term_end: null,
      selection: null,
      report_year: 2026,
      read_on: DAY_1.slice(0, 10),
      quote: 'Fixture District, 2026, BrdMem, Avery Quill',
      source_url: proofUrl,
    };
    await writeStageOutput(bucket, 's01-base', 'TX', {
      jurisdictions: [
        rowJurisdiction(unit, { state: 'TX', name: district.name, kind: 'special_district' }),
      ],
    });
    let reads = 0;
    const stage = makeS09Local({
      loadDiscovery: () => Promise.resolve(discovery([])),
      budget: LOCAL_REQUEST_BUDGET,
      rosters: {
        ...rosterDeps({ count: 0 }),
        bodies: () => Promise.resolve({ bodies: [], pages: new Map() }),
        directories: () => Promise.resolve([]),
        specialDistricts: () => {
          reads++;
          return Promise.resolve({
            districts: [{ ...district, county_geoids: [...district.county_geoids] }],
            holders: [holder],
          });
        },
      },
    });
    const fields = {
      jurisdiction_key: unit,
      district_key: 'county_approx:' + unit,
      office_type_id: 'special-district-other',
    };
    for (const [day, county, placeholder, seats, reason] of [
      ['26', '48001', true, 1, 'verify_election_and_seats'],
      ['27', '48005', true, 1, 'verify_geography'],
      ['28', '48005', false, 1, 'verify_geography'],
      ['29', '48003', false, 2, 'verify_inventory'],
      ['30', '48003', false, 1, 'verify_inventory'],
      ['01', '48003', false, 1, null],
    ] as const) {
      await writeStageOutput(bucket, 's04-expand', 'TX', {
        [OFFICE_REFS_FILE]: [
          officeRef(slug, {
            ...fields,
            jurisdiction_kind: 'special_district',
            county_geoid: county,
          }),
        ],
        offices: [
          ...(day === '30' ? [rowOffice(slug, { ...fields, placeholder: true })] : []),
          rowOffice(slug, { ...fields, placeholder, seats }),
        ],
      });
      const run = (
        await setup((day === '01' ? '2026-12-' : '2026-11-') + day + 'T03:17:00.000Z', bucket)
      ).ctx;
      expect((await runStage(stage, run, ['TX'], { dryRun: false })).exitCode).toBe(0);
      const listed = await rows(bucket, 'listed_holders', ListedHolderRowSchema, 'TX');
      const placed = await rows(bucket, 'officeholders', BOfficeholderSchema, 'TX');
      const attempts = await rows(bucket, ATTEMPTS_FILE, AttemptSchema, 'TX');
      expect((await discoveryCandidates(ctx, 'TX')).get(unit)).toEqual([
        { url: R_SITE, found_via: 'state_directory' },
      ]);
      if (reason) {
        expect(placed).toEqual([]);
        expect(listed).toMatchObject([
          {
            reason,
            unit_key: unit,
            office_key: slug,
            source: 'special_district',
            source_url: proofUrl,
          },
        ]);
        expect(attempts).toEqual([]);
      } else {
        expect(listed).toEqual([]);
        expect(placed).toMatchObject([
          { office_key: slug, field_meta: { person: { source_url: proofUrl, checked_at: DAY_1 } } },
        ]);
        expect(attempts).toMatchObject([
          { office: slug, method: 'district-roster', checked: DAY_1, rejected: false },
        ]);
      }
    }
    expect(reads).toBe(1);
  });

  it.each(['keyless', 'refused'])(
    'a %s replay does not postpone the next charter pass by a week',
    async (reason) => {
      const { bucket, ctx } = await setup(DAY_1);
      await seedRosterInputs(bucket);
      const rosters = rosterDeps({ count: 0 });
      let calls = 0;
      const stage = makeS09Local({
        loadDiscovery: () => Promise.resolve(discovery([])),
        budget: LOCAL_REQUEST_BUDGET,
        rosters: {
          ...rosters,
          charters: async (...args) => {
            calls++;
            const pass = await rosters.charters(...args);
            return reason === 'keyless'
              ? pass
              : { ...pass, stopped: null, counts: { ...pass.counts, due: 1, skipped_failed: 1 } };
          },
        },
      });
      expect((await runStage(stage, ctx, [STATE], { dryRun: false })).exitCode).toBe(0);
      const next = await setup('2026-11-27T03:17:00.000Z', bucket);
      expect((await runStage(stage, next.ctx, [STATE], { dryRun: false })).exitCode).toBe(0);
      expect(calls).toBe(2);
    },
  );

  it('hashes the accepted link and its proving page with the original checked time', async () => {
    const { bucket, ctx } = await setup(DAY_1);
    await seedRosterInputs(bucket);
    const home = R_SITE + 'council';
    const contact = R_SITE + 'contact';
    const checkedAt = '2026-11-25T06:10:04.027Z';
    const body: GoverningBodyRow = {
      ...BODY,
      pages: [
        { url: home, role: 'home', page_kind: 'site' },
        { url: contact, role: 'contact', page_kind: 'site' },
      ],
    };
    const html = '<a href="/council">Council</a><a href="/contact">Contact the Council</a>';
    const module = makeS09Local({
      loadDiscovery: () => Promise.resolve(discovery([])),
      budget: LOCAL_REQUEST_BUDGET,
      rosters: {
        ...rosterDeps({ count: 0 }),
        directories: () => Promise.resolve([]),
        bodies: () =>
          Promise.resolve({
            bodies: [body],
            pages: new Map([[R_SITE, { url: R_SITE, html, checkedAt }]]),
          }),
      },
    });
    expect((await runStage(module, ctx, [STATE], { dryRun: false })).exitCode).toBe(0);
    const attempts = await rows(bucket, ATTEMPTS_FILE, AttemptSchema);
    expect(attempts).toHaveLength(8);
    expect(JSON.stringify(attempts)).not.toContain('https:');
    const facts = await rows(bucket, 'facts', FactSchema);
    for (const [field, column, value] of [
      ['bodyPage', 'body_page_url', home],
      ['contact', 'contact_url', contact],
    ] as const) {
      for (const office of [1, 2, 3, 4].map(R_COUNCIL)) {
        expect(facts.find((f) => f.key === office && f.field === column)).toMatchObject({
          value,
          evidence: { source_url: R_SITE, checked_at: checkedAt, value },
        });
        const digest = createHash('sha256')
          .update(JSON.stringify([office, field, value, R_SITE, checkedAt]))
          .digest('hex');
        expect(attempts).toContainEqual({
          field,
          office,
          digest,
          method: 'body-page',
          checked: checkedAt,
          rejected: false,
        });
      }
    }
  });

  it('emits zero-yield body-page attempts with cost that demote non-yielding methods in learning', async () => {
    const { bucket, ctx } = await setup(DAY_1);
    await seedRosterInputs(bucket);
    const membersUrl = R_SITE + 'members';
    const checkedAt = '2026-11-25T06:10:04.027Z';
    const body: GoverningBodyRow = {
      ...BODY,
      pages: [{ url: membersUrl, role: 'members', page_kind: 'roster' }],
    };
    const emptyHtml = '<main><h1>City Council</h1><p>Meetings are held monthly.</p></main>';
    const module = makeS09Local({
      loadDiscovery: () => Promise.resolve(discovery([])),
      budget: LOCAL_REQUEST_BUDGET,
      rosters: {
        ...rosterDeps({ count: 0 }),
        directories: () => Promise.resolve([]),
        bodies: () =>
          Promise.resolve({
            bodies: [body],
            pages: new Map([[membersUrl, { url: membersUrl, html: emptyHtml, checkedAt }]]),
          }),
      },
    });
    expect((await runStage(module, ctx, [STATE], { dryRun: false })).exitCode).toBe(0);
    const attempts = await rows(bucket, ATTEMPTS_FILE, AttemptSchema);
    expect(attempts).toContainEqual({
      office: R_COUNCIL(4),
      method: 'body-page',
      checked: checkedAt,
      rejected: false,
      outcome: 'zero_yield',
      cost: 1,
      digest: zeroYieldDigest(R_COUNCIL(4), 'body-page', 'sourcedRoster', checkedAt),
    });
    const officeObs = new Map([
      [
        R_COUNCIL(4),
        {
          unit: BODY.unit_key,
          district: null,
          type: 'city-council',
          seats: 1,
          hits: 0,
          due: null,
          page: true,
        },
      ],
    ]);
    const reconciled = reconcile(
      [],
      attempts.filter((r) => r.office === R_COUNCIL(4) && !r.field),
      officeObs,
      new Set(),
      '2026-11-26',
      1,
    );
    expect(reconciled.receipts).toHaveLength(1);
    expect(reconciled.receipts[0]?.outcome).toBe('zero_yield');
    const ranked = learn(
      outcomes(STATE, reconciled.receipts),
      {
        state: STATE,
        unit: BODY.unit_key,
        district: null,
        office: R_COUNCIL(4),
        seats: 1,
        type: 'city-council',
        field: 'sourcedRoster',
      },
      ['body-page', 'state-directory'],
    );
    expect(ranked[0]).toBe('state-directory');
  });

  it('emits zero-yield state-directory attempts with cost for clean unplaced rows and demotes in learning', async () => {
    const { bucket, ctx } = await setup(DAY_1);
    await seedRosterInputs(bucket);
    const unplacedRows: DirectoryRow[] = [
      directoryRow({
        officeTitle: 'City Attorney',
        holder: holderName('Pat Counsel', 'Pat', 'Counsel'),
        quote: 'Fixture | City Attorney | Pat Counsel',
      }),
      directoryRow({
        officeTitle: 'City Council',
        seat: 'Seat Unknown',
        holder: holderName('Jamie Unplaced', 'Jamie', 'Unplaced'),
        quote: 'Fixture | City Council | Seat Unknown | Jamie Unplaced',
        sourceUrl: R_DIRECTORY + '?page=2',
      }),
    ];
    const module = makeS09Local({
      loadDiscovery: () => Promise.resolve(discovery([])),
      budget: LOCAL_REQUEST_BUDGET,
      rosters: {
        ...rosterDeps({ count: 0 }),
        directories: (context) =>
          Promise.resolve(
            context.today === DAY_1.slice(0, 10)
              ? [{ ...DIRECTORY, rows: unplacedRows }]
              : [{ kind: 'failed', directory: 'wa-fixture-directory' } as const],
          ),
        bodies: () => Promise.resolve({ bodies: [], pages: new Map() }),
      },
    });
    expect((await runStage(module, ctx, [STATE], { dryRun: false })).exitCode).toBe(0);
    const attempts = await rows(bucket, ATTEMPTS_FILE, AttemptSchema);
    expect(attempts).toEqual(
      [1, 2, 3, 4].map(R_COUNCIL).map((office) => ({
        office,
        method: 'state-directory',
        checked: R_READ_AT,
        rejected: false,
        outcome: 'zero_yield',
        cost: 2,
        digest: zeroYieldDigest(office, 'state-directory', 'sourcedRoster', R_READ_AT),
      })),
    );
    expect(JSON.stringify(attempts)).not.toMatch(/https?:|Counsel|Unplaced/u);

    // Replaying the cached read stays deterministic; a failed refresh never emits zero-yield.
    const next = await setup('2026-11-27T03:17:00.000Z', bucket);
    expect((await runStage(module, next.ctx, [STATE], { dryRun: false })).exitCode).toBe(0);
    expect(await rows(bucket, ATTEMPTS_FILE, AttemptSchema)).toEqual(attempts);
    const failed = await setup('2026-12-03T03:17:00.000Z', bucket);
    expect((await runStage(module, failed.ctx, [STATE], { dryRun: false })).exitCode).toBe(0);
    expect(await rows(bucket, ATTEMPTS_FILE, AttemptSchema)).toEqual([]);

    const officeObs = new Map([
      [
        R_COUNCIL(1),
        {
          unit: R_CITY,
          district: null,
          type: 'city-council',
          seats: 1,
          hits: 0,
          due: null,
          page: true,
        },
      ],
    ]);
    const reconciled = reconcile(
      [],
      attempts.filter((r) => r.office === R_COUNCIL(1)),
      officeObs,
      new Set(),
      '2026-11-26',
      1,
    );
    expect(reconciled.receipts).toHaveLength(1);
    expect(reconciled.receipts[0]).toMatchObject({
      method: 'state-directory',
      outcome: 'zero_yield',
      cost: 2,
    });
    const ranked = learn(
      outcomes(STATE, reconciled.receipts),
      {
        state: STATE,
        unit: R_CITY,
        district: null,
        office: R_COUNCIL(1),
        seats: 1,
        type: 'city-council',
        field: 'sourcedRoster',
      },
      ['state-directory', 'body-page'],
    );
    expect(ranked[0]).toBe('body-page');
  });

  it('emits zero-yield roster-page attempts with cost for ambiguous or scanned s06-extract pages', async () => {
    const { bucket, ctx } = await setup(DAY_1);
    await seedRosterInputs(bucket);
    const checkedAt = '2026-11-25T07:15:00.000Z';
    const unitSha = 'a'.repeat(64);
    const holderRows: HolderRow[] = [
      {
        office_key: R_COUNCIL(1),
        name: 'Avery Quill',
        unit_sha256: unitSha,
        url: R_SITE + 'roster-a',
        quote: 'Avery Quill, District 1',
        evidence_kind: 'page',
        checked_at: checkedAt,
      },
      {
        office_key: R_COUNCIL(1),
        name: 'Morgan Vale',
        unit_sha256: unitSha,
        url: R_SITE + 'roster-b',
        quote: 'Morgan Vale, District 1',
        evidence_kind: 'page',
        checked_at: checkedAt,
      },
      {
        office_key: R_COUNCIL(2),
        name: 'Scanned Name',
        unit_sha256: unitSha,
        url: R_SITE + 'scan.pdf',
        quote: 'Scanned Name, District 2',
        evidence_kind: 'scanned',
        checked_at: checkedAt,
      },
    ];
    await writeStageOutput(bucket, 's06-extract', STATE, {
      [S06_EXTRACT_FILES.holders]: holderRows,
    });
    const module = makeS09Local({
      loadDiscovery: () => Promise.resolve(discovery([])),
      budget: LOCAL_REQUEST_BUDGET,
      rosters: {
        ...rosterDeps({ count: 0 }),
        directories: () => Promise.resolve([]),
        bodies: () => Promise.resolve({ bodies: [], pages: new Map() }),
      },
    });
    expect((await runStage(module, ctx, [STATE], { dryRun: false })).exitCode).toBe(0);
    const attempts = await rows(bucket, ATTEMPTS_FILE, AttemptSchema);
    expect(attempts).toEqual([
      {
        office: R_COUNCIL(1),
        method: 'roster-page',
        checked: checkedAt,
        rejected: false,
        outcome: 'zero_yield',
        cost: 2,
        digest: zeroYieldDigest(R_COUNCIL(1), 'roster-page', 'sourcedRoster', checkedAt),
      },
      {
        office: R_COUNCIL(2),
        method: 'roster-page',
        checked: checkedAt,
        rejected: false,
        outcome: 'zero_yield',
        cost: 1,
        digest: zeroYieldDigest(R_COUNCIL(2), 'roster-page', 'sourcedRoster', checkedAt),
      },
    ]);
    expect(JSON.stringify(attempts)).not.toMatch(/https?:|Quill|Vale|Scanned/u);

    const officeObs = new Map([
      [
        R_COUNCIL(1),
        {
          unit: R_CITY,
          district: null,
          type: 'city-council',
          seats: 1,
          hits: 0,
          due: null,
          page: true,
        },
      ],
    ]);
    const reconciled = reconcile(
      [],
      attempts.filter((r) => r.office === R_COUNCIL(1)),
      officeObs,
      new Set(),
      '2026-11-26',
      1,
    );
    expect(reconciled.receipts).toHaveLength(1);
    const ranked = learn(
      outcomes(STATE, reconciled.receipts),
      {
        state: STATE,
        unit: R_CITY,
        district: null,
        office: R_COUNCIL(1),
        seats: 1,
        type: 'city-council',
        field: 'sourcedRoster',
      },
      ['roster-page', 'state-directory'],
    );
    expect(ranked[0]).toBe('state-directory');
  });

  it('observes accepted directory links once, excluding foreign hosts and failed refreshes', async () => {
    const { bucket, ctx } = await setup(DAY_1);
    await seedRosterInputs(bucket);
    const home = R_SITE + 'council';
    const row = directoryRow({ bodyPage: home, quote: 'Fixture | City Council | ' + home });
    const module = makeS09Local({
      loadDiscovery: () => Promise.resolve(discovery([])),
      budget: LOCAL_REQUEST_BUDGET,
      rosters: {
        ...rosterDeps({ count: 0 }),
        directories: (context) =>
          Promise.resolve(
            context.today === DAY_1.slice(0, 10)
              ? [
                  {
                    ...DIRECTORY,
                    rows: [row, row, { ...row, bodyPage: 'https://other.example.gov/council' }],
                  },
                ]
              : [{ kind: 'failed', directory: 'wa-fixture-directory' } as const],
          ),
        bodies: () => Promise.resolve({ bodies: [], pages: new Map() }),
      },
    });
    expect((await runStage(module, ctx, [STATE], { dryRun: false })).exitCode).toBe(0);
    const attempts = await rows(bucket, ATTEMPTS_FILE, AttemptSchema);
    expect(attempts).toEqual(
      [1, 2, 3, 4].map(R_COUNCIL).map((office) => ({
        office,
        field: 'bodyPage',
        method: 'state-directory',
        checked: R_READ_AT,
        rejected: false,
        digest: fieldDigest(office, 'bodyPage', home, R_DIRECTORY, R_READ_AT),
      })),
    );
    const next = await setup('2026-11-27T03:17:00.000Z', bucket);
    expect((await runStage(module, next.ctx, [STATE], { dryRun: false })).exitCode).toBe(0);
    expect(await rows(bucket, ATTEMPTS_FILE, AttemptSchema)).toEqual(attempts);
    const later = await setup('2026-12-03T03:17:00.000Z', bucket);
    expect((await runStage(module, later.ctx, [STATE], { dryRun: false })).exitCode).toBe(0);
    expect(await rows(bucket, ATTEMPTS_FILE, AttemptSchema)).toEqual([]);
  });

  it('a directory holder and a body-page holder of the same seat give one high holder', async () => {
    const { bucket, fetcher, ctx } = await setup(DAY_1);
    await seedRosterInputs(bucket);
    const reads = { count: 0 };
    const module = makeS09Local({
      loadDiscovery: () => Promise.resolve(discovery([])),
      budget: LOCAL_REQUEST_BUDGET,
      rosters: rosterDeps(reads),
    });
    expect((await runStage(module, ctx, [STATE], { dryRun: false })).exitCode).toBe(0);
    expect(fetcher.requests).toEqual([]);

    const holders = await rows(bucket, 'officeholders', BOfficeholderSchema);
    const quill = holders.filter((row) => row.office_key === R_COUNCIL(1));
    expect(quill).toHaveLength(1);
    expect(quill[0]).toMatchObject({
      person_key: `roster:${R_COUNCIL(1)}:avery quill`,
      seat_label: 'District 1',
      term_end: '2027-01-05',
    });
    // The directory named the holder first; the body's own page is the second source.
    expect(quill[0]?.field_meta['person']).toMatchObject({
      source_url: R_DIRECTORY,
      quote: 'Fixture | City Council | District 1 | Avery Quill',
      confidence: 'high',
      second_source_url: BODY_FIXTURES.legistar.url,
      checked_at: R_READ_AT,
    });
    expect(quill[0]?.field_meta['term_end']).toMatchObject({
      source_url: BODY_FIXTURES.legistar.url,
      confidence: 'medium',
    });

    // Only the introducing directory gets an attempt, even after a second source agrees.
    const attempts = await rows(bucket, ATTEMPTS_FILE, AttemptSchema);
    expect(attempts.filter((r) => r.office === R_COUNCIL(1) && !r.field)).toEqual([
      {
        office: R_COUNCIL(1),
        method: 'state-directory',
        checked: R_READ_AT,
        rejected: false,
        digest: evidenceDigest(
          R_COUNCIL(1),
          `roster:${R_COUNCIL(1)}:avery quill`,
          R_DIRECTORY,
          R_READ_AT,
        ),
      },
    ]);

    // A holder only one source names stays medium.
    const vale = holders.find((row) => row.office_key === R_COUNCIL(4));
    expect(vale?.person_key).toBe(`roster:${R_COUNCIL(4)}:rowan vale`);
    expect(vale?.field_meta['person']?.confidence).toBe('medium');
    expect(vale?.field_meta['person']?.second_source_url).toBeUndefined();
    const marrow = holders.find((row) => row.office_key === R_COUNCIL(2));
    expect(marrow?.field_meta['person']).toMatchObject({
      source_url: BODY_FIXTURES.legistar.url,
      confidence: 'medium',
    });
    expect(holders.map((row) => row.office_key).sort()).toEqual(
      [1, 2, 3, 4].map((n) => R_COUNCIL(n)),
    );

    const people = await rows(bucket, 'people', BPersonSchema);
    expect(people.map((person) => person.name).sort()).toEqual([
      'Avery Quill',
      'Blake Marrow',
      'Dana Okafor-Reyes',
      'Rowan Vale',
    ]);

    // The directory's body size, on every seat of the council, as page evidence.
    const facts = (await rows(bucket, 'facts', FactSchema)).filter(
      (fact) => fact.field === 'body_size',
    );
    expect(facts.map((fact) => [fact.key, fact.value, fact.evidence.kind])).toEqual(
      [1, 2, 3, 4].map((n) => [R_COUNCIL(n), 4, 'page']),
    );

    // The read is stored with its day; the unit's site is a discovery candidate.
    const stored = await readRosterState(ctx, STATE, 'directories', StoredDirectoriesSchema);
    expect(stored?.read_on).toBe('2026-11-26');
    expect(await discoveryCandidates(ctx, STATE)).toEqual(
      new Map([[R_CITY, [{ url: R_SITE, found_via: 'state_directory' }]]]),
    );
    const meta = await readStageMeta(bucket, 's09-local', STATE);
    expect(meta?.datasets['wa-fixture-directory']).toMatchObject({
      downloaded_on: '2026-11-26',
      source_url: R_DIRECTORY,
    });
    expect(meta?.checks.find((check) => check.name === 'rosters')?.detail).toContain(
      'roster_high=1',
    );

    // The next day re-matches the stored read and does not read the directory again.
    const next = await setup('2026-11-27T03:17:00.000Z', bucket);
    expect((await runStage(module, next.ctx, [STATE], { dryRun: false })).exitCode).toBe(0);
    expect(reads.count).toBe(1);
    const again = await rows(bucket, 'officeholders', BOfficeholderSchema);
    expect(
      again.find((row) => row.office_key === R_COUNCIL(1))?.field_meta['person']?.confidence,
    ).toBe('high');
  });

  it('preserves abbreviated seat proof and separates school boards listed on the same unit page', async () => {
    const { bucket, ctx } = await setup(DAY_1);
    await seedRosterInputs(bucket);
    const quote = 'Avery Quill, Dist. 2';
    const directoryRows = [
      directoryRow({
        officeTitle: 'City Council',
        seat: 'Dist. 2',
        holder: holderName('Avery Quill', 'Avery', 'Quill'),
        quote,
      }),
      directoryRow({
        bodyName: 'BOARD OF EDUCATION',
        seat: 'Dist. 2',
        holder: holderName('Rowan Vale', 'Rowan', 'Vale'),
        quote: 'Rowan Vale, Dist. 2',
      }),
      directoryRow({
        officeTitle: 'School Board',
        seat: 'District 1',
        holder: holderName('Sam Other', 'Sam', 'Other'),
        quote: 'Sam Other, District 1',
      }),
      directoryRow({
        officeTitle: 'City Council',
        seat: 'Dist. 3',
        holder: holderName('Blake Marrow', 'Blake', 'Marrow'),
        quote: 'Blake Marrow, Dist. 3',
        termEnd: '2025',
      }),
    ];
    const stage = makeS09Local({
      loadDiscovery: () => Promise.resolve(discovery([])),
      budget: LOCAL_REQUEST_BUDGET,
      rosters: {
        ...rosterDeps({ count: 0 }),
        directories: () => Promise.resolve([{ ...DIRECTORY, rows: directoryRows }]),
        bodies: () => Promise.resolve({ bodies: [], pages: new Map() }),
      },
    });
    expect((await runStage(stage, ctx, [STATE], { dryRun: false })).exitCode).toBe(0);
    const holders = await rows(bucket, 'officeholders', BOfficeholderSchema);
    expect(holders).toHaveLength(1);
    expect(holders[0]).toMatchObject({
      office_key: R_COUNCIL(2),
      seat_label: 'Dist. 2',
      field_meta: { person: { quote, source_url: R_DIRECTORY, checked_at: R_READ_AT } },
    });
  });

  it('two sources naming different people for one seat place neither', async () => {
    const { bucket, ctx } = await setup(DAY_1);
    await seedRosterInputs(bucket);
    const deps = rosterDeps({ count: 0 });
    const module = makeS09Local({
      loadDiscovery: () => Promise.resolve(discovery([])),
      budget: LOCAL_REQUEST_BUDGET,
      rosters: {
        ...deps,
        directories: () =>
          Promise.resolve([
            {
              ...DIRECTORY,
              rows: [
                directoryRow({
                  officeTitle: 'City Council',
                  seat: 'District 2',
                  holder: holderName('Sam Other', 'Sam', 'Other'),
                  quote: 'Fixture | City Council | District 2 | Sam Other',
                }),
              ],
            },
          ]),
      },
    });
    expect((await runStage(module, ctx, [STATE], { dryRun: false })).exitCode).toBe(0);
    const holders = await rows(bucket, 'officeholders', BOfficeholderSchema);
    const attempts = await rows(bucket, ATTEMPTS_FILE, AttemptSchema);
    expect(
      attempts
        .filter((r) => r.rejected)
        .map((r) => [r.office, r.method])
        .sort(),
    ).toEqual([
      [R_COUNCIL(2), 'body-page'],
      [R_COUNCIL(2), 'state-directory'],
    ]);
    // District 2 has one seat and two sources name different people for it: neither is placed
    // by guess, both are listed, and the other seats keep their holders.
    expect(holders.filter((row) => row.office_key === R_COUNCIL(2))).toEqual([]);
    expect(holders.filter((row) => row.office_key === R_COUNCIL(1))).toHaveLength(1);
    const listed = await rows(bucket, 'listed_holders', ListedHolderRowSchema);
    expect(
      listed
        .filter((row) => row.reason === 'over_seats')
        .map((row) => [row.office_key, row.name, row.source])
        .sort(),
    ).toEqual([
      [R_COUNCIL(2), 'Blake Marrow', 'body_page'],
      [R_COUNCIL(2), 'Sam Other', 'directory'],
    ]);
  });
  it('a mixed batch recovers only the failed source without advancing other evidence clocks', async () => {
    const bucket = createMemoryBucket();
    await seedRosterInputs(bucket);
    const calls: string[][] = [];
    const main = DIRECTORY.directory;
    const unavailable = 'wa-other';
    const skipped = 'wa-stop';
    const stage = makeS09Local({
      loadDiscovery: () => Promise.resolve(discovery([])),
      budget: LOCAL_REQUEST_BUDGET,
      rosters: {
        ...rosterDeps({ count: 0 }),
        directories: (c, _state, skip) => {
          const wanted = [main, unavailable, skipped].filter((k) => !skip?.has(k));
          calls.push(wanted);
          const reads: DirectoryRead[] = [];
          if (wanted.includes(main)) reads.push(DIRECTORY);
          if (wanted.includes(unavailable))
            reads.push(
              c.today === '2026-11-26'
                ? { kind: 'fetch_error', directory: unavailable, url: R_DIRECTORY }
                : {
                    ...DIRECTORY,
                    directory: unavailable,
                    rows: DIRECTORY.rows.slice(0, 1).map((row) => ({
                      ...row,
                      directory: unavailable,
                    })),
                  },
            );
          if (wanted.includes(skipped))
            reads.push({ kind: 'terms_refused', directory: skipped, sentence: 'Fixture policy' });
          return Promise.resolve(reads);
        },
        bodies: () => Promise.resolve({ bodies: [], pages: new Map() }),
      },
    });
    for (const instant of [
      R_READ_AT,
      '2026-11-26T03:25:00.000Z',
      '2026-11-26T04:30:00.000Z',
      '2026-11-26T06:30:00.000Z',
      '2026-11-27T03:17:00.000Z',
      '2026-11-28T03:17:00.000Z',
    ]) {
      const { ctx } = await setup(instant, bucket);
      expect((await runStage(stage, ctx, [STATE], { dryRun: false })).exitCode).toBe(0);
      const held = await rows(bucket, 'officeholders', BOfficeholderSchema);
      expect(
        held.find((h) => h.office_key === R_COUNCIL(4))?.field_meta['person']?.checked_at,
      ).toBe(R_READ_AT);
      const stored = await readRosterState(ctx, STATE, 'directories', StoredDirectoriesSchema);
      expect(stored?.payload.rows.filter((row) => row.directory === main)).toHaveLength(3);
      expect(stored?.payload.outcomes[skipped]).toBe('terms_refused');
      expect((await readStageMeta(bucket, 's09-local', STATE))?.datasets[main]?.downloaded_on).toBe(
        '2026-11-26',
      );
    }
    expect(calls).toEqual([[main, unavailable, skipped], [unavailable], [unavailable]]);
    const { ctx } = await setup('2026-12-03T03:17:00.000Z', bucket);
    expect((await runStage(stage, ctx, [STATE], { dryRun: false })).exitCode).toBe(0);
    expect(calls.at(-1)).toEqual([main, skipped]);
  });
  it('retries a transient directory batch on the next day, then restores normal freshness', async () => {
    const bucket = createMemoryBucket();
    await seedRosterInputs(bucket);
    let attempts = 0;
    const stage = makeS09Local({
      loadDiscovery: () => Promise.resolve(discovery([])),
      budget: LOCAL_REQUEST_BUDGET,
      rosters: {
        ...rosterDeps({ count: 0 }),
        directories: () => {
          attempts++;
          return Promise.resolve<DirectoryRead[]>(
            attempts === 1
              ? [{ kind: 'fetch_error', directory: DIRECTORY.directory, url: R_DIRECTORY }]
              : [DIRECTORY],
          );
        },
        bodies: () => Promise.resolve({ bodies: [], pages: new Map() }),
      },
    });
    for (const [day, expected] of [
      ['2026-11-26', 1],
      ['2026-11-26', 1],
      ['2026-11-27', 2],
      ['2026-11-28', 2],
    ] as const) {
      const { ctx } = await setup(day + 'T03:17:00.000Z', bucket);
      expect((await runStage(stage, ctx, [STATE], { dryRun: false })).exitCode).toBe(0);
      expect(attempts).toBe(expected);
    }
  });
  it('keeps only recent proof through repeated access interruptions and never renews it', async () => {
    const bucket = createMemoryBucket();
    await seedRosterInputs(bucket);
    const directory = DIRECTORY.directory;
    async function refresh(day: string, read: DirectoryRead) {
      const { ctx } = await setup(day + 'T03:17:00.000Z', bucket);
      const stage = makeS09Local({
        loadDiscovery: () => Promise.resolve(discovery([])),
        budget: LOCAL_REQUEST_BUDGET,
        rosters: {
          ...rosterDeps({ count: 0 }),
          refreshDays: 1,
          directories: () => Promise.resolve([read]),
          bodies: () => Promise.resolve({ bodies: [], pages: new Map() }),
        },
      });
      expect((await runStage(stage, ctx, [STATE], { dryRun: false })).exitCode).toBe(0);
      return rows(bucket, 'officeholders', BOfficeholderSchema);
    }
    expect(
      await refresh('2026-11-26', {
        ...DIRECTORY,
        rows: [
          ...DIRECTORY.rows.map((r) =>
            r.seat === 'District 1' ? { ...r, termEnd: '2026-11-26' } : r,
          ),
          directoryRow({
            officeTitle: 'City Council',
            seat: 'District 3',
            holder: holderName('Cy North', 'Cy', 'North'),
            asOf: '2026-11-19',
            quote: 'District 3 Cy North',
          }),
        ],
      }),
    ).toHaveLength(3);
    for (const [day, read] of [
      ['2026-11-27', { kind: 'refused', directory, status: 403, url: R_DIRECTORY }],
      ['2026-11-28', { kind: 'deferred', directory }],
      ['2026-12-03', { kind: 'fetch_error', directory, url: R_DIRECTORY }],
    ] as const) {
      const held = await refresh(day, read);
      // District 1 is held for 60 days past termEnd with term_ended_on set; Districts 3 and 4
      // survive the 21-day retention window counted from read_on, preserving original checked_at.
      expect(held).toHaveLength(3);
      expect(held.map((h) => h.office_key)).toEqual([R_COUNCIL(1), R_COUNCIL(3), R_COUNCIL(4)]);
      expect(held.find((h) => h.office_key === R_COUNCIL(1))?.term_ended_on).toBe('2026-11-26');
      expect(
        held.every((h) => {
          const person = h.field_meta['person'];
          return person?.source_url === R_DIRECTORY && person.checked_at === R_READ_AT;
        }),
      ).toBe(true);
      expect(await rows(bucket, ATTEMPTS_FILE, AttemptSchema)).toEqual([]);
      const carriedFacts = await rows(bucket, 'facts', FactSchema);
      expect(carriedFacts.length).toBeGreaterThan(0);
      expect(carriedFacts.every((f) => f.evidence.checked_at === R_READ_AT)).toBe(true);
    }
    // Past day 21, carried rows stay preserved with their original check timestamp until replaced
    // or their term-end hold expires (District 1 expires after 60 days past 2026-11-26).
    const day22 = await refresh('2026-12-18', { kind: 'failed', directory });
    expect(day22.map((h) => h.office_key)).toEqual([R_COUNCIL(1), R_COUNCIL(3), R_COUNCIL(4)]);
    expect(day22.every((h) => h.field_meta['person']?.checked_at === R_READ_AT)).toBe(true);
    const afterTermHold = await refresh('2027-01-26', { kind: 'failed', directory });
    expect(afterTermHold.map((h) => h.office_key)).toEqual([R_COUNCIL(3), R_COUNCIL(4)]);
    expect(afterTermHold.every((h) => h.field_meta['person']?.checked_at === R_READ_AT)).toBe(true);
  });
  it('preserves stored rows across format, not_found, terms_refused, and empty reads while accepting smaller non-empty updates', async () => {
    const directory = DIRECTORY.directory;
    for (const result of [
      { kind: 'terms_refused', directory, sentence: 'Fixture policy' },
      { kind: 'format', directory, url: R_DIRECTORY },
      { kind: 'not_found', directory, url: R_DIRECTORY },
      { ...DIRECTORY, rows: [] },
      { ...DIRECTORY, rows: DIRECTORY.rows.slice(0, 1), refused: [R_DIRECTORY] },
    ] as const) {
      const { ctx, bucket } = await setup(DAY_1);
      await seedRosterInputs(bucket);
      const stage = makeS09Local({
        loadDiscovery: () => Promise.resolve(discovery([])),
        budget: LOCAL_REQUEST_BUDGET,
        rosters: {
          ...rosterDeps({ count: 0 }),
          refreshDays: 1,
          directories: (c) => Promise.resolve([c.today === '2026-11-26' ? DIRECTORY : result]),
          bodies: () => Promise.resolve({ bodies: [], pages: new Map() }),
        },
      });
      expect((await runStage(stage, ctx, [STATE], { dryRun: false })).exitCode).toBe(0);
      const next = await setup('2026-11-27T03:17:00.000Z', bucket);
      expect((await runStage(stage, next.ctx, [STATE], { dryRun: false })).exitCode).toBe(0);
      const held = await rows(bucket, 'officeholders', BOfficeholderSchema);
      if (result.kind === 'ok' && result.rows.length > 0) {
        expect(held.map((r) => r.office_key)).toEqual([R_COUNCIL(1)]);
      } else {
        // Non-ok outcomes and empty ok reads carry forward the last good rows with their original checked_at.
        expect(held.map((r) => r.office_key)).toEqual([R_COUNCIL(1), R_COUNCIL(4)]);
        expect(held.every((h) => h.field_meta['person']?.checked_at === R_READ_AT)).toBe(true);
      }
    }
  });
  it('a directory whose reader failed keeps its stored rows until it reads again', async () => {
    const { bucket, ctx } = await setup(DAY_1);
    await seedRosterInputs(bucket);
    const deps = rosterDeps({ count: 0 });
    const first = makeS09Local({
      loadDiscovery: () => Promise.resolve(discovery([])),
      budget: LOCAL_REQUEST_BUDGET,
      rosters: deps,
    });
    expect((await runStage(first, ctx, [STATE], { dryRun: false })).exitCode).toBe(0);

    // A week later the directory is due again, and its reader stops on an error.
    const later = await setup('2026-12-03T03:17:00.000Z', bucket);
    const failing = makeS09Local({
      loadDiscovery: () => Promise.resolve(discovery([])),
      budget: LOCAL_REQUEST_BUDGET,
      rosters: {
        ...deps,
        directories: () =>
          Promise.resolve([{ kind: 'failed', directory: 'wa-fixture-directory' } as const]),
      },
    });
    expect((await runStage(failing, later.ctx, [STATE], { dryRun: false })).exitCode).toBe(0);
    const stored = await readRosterState(later.ctx, STATE, 'directories', StoredDirectoriesSchema);
    expect(stored?.read_on).toBe('2026-12-03');
    expect(stored?.payload.outcomes).toEqual({ 'wa-fixture-directory': 'failed' });
    expect(stored?.payload.rows.length).toBeGreaterThan(0);
    const holders = await rows(bucket, 'officeholders', BOfficeholderSchema);
    expect(holders.find((row) => row.office_key === R_COUNCIL(4))?.person_key).toBe(
      `roster:${R_COUNCIL(4)}:rowan vale`,
    );
  });

  it('incrementally reads a newly registered always-active website directory without re-reading fresh ones', async () => {
    const { bucket, ctx } = await setup(DAY_1);
    const unit = 'census:991100';
    const cityUrl = 'https://www.fixture-co.example.gov';
    await writeStageOutput(bucket, 's01-base', 'CO', {
      jurisdictions: [
        rowJurisdiction(unit, {
          state: 'CO',
          kind: 'city',
          name: 'Fixture city',
          website: null,
        }),
      ],
    });
    await writeStageOutput(bucket, 's04-expand', 'CO', {
      [OFFICE_REFS_FILE]: [
        officeRef('co-fixture-city-council', {
          jurisdiction_key: unit,
          jurisdiction_kind: 'city',
          office_type_id: 'city-council',
          seats: 5,
        }),
      ],
      offices: [
        rowOffice('co-fixture-city-council', {
          jurisdiction_key: unit,
          office_type_id: 'city-council',
          seats: 5,
        }),
      ],
    });
    const skippedSets: string[][] = [];
    const emptyCounts = { documents: 1, rows: 0, holders: 0, droppedContact: 0, unread: 0 };
    let pass = 0;
    const stage = makeS09Local({
      loadDiscovery: () => Promise.resolve(discovery([])),
      budget: LOCAL_REQUEST_BUDGET,
      rosters: {
        ...rosterDeps({ count: 0 }),
        bodies: () => Promise.resolve({ bodies: [], pages: new Map() }),
        directories: (_ctx, _state, skip) => {
          pass += 1;
          skippedSets.push([...(skip ?? [])].sort());
          if (pass === 1) {
            return Promise.resolve([
              {
                kind: 'ok',
                directory: 'co-courts',
                rows: [
                  directoryRow({
                    directory: 'co-courts',
                    unit: { state: 'CO', name: 'Fixture', kind: 'city', county: null },
                    unitSite: cityUrl,
                    sourceUrl: 'https://www.coloradojudicial.gov/courts',
                    quote: 'Fixture court ' + cityUrl,
                    readOn: DAY_1.slice(0, 10),
                  }),
                ],
                counts: { documents: 1, rows: 1, holders: 0, droppedContact: 0, unread: 0 },
                refused: [],
                failed: [],
                unreadLines: [],
              },
            ]);
          }
          return Promise.resolve([
            {
              kind: 'ok',
              directory: 'co-dola-websites',
              rows: [
                directoryRow({
                  directory: 'co-dola-websites',
                  unit: { state: 'CO', name: 'Fixture', kind: 'city', county: null },
                  unitSite: cityUrl,
                  sourceUrl: 'https://storage.googleapis.com/co-publicdata/lginfo.csv',
                  quote: 'Fixture city ' + cityUrl,
                  readOn: DAY_1.slice(0, 10),
                }),
              ],
              counts: { documents: 1, rows: 1, holders: 0, droppedContact: 0, unread: 0 },
              refused: [],
              failed: [],
              unreadLines: [],
            },
            {
              kind: 'ok',
              directory: 'co-denver-council',
              rows: [],
              counts: emptyCounts,
              refused: [],
              failed: [],
              unreadLines: [],
            },
            {
              kind: 'ok',
              directory: 'co-courts-appellate',
              rows: [],
              counts: emptyCounts,
              refused: [],
              failed: [],
              unreadLines: [],
            },
            {
              kind: 'ok',
              directory: 'co-aurora-council',
              rows: [],
              counts: emptyCounts,
              refused: [],
              failed: [],
              unreadLines: [],
            },
            {
              kind: 'ok',
              directory: 'co-ccca-clerks',
              rows: [],
              counts: emptyCounts,
              refused: [],
              failed: [],
              unreadLines: [],
            },
            {
              kind: 'ok',
              directory: 'co-cci-commissioners',
              rows: [],
              counts: emptyCounts,
              refused: [],
              failed: [],
              unreadLines: [],
            },
            {
              kind: 'ok',
              directory: 'co-cctpta-treasurers',
              rows: [],
              counts: emptyCounts,
              refused: [],
              failed: [],
              unreadLines: [],
            },
            {
              kind: 'ok',
              directory: 'co-cml-municipal',
              rows: [],
              counts: emptyCounts,
              refused: [],
              failed: [],
              unreadLines: [],
            },
            ...CO_SPECIAL_DISTRICT_IDS.map((directory) => ({
              kind: 'ok' as const,
              directory,
              rows: [],
              counts: emptyCounts,
              refused: [],
              failed: [],
              unreadLines: [],
            })),
            {
              kind: 'ok',
              directory: 'co-management-notices',
              rows: [],
              counts: emptyCounts,
              refused: [],
              failed: [],
              unreadLines: [],
            },
            {
              kind: 'ok',
              directory: 'co-osa-exemptions',
              rows: [],
              counts: emptyCounts,
              refused: [],
              failed: [],
              unreadLines: [],
            },
            {
              kind: 'ok',
              directory: 'co-osa-filings',
              rows: [],
              counts: emptyCounts,
              refused: [],
              failed: [],
              unreadLines: [],
            },
            {
              kind: 'ok',
              directory: 'co-bid-rosters',
              rows: [],
              counts: emptyCounts,
              refused: [],
              failed: [],
              unreadLines: [],
            },
            {
              kind: 'ok',
              directory: 'civicpatch-verified-co',
              rows: [],
              counts: emptyCounts,
              refused: [],
              failed: [],
              unreadLines: [],
            },
            {
              kind: 'ok',
              directory: 'co-election-cancellations',
              rows: [],
              counts: emptyCounts,
              refused: [],
              failed: [],
              unreadLines: [],
            },
          ]);
        },
      },
    });
    // Pass 1 populates fresh outcomes for co-courts only.
    expect((await runStage(stage, ctx, ['CO'], { dryRun: false })).exitCode).toBe(0);
    // Pass 2 on the next day sees co-dola-websites missing and reads only it.
    const day2 = await setup('2026-11-27T03:17:00.000Z', bucket);
    expect((await runStage(stage, day2.ctx, ['CO'], { dryRun: false })).exitCode).toBe(0);
    // Pass 3 later the same day has all always-active readers present and skips reading altogether.
    const day2Later = await setup('2026-11-27T09:17:00.000Z', bucket);
    expect((await runStage(stage, day2Later.ctx, ['CO'], { dryRun: false })).exitCode).toBe(0);
    expect(pass).toBe(2);
    expect(skippedSets).toEqual([[], ['co-courts']]);
    // Pass 4 on day 3 only unskips the daily rotating co-osa-filings reader, keeping weekly ones skipped.
    const day3 = await setup('2026-11-28T03:17:00.000Z', bucket);
    expect((await runStage(stage, day3.ctx, ['CO'], { dryRun: false })).exitCode).toBe(0);
    expect(pass).toBe(3);
    expect(skippedSets[2]).toContain('co-courts');
    expect(skippedSets[2]).toContain('co-dola-websites');
    expect(skippedSets[2]).not.toContain('co-osa-filings');
    expect((await discoveryCandidates(day2.ctx, 'CO')).get(unit)).toEqual([
      { url: cityUrl, found_via: 'state_directory' },
    ]);
  });

  it.each([
    ['IA', 'ia-gov-local-websites', 'https://www.iowa.gov/local-government'],
    [
      'ND',
      'nd-gov-city-websites',
      'https://www.nd.gov/government/local-government/city-website-list',
    ],
  ] as const)(
    'routes %s website-only directory rows into site_candidates instead of directory_out_of_scope',
    async (st, directory, sourceUrl) => {
      const { bucket, ctx } = await setup(DAY_1);
      const unit = 'census:991200';
      const cityUrl = `https://www.fixture-${st.toLowerCase()}.example.gov`;
      await writeStageOutput(bucket, 's01-base', st, {
        jurisdictions: [
          rowJurisdiction(unit, {
            state: st,
            kind: 'city',
            name: 'Fixture city',
            website: null,
          }),
        ],
      });
      await writeStageOutput(bucket, 's04-expand', st, {
        [OFFICE_REFS_FILE]: [
          officeRef(`${st.toLowerCase()}-fixture-city-council`, {
            jurisdiction_key: unit,
            jurisdiction_kind: 'city',
            office_type_id: 'city-council',
            seats: 5,
          }),
        ],
        offices: [
          rowOffice(`${st.toLowerCase()}-fixture-city-council`, {
            jurisdiction_key: unit,
            office_type_id: 'city-council',
            seats: 5,
          }),
        ],
      });
      const stage = makeS09Local({
        loadDiscovery: () => Promise.resolve(discovery([])),
        budget: LOCAL_REQUEST_BUDGET,
        rosters: {
          ...rosterDeps({ count: 0 }),
          bodies: () => Promise.resolve({ bodies: [], pages: new Map() }),
          directories: () =>
            Promise.resolve([
              {
                kind: 'ok',
                directory,
                rows: [
                  directoryRow({
                    directory,
                    unit: { state: st, name: 'Fixture', kind: 'city', county: null },
                    unitSite: cityUrl,
                    sourceUrl,
                    quote: 'Fixture city ' + cityUrl,
                    readOn: DAY_1.slice(0, 10),
                  }),
                ],
                counts: { documents: 1, rows: 1, holders: 0, droppedContact: 0, unread: 0 },
                refused: [],
                failed: [],
                unreadLines: [],
              },
            ]),
        },
      });
      expect((await runStage(stage, ctx, [st], { dryRun: false })).exitCode).toBe(0);
      expect((await discoveryCandidates(ctx, st)).get(unit)).toEqual([
        { url: cityUrl, found_via: 'state_directory' },
      ]);
    },
  );
});

describe('stage 9 beside stage 9b (B4)', () => {
  const page = 'https://www.fixturecity.example.gov/council';
  const holderRow = (name: string, office: string, extra: Partial<HolderRow> = {}): HolderRow => ({
    office_key: office,
    name,
    unit_sha256: 'a'.repeat(64),
    url: page,
    quote: `${name}, Council Member`,
    evidence_kind: 'page',
    checked_at: '2026-11-25T06:00:00.000Z',
    ...extra,
  });
  const rosterPerson = (office: string, key: string, name: string) =>
    BPersonSchema.parse({
      source_key: `roster:${office}:${key}`,
      slug: `fixture-${key.replace(' ', '-')}`,
      name,
      first_name: name.split(' ')[0],
      middle_name: null,
      last_name: name.split(' ')[1],
      suffix: null,
      party: null,
      photo: null,
      website: null,
      roster_only: false,
      origin: { created_by: 'bundle', key: `roster:${office}:${key}`, datasets: ['crawl'] },
    });
  const rosterHolder = (office: string, key: string) =>
    BOfficeholderSchema.parse({
      source_key: `${office}|roster:${office}:${key}|`,
      office_key: office,
      person_key: `roster:${office}:${key}`,
      seat_label: null,
      since: null,
      until: null,
      seat_up_next: null,
      term_limited: null,
      not_running: null,
      cash_on_hand_cents: null,
      cash_as_of: null,
      cash_source_url: null,
    });

  it('leaves a holder stage 9b holds to it and gives the others their page seat and term end', () => {
    const built: HoldersOutput = {
      people: [
        rosterPerson(R_COUNCIL(1), 'avery quill', 'Avery Quill'),
        rosterPerson(R_COUNCIL(2), 'blake marrow', 'Blake Marrow'),
      ],
      aliases: [],
      officeholders: [
        rosterHolder(R_COUNCIL(1), 'avery quill'),
        rosterHolder(R_COUNCIL(2), 'blake marrow'),
      ],
      committees: [],
      committeeMemberships: [],
      candidates: [],
      counts: {},
      conflicts: [],
      partyEvidence: new Map(),
    };
    const out = applyLocalRosters({
      state: STATE,
      built,
      holderRows: [
        holderRow('Avery Quill', R_COUNCIL(1)),
        holderRow('Blake Marrow', R_COUNCIL(2), {
          seat_label: 'District 2',
          seat_quote: 'Blake Marrow, District 2',
          term_end: '2029-01-04',
          term_end_quote: 'Blake Marrow, term ends January 4, 2029',
        }),
      ],
      officeRefs: [1, 2].map((n) =>
        officeRef(R_COUNCIL(n), { jurisdiction_key: R_CITY, jurisdiction_kind: 'city' }),
      ),
      local: new Map([
        [R_COUNCIL(1), { names: new Set(['avery quill']), people: new Set(['legistar:x:1']) }],
      ]),
    });
    expect(out.officeholders.map((row) => row.office_key)).toEqual([R_COUNCIL(2)]);
    expect(out.people.map((person) => person.name)).toEqual(['Blake Marrow']);
    expect(out.officeholders[0]).toMatchObject({
      seat_label: 'District 2',
      term_end: '2029-01-04',
    });
    expect(out.officeholders[0]?.field_meta['term_end']).toMatchObject({
      source_url: page,
      quote: 'Blake Marrow, term ends January 4, 2029',
      confidence: 'medium',
    });
    expect(out.counts).toMatchObject({ roster_in_local: 1, roster_detailed: 1 });
  });

  it('keeps a term end without the quote that holds a contact value beside it', () => {
    const seat = R_COUNCIL(2);
    const out = applyLocalRosters({
      state: STATE,
      built: {
        people: [rosterPerson(seat, 'blake marrow', 'Blake Marrow')],
        aliases: [],
        officeholders: [rosterHolder(seat, 'blake marrow')],
        committees: [],
        committeeMemberships: [],
        candidates: [],
        counts: {},
        conflicts: [],
        partyEvidence: new Map(),
      },
      holderRows: [
        holderRow('Blake Marrow', seat, {
          quote: 'Blake Marrow, 1234 Old Mill Creek Ranch House Road, 555-010-0199',
          term_end: '2029-01-04',
          term_end_quote:
            'Blake Marrow, 1234 Old Mill Creek Ranch House Road, 555-010-0199, to January 4, 2029',
        }),
      ],
      officeRefs: [officeRef(seat, { jurisdiction_key: R_CITY, jurisdiction_kind: 'city' })],
      local: new Map(),
    });
    expect(out.officeholders[0]).toMatchObject({
      term_end: '2029-01-04',
      field_meta: {
        person: { quote: 'Blake Marrow', confidence: 'medium' },
        term_end: { source_url: page, quote: null, confidence: 'low' },
      },
    });
  });

  it('takes no proof from a page whose address holds a phone number', () => {
    const seat = R_COUNCIL(2);
    const url = 'https://www.fixturecity.example.gov/staff/555-010-0199';
    const out = applyLocalRosters({
      state: STATE,
      built: {
        people: [rosterPerson(seat, 'blake marrow', 'Blake Marrow')],
        aliases: [],
        officeholders: [rosterHolder(seat, 'blake marrow')],
        committees: [],
        committeeMemberships: [],
        candidates: [],
        counts: {},
        conflicts: [],
        partyEvidence: new Map(),
      },
      holderRows: [holderRow('Blake Marrow', seat, { url, term_end: '2029-01-04' })],
      officeRefs: [officeRef(seat, { jurisdiction_key: R_CITY, jurisdiction_kind: 'city' })],
      local: new Map(),
    });
    expect(out.officeholders).toEqual([rosterHolder(seat, 'blake marrow')]);
  });

  it('leaves a statewide roster holder stage 9b holds to it and keeps the other unchanged', () => {
    const court = (n: number) => `wa-fixture-court-of-appeals-division-${String(n)}`;
    const built: HoldersOutput = {
      people: [
        rosterPerson(court(1), 'avery quill', 'Avery Quill'),
        rosterPerson(court(2), 'blake marrow', 'Blake Marrow'),
      ],
      aliases: [],
      officeholders: [
        rosterHolder(court(1), 'avery quill'),
        rosterHolder(court(2), 'blake marrow'),
      ],
      committees: [],
      committeeMemberships: [],
      candidates: [],
      counts: {},
      conflicts: [],
      partyEvidence: new Map(),
    };
    const out = applyLocalRosters({
      state: STATE,
      built,
      holderRows: [holderRow('Blake Marrow', court(2), { term_end: '2029-01-04' })],
      officeRefs: [1, 2].map((n) =>
        officeRef(court(n), { jurisdiction_key: `state:${STATE}`, jurisdiction_kind: 'state' }),
      ),
      // Stage 9b placed the first court's judge from the court administrator's directory.
      local: new Map([
        [
          court(1),
          { names: new Set(['avery quill']), people: new Set([`roster:${court(1)}:avery quill`]) },
        ],
      ]),
    });
    expect(out.officeholders).toEqual([rosterHolder(court(2), 'blake marrow')]);
    expect(out.people.map((person) => person.name)).toEqual(['Blake Marrow']);
    expect(out.counts).toMatchObject({ roster_in_local: 1, roster_detailed: 0 });
  });

  it('keeps only the name of a page quote with a contact value, and a term end without its quote', () => {
    // Every name, address, number and email here is made up.
    const built: HoldersOutput = {
      people: [
        rosterPerson(R_COUNCIL(1), 'avery quill', 'Avery Quill'),
        rosterPerson(R_COUNCIL(2), 'blake marrow', 'Blake Marrow'),
      ],
      aliases: [],
      officeholders: [
        rosterHolder(R_COUNCIL(1), 'avery quill'),
        rosterHolder(R_COUNCIL(2), 'blake marrow'),
      ],
      committees: [],
      committeeMemberships: [],
      candidates: [],
      counts: {},
      conflicts: [],
      partyEvidence: new Map(),
    };
    const out = applyLocalRosters({
      state: STATE,
      built,
      holderRows: [
        holderRow('Avery Quill', R_COUNCIL(1), {
          quote: 'Council Member Avery Quill, 12 Fixture Court, (555) 010-0199',
          seat_label: 'District 1',
          term_end: '2029-01-04',
          term_end_quote: 'Office hours: 555-010-0188. Avery Quill, term ends January 4, 2029',
        }),
        holderRow('Blake Marrow', R_COUNCIL(2), {
          quote: 'Email council2@fixture.example.test to reach Blake Marrow',
        }),
      ],
      officeRefs: [1, 2].map((n) =>
        officeRef(R_COUNCIL(n), { jurisdiction_key: R_CITY, jurisdiction_kind: 'city' }),
      ),
      local: new Map(),
    });
    const quill = out.officeholders.find((row) => row.office_key === R_COUNCIL(1));
    expect(quill?.field_meta['person']?.quote).toBe('Avery Quill');
    expect(quill?.term_end).toBe('2029-01-04');
    expect(quill?.field_meta['term_end']).toMatchObject({ quote: null, confidence: 'low' });
    expect(quill?.seat_label).toBe('District 1');
    const marrow = out.officeholders.find((row) => row.office_key === R_COUNCIL(2));
    expect(marrow?.field_meta['person']?.quote).toBe('Blake Marrow');
    const check = personalDataCheck({
      people: [...out.people],
      person_aliases: [...out.aliases],
      officeholders: [...out.officeholders],
    });
    expect(check).toMatchObject({ passed: true, detail: 'matches=0' });
  });

  it('prefers the unique city unit when a city directory row collides with a same-name township', () => {
    const units = [
      { source_key: 'census:991001', kind: 'city' as const, name: 'Ithaca city' },
      { source_key: 'census:991002', kind: 'township' as const, name: 'Ithaca town' },
    ];
    expect(directoryUnit({ unit_name: 'Ithaca', unit_kind: 'city' }, units)).toBe('census:991001');
    expect(directoryUnit({ unit_name: 'Ithaca', unit_kind: 'town' }, units)).toBe('census:991002');
    // Still refuses ambiguity when two cities share the same name or when kind is omitted.
    expect(directoryUnit({ unit_name: 'Ithaca', unit_kind: null }, units)).toBeNull();
    expect(
      directoryUnit({ unit_name: 'Ithaca', unit_kind: 'city' }, [
        ...units,
        { source_key: 'census:991003', kind: 'city' as const, name: 'Ithaca city' },
      ]),
    ).toBeNull();
  });

  it('normalizes Mt./Mount, Ste./Sainte, CDP/plantation, and village/borough collisions in directoryUnit', () => {
    const units = [
      { source_key: 'census:992001', kind: 'city' as const, name: 'Mount Sample town' },
      { source_key: 'census:992002', kind: 'township' as const, name: 'Sainte Example township' },
      { source_key: 'census:992003', kind: 'city' as const, name: 'Fixture village' },
      { source_key: 'census:992004', kind: 'township' as const, name: 'Fixture town' },
      { source_key: 'census:992005', kind: 'city' as const, name: 'Harbor borough' },
      { source_key: 'census:992006', kind: 'township' as const, name: 'Harbor township' },
      { source_key: 'census:992007', kind: 'city' as const, name: 'Meadow CDP' },
    ];
    expect(directoryUnit({ unit_name: 'Mt. Sample', unit_kind: 'town' }, units)).toBe(
      'census:992001',
    );
    expect(directoryUnit({ unit_name: 'Ste. Example', unit_kind: 'township' }, units)).toBe(
      'census:992002',
    );
    expect(directoryUnit({ unit_name: 'Fixture', unit_kind: 'village' }, units)).toBe(
      'census:992003',
    );
    expect(directoryUnit({ unit_name: 'Harbor', unit_kind: 'borough' }, units)).toBe(
      'census:992005',
    );
    expect(directoryUnit({ unit_name: 'Meadow', unit_kind: 'municipality' }, units)).toBe(
      'census:992007',
    );
  });

  it('classifies County Mayor as executive and single-word council/alderman/selectperson titles as member', () => {
    expect(directoryRole({ office_title: 'County Mayor', body_name: null, role: null })).toBe(
      'executive',
    );
    for (const title of [
      'Councilmember',
      'Councilwoman',
      'Councilor',
      'Alderman',
      'Alderwoman',
      'Selectwoman',
      'Selectperson',
      'Soil and Water Conservation District Directors',
    ]) {
      expect(directoryRole({ office_title: title, body_name: null, role: null })).toBe('member');
    }
  });

  it('matches special districts in directoryUnit via normalized district keys while refusing ambiguity', () => {
    const units = [
      {
        source_key: 'census:450001',
        kind: 'special_district' as const,
        name: 'EAST FIXTURE COUNTY PUBLIC SERVICE DIST',
      },
      {
        source_key: 'census:450002',
        kind: 'special_district' as const,
        name: 'SAMPLE COUNTY PARK AND RECREATION DISTRICT',
      },
      {
        source_key: 'census:450003',
        kind: 'special_district' as const,
        name: 'NORTH RIDGE FIRE PROTECTION DISTRICT',
      },
      {
        source_key: 'census:450004',
        kind: 'special_district' as const,
        name: 'TWIN RIVER WATER DISTRICT',
      },
      {
        source_key: 'census:450005',
        kind: 'special_district' as const,
        name: 'TWIN RIVER WATER AUTHORITY',
      },
    ];
    expect(
      directoryUnit({ unit_name: 'East Fixture Co. PSD', unit_kind: 'special_district' }, units),
    ).toBe('census:450001');
    expect(
      directoryUnit(
        { unit_name: 'Sample County Park & Recreation Commission', unit_kind: 'special_district' },
        units,
      ),
    ).toBe('census:450002');
    expect(
      directoryUnit(
        { unit_name: 'North Ridge Fire District', unit_kind: 'special_district' },
        units,
      ),
    ).toBe('census:450003');
    // Exact match still resolves when another unit shares the fallback stem, while ambiguous fallback stays null.
    expect(
      directoryUnit(
        { unit_name: 'Twin River Water District', unit_kind: 'special_district' },
        units,
      ),
    ).toBe('census:450004');
    expect(
      directoryUnit(
        { unit_name: 'Twin River Water Commission', unit_kind: 'special_district' },
        units,
      ),
    ).toBeNull();
  });

  it('routes Virginia election-schedule school board rows to dependent school_district units without polluting county or city boards', () => {
    const county = rowJurisdiction('census:510001', {
      state: 'VA',
      kind: 'county',
      name: 'Fairfax County',
    });
    const city = rowJurisdiction('census:510002', {
      state: 'VA',
      kind: 'city',
      name: 'Fairfax city',
    });
    const town = rowJurisdiction('census:510003', {
      state: 'VA',
      kind: 'city',
      name: 'West Point town',
    });
    const countySchools = rowJurisdiction('census:510101', {
      state: 'VA',
      kind: 'school_district',
      name: 'Fairfax County Public Schools',
      parent_key: county.source_key,
    });
    const citySchools = rowJurisdiction('census:510102', {
      state: 'VA',
      kind: 'school_district',
      name: 'Fairfax City Public Schools',
      parent_key: null,
    });
    const townSchools = rowJurisdiction('census:510103', {
      state: 'VA',
      kind: 'school_district',
      name: 'West Point Public Schools',
      parent_key: town.source_key,
    });
    const countyBoard = bodyOfficeOf(
      rowOffice('va-fairfax-county-supervisors', {
        jurisdiction_key: county.source_key,
        office_type_id: 'county-commission',
        title: 'Fairfax County Board of Supervisors',
        seats: 9,
      }),
    );
    const countySchoolOffice = bodyOfficeOf(
      rowOffice('va-fairfax-county-school-board', {
        jurisdiction_key: countySchools.source_key,
        office_type_id: 'school-board',
        title: 'Fairfax County Public Schools School Board',
        seats: 12,
      }),
    );
    const citySchoolOffice = bodyOfficeOf(
      rowOffice('va-fairfax-city-school-board', {
        jurisdiction_key: citySchools.source_key,
        office_type_id: 'school-board',
        title: 'Fairfax City Public Schools School Board',
        seats: 5,
      }),
    );
    const townSchoolOffice = bodyOfficeOf(
      rowOffice('va-west-point-school-board', {
        jurisdiction_key: townSchools.source_key,
        office_type_id: 'school-board',
        title: 'West Point Public Schools School Board',
        seats: 5,
      }),
    );
    const vaRow = (unitName: string, unitKind: 'county' | 'city' | 'town', quote: string) => {
      const h = directoryHolderOf(
        makeDirectoryRow({
          directory: VA_ELECT_SCHEDULES.key,
          unit: { state: 'VA', name: unitName, kind: unitKind, county: null },
          officeTitle: 'School Board',
          bodyName: 'School Board',
          termYears: 4,
          sourceUrl: 'https://www.elections.virginia.gov/media/school.pdf',
          quote,
          readOn: '2026-12-14',
        }),
      );
      if (h === null) throw new Error('expected valid directory holder');
      return h;
    };
    const placed = placeDirectoryRows({
      rows: [
        vaRow('Fairfax', 'county', 'Fairfax At Large 4'),
        vaRow('Fairfax', 'city', 'Fairfax City 5 4'),
        vaRow('West Point', 'town', 'West Point 5 4'),
      ],
      units: [county, city, town, countySchools, citySchools, townSchools],
      offices: [countyBoard, countySchoolOffice, citySchoolOffice, townSchoolOffice],
      checkedAt: '2026-12-14T08:00:00.000Z',
      today: '2026-12-14',
    });
    expect(placed.counts['office_not_body']).toBeUndefined();
    expect(placed.counts['unit_unmatched']).toBeUndefined();
    expect(placed.facts.map((f) => [f.key, f.field, f.value])).toEqual([
      ['va-fairfax-county-school-board', 'term_years', 4],
      ['va-fairfax-city-school-board', 'term_years', 4],
      ['va-west-point-school-board', 'term_years', 4],
    ]);
  });

  it('matches school districts, word-ordered special districts, and conservation districts in directoryUnit while refusing ambiguity', () => {
    const units = [
      {
        source_key: 'census:530101',
        kind: 'school_district' as const,
        name: 'SEATTLE SCHOOL DISTRICT 1',
      },
      {
        source_key: 'census:530102',
        kind: 'school_district' as const,
        name: 'BELLEVUE PUBLIC SCHOOLS',
      },
      {
        source_key: 'census:080101',
        kind: 'school_district' as const,
        name: 'BOULDER VALLEY SCHOOL DISTRICT RE 2',
      },
      {
        source_key: 'census:080102',
        kind: 'school_district' as const,
        name: 'ADAMS COUNTY SCHOOL DISTRICT NO 12',
      },
      {
        source_key: 'census:080103',
        kind: 'school_district' as const,
        name: 'ADAMS COUNTY SCHOOL DISTRICT NO 14',
      },
      {
        source_key: 'census:530201',
        kind: 'special_district' as const,
        name: 'PUBLIC UTILITY DISTRICT NO 1 OF SNOHOMISH COUNTY',
      },
      {
        source_key: 'census:530202',
        kind: 'special_district' as const,
        name: 'SEATTLE PORT DISTRICT',
      },
      {
        source_key: 'census:370201',
        kind: 'special_district' as const,
        name: 'ALAMANCE COUNTY SOIL AND WATER CONSERVATION DISTRICT',
      },
      {
        source_key: 'census:530203',
        kind: 'special_district' as const,
        name: 'KING COUNTY HOSPITAL DISTRICT 1',
      },
      {
        source_key: 'census:220301',
        kind: 'county' as const,
        name: 'Caddo Parish',
      },
      {
        source_key: 'census:180301',
        kind: 'city' as const,
        name: 'Indianapolis city (balance)',
      },
    ];
    expect(
      directoryUnit({ unit_name: 'Seattle SD 001', unit_kind: 'school_district' }, units),
    ).toBe('census:530101');
    expect(
      directoryUnit({ unit_name: 'Bellevue SD 405', unit_kind: 'school_district' }, units),
    ).toBe('census:530102');
    expect(
      directoryUnit(
        { unit_name: 'Boulder Valley School District RE-2', unit_kind: 'school_district' },
        units,
      ),
    ).toBe('census:080101');
    expect(
      directoryUnit({ unit_name: 'Adams County SD 14', unit_kind: 'school_district' }, units),
    ).toBe('census:080103');
    // Conflicting district number never falls back to another numbered district.
    expect(
      directoryUnit({ unit_name: 'Adams County SD 99', unit_kind: 'school_district' }, units),
    ).toBeNull();
    // Ambiguous school-district stem must fail closed.
    expect(
      directoryUnit({ unit_name: 'Twin Lakes SD 001', unit_kind: 'school_district' }, [
        {
          source_key: 'census:990001',
          kind: 'school_district' as const,
          name: 'TWIN LAKES SCHOOL DISTRICT',
        },
        {
          source_key: 'census:990002',
          kind: 'school_district' as const,
          name: 'TWIN LAKES PUBLIC SCHOOLS',
        },
      ]),
    ).toBeNull();
    // Word-order-invariant and conservation/hospital qualifier matching.
    expect(
      directoryUnit({ unit_name: 'Snohomish Co PUD 01', unit_kind: 'special_district' }, units),
    ).toBe('census:530201');
    expect(
      directoryUnit({ unit_name: 'Port of Seattle', unit_kind: 'special_district' }, units),
    ).toBe('census:530202');
    expect(
      directoryUnit(
        {
          unit_name: 'Alamance Soil and Water Conservation District',
          unit_kind: 'special_district',
        },
        units,
      ),
    ).toBe('census:370201');
    expect(
      directoryUnit(
        { unit_name: 'King Co Pub Hosp Dist 01', unit_kind: 'special_district' },
        units,
      ),
    ).toBe('census:530203');
    // General-purpose prefixes still normalize cleanly.
    expect(directoryUnit({ unit_name: 'Parish of Caddo', unit_kind: 'county' }, units)).toBe(
      'census:220301',
    );
    expect(
      directoryUnit({ unit_name: 'Consolidated City of Indianapolis', unit_kind: 'city' }, units),
    ).toBe('census:180301');
  });

  it('classifies County Judge as executive without misclassifying County Court Judge', () => {
    expect(
      directoryRole({ office_title: 'County Judge', body_name: 'Commissioners Court', role: null }),
    ).toBe('executive');
    expect(
      directoryRole({ office_title: 'County Judge-Executive', body_name: null, role: null }),
    ).toBe('executive');
    expect(
      directoryRole({ office_title: 'County Court Judge', body_name: null, role: null }),
    ).toBeNull();
  });

  it('places WA PDC county row officers, numbered at-large positions, school director districts, and normalized exact titles', () => {
    const county = rowJurisdiction('census:530033', {
      state: 'WA',
      kind: 'county',
      name: 'King County',
    });
    const city = rowJurisdiction('census:530501', {
      state: 'WA',
      kind: 'city',
      name: 'Redmond city',
    });
    const school = rowJurisdiction('census:530601', {
      state: 'WA',
      kind: 'school_district',
      name: 'SEATTLE SCHOOL DISTRICT 1',
    });
    const txCounty = rowJurisdiction('census:480123', {
      state: 'TX',
      kind: 'county',
      name: 'DeWitt County',
    });
    const txParty = rowJurisdiction('party:TX:48113:democratic', {
      state: 'TX',
      kind: 'party',
      name: 'Dallas County Democratic Party',
    });

    const prosecutorRec = rowOffice('wa-king-prosecutor', {
      jurisdiction_key: county.source_key,
      office_type_id: 'district-attorney',
      title: 'King County Prosecuting Attorney',
      seats: 1,
      placeholder: false,
    });
    const cityCouncilRec = rowOffice('wa-redmond-council', {
      jurisdiction_key: city.source_key,
      office_type_id: 'city-council',
      title: 'Redmond city Council Member',
      seats: 7,
      placeholder: false,
    });
    const schoolBoardRec = rowOffice('wa-seattle-school-board', {
      jurisdiction_key: school.source_key,
      office_type_id: 'school-board',
      title: 'SEATTLE SCHOOL DISTRICT 1 Director',
      seats: 5,
      placeholder: false,
    });
    const txAttyRec = rowOffice('tx-dewitt-attorney', {
      jurisdiction_key: txCounty.source_key,
      office_type_id: 'district-attorney',
      title: 'DeWitt County Attorney',
      seats: 1,
      placeholder: false,
    });
    const txPrecinctRec = rowOffice('tx-dallas-dem-pct-1001', {
      jurisdiction_key: txParty.source_key,
      office_type_id: 'party-precinct-committee',
      title: 'Dallas County Democratic Party Precinct Chair, Precinct 001001',
      seats: 1,
      placeholder: false,
    });

    const records = new Map([
      [prosecutorRec.slug, prosecutorRec],
      [cityCouncilRec.slug, cityCouncilRec],
      [schoolBoardRec.slug, schoolBoardRec],
      [txAttyRec.slug, txAttyRec],
      [txPrecinctRec.slug, txPrecinctRec],
    ]);
    const offices = [...records.values()].map(bodyOfficeOf);

    const makeHolder = (row: DirectoryRow) => {
      const h = directoryHolderOf(row);
      if (h === null) throw new Error('expected valid holder');
      return h;
    };

    const placed = placeDirectoryRows({
      records,
      units: [county, city, school, txCounty, txParty],
      offices,
      rows: [
        makeHolder(
          makeDirectoryRow({
            directory: WA_PDC_OFFICIALS.key,
            unit: { state: 'WA', name: 'King', kind: 'county', county: null },
            officeTitle: 'County Prosecutor',
            holder: {
              full: 'Avery Quinn',
              first: 'Avery',
              middle: null,
              last: 'Quinn',
              suffix: null,
              nickname: null,
            },
            sourceUrl: 'https://my.pdc.wa.gov/public/registrations/financial-affairs-disclosure#1',
            quote: 'F-1 #1 | County Prosecutor | King | Avery Quinn',
            readOn: '2026-12-22',
          }),
        ),
        makeHolder(
          makeDirectoryRow({
            directory: WA_PDC_OFFICIALS.key,
            unit: { state: 'WA', name: 'Redmond', kind: 'city', county: null },
            officeTitle: 'City Council Member',
            bodyName: 'City Council',
            seat: 'Position 4',
            holder: {
              full: 'Morgan Rivera',
              first: 'Morgan',
              middle: null,
              last: 'Rivera',
              suffix: null,
              nickname: null,
            },
            sourceUrl: 'https://my.pdc.wa.gov/public/registrations/financial-affairs-disclosure#2',
            quote: 'F-1 #2 | City Council Member | Redmond | Position 4 | Morgan Rivera',
            readOn: '2026-12-22',
          }),
        ),
        makeHolder(
          makeDirectoryRow({
            directory: WA_PDC_OFFICIALS.key,
            unit: { state: 'WA', name: 'Seattle SD 001', kind: 'school_district', county: null },
            officeTitle: 'School Director',
            bodyName: 'School Board',
            seat: 'District 3',
            holder: {
              full: 'Jordan Brooks',
              first: 'Jordan',
              middle: null,
              last: 'Brooks',
              suffix: null,
              nickname: null,
            },
            sourceUrl: 'https://my.pdc.wa.gov/public/registrations/financial-affairs-disclosure#3',
            quote: 'F-1 #3 | School Director | Seattle SD 001 | District 3 | Jordan Brooks',
            readOn: '2026-12-22',
          }),
        ),
        // Out-of-bounds school director district must stay seat_unknown.
        makeHolder(
          makeDirectoryRow({
            directory: WA_PDC_OFFICIALS.key,
            unit: { state: 'WA', name: 'Seattle SD 001', kind: 'school_district', county: null },
            officeTitle: 'School Director',
            bodyName: 'School Board',
            seat: 'District 9',
            holder: {
              full: 'Casey Outbound',
              first: 'Casey',
              middle: null,
              last: 'Outbound',
              suffix: null,
              nickname: null,
            },
            sourceUrl: 'https://my.pdc.wa.gov/public/registrations/financial-affairs-disclosure#4',
            quote: 'F-1 #4 | School Director | Seattle SD 001 | District 9 | Casey Outbound',
            readOn: '2026-12-22',
          }),
        ),
        // Case difference (`Dewitt County` vs `DeWitt County`) recovers via normalized exact title.
        makeHolder(
          makeDirectoryRow({
            directory: TX_OCA_ATTORNEYS.key,
            unit: { state: 'TX', name: 'Dewitt County', kind: 'county', county: null },
            officeTitle: 'County Attorney',
            holder: {
              full: 'Taylor Ellis',
              first: 'Taylor',
              middle: null,
              last: 'Ellis',
              suffix: null,
              nickname: null,
            },
            sourceUrl: 'https://www.txcourts.gov/media/1462762/district-county-attorneys.pdf',
            quote: 'Ellis, Taylor | Co Atty, Dewitt',
            readOn: '2026-12-22',
          }),
        ),
        // Leading-zero VTD precinct number (`Precinct 001001` vs `Precinct 1001`) recovers cleanly.
        makeHolder(
          makeDirectoryRow({
            directory: TX_DALLAS_DEMOCRATIC_CHAIRS.key,
            unit: { state: 'TX', name: 'Dallas County Democratic Party', kind: null, county: null },
            officeTitle: 'Precinct Chair, Precinct 1001',
            seat: '1001',
            party: 'democratic',
            holder: {
              full: 'Sam Mercer',
              first: 'Sam',
              middle: null,
              last: 'Mercer',
              suffix: null,
              nickname: null,
            },
            sourceUrl: 'https://docs.google.com/spreadsheets/d/example/edit',
            quote: 'Dallas County Democrats | Precinct Chairs … Precinct 1001 … Sam Mercer',
            readOn: '2026-12-22',
          }),
        ),
      ],
      checkedAt: '2026-12-22T12:00:00.000Z',
      today: '2026-12-22',
    });

    expect(placed.holdings.map((h) => [h.officeKey, h.name, h.seatLabel])).toEqual([
      ['wa-king-prosecutor', 'Avery Quinn', null],
      ['wa-redmond-council', 'Morgan Rivera', 'Position 4'],
      ['wa-seattle-school-board', 'Jordan Brooks', 'District 3'],
      ['tx-dewitt-attorney', 'Taylor Ellis', null],
      ['tx-dallas-dem-pct-1001', 'Sam Mercer', '1001'],
    ]);
    expect(placed.listed.map((l) => [l.name, l.reason])).toEqual([
      ['Casey Outbound', 'seat_unknown'],
    ]);
  });

  it('measures the 7-day failed-read retention grace from read_on rather than printed as_of date', () => {
    const county = rowJurisdiction('census:530033', {
      state: 'WA',
      kind: 'county',
      name: 'King County',
    });
    const prosecutorRec = rowOffice('wa-king-prosecutor', {
      jurisdiction_key: county.source_key,
      office_type_id: 'district-attorney',
      title: 'King County Prosecuting Attorney',
      seats: 1,
      placeholder: false,
    });
    const records = new Map([[prosecutorRec.slug, prosecutorRec]]);
    const offices = [bodyOfficeOf(prosecutorRec)];
    const holder = directoryHolderOf(
      makeDirectoryRow({
        directory: WA_PDC_OFFICIALS.key,
        unit: { state: 'WA', name: 'King', kind: 'county', county: null },
        officeTitle: 'County Prosecutor',
        holder: {
          full: 'Avery Quinn',
          first: 'Avery',
          middle: null,
          last: 'Quinn',
          suffix: null,
          nickname: null,
        },
        sourceUrl: 'https://my.pdc.wa.gov/public/registrations/financial-affairs-disclosure#1',
        quote: 'F-1 #1 | County Prosecutor | King | Avery Quinn',
        readOn: '2026-12-24',
        asOf: '2026-02-24',
      }),
    );
    if (holder === null) throw new Error('expected valid holder');

    const retained = placeDirectoryRows({
      records,
      units: [county],
      offices,
      rows: [holder],
      outcomes: { [WA_PDC_OFFICIALS.key]: 'fetch_error' },
      attemptedAt: { [WA_PDC_OFFICIALS.key]: '2026-12-26T03:17:00.000Z' },
      retainedChecks: { [WA_PDC_OFFICIALS.key]: '2026-12-24T03:17:00.000Z' },
      checkedAt: '2026-12-26T03:17:00.000Z',
      today: '2026-12-26',
    });
    expect(retained.holdings).toHaveLength(1);
    expect(retained.holdings[0]).toMatchObject({
      officeKey: 'wa-king-prosecutor',
      name: 'Avery Quinn',
      carried: true,
      proof: { checked_at: '2026-12-24T03:17:00.000Z' },
    });

    // Day 22 after read_on remains preserved with its original check timestamp until replaced.
    const day22 = placeDirectoryRows({
      records,
      units: [county],
      offices,
      rows: [holder],
      outcomes: { [WA_PDC_OFFICIALS.key]: 'fetch_error' },
      attemptedAt: { [WA_PDC_OFFICIALS.key]: '2027-01-15T03:17:00.000Z' },
      retainedChecks: { [WA_PDC_OFFICIALS.key]: '2026-12-24T03:17:00.000Z' },
      checkedAt: '2027-01-15T03:17:00.000Z',
      today: '2027-01-15',
    });
    expect(day22.holdings).toHaveLength(1);
    expect(day22.holdings[0]).toMatchObject({
      officeKey: 'wa-king-prosecutor',
      name: 'Avery Quinn',
      carried: true,
      proof: { checked_at: '2026-12-24T03:17:00.000Z' },
    });
  });

  it('splits daily refresh cadence from retention constants and holds local holders 60 days past term end', () => {
    expect(ROSTER_REFRESH_DAYS).toBe(1);
    expect(ROSTER_KEEP_DAYS).toBe(21);
    expect(LOCAL_TERM_END_HOLD_DAYS).toBe(60);

    expect(evaluateLocalTermHold('2026-12-31', '2026-12-31')).toEqual({ status: 'current' });
    expect(evaluateLocalTermHold('2026-12-31', '2027-01-19')).toEqual({
      status: 'held',
      termEndedOn: '2026-12-31',
    });
    expect(evaluateLocalTermHold('2026-12-31', '2027-03-01')).toEqual({
      status: 'held',
      termEndedOn: '2026-12-31',
    });
    expect(evaluateLocalTermHold('2026-12-31', '2027-03-02')).toEqual({ status: 'expired' });

    // A held local holder sets term_ended_on and yields cleanly when a newer non-held holder arrives.
    const heldProof = {
      source_url: 'https://example.gov/roster',
      quote: 'District 1 Alex Chen term end 2026-12-31',
      confidence: 'medium' as const,
      checked_at: '2026-12-30T03:17:00.000Z',
    };
    const newProof = {
      source_url: 'https://example.gov/roster',
      quote: 'District 1 Dana Fox term end 2030-12-31',
      confidence: 'medium' as const,
      checked_at: '2027-01-05T03:17:00.000Z',
    };
    const heldOnly = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [
        {
          kind: 'directory',
          directory: 'zz-roster',
          officeKey: R_COUNCIL(1),
          name: 'Alex Chen',
          first: 'Alex',
          middle: null,
          last: 'Chen',
          suffix: null,
          seatLabel: 'District 1',
          since: null,
          termEnd: '2026-12-31',
          termEndedOn: '2026-12-31',
          proof: heldProof,
          sinceProof: null,
          termEndProof: heldProof,
          termEndedProof: heldProof,
          website: null,
        },
      ],
      seats: new Map([[R_COUNCIL(1), 1]]),
      derived: [],
    });
    expect(heldOnly.officeholders).toHaveLength(1);
    expect(heldOnly.officeholders[0]).toMatchObject({
      office_key: R_COUNCIL(1),
      term_end: '2026-12-31',
      term_ended_on: '2026-12-31',
      until: null,
    });

    const superseded = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [
        {
          kind: 'directory',
          directory: 'zz-roster',
          officeKey: R_COUNCIL(1),
          name: 'Alex Chen',
          first: 'Alex',
          middle: null,
          last: 'Chen',
          suffix: null,
          seatLabel: 'District 1',
          since: null,
          termEnd: '2026-12-31',
          termEndedOn: '2026-12-31',
          proof: heldProof,
          sinceProof: null,
          termEndProof: heldProof,
          termEndedProof: heldProof,
          website: null,
        },
        {
          kind: 'directory',
          directory: 'zz-roster',
          officeKey: R_COUNCIL(1),
          name: 'Dana Fox',
          first: 'Dana',
          middle: null,
          last: 'Fox',
          suffix: null,
          seatLabel: 'District 1',
          since: '2027-01-04',
          termEnd: '2030-12-31',
          proof: newProof,
          sinceProof: newProof,
          termEndProof: newProof,
          website: null,
        },
      ],
      seats: new Map([[R_COUNCIL(1), 1]]),
      derived: [],
    });
    expect(superseded.officeholders).toHaveLength(1);
    expect(superseded.people.map((p) => p.name)).toEqual(['Dana Fox']);
    expect(superseded.officeholders[0]?.term_ended_on).toBeUndefined();
    expect(superseded.counts['roster_held_superseded']).toBe(1);
  });

  it('keeps held members on a multi-seat board when one unlabeled new member arrives, and replaces only matching seat labels or full boards', () => {
    const dirProof = {
      source_url: 'https://www.fixturestate.gov/roster',
      quote: 'Fixture board roster',
      confidence: 'medium' as const,
      checked_at: '2026-12-30T06:00:00.000Z',
    };
    const pageProof = {
      source_url: 'https://www.fixturecity.gov/council',
      quote: 'City council members',
      confidence: 'medium' as const,
      checked_at: '2027-01-10T06:00:00.000Z',
    };
    const mkHeld = (
      first: string,
      last: string,
      seatLabel: string | null = null,
    ): RosterHolding => ({
      kind: 'directory',
      directory: 'zz-roster',
      officeKey: R_COUNCIL(1),
      name: `${first} ${last}`,
      first,
      middle: null,
      last,
      suffix: null,
      seatLabel,
      since: null,
      termEnd: '2026-12-31',
      termEndedOn: '2026-12-31',
      proof: dirProof,
      sinceProof: null,
      termEndProof: dirProof,
      termEndedProof: dirProof,
      website: null,
    });
    const mkCurrent = (
      first: string,
      last: string,
      kind: RosterHolding['kind'],
      seatLabel: string | null = null,
    ): RosterHolding => ({
      kind,
      ...(kind === 'directory' ? { directory: 'zz-roster' } : {}),
      officeKey: R_COUNCIL(1),
      name: `${first} ${last}`,
      first,
      middle: null,
      last,
      suffix: null,
      seatLabel,
      since: null,
      termEnd: '2028-12-31',
      proof: kind === 'directory' ? dirProof : pageProof,
      sinceProof: null,
      termEndProof: kind === 'directory' ? dirProof : pageProof,
      website: null,
    });

    // 1. Seven held unlabeled members + one unlabeled new member: do NOT wipe the 7 held members.
    const sevenHeldOneNew = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [
        mkHeld('Alex', 'One'),
        mkHeld('Blair', 'Two'),
        mkHeld('Casey', 'Three'),
        mkHeld('Devon', 'Four'),
        mkHeld('Ellis', 'Five'),
        mkHeld('Finley', 'Six'),
        mkHeld('Gray', 'Seven'),
        mkCurrent('Harper', 'New', 'body_page'),
      ],
      seats: new Map([[R_COUNCIL(1), 7]]),
      derived: [],
    });
    expect(sevenHeldOneNew.officeholders).toHaveLength(7);
    expect(sevenHeldOneNew.people.map((p) => p.name)).not.toContain('Harper New');
    expect(sevenHeldOneNew.counts['roster_over_seats']).toBe(1);

    // 2. Seat-labeled replacement drops ONLY the held member on the matching seat label.
    const bySeat = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [
        mkHeld('Alex', 'One', 'Seat 1'),
        mkHeld('Blair', 'Two', 'Seat 2'),
        mkHeld('Casey', 'Three', 'Seat 3'),
        mkCurrent('Harper', 'New', 'body_page', 'Seat 2'),
      ],
      seats: new Map([[R_COUNCIL(1), 3]]),
      derived: [],
    });
    expect(bySeat.people.map((p) => p.name).sort()).toEqual([
      'Alex One',
      'Casey Three',
      'Harper New',
    ]);
    expect(bySeat.counts['roster_held_superseded']).toBe(1);

    // 3. Re-elected held member confirmed by an official page read after term end keeps seat
    //    with term_ended_on cleared while the departed held member is dropped.
    const reelected = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [
        mkHeld('Alex', 'Reelected'),
        mkHeld('Blair', 'Departed'),
        mkCurrent('Casey', 'InTerm', 'directory'),
        mkCurrent('Devon', 'InTerm', 'directory'),
        mkCurrent('Alex', 'Reelected', 'body_page'),
        mkCurrent('Casey', 'InTerm', 'body_page'),
        mkCurrent('Devon', 'InTerm', 'body_page'),
        mkCurrent('Ellis', 'Newcomer', 'body_page'),
      ],
      seats: new Map([[R_COUNCIL(1), 4]]),
      derived: [],
    });
    expect(reelected.people.map((p) => p.name).sort()).toEqual([
      'Alex Reelected',
      'Casey InTerm',
      'Devon InTerm',
      'Ellis Newcomer',
    ]);
    const alexPerson = reelected.people.find((p) => p.name === 'Alex Reelected');
    const alexHolder = reelected.officeholders.find((h) => h.person_key === alexPerson?.source_key);
    expect(alexHolder?.term_ended_on ?? null).toBeNull();
    expect(alexHolder?.field_meta['term_ended_on']).toBeUndefined();
    expect(reelected.counts['roster_held_superseded']).toBe(1);
  });

  it('seats new and re-elected council members when a single directory prints ended and new rows together', () => {
    const registerProof = {
      source_url: 'https://www.fixturestate.gov/officials-register',
      quote: 'Parish council roster',
      confidence: 'medium' as const,
      checked_at: '2027-01-12T06:00:00.000Z',
    };
    const mkEnded = (first: string, last: string): RosterHolding => ({
      kind: 'directory',
      directory: 'zz-register',
      officeKey: R_COUNCIL(1),
      name: `${first} ${last}`,
      first,
      middle: null,
      last,
      suffix: null,
      seatLabel: null,
      since: null,
      termEnd: '2026-12-31',
      termEndedOn: '2026-12-31',
      proof: registerProof,
      sinceProof: null,
      termEndProof: registerProof,
      termEndedProof: registerProof,
      website: null,
    });
    const mkNew = (first: string, last: string): RosterHolding => ({
      kind: 'directory',
      directory: 'zz-register',
      officeKey: R_COUNCIL(1),
      name: `${first} ${last}`,
      first,
      middle: null,
      last,
      suffix: null,
      seatLabel: null,
      since: '2027-01-01',
      termEnd: '2030-12-31',
      proof: registerProof,
      sinceProof: registerProof,
      termEndProof: registerProof,
      website: null,
    });

    // 1. Council of 5 on 12 Jan: 5 old ended rows + 3 new rows on the same list -> seats the 3 new names.
    const partialNew = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [
        mkEnded('Old', 'One'),
        mkEnded('Old', 'Two'),
        mkEnded('Old', 'Three'),
        mkEnded('Old', 'Four'),
        mkEnded('Old', 'Five'),
        mkNew('New', 'Alpha'),
        mkNew('New', 'Beta'),
        mkNew('New', 'Gamma'),
      ],
      seats: new Map([[R_COUNCIL(1), 5]]),
      derived: [],
    });
    const partialPeople = new Map(partialNew.people.map((p) => [p.source_key, p.name]));
    expect(partialNew.officeholders.map((h) => partialPeople.get(h.person_key)).sort()).toEqual([
      'New Alpha',
      'New Beta',
      'New Gamma',
    ]);
    expect(partialNew.officeholders.every((h) => (h.term_ended_on ?? null) === null)).toBe(true);
    expect(partialNew.counts['roster_held_superseded']).toBe(5);

    // 2. Council of 5 on 12 Jan: 3 re-elected (printed twice: ended + new termEnd) + 2 departed
    //    ended rows + 2 new rows -> seats all 5 names with term_ended_on cleared on the 3 re-elected.
    const mixedReelected = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [
        mkEnded('Alex', 'Reelected'),
        mkEnded('Blair', 'Reelected'),
        mkEnded('Casey', 'Reelected'),
        mkEnded('Devon', 'Departed'),
        mkEnded('Ellis', 'Departed'),
        mkNew('Alex', 'Reelected'),
        mkNew('Blair', 'Reelected'),
        mkNew('Casey', 'Reelected'),
        mkNew('Finley', 'Newcomer'),
        mkNew('Gray', 'Newcomer'),
      ],
      seats: new Map([[R_COUNCIL(1), 5]]),
      derived: [],
    });
    const mixedPeople = new Map(mixedReelected.people.map((p) => [p.source_key, p.name]));
    expect(mixedReelected.officeholders.map((h) => mixedPeople.get(h.person_key)).sort()).toEqual([
      'Alex Reelected',
      'Blair Reelected',
      'Casey Reelected',
      'Finley Newcomer',
      'Gray Newcomer',
    ]);
    for (const h of mixedReelected.officeholders) {
      expect(h.term_ended_on ?? null).toBeNull();
      expect(h.field_meta['term_ended_on']).toBeUndefined();
      expect(h.term_end).toBe('2030-12-31');
    }
    expect(mixedReelected.counts['roster_held_superseded']).toBe(2);
  });

  it('clears term_ended_on for fresh official pages or dated directories, not undated directories', () => {
    const bookProof = {
      source_url: 'https://www.sos.fixture.gov/official-manual',
      quote: 'Official Manual County Clerk Alex Rivera',
      confidence: 'medium' as const,
      checked_at: '2026-12-20T06:00:00.000Z',
    };
    const liveProof = {
      source_url: 'https://clerks.fixture.org/directory',
      quote: 'County Clerks Directory Alex Rivera',
      confidence: 'medium' as const,
      checked_at: '2027-01-02T06:00:00.000Z',
    };
    const staleProof = {
      source_url: 'https://clerks.fixture.org/directory',
      quote: 'County Clerks Directory Alex Rivera',
      confidence: 'medium' as const,
      checked_at: '2026-12-30T06:00:00.000Z',
    };
    const bookRow: RosterHolding = {
      kind: 'directory',
      directory: 'zz-manual-book',
      officeKey: R_COUNCIL(1),
      name: 'Alex Rivera',
      first: 'Alex',
      middle: null,
      last: 'Rivera',
      suffix: null,
      seatLabel: null,
      since: null,
      termEnd: null,
      termEndedOn: '2026-12-31',
      proof: bookProof,
      sinceProof: null,
      termEndProof: null,
      termEndedProof: bookProof,
      website: null,
    };
    const liveBodyRow: RosterHolding = {
      kind: 'body_page',
      officeKey: R_COUNCIL(1),
      name: 'Alex Rivera',
      first: 'Alex',
      middle: null,
      last: 'Rivera',
      suffix: null,
      seatLabel: null,
      since: null,
      termEnd: null,
      proof: liveProof,
      sinceProof: null,
      termEndProof: null,
      website: null,
    };
    const undatedDirectoryRow: RosterHolding = {
      ...liveBodyRow,
      kind: 'directory',
      directory: 'zz-live-clerks',
    };

    // Order 1: held book before fresh official page clears term_ended_on.
    const bookFirst = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [bookRow, liveBodyRow],
      seats: new Map([[R_COUNCIL(1), 1]]),
      derived: [],
    });
    expect(bookFirst.officeholders).toHaveLength(1);
    expect(bookFirst.officeholders[0]?.term_ended_on ?? null).toBeNull();
    expect(bookFirst.officeholders[0]?.field_meta['term_ended_on']).toBeUndefined();

    // Order 2: fresh official page before held book also clears term_ended_on.
    const liveFirst = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [liveBodyRow, bookRow],
      seats: new Map([[R_COUNCIL(1), 1]]),
      derived: [],
    });
    expect(liveFirst.officeholders).toHaveLength(1);
    expect(liveFirst.officeholders[0]?.term_ended_on ?? null).toBeNull();
    expect(liveFirst.officeholders[0]?.field_meta['term_ended_on']).toBeUndefined();

    // A directory with an explicit later termEnd still clears term_ended_on.
    const datedDirectory = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [
        bookRow,
        { ...undatedDirectoryRow, termEnd: '2030-12-31', termEndProof: liveProof },
      ],
      seats: new Map([[R_COUNCIL(1), 1]]),
      derived: [],
    });
    expect(datedDirectory.officeholders).toHaveLength(1);
    expect(datedDirectory.officeholders[0]?.term_ended_on ?? null).toBeNull();

    // An undated directory re-read after term end must NOT clear term_ended_on.
    const undatedDirAfterBook = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [bookRow, undatedDirectoryRow],
      seats: new Map([[R_COUNCIL(1), 1]]),
      derived: [],
    });
    expect(undatedDirAfterBook.officeholders).toHaveLength(1);
    expect(undatedDirAfterBook.officeholders[0]?.term_ended_on).toBe('2026-12-31');

    // Carried rows or rows read on or before the ended date must not clear the mark.
    const carriedAfterBook = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [bookRow, { ...liveBodyRow, carried: true }],
      seats: new Map([[R_COUNCIL(1), 1]]),
      derived: [],
    });
    expect(carriedAfterBook.officeholders).toHaveLength(1);
    expect(carriedAfterBook.officeholders[0]?.term_ended_on).toBe('2026-12-31');

    const preEndAfterBook = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [bookRow, { ...liveBodyRow, proof: staleProof }],
      seats: new Map([[R_COUNCIL(1), 1]]),
      derived: [],
    });
    expect(preEndAfterBook.officeholders).toHaveLength(1);
    expect(preEndAfterBook.officeholders[0]?.term_ended_on).toBe('2026-12-31');
  });
});

describe('contact values in roster holdings (D-084)', () => {
  // Every name, address, number and email here is made up.
  const page = 'https://www.fixturecity.example.gov/clerk';
  const proofOf = (quote: string) => ({
    source_url: page,
    quote,
    confidence: 'medium' as const,
    checked_at: '2026-11-25T06:00:00.000Z',
  });
  const holding = (officeKey: string, quote: string, extra: Partial<RosterHolding> = {}) =>
    ({
      kind: 'roster_page',
      officeKey,
      name: 'Avery Quill',
      first: 'Avery',
      middle: null,
      last: 'Quill',
      suffix: null,
      seatLabel: null,
      since: null,
      termEnd: null,
      proof: proofOf(quote),
      sinceProof: null,
      termEndProof: null,
      website: null,
      ...extra,
    }) satisfies RosterHolding;

  it('keeps new, retired and capacity-rejected assignments separate across confirmations', () => {
    const one = R_COUNCIL(1),
      two = R_COUNCIL(2),
      three = R_COUNCIL(3);
    const seed = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [holding(one, 'Avery Quill'), holding(three, 'Avery Quill')],
      seats: new Map(),
      derived: [],
    });
    const extra = (office: string) =>
      holding(office, 'Bailey Birch', { name: 'Bailey Birch', first: 'Bailey', last: 'Birch' });
    const sourceUrl = 'https://county.example.gov/returns';
    const merged = mergeRosterHolders({
      people: seed.people,
      officeholders: seed.officeholders.map((h) =>
        h.office_key === three ? { ...h, until: '2026-10-01' } : h,
      ),
      seats: new Map(),
      holdings: [
        holding(one, 'Avery Quill', { seatLabel: 'District 1' }),
        extra(one), // Over capacity, but the original holder stays.
        extra(two),
        extra(three), // Past holder does not count against capacity.
        holding(two, 'Avery Quill'), // Reject both new holders for office two.
      ],
      derived: [one, two, three].flatMap((officeKey) => [
        { officeKey, sourceUrl, nameKey: nameKey('Bailey', 'Birch') ?? '' },
        { officeKey, sourceUrl, nameKey: nameKey('Avery', 'Quill') ?? '' },
      ]),
    });
    expect(merged.counts).toMatchObject({
      roster_new: 4,
      roster_confirmed: 1,
      roster_over_seats: 3,
      derived_confirmed: 2,
      roster_high: 2,
    });
    expect(
      merged.officeholders.filter((row) => row.until === null).map((row) => row.office_key),
    ).toEqual([one, three]);
    expect(merged.officeholders.find((h) => h.office_key === one)).toMatchObject({
      seat_label: 'District 1',
      field_meta: { person: { second_source_url: sourceUrl } },
    });
    expect(
      merged.officeholders.find((h) => h.until)?.field_meta['person']?.second_source_url,
    ).toBeUndefined();
    expect(merged.attempts.filter((a) => a.rejected)).toHaveLength(3);
  });

  it('a vacancy and a current replacement both supersede carried directory evidence', () => {
    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      seats: new Map(),
      derived: [],
      vacancies: [
        {
          office_key: R_COUNCIL(1),
          start: null,
          end: null,
          seat_label: null,
          source_url: page,
          checked_at: R_READ_AT,
        },
      ],
      holdings: [
        holding(R_COUNCIL(1), 'Avery Quill', { kind: 'directory', carried: true }),
        holding(R_COUNCIL(2), 'Avery Quill', { kind: 'directory', carried: true }),
        holding(R_COUNCIL(2), 'Sam Other', { name: 'Sam Other', first: 'Sam', last: 'Other' }),
      ],
    });
    expect(merged.counts['roster_retained_superseded']).toBe(2);
    expect(merged.officeholders.map((r) => r.office_key)).toEqual([R_COUNCIL(2)]);
    expect(merged.people.map((p) => p.name)).toEqual(['Sam Other']);
  });
  it('keeps a holding with no contact value as it is', () => {
    const clean = holding(R_COUNCIL(1), 'Town Clerk Avery Quill');
    expect(withoutContactData(clean)).toBe(clean);
  });

  it('keeps only the name of a quote with a contact value and leaves out a seat or page holding one', () => {
    const out = withoutContactData(
      holding(R_COUNCIL(1), 'Town Clerk Avery Quill, P.O. Box 77, clerk@fixture.example.test', {
        seatLabel: 'Call 555-010-0199',
        website: 'https://www.fixturecity.example.gov/staff/5550100199',
        termEnd: '2029-01-04',
        termEndProof: proofOf('Avery Quill, term ends January 4, 2029'),
      }),
    );
    expect(out).toMatchObject({
      proof: proofOf('Avery Quill'),
      seatLabel: null,
      website: null,
      termEnd: '2029-01-04',
    });
  });

  it('refuses a holding whose name holds a contact value or whose proof is one, and keeps such a date without its quote', () => {
    expect(
      withoutContactData(holding(R_COUNCIL(1), 'Clerk: clerk@fixture.example.test')),
    ).toBeNull();
    expect(
      withoutContactData(
        holding(R_COUNCIL(1), 'Avery Quill', { name: 'Avery Quill 555-010-0199' }),
      ),
    ).toBeNull();
    const dated = withoutContactData(
      holding(R_COUNCIL(1), 'Town Clerk Avery Quill', {
        termEnd: '2029-01-04',
        termEndProof: proofOf(
          'Avery Quill, 1234 Old Mill Creek Ranch House Road, 555-010-0199, to January 4, 2029',
        ),
        termEndedOn: '2025-01-04',
        termEndedProof: proofOf('Phone 555-010-0199; ended January 4, 2025'),
      }),
    );
    const bare = { ...proofOf(''), quote: null, confidence: 'low' };
    expect(dated).toMatchObject({
      termEnd: '2029-01-04',
      termEndProof: bare,
      termEndedOn: '2025-01-04',
      termEndedProof: bare,
    });
  });

  it('judges the address of a proof as the address of a page', () => {
    const at = (path: string) =>
      withoutContactData(
        holding(R_COUNCIL(1), 'Town Clerk Avery Quill', {
          proof: {
            ...proofOf('Town Clerk Avery Quill'),
            source_url: `https://www.fixturecity.example.gov/${path}`,
          },
        }),
      );
    // Digits of a page or a document are no phone number.
    expect(at('Directory%202022-2026.pdf')).not.toBeNull();
    expect(at('staff/5550100199')).not.toBeNull();
    expect(at('staff/555-010-0199')).toBeNull();
    expect(at('?to=clerk%40fixture.example.test')).toBeNull();
    // A date whose only proof stands at such an address goes, and the holder stays.
    const dated = withoutContactData(
      holding(R_COUNCIL(1), 'Town Clerk Avery Quill', {
        termEnd: '2029-01-04',
        termEndProof: {
          ...proofOf('Avery Quill, term ends January 4, 2029'),
          source_url: 'https://www.fixturecity.example.gov/staff/555-010-0199',
        },
      }),
    );
    expect(dated).toMatchObject({ name: 'Avery Quill', termEnd: null, termEndProof: null });
  });

  it('merges only holdings whose rows pass the bundle personal-data check', () => {
    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [
        holding(R_COUNCIL(1), 'Town Clerk Avery Quill'),
        holding(R_COUNCIL(2), 'Town Clerk Avery Quill (555) 010-0199'),
        holding(R_COUNCIL(3), 'clerk@fixture.example.test'),
      ],
      seats: new Map(),
      derived: [],
    });
    expect(merged.counts).toMatchObject({
      roster_new: 2,
      roster_personal: 1,
      roster_contact_trimmed: 1,
    });
    expect(merged.officeholders.map((row) => row.office_key)).toEqual([R_COUNCIL(1), R_COUNCIL(2)]);
    const check = personalDataCheck({
      people: [...merged.people],
      person_aliases: [],
      officeholders: [...merged.officeholders],
    });
    expect(check).toMatchObject({ passed: true, detail: 'matches=0' });
  });

  it('drops non-ISO partial or malformed since and termEnd values defensively during mergeRosterHolders', () => {
    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [
        holding(R_COUNCIL(1), 'Judge Riley Bennett', {
          since: '2021',
          sinceProof: proofOf('Appointed 2021'),
          termEnd: '2029-01',
          termEndProof: proofOf('Term Expires: January 2029'),
        }),
        holding(R_COUNCIL(2), 'Judge Morgan Patel', {
          termEnd: '2029-02-30',
          termEndProof: proofOf('Term Expires: February 30, 2029'),
        }),
        holding(R_COUNCIL(3), 'Judge Casey Brooks', {
          since: '2023-01-02',
          sinceProof: proofOf('Took office January 2, 2023'),
          termEnd: '2029-01-04',
          termEndProof: proofOf('Term Expires: January 4, 2029'),
        }),
      ],
      seats: new Map(),
      derived: [],
    });
    expect(merged.officeholders).toHaveLength(3);
    const byOffice = new Map(merged.officeholders.map((row) => [row.office_key, row]));
    expect(byOffice.get(R_COUNCIL(1))?.since).toBeNull();
    expect(byOffice.get(R_COUNCIL(1))?.term_end).toBeNull();
    expect(byOffice.get(R_COUNCIL(1))?.field_meta['term_end']).toBeUndefined();
    expect(byOffice.get(R_COUNCIL(2))?.term_end).toBeNull();
    expect(byOffice.get(R_COUNCIL(2))?.field_meta['term_end']).toBeUndefined();
    expect(byOffice.get(R_COUNCIL(3))?.since).toBe('2023-01-02');
    expect(byOffice.get(R_COUNCIL(3))?.term_end).toBe('2029-01-04');
    expect(byOffice.get(R_COUNCIL(3))?.field_meta['term_end']).toBeDefined();
  });

  it('places and merges multi-member directory rosters onto placeholder governing bodies while preserving strict modeled capacity', () => {
    const tnCountyUnit = rowJurisdiction('census:175693', {
      state: 'TN',
      kind: 'county',
      name: 'Pickett County',
    });
    const tnCityUnit = rowJurisdiction('census:175826', {
      state: 'TN',
      kind: 'city',
      name: 'Alamo town',
    });
    const laParishUnit = rowJurisdiction('census:166023', {
      state: 'LA',
      kind: 'county',
      name: 'West Baton Rouge Parish',
    });
    const laSchoolUnit = rowJurisdiction('census:166100', {
      state: 'LA',
      kind: 'school_district',
      name: 'West Baton Rouge Parish School Board',
    });
    const laCityUnit = rowJurisdiction('census:166200', {
      state: 'LA',
      kind: 'city',
      name: 'Crowley city',
    });

    const tnCommission = rowOffice('tn-pickett-county-commission', {
      jurisdiction_key: tnCountyUnit.source_key,
      district_key: 'tiger:county:47137',
      office_type_id: 'county-commission',
      title: 'Pickett County Commission',
      placeholder: true,
      seats: 1,
      body_size: null,
    });
    const tnCouncil = rowOffice('tn-alamo-town-governing-body', {
      jurisdiction_key: tnCityUnit.source_key,
      district_key: 'tiger:place:4700440',
      office_type_id: 'city-council',
      title: 'Alamo town Governing Body',
      placeholder: true,
      seats: 1,
      body_size: null,
    });
    const laParishBody = rowOffice('la-west-baton-rouge-parish-governing-authority', {
      jurisdiction_key: laParishUnit.source_key,
      district_key: 'tiger:county:22121',
      office_type_id: 'county-commission',
      title: 'West Baton Rouge Parish Governing Authority',
      placeholder: true,
      seats: 1,
      body_size: null,
    });
    const laSchoolBoard = rowOffice('la-west-baton-rouge-parish-school-board', {
      jurisdiction_key: laSchoolUnit.source_key,
      district_key: 'tiger:unsd:2201920',
      office_type_id: 'school-board',
      title: 'West Baton Rouge Parish School Board',
      placeholder: true,
      seats: 1,
      body_size: null,
    });
    const laCityCouncil = rowOffice('la-crowley-city-governing-authority', {
      jurisdiction_key: laCityUnit.source_key,
      district_key: 'tiger:place:2218650',
      office_type_id: 'city-council',
      title: 'Crowley city Governing Authority',
      placeholder: true,
      seats: 1,
      body_size: null,
    });
    const laCityMayor = rowOffice('la-crowley-city-mayor', {
      jurisdiction_key: laCityUnit.source_key,
      district_key: 'tiger:place:2218650',
      office_type_id: 'mayor',
      title: 'Crowley city Mayor',
      placeholder: true,
      seats: 1,
      body_size: null,
    });
    const modeledBoard = rowOffice('tn-bartlett-city-board-of-aldermen', {
      jurisdiction_key: 'census:134919',
      district_key: 'tiger:place:4703440',
      office_type_id: 'city-council',
      title: 'Bartlett city Board of Aldermen',
      placeholder: false,
      seats: 2,
      body_size: 2,
    });
    const modeledCityUnit = rowJurisdiction('census:134919', {
      state: 'TN',
      kind: 'city',
      name: 'Bartlett city',
    });

    const allOffices = [
      tnCommission,
      tnCouncil,
      laParishBody,
      laSchoolBoard,
      laCityCouncil,
      laCityMayor,
      modeledBoard,
    ];
    const records = new Map(allOffices.map((o) => [o.slug, o]));
    const bodyOffices = allOffices.map(bodyOfficeOf);
    const units = [
      tnCountyUnit,
      tnCityUnit,
      laParishUnit,
      laSchoolUnit,
      laCityUnit,
      modeledCityUnit,
    ];

    const mkHolder = (
      directory: string,
      unit: { state: string; name: string; kind: 'county' | 'city' | 'school_district' },
      officeTitle: string,
      bodyName: string | null,
      seat: string | null,
      first: string,
      last: string,
      sourceUrl: string,
    ) => {
      const full = `${first} ${last}`;
      const row = directoryHolderOf(
        makeDirectoryRow({
          directory,
          unit: { ...unit, county: null },
          officeTitle,
          bodyName,
          seat,
          holder: { full, first, middle: null, last, suffix: null, nickname: null },
          sourceUrl,
          quote: `${unit.name} | ${officeTitle} | ${seat ?? ''} | ${full}`,
          readOn: '2026-11-26',
        }),
      );
      if (row === null) throw new Error(`invalid fixture row for ${full}`);
      return row;
    };

    const dirRows = [
      // TN CTAS: 4 county commissioners on placeholder county-commission (seat: null)
      mkHolder(
        'tn-ctas-county-commissioners',
        { state: 'TN', name: 'Pickett County', kind: 'county' },
        'County Commission',
        'County Commission',
        null,
        'Avery',
        'Quill',
        'https://www.ctas.tennessee.edu/county-commissioners',
      ),
      mkHolder(
        'tn-ctas-county-commissioners',
        { state: 'TN', name: 'Pickett County', kind: 'county' },
        'County Commission',
        'County Commission',
        null,
        'Blake',
        'Marrow',
        'https://www.ctas.tennessee.edu/county-commissioners',
      ),
      mkHolder(
        'tn-ctas-county-commissioners',
        { state: 'TN', name: 'Pickett County', kind: 'county' },
        'County Commission',
        'County Commission',
        null,
        'Casey',
        'Brooks',
        'https://www.ctas.tennessee.edu/county-commissioners',
      ),
      mkHolder(
        'tn-ctas-county-commissioners',
        { state: 'TN', name: 'Pickett County', kind: 'county' },
        'County Commission',
        'County Commission',
        null,
        'Dana',
        'Reyes',
        'https://www.ctas.tennessee.edu/county-commissioners',
      ),
      // TN MTAS: mix of unlabeled and ward/district-labeled aldermen on placeholder city-council
      mkHolder(
        'tn-mtas-governing-bodies',
        { state: 'TN', name: 'Alamo', kind: 'city' },
        'Board of Aldermen',
        'Board of Aldermen',
        null,
        'Morgan',
        'Patel',
        'https://www.mtas.tennessee.edu/governing_body',
      ),
      mkHolder(
        'tn-mtas-governing-bodies',
        { state: 'TN', name: 'Alamo', kind: 'city' },
        'Board of Aldermen',
        'Board of Aldermen',
        'Ward 2',
        'Riley',
        'Bennett',
        'https://www.mtas.tennessee.edu/governing_body',
      ),
      // Bogus non-seat label must still be rejected as seat_unknown
      mkHolder(
        'tn-mtas-governing-bodies',
        { state: 'TN', name: 'Alamo', kind: 'city' },
        'Board of Aldermen',
        'Board of Aldermen',
        'City Treasurer',
        'Jordan',
        'Ellis',
        'https://www.mtas.tennessee.edu/governing_body',
      ),
      // LA SOS: parish council members with district labels + at-large on parish placeholder
      mkHolder(
        'la-sos-local-officials',
        { state: 'LA', name: 'West Baton Rouge Parish', kind: 'county' },
        'Parish Council Member',
        'Parish Council',
        'District 1',
        'Taylor',
        'Landry',
        'https://voterportal.sos.la.gov/ElectedOfficials/Office/Export?officeId=245_0',
      ),
      mkHolder(
        'la-sos-local-officials',
        { state: 'LA', name: 'West Baton Rouge Parish', kind: 'county' },
        'Parish Council Member',
        'Parish Council',
        'District 2',
        'Quinn',
        'Fontenot',
        'https://voterportal.sos.la.gov/ElectedOfficials/Office/Export?officeId=245_0',
      ),
      // LA SOS: school board members with district labels on school-board placeholder
      mkHolder(
        'la-sos-local-officials',
        { state: 'LA', name: 'West Baton Rouge Parish School Board', kind: 'school_district' },
        'School Board Member',
        'School Board',
        'District 1',
        'Skyler',
        'Trahan',
        'https://voterportal.sos.la.gov/ElectedOfficials/Office/Export?officeId=255_0',
      ),
      mkHolder(
        'la-sos-local-officials',
        { state: 'LA', name: 'West Baton Rouge Parish School Board', kind: 'school_district' },
        'School Board Member',
        'School Board',
        'District 2',
        'Drew',
        'Comeaux',
        'https://voterportal.sos.la.gov/ElectedOfficials/Office/Export?officeId=255_0',
      ),
      // Second agreeing directory on LA school board upgrades both holders to high confidence
      mkHolder(
        'la-ebr-school-boards',
        { state: 'LA', name: 'West Baton Rouge Parish School Board', kind: 'school_district' },
        'School Board Member',
        'School Board',
        'District 1',
        'Skyler',
        'Trahan',
        'https://data.brla.gov/resource/xsvu-n9w3.json',
      ),
      mkHolder(
        'la-ebr-school-boards',
        { state: 'LA', name: 'West Baton Rouge Parish School Board', kind: 'school_district' },
        'School Board Member',
        'School Board',
        'District 2',
        'Drew',
        'Comeaux',
        'https://data.brla.gov/resource/xsvu-n9w3.json',
      ),
      // LA SOS: municipal aldermen (ward/division + at-large) on municipal placeholder
      mkHolder(
        'la-sos-local-officials',
        { state: 'LA', name: 'Crowley', kind: 'city' },
        'Alderman',
        'Board of Aldermen',
        'Ward 1, Division A',
        'Parker',
        'Cormier',
        'https://voterportal.sos.la.gov/ElectedOfficials/Office/Export?officeId=310_0',
      ),
      mkHolder(
        'la-sos-local-officials',
        { state: 'LA', name: 'Crowley', kind: 'city' },
        'Alderman at Large',
        'Board of Aldermen',
        'At Large',
        'Hayden',
        'LeBlanc',
        'https://voterportal.sos.la.gov/ElectedOfficials/Office/Export?officeId=308_0',
      ),
      // LA Mayor placeholder: 2 conflicting mayors MUST STILL be rejected as over_seats
      mkHolder(
        'la-sos-municipal-mayors',
        { state: 'LA', name: 'Crowley', kind: 'city' },
        'Mayor',
        null,
        null,
        'Jamie',
        'Arceneaux',
        'https://voterportal.sos.la.gov/ElectedOfficials/Office/Export?officeId=300_0',
      ),
      mkHolder(
        'la-sos-municipal-mayors',
        { state: 'LA', name: 'Crowley', kind: 'city' },
        'Mayor',
        null,
        null,
        'Reese',
        'Dupont',
        'https://voterportal.sos.la.gov/ElectedOfficials/Office/Export?officeId=300_0',
      ),
      // Modeled non-placeholder 2-seat board with 3 names MUST STILL be rejected as over_seats
      mkHolder(
        'tn-mtas-governing-bodies',
        { state: 'TN', name: 'Bartlett', kind: 'city' },
        'Board of Aldermen',
        'Board of Aldermen',
        null,
        'Sam',
        'Alpha',
        'https://www.mtas.tennessee.edu/governing_body',
      ),
      mkHolder(
        'tn-mtas-governing-bodies',
        { state: 'TN', name: 'Bartlett', kind: 'city' },
        'Board of Aldermen',
        'Board of Aldermen',
        null,
        'Alex',
        'Beta',
        'https://www.mtas.tennessee.edu/governing_body',
      ),
      mkHolder(
        'tn-mtas-governing-bodies',
        { state: 'TN', name: 'Bartlett', kind: 'city' },
        'Board of Aldermen',
        'Board of Aldermen',
        null,
        'Chris',
        'Gamma',
        'https://www.mtas.tennessee.edu/governing_body',
      ),
    ];

    const placed = placeDirectoryRows({
      rows: dirRows,
      units,
      offices: bodyOffices,
      records,
      checkedAt: DAY_1,
      today: '2026-11-26',
    });
    expect(placed.counts['seat_unknown']).toBe(1);
    expect(placed.counts['no_office']).toBeUndefined();

    const seatsMap = new Map(bodyOffices.map((o) => [o.slug, o.seats]));
    const placeholderBodies = new Set([
      tnCommission.slug,
      tnCouncil.slug,
      laParishBody.slug,
      laSchoolBoard.slug,
      laCityCouncil.slug,
    ]);
    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: placed.holdings,
      seats: seatsMap,
      placeholderBodies,
      derived: [],
    });

    // All 4 TN commissioners, 2 TN aldermen, 2 LA parish councilors, 2 LA school board members,
    // and 2 LA municipal aldermen are kept (12 total); the 2 conflicting LA mayors are held at
    // directory placement and the 3 overfull modeled Bartlett aldermen are rejected at merge (5 total).
    expect(placed.counts['directory_single_seat_conflict_held']).toBe(2);
    expect(merged.counts['roster_over_seats']).toBe(3);
    const byOffice = new Map<string, typeof merged.officeholders>();
    for (const h of merged.officeholders) {
      byOffice.set(h.office_key, [...(byOffice.get(h.office_key) ?? []), h]);
    }
    expect(byOffice.get(tnCommission.slug)).toHaveLength(4);
    expect(
      byOffice
        .get(tnCouncil.slug)
        ?.map((h) => h.seat_label)
        .sort(),
    ).toEqual(['Ward 2', null]);
    expect(
      byOffice
        .get(laParishBody.slug)
        ?.map((h) => h.seat_label)
        .sort(),
    ).toEqual(['District 1', 'District 2']);
    expect(byOffice.get(laSchoolBoard.slug)).toHaveLength(2);
    expect(
      byOffice.get(laSchoolBoard.slug)?.every((h) => h.field_meta['person']?.confidence === 'high'),
    ).toBe(true);
    expect(
      byOffice
        .get(laCityCouncil.slug)
        ?.map((h) => h.seat_label)
        .sort(),
    ).toEqual(['At Large', 'Ward 1, Division A']);
    expect(byOffice.get(laCityMayor.slug)).toBeUndefined();
    expect(byOffice.get(modeledBoard.slug)).toBeUndefined();
  });

  it('rejects conflicting multi-directory sources and runaway rosters above the ceiling on placeholder governing bodies', () => {
    const slug = 'tn-pickett-county-commission';
    const placeholderBodies = new Set([slug]);

    // Two conflicting directories adding distinct people to the same placeholder body reject all.
    const conflicting = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [
        holding(slug, 'Commissioner Avery Quill', {
          kind: 'directory',
          directory: 'dir-a',
          name: 'Avery Quill',
          first: 'Avery',
          last: 'Quill',
        }),
        holding(slug, 'Commissioner Blake Marrow', {
          kind: 'directory',
          directory: 'dir-b',
          name: 'Blake Marrow',
          first: 'Blake',
          last: 'Marrow',
        }),
      ],
      seats: new Map([[slug, 1]]),
      placeholderBodies,
      derived: [],
    });
    expect(conflicting.officeholders).toEqual([]);
    expect(conflicting.counts['roster_over_seats']).toBe(2);

    // A single directory exceeding the 45-member governing-body ceiling rejects all.
    const runaway = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: Array.from({ length: 46 }, (_, i) =>
        holding(slug, `Member First${String(i)} Last${String(i)}`, {
          kind: 'directory',
          directory: 'dir-a',
          name: `First${String(i)} Last${String(i)}`,
          first: `First${String(i)}`,
          last: `Last${String(i)}`,
        }),
      ),
      seats: new Map([[slug, 1]]),
      placeholderBodies,
      derived: [],
    });
    expect(runaway.officeholders).toEqual([]);
    expect(runaway.counts['roster_over_seats']).toBe(46);
  });

  it('resolves a 5-seat board clash by keeping 4 corroborated members plus 1 from the newer list without raising confidence', () => {
    const board = 'zz-fixture-city-council';
    const olderChecked = '2026-01-10T12:00:00.000Z';
    const newerChecked = '2026-06-15T12:00:00.000Z';
    const oldUrl = 'https://directory.example.gov/boards/fixture';
    const newUrl = 'https://www.fixturecity.example.gov/council';
    const makeMember = (
      first: string,
      last: string,
      opts: { kind: 'directory' | 'body_page'; directory?: string; url: string; checkedAt: string },
    ): RosterHolding =>
      holding(board, `${first} ${last}`, {
        kind: opts.kind,
        ...(opts.directory === undefined ? {} : { directory: opts.directory }),
        name: `${first} ${last}`,
        first,
        last,
        proof: {
          source_url: opts.url,
          quote: `Councilmember ${first} ${last}`,
          confidence: 'medium',
          checked_at: opts.checkedAt,
        },
      });

    const olderList = [
      ['Alice', 'Alder'],
      ['Bob', 'Birch'],
      ['Carol', 'Cedar'],
      ['Dave', 'Dogwood'],
      ['Eve', 'Elm'],
    ].map(([first, last]) =>
      makeMember(first ?? '', last ?? '', {
        kind: 'directory',
        directory: 'zz-state-dir',
        url: oldUrl,
        checkedAt: olderChecked,
      }),
    );
    const newerList = [
      ['Alice', 'Alder'],
      ['Bob', 'Birch'],
      ['Carol', 'Cedar'],
      ['Dave', 'Dogwood'],
      ['Frank', 'Fir'],
    ].map(([first, last]) =>
      makeMember(first ?? '', last ?? '', {
        kind: 'body_page',
        url: newUrl,
        checkedAt: newerChecked,
      }),
    );

    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [...olderList, ...newerList],
      seats: new Map([[board, 5]]),
      derived: [],
    });

    const peopleByKey = new Map(merged.people.map((p) => [p.source_key, p]));
    const seatedNames = merged.officeholders
      .map((row) => peopleByKey.get(row.person_key)?.name)
      .sort();
    expect(seatedNames).toEqual([
      'Alice Alder',
      'Bob Birch',
      'Carol Cedar',
      'Dave Dogwood',
      'Frank Fir',
    ]);
    // Never exceed seats, never raise confidence on a clash, and record conflict cleanly.
    expect(merged.officeholders).toHaveLength(5);
    expect(
      merged.officeholders.every((row) => row.field_meta['person']?.confidence === 'medium'),
    ).toBe(true);
    expect(
      merged.officeholders.every(
        (row) => row.field_meta['person']?.second_source_url === undefined,
      ),
    ).toBe(true);
    expect(merged.counts['roster_high']).toBe(0);
    expect(merged.counts['roster_conflict_resolved']).toBe(1);
    expect(merged.counts['roster_over_seats']).toBe(1);
    const frankRow = merged.officeholders.find(
      (row) => peopleByKey.get(row.person_key)?.name === 'Frank Fir',
    );
    expect(frankRow?.field_meta['person']?.conflict).toEqual([
      {
        value: 'Eve Elm',
        source_url: oldUrl,
        quote: 'Councilmember Eve Elm',
        checked_at: olderChecked,
      },
    ]);
    expect(merged.listed.map((row) => [row.name, row.reason])).toEqual([['Eve Elm', 'over_seats']]);
    expect(merged.attempts.filter((a) => !a.rejected)).toHaveLength(5);
    expect(merged.attempts.filter((a) => a.rejected)).toHaveLength(1);
  });

  it('breaks same-date ties by source authority and coverage, and keeps only intersection on an unbreakable tie', () => {
    const board = 'zz-fixture-school-board';
    const sameDate = '2026-06-15T12:00:00.000Z';
    const makeMember = (
      first: string,
      last: string,
      kind: 'directory' | 'roster_page',
      url: string,
      directory?: string,
    ): RosterHolding =>
      holding(board, `${first} ${last}`, {
        kind,
        ...(directory === undefined ? {} : { directory }),
        name: `${first} ${last}`,
        first,
        last,
        proof: {
          source_url: url,
          quote: `Board Member ${first} ${last}`,
          confidence: 'medium',
          checked_at: sameDate,
        },
      });

    // Higher authority (directory > roster_page) breaks a same-date tie for the disputed seat.
    const byAuthority = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [
        makeMember('Alice', 'Alder', 'roster_page', 'https://county.example.gov/roster'),
        makeMember('Bob', 'Birch', 'roster_page', 'https://county.example.gov/roster'),
        makeMember('Eve', 'Elm', 'roster_page', 'https://county.example.gov/roster'),
        makeMember('Alice', 'Alder', 'directory', 'https://state.example.gov/dir', 'state-dir'),
        makeMember('Bob', 'Birch', 'directory', 'https://state.example.gov/dir', 'state-dir'),
        makeMember('Frank', 'Fir', 'directory', 'https://state.example.gov/dir', 'state-dir'),
      ],
      seats: new Map([[board, 3]]),
      derived: [],
    });
    const authorityPeople = new Map(byAuthority.people.map((p) => [p.source_key, p.name]));
    expect(byAuthority.officeholders.map((r) => authorityPeople.get(r.person_key)).sort()).toEqual([
      'Alice Alder',
      'Bob Birch',
      'Frank Fir',
    ]);
    expect(byAuthority.counts['roster_high']).toBe(0);

    // Unbreakable tie (same date, authority and coverage) keeps the 2 corroborated members only.
    const tied = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [
        makeMember('Alice', 'Alder', 'directory', 'https://dir-a.example.gov/b', 'dir-a'),
        makeMember('Bob', 'Birch', 'directory', 'https://dir-a.example.gov/b', 'dir-a'),
        makeMember('Eve', 'Elm', 'directory', 'https://dir-a.example.gov/b', 'dir-a'),
        makeMember('Alice', 'Alder', 'directory', 'https://dir-b.example.gov/b', 'dir-b'),
        makeMember('Bob', 'Birch', 'directory', 'https://dir-b.example.gov/b', 'dir-b'),
        makeMember('Frank', 'Fir', 'directory', 'https://dir-b.example.gov/b', 'dir-b'),
      ],
      seats: new Map([[board, 3]]),
      derived: [],
    });
    const tiedPeople = new Map(tied.people.map((p) => [p.source_key, p.name]));
    expect(tied.officeholders.map((r) => tiedPeople.get(r.person_key)).sort()).toEqual([
      'Alice Alder',
      'Bob Birch',
    ]);
    expect(tied.counts['roster_over_seats']).toBe(2);
    expect(tied.counts['roster_high']).toBe(0);
  });

  it('keeps the newer-term holder on a single-seat office when an older undated directory disagrees with a verified term start, while holding unexplained conflicts', () => {
    const office = 'sc-abbeville-county-probate-judge';
    const olderProof = {
      source_url: 'https://www.sccounties.org/county/abbeville-county/directory',
      quote: 'Abbeville County … Probate Judge … Outgoing Incumbent',
      confidence: 'medium' as const,
      checked_at: '2026-12-20T06:00:00.000Z',
    };
    const winnerProof = {
      source_url: 'https://vrems.scvotes.sc.gov/Candidate/CandidateSearch/',
      quote: '2026 Statewide General Election … Probate Judge … Abbeville … Newer Winner … Elected',
      confidence: 'medium' as const,
      checked_at: '2027-01-05T06:00:00.000Z',
    };

    // Older undated directory row + newer elected-winner row with verified since: keeps newer winner.
    const resolved = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [
        holding(office, 'Outgoing Incumbent', {
          kind: 'directory',
          directory: 'sc-ac-counties',
          name: 'Outgoing Incumbent',
          first: 'Outgoing',
          last: 'Incumbent',
          since: null,
          sinceProof: null,
          proof: olderProof,
        }),
        holding(office, 'Newer Winner', {
          kind: 'directory',
          directory: 'sc-ec-winners',
          name: 'Newer Winner',
          first: 'Newer',
          last: 'Winner',
          since: '2027-01-05',
          sinceProof: winnerProof,
          termEnd: '2031-01-06',
          termEndProof: winnerProof,
          proof: winnerProof,
        }),
      ],
      seats: new Map([[office, 1]]),
      derived: [],
    });
    const peopleByKey = new Map(resolved.people.map((p) => [p.source_key, p.name]));
    expect(resolved.officeholders).toHaveLength(1);
    expect(peopleByKey.get(resolved.officeholders[0]?.person_key ?? '')).toBe('Newer Winner');
    expect(resolved.officeholders[0]?.since).toBe('2027-01-05');
    expect(resolved.officeholders[0]?.field_meta['person']?.confidence).toBe('medium');
    expect(resolved.officeholders[0]?.field_meta['person']?.conflict).toEqual([
      {
        value: 'Outgoing Incumbent',
        source_url: olderProof.source_url,
        quote: olderProof.quote,
        checked_at: olderProof.checked_at,
      },
    ]);
    expect(resolved.counts['roster_conflict_resolved']).toBe(1);
    expect(resolved.counts['roster_over_seats']).toBe(1);

    // Two rows with verified since dates where one is strictly newer: later term start wins cleanly.
    const earlierProof = {
      ...olderProof,
      quote: '2022 Statewide General Election … Probate Judge … Outgoing Incumbent',
    };
    const newerBeatsOlder = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [
        holding(office, 'Outgoing Incumbent', {
          kind: 'directory',
          directory: 'sc-prior-dir',
          name: 'Outgoing Incumbent',
          first: 'Outgoing',
          last: 'Incumbent',
          since: '2023-01-03',
          sinceProof: earlierProof,
          proof: earlierProof,
        }),
        holding(office, 'Newer Winner', {
          kind: 'directory',
          directory: 'sc-ec-winners',
          name: 'Newer Winner',
          first: 'Newer',
          last: 'Winner',
          since: '2027-01-05',
          sinceProof: winnerProof,
          proof: winnerProof,
        }),
      ],
      seats: new Map([[office, 1]]),
      derived: [],
    });
    const newerPeople = new Map(newerBeatsOlder.people.map((p) => [p.source_key, p.name]));
    expect(newerBeatsOlder.officeholders).toHaveLength(1);
    expect(newerPeople.get(newerBeatsOlder.officeholders[0]?.person_key ?? '')).toBe(
      'Newer Winner',
    );

    // Two disagreeing rows with identical verified since dates still fail closed without guessing.
    const sameSinceConflict = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [
        holding(office, 'Person Alpha', {
          kind: 'directory',
          directory: 'dir-a',
          name: 'Person Alpha',
          first: 'Person',
          last: 'Alpha',
          since: '2027-01-05',
          sinceProof: olderProof,
          proof: olderProof,
        }),
        holding(office, 'Person Beta', {
          kind: 'directory',
          directory: 'dir-b',
          name: 'Person Beta',
          first: 'Person',
          last: 'Beta',
          since: '2027-01-05',
          sinceProof: winnerProof,
          proof: winnerProof,
        }),
      ],
      seats: new Map([[office, 1]]),
      derived: [],
    });
    expect(sameSinceConflict.officeholders).toEqual([]);
    expect(sameSinceConflict.counts['roster_over_seats']).toBe(2);

    // Two disagreeing undated rows still fail closed without guessing.
    const undatedConflict = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [
        holding(office, 'Person Alpha', {
          kind: 'directory',
          directory: 'dir-a',
          name: 'Person Alpha',
          first: 'Person',
          last: 'Alpha',
          since: null,
          sinceProof: null,
          proof: olderProof,
        }),
        holding(office, 'Person Beta', {
          kind: 'directory',
          directory: 'dir-b',
          name: 'Person Beta',
          first: 'Person',
          last: 'Beta',
          since: null,
          sinceProof: null,
          proof: winnerProof,
        }),
      ],
      seats: new Map([[office, 1]]),
      derived: [],
    });
    expect(undatedConflict.officeholders).toEqual([]);
    expect(undatedConflict.counts['roster_over_seats']).toBe(2);
  });
});

describe('live cloud drop and matching leak fixes', () => {
  it('disambiguates town/village/city/borough/township by legal-class suffix and matches abbreviated Twp/Boro and Port county names without guessing duplicates', () => {
    const units = [
      { source_key: 'census:360001', kind: 'township' as const, name: 'Avon town' },
      { source_key: 'census:360002', kind: 'city' as const, name: 'Avon village' },
      { source_key: 'census:360003', kind: 'township' as const, name: 'Albion town' },
      { source_key: 'census:360004', kind: 'township' as const, name: 'Albion town' },
      { source_key: 'census:360005', kind: 'city' as const, name: 'Albion village' },
      { source_key: 'census:340001', kind: 'city' as const, name: 'Boonton town' },
      { source_key: 'census:340002', kind: 'township' as const, name: 'Boonton township' },
      { source_key: 'census:420001', kind: 'township' as const, name: 'Fixture township' },
      { source_key: 'census:420002', kind: 'city' as const, name: 'Sample borough' },
      {
        source_key: 'census:530001',
        kind: 'special_district' as const,
        name: 'Cedar County Port District',
      },
    ];
    // NY town vs village of the same name: each resolves uniquely by legal class.
    expect(directoryUnit({ unit_name: 'Avon', unit_kind: 'town' }, units)).toBe('census:360001');
    expect(directoryUnit({ unit_name: 'Avon', unit_kind: 'village' }, units)).toBe('census:360002');
    // Duplicate towns of the same name MUST stay null (never guess!), while unique village matches.
    expect(directoryUnit({ unit_name: 'Albion', unit_kind: 'town' }, units)).toBeNull();
    expect(directoryUnit({ unit_name: 'Albion', unit_kind: 'village' }, units)).toBe(
      'census:360005',
    );
    // NJ town vs township of the same name: each resolves uniquely.
    expect(directoryUnit({ unit_name: 'Boonton', unit_kind: 'town' }, units)).toBe('census:340001');
    expect(directoryUnit({ unit_name: 'Boonton', unit_kind: 'township' }, units)).toBe(
      'census:340002',
    );
    // Abbreviated Twp/Boro suffixes fold cleanly.
    expect(directoryUnit({ unit_name: 'Fixture Twp.', unit_kind: 'township' }, units)).toBe(
      'census:420001',
    );
    expect(directoryUnit({ unit_name: 'Sample Boro', unit_kind: 'borough' }, units)).toBe(
      'census:420002',
    );
    // WA Port of <County> matches <County> County Port District.
    expect(
      directoryUnit({ unit_name: 'Port of Cedar', unit_kind: 'special_district' }, units),
    ).toBe('census:530001');
  });

  it('recognizes Louisiana Police Jury / Police Juror as a parish governing-body member', () => {
    expect(
      directoryRole({ office_title: 'Police Juror', body_name: 'Police Jury', role: null }),
    ).toBe('member');
    expect(directoryRole({ office_title: 'Police Juror', body_name: null, role: null })).toBe(
      'member',
    );
  });

  it('places NJ COANJ, KS KRODA, IN IRA, MS MSCHCA, NE NECAA/NSA, and ME MCCA county row officers cleanly', () => {
    const njCounty = rowJurisdiction('census:340013', {
      state: 'NJ',
      kind: 'county',
      name: 'Fixture County',
    });
    const njSheriff = rowOffice('nj-fixture-sheriff', {
      jurisdiction_key: njCounty.source_key,
      office_type_id: 'sheriff',
      title: 'Fixture County Sheriff',
      placeholder: false,
      seats: 1,
    });
    const njSurrogate = rowOffice('nj-fixture-surrogate', {
      jurisdiction_key: njCounty.source_key,
      office_type_id: 'county-row-other',
      title: 'Fixture County Surrogate',
      placeholder: false,
      seats: 1,
    });
    const njRegistrar = rowOffice('nj-fixture-registrar', {
      jurisdiction_key: njCounty.source_key,
      office_type_id: 'county-row-other',
      title: 'Fixture County Registrar of Deeds',
      placeholder: false,
      seats: 1,
    });
    const meCounty = rowJurisdiction('census:230003', {
      state: 'ME',
      kind: 'county',
      name: 'Sample County',
    });
    const meSheriff = rowOffice('me-sample-sheriff', {
      jurisdiction_key: meCounty.source_key,
      office_type_id: 'sheriff',
      title: 'Sample County Sheriff',
      placeholder: false,
      seats: 1,
    });
    const meRegNorth = rowOffice('me-sample-reg-north', {
      jurisdiction_key: meCounty.source_key,
      office_type_id: 'county-row-other',
      title: 'Sample County Register of Deeds, Northern District',
      placeholder: false,
      seats: 1,
    });
    const meComm1 = rowOffice('me-sample-comm-1', {
      jurisdiction_key: meCounty.source_key,
      office_type_id: 'county-commission',
      title: 'Sample County Commissioner, District 1',
      placeholder: false,
      seats: 1,
    });
    const ksCounty = rowJurisdiction('census:200001', {
      state: 'KS',
      kind: 'county',
      name: 'Cedar County',
    });
    const ksReg = rowOffice('ks-cedar-register', {
      jurisdiction_key: ksCounty.source_key,
      office_type_id: 'county-row-other',
      title: 'Cedar County Register of Deeds',
      placeholder: false,
      seats: 1,
    });
    const inCounty = rowJurisdiction('census:180001', {
      state: 'IN',
      kind: 'county',
      name: 'Pine County',
    });
    const inRec = rowOffice('in-pine-recorder', {
      jurisdiction_key: inCounty.source_key,
      office_type_id: 'county-row-other',
      title: 'Pine County Recorder',
      placeholder: false,
      seats: 1,
    });
    const msCounty = rowJurisdiction('census:280001', {
      state: 'MS',
      kind: 'county',
      name: 'Oak County',
    });
    const msClerk = rowOffice('ms-oak-chancery-clerk', {
      jurisdiction_key: msCounty.source_key,
      office_type_id: 'county-row-other',
      title: 'Oak County Chancery Clerk',
      placeholder: false,
      seats: 1,
    });
    const neCounty = rowJurisdiction('census:310001', {
      state: 'NE',
      kind: 'county',
      name: 'Birch County',
    });
    const neAtty = rowOffice('ne-birch-attorney', {
      jurisdiction_key: neCounty.source_key,
      office_type_id: 'district-attorney',
      title: 'Birch County Attorney',
      placeholder: false,
      seats: 1,
    });
    const neSheriff = rowOffice('ne-birch-sheriff', {
      jurisdiction_key: neCounty.source_key,
      office_type_id: 'sheriff',
      title: 'Birch County Sheriff',
      placeholder: false,
      seats: 1,
    });

    const allOffices = [
      njSheriff,
      njSurrogate,
      njRegistrar,
      meSheriff,
      meRegNorth,
      meComm1,
      ksReg,
      inRec,
      msClerk,
      neAtty,
      neSheriff,
    ];
    const records = new Map(allOffices.map((o) => [o.slug, o]));
    const rows = [
      makeDirectoryRow({
        directory: 'nj-coanj-officers',
        unit: { state: 'NJ', name: 'Fixture County', kind: 'county', county: null },
        officeTitle: 'Sheriff',
        holder: {
          full: 'Avery Fixture',
          first: 'Avery',
          middle: null,
          last: 'Fixture',
          suffix: null,
          nickname: null,
        },
        sourceUrl: 'https://coanj.com/member-list/sheriffs/',
        quote: 'Fixture County — Sheriff: Avery Fixture',
        readOn: '2026-12-23',
      }),
      makeDirectoryRow({
        directory: 'nj-coanj-officers',
        unit: { state: 'NJ', name: 'Fixture County', kind: 'county', county: null },
        officeTitle: 'Surrogate',
        holder: {
          full: 'Morgan Fixture',
          first: 'Morgan',
          middle: null,
          last: 'Fixture',
          suffix: null,
          nickname: null,
        },
        sourceUrl: 'https://coanj.com/member-list/surrogates/',
        quote: 'Fixture County — Surrogate: Morgan Fixture',
        readOn: '2026-12-23',
      }),
      makeDirectoryRow({
        directory: 'nj-coanj-officers',
        unit: { state: 'NJ', name: 'Fixture County', kind: 'county', county: null },
        officeTitle: 'Register of Deeds and Mortgages',
        holder: {
          full: 'Casey Fixture',
          first: 'Casey',
          middle: null,
          last: 'Fixture',
          suffix: null,
          nickname: null,
        },
        sourceUrl: 'https://coanj.com/member-list/registers/',
        quote: 'Fixture County — Register of Deeds and Mortgages: Casey Fixture',
        readOn: '2026-12-23',
      }),
      makeDirectoryRow({
        directory: 'me-mcca-county-officials',
        unit: { state: 'ME', name: 'Sample County', kind: 'county', county: null },
        officeTitle: 'Sheriff',
        holder: {
          full: 'Riley Sample',
          first: 'Riley',
          middle: null,
          last: 'Sample',
          suffix: null,
          nickname: null,
        },
        sourceUrl: 'https://www.mainecounties.org/directory.html',
        quote: 'Sample County | Sheriff | Riley Sample',
        readOn: '2026-12-23',
      }),
      makeDirectoryRow({
        directory: 'me-mcca-county-officials',
        unit: { state: 'ME', name: 'Sample County', kind: 'county', county: null },
        officeTitle: 'Register of Deeds',
        seat: 'North',
        holder: {
          full: 'Quinn Sample',
          first: 'Quinn',
          middle: null,
          last: 'Sample',
          suffix: null,
          nickname: null,
        },
        sourceUrl: 'https://www.mainecounties.org/directory.html',
        quote: 'Sample County | Register of Deeds North | Quinn Sample',
        readOn: '2026-12-23',
      }),
      makeDirectoryRow({
        directory: 'me-mcca-county-officials',
        unit: { state: 'ME', name: 'Sample County', kind: 'county', county: null },
        officeTitle: 'County Commissioner',
        bodyName: 'Board of County Commissioners',
        seat: 'District 1',
        holder: {
          full: 'Taylor Sample',
          first: 'Taylor',
          middle: null,
          last: 'Sample',
          suffix: null,
          nickname: null,
        },
        sourceUrl: 'https://www.mainecounties.org/directory.html',
        quote: 'Sample County | Commissioner District 1 | Taylor Sample',
        readOn: '2026-12-23',
      }),
      makeDirectoryRow({
        directory: 'me-mcca-county-officials',
        unit: { state: 'ME', name: 'Sample County', kind: 'county', county: null },
        officeTitle: 'District Attorney',
        holder: {
          full: 'Jordan Multi',
          first: 'Jordan',
          middle: null,
          last: 'Multi',
          suffix: null,
          nickname: null,
        },
        sourceUrl: 'https://www.mainecounties.org/directory.html',
        quote: 'Sample County | District Attorney | Jordan Multi',
        readOn: '2026-12-23',
      }),
      makeDirectoryRow({
        directory: 'ks-kroda-registers-of-deeds',
        unit: { state: 'KS', name: 'Cedar County', kind: 'county', county: null },
        officeTitle: 'Register of Deeds',
        holder: {
          full: 'Skyler Cedar',
          first: 'Skyler',
          middle: null,
          last: 'Cedar',
          suffix: null,
          nickname: null,
        },
        sourceUrl: 'https://ksrods.com/contact-information/',
        quote: 'Cedar County | Register of Deeds | Skyler Cedar',
        readOn: '2026-12-23',
      }),
      makeDirectoryRow({
        directory: 'in-ira-recorders',
        unit: { state: 'IN', name: 'Pine County', kind: 'county', county: null },
        officeTitle: 'County Recorder',
        holder: {
          full: 'Drew Pine',
          first: 'Drew',
          middle: null,
          last: 'Pine',
          suffix: null,
          nickname: null,
        },
        sourceUrl: 'https://indianarecorders.org/about-us/map-of-indiana-counties/',
        quote: 'Pine County | County Recorder | Drew Pine',
        readOn: '2026-12-23',
      }),
      makeDirectoryRow({
        directory: 'ms-mschca-chancery-clerks',
        unit: { state: 'MS', name: 'Oak County', kind: 'county', county: null },
        officeTitle: 'Chancery Clerk',
        holder: {
          full: 'Emery Oak',
          first: 'Emery',
          middle: null,
          last: 'Oak',
          suffix: null,
          nickname: null,
        },
        sourceUrl: 'https://www.mschca.org/directory/',
        quote: 'Oak County | Chancery Clerk | Emery Oak',
        readOn: '2026-12-23',
      }),
      makeDirectoryRow({
        directory: 'ne-necaa-county-attorneys',
        unit: { state: 'NE', name: 'Birch County', kind: 'county', county: null },
        officeTitle: 'County Attorney',
        holder: {
          full: 'Finley Birch',
          first: 'Finley',
          middle: null,
          last: 'Birch',
          suffix: null,
          nickname: null,
        },
        sourceUrl: 'https://necaa.org/county-attorneys/',
        quote: 'Birch County | County Attorney | Finley Birch',
        readOn: '2026-12-23',
      }),
      makeDirectoryRow({
        directory: 'ne-nsa-sheriffs',
        unit: { state: 'NE', name: 'Birch County', kind: 'county', county: null },
        officeTitle: 'Sheriff',
        holder: {
          full: 'Harper Birch',
          first: 'Harper',
          middle: null,
          last: 'Birch',
          suffix: null,
          nickname: null,
        },
        sourceUrl: 'https://www.nebraskasheriffsassociation.com/sheriffs-1',
        quote: 'Birch County | Sheriff | Harper Birch',
        readOn: '2026-12-23',
      }),
    ]
      .map(directoryHolderOf)
      .filter((r) => r !== null);

    const placed = placeDirectoryRows({
      rows,
      units: [njCounty, meCounty, ksCounty, inCounty, msCounty, neCounty],
      offices: allOffices.map(bodyOfficeOf),
      records,
      checkedAt: '2026-12-23T12:00:00.000Z',
      today: '2026-12-23',
    });
    expect(placed.holdings.map((h) => [h.officeKey, h.name])).toEqual([
      ['nj-fixture-sheriff', 'Avery Fixture'],
      ['nj-fixture-surrogate', 'Morgan Fixture'],
      ['nj-fixture-registrar', 'Casey Fixture'],
      ['me-sample-sheriff', 'Riley Sample'],
      ['me-sample-reg-north', 'Quinn Sample'],
      ['me-sample-comm-1', 'Taylor Sample'],
      ['ks-cedar-register', 'Skyler Cedar'],
      ['in-pine-recorder', 'Drew Pine'],
      ['ms-oak-chancery-clerk', 'Emery Oak'],
      ['ne-birch-attorney', 'Finley Birch'],
      ['ne-birch-sheriff', 'Harper Birch'],
    ]);
    // Multi-county Maine District Attorney must remain office_not_body, never guessed onto a county.
    expect(placed.counts['office_not_body']).toBe(1);
  });

  it('places WA Island County Republican PCOs and TX Denton County Democratic Precinct Chairs onto their expanded party offices', () => {
    const waParty = rowJurisdiction('party:WA:53029:republican', {
      state: 'WA',
      kind: 'party',
      name: 'Island County Republican Party',
    });
    const waOffice = rowOffice('wa-island-rep-pco-101', {
      jurisdiction_key: waParty.source_key,
      office_type_id: 'party-precinct-committee',
      title: 'Island County Republican Party Precinct Committee Officer, Precinct 101',
      district_key: 'tiger:vtd:53029000101',
      partisan: true,
      placeholder: false,
      seats: 1,
    });
    const waRow = directoryHolderOf(
      makeDirectoryRow({
        directory: 'wa-island-republican-pcos',
        unit: {
          state: 'WA',
          kind: null,
          name: 'Island County Republican Party',
          county: 'Island County',
        },
        officeTitle: 'Precinct Committee Officer, Precinct 101',
        seat: '101',
        holder: {
          full: 'Avery Fixture',
          first: 'Avery',
          middle: null,
          last: 'Fixture',
          suffix: null,
          nickname: null,
        },
        party: 'republican',
        sourceUrl: 'https://www.islandcountygop.net/pco-s',
        quote: 'Island County Republican Party … Precinct #101 … PCO … Avery Fixture',
        readOn: '2026-12-23',
      }),
    );
    expect(waRow).not.toBeNull();
    const waPlaced = placeDirectoryRows({
      rows: waRow ? [waRow] : [],
      units: [waParty],
      offices: [bodyOfficeOf(waOffice)],
      records: new Map([[waOffice.slug, waOffice]]),
      checkedAt: '2026-12-23T12:00:00.000Z',
      today: '2026-12-23',
    });
    expect(waPlaced.holdings).toHaveLength(1);
    expect(waPlaced.holdings[0]?.officeKey).toBe('wa-island-rep-pco-101');
    expect(waPlaced.holdings[0]?.rosterParty).toBe('republican');

    const txParty = rowJurisdiction('party:TX:48121:democratic', {
      state: 'TX',
      kind: 'party',
      name: 'Denton County Democratic Party',
    });
    const txDistrictKey = 'precinct:TX:48121:1211001';
    const txOffice = rowOffice('tx-denton-dem-pct-1001', {
      jurisdiction_key: txParty.source_key,
      office_type_id: 'party-precinct-committee',
      title: 'Denton County Democratic Party Precinct Chair, Precinct 1001',
      district_key: txDistrictKey,
      partisan: true,
      placeholder: false,
      seats: 1,
    });
    const txRef = officeRef(txOffice.slug, {
      jurisdiction_key: txParty.source_key,
      jurisdiction_kind: 'party',
      office_type_id: 'party-precinct-committee',
      district_key: txDistrictKey,
      county_geoid: '48121',
      origin: 's04-expand',
      ramp: 'precinct',
      party: 'democratic',
      party_selection: 'primary_ballot',
      partisan: true,
      schedule: 'tx_party_primary',
      track_set: 'tx_party_office',
      template_key: 'precinct-chair',
      seats: 1,
      template_seats: 1,
      identity: `${txParty.source_key}|precinct-chair|${txDistrictKey}`,
    });
    const txRow = directoryHolderOf(
      makeDirectoryRow({
        directory: 'tx-denton-democratic-precinct-chairs',
        unit: { state: 'TX', kind: null, name: 'Denton County Democratic Party', county: null },
        officeTitle: 'Precinct Chair, Precinct 1001',
        seat: '1001',
        holder: {
          full: 'Morgan Fixture',
          first: 'Morgan',
          middle: null,
          last: 'Fixture',
          suffix: null,
          nickname: null,
        },
        party: 'democratic',
        sourceUrl: 'https://www.dentondemocrats.org/precinct-chairs',
        quote: 'Precinct Chairs - Denton County Democratic Party … Precinct 1001 … Morgan Fixture',
        readOn: '2026-12-23',
      }),
    );
    expect(txRow).not.toBeNull();
    const txPlaced = placeDirectoryRows({
      rows: txRow ? [txRow] : [],
      units: [txParty],
      offices: [bodyOfficeOf(txOffice)],
      refs: [txRef],
      records: new Map([[txOffice.slug, txOffice]]),
      outcomes: { 'tx-denton-democratic-precinct-chairs': 'ok' },
      checkedAt: '2026-12-23T12:00:00.000Z',
      today: '2026-12-23',
    });
    expect(txPlaced.holdings).toHaveLength(1);
    expect(txPlaced.holdings[0]?.officeKey).toBe('tx-denton-dem-pct-1001');
    expect(txPlaced.holdings[0]?.rosterParty).toBe('democratic');

    for (const outcome of ['failed', 'format', 'not_found'] as const) {
      for (const dayCheck of ['2026-12-31', '2027-02-21'] as const) {
        const carried = placeDirectoryRows({
          rows: txRow ? [txRow] : [],
          units: [txParty],
          offices: [bodyOfficeOf(txOffice)],
          refs: [txRef],
          records: new Map([[txOffice.slug, txOffice]]),
          outcomes: { 'tx-denton-democratic-precinct-chairs': outcome },
          retainedChecks: { 'tx-denton-democratic-precinct-chairs': '2026-12-23T12:00:00.000Z' },
          attemptedAt: { 'tx-denton-democratic-precinct-chairs': `${dayCheck}T12:00:00.000Z` },
          checkedAt: `${dayCheck}T12:00:00.000Z`,
          today: dayCheck,
        });
        expect(carried.holdings, `${outcome}@${dayCheck}`).toHaveLength(1);
        expect(carried.holdings[0]?.carried, `${outcome}@${dayCheck}`).toBe(true);
        expect(carried.holdings[0]?.proof.checked_at, `${outcome}@${dayCheck}`).toBe(
          '2026-12-23T12:00:00.000Z',
        );
      }
      const expired = placeDirectoryRows({
        rows: txRow ? [txRow] : [],
        units: [txParty],
        offices: [bodyOfficeOf(txOffice)],
        refs: [txRef],
        records: new Map([[txOffice.slug, txOffice]]),
        outcomes: { 'tx-denton-democratic-precinct-chairs': outcome },
        retainedChecks: { 'tx-denton-democratic-precinct-chairs': '2026-12-23T12:00:00.000Z' },
        attemptedAt: { 'tx-denton-democratic-precinct-chairs': '2027-02-22T12:00:00.000Z' },
        checkedAt: '2027-02-22T12:00:00.000Z',
        today: '2027-02-22',
      });
      expect(expired.holdings, `${outcome}@2027-02-22`).toEqual([]);
    }
    expect(
      placeDirectoryRows({
        rows: txRow ? [txRow] : [],
        units: [txParty],
        offices: [bodyOfficeOf(txOffice)],
        refs: [txRef],
        records: new Map([[txOffice.slug, txOffice]]),
        outcomes: { 'tx-denton-democratic-precinct-chairs': 'ok' },
        attemptedAt: { 'tx-denton-democratic-precinct-chairs': '2026-12-23T12:00:00.000Z' },
        checkedAt: '2026-12-31T12:00:00.000Z',
        today: '2026-12-31',
      }).holdings,
    ).toEqual([]);
  });

  it('routes statewide prosecutors, Maine anchor-county DAs, Kentucky KACo, Missouri MCTA, Oregon SWCDs, and TX/WA precinct rosters', () => {
    const holder = (full: string, first: string, last: string) => ({
      full,
      first,
      middle: null,
      last,
      suffix: null,
      nickname: null,
    });

    // 1. Statewide prosecutor directories (GA, SC, TN, OK, AL) route onto state units even with
    // legacy cached circuit/district unit names.
    const gaState = rowJurisdiction('state:GA', { state: 'GA', kind: 'state', name: 'Georgia' });
    const gaDa = rowOffice('ga-da-western', {
      jurisdiction_key: gaState.source_key,
      office_type_id: 'district-attorney',
      title: 'District Attorney, Western Judicial Circuit',
      placeholder: false,
      seats: 1,
    });
    const scState = rowJurisdiction('state:SC', {
      state: 'SC',
      kind: 'state',
      name: 'South Carolina',
    });
    const scSol = rowOffice('sc-solicitor-1', {
      jurisdiction_key: scState.source_key,
      office_type_id: 'district-attorney',
      title: 'Solicitor, 1st Judicial Circuit',
      placeholder: false,
      seats: 1,
    });
    const okState = rowJurisdiction('state:OK', { state: 'OK', kind: 'state', name: 'Oklahoma' });
    const okDa = rowOffice('ok-da-1', {
      jurisdiction_key: okState.source_key,
      office_type_id: 'district-attorney',
      title: 'District Attorney, District 1',
      placeholder: false,
      seats: 1,
    });

    const gaRow = directoryHolderOf(
      makeDirectoryRow({
        directory: 'ga-pacga-prosecutors',
        unit: { state: 'GA', kind: null, name: 'Western Judicial Circuit', county: null },
        officeTitle: 'District Attorney, Western Judicial Circuit',
        seat: 'Western Judicial Circuit',
        holder: holder('Avery Mercer', 'Avery', 'Mercer'),
        sourceUrl: 'https://pacga.org/find-your-prosecutor/',
        quote: 'Western Judicial Circuit | District Attorney | Avery Mercer',
        readOn: '2026-12-23',
      }),
    );
    const scRow = directoryHolderOf(
      makeDirectoryRow({
        directory: 'sc-cpc-solicitors',
        unit: { state: 'SC', kind: null, name: '1st Judicial Circuit', county: null },
        officeTitle: 'Solicitor, 1st Judicial Circuit',
        seat: '1st Judicial Circuit',
        holder: holder('Jordan Ellis', 'Jordan', 'Ellis'),
        sourceUrl: 'https://scprosecutors.sc.gov/circuitsolicitors',
        quote: '1st Judicial Circuit | Solicitor | Jordan Ellis',
        readOn: '2026-12-23',
      }),
    );
    const okRow = directoryHolderOf(
      makeDirectoryRow({
        directory: 'ok-dac-district-attorneys',
        unit: {
          state: 'OK',
          kind: 'special_district',
          name: 'District Attorney District 1',
          county: null,
        },
        officeTitle: 'District Attorney',
        seat: 'District 1',
        holder: holder('Casey Quinn', 'Casey', 'Quinn'),
        sourceUrl: 'https://oklahoma.gov/dac/district-attorneys.html',
        quote: 'District 1 | Casey Quinn | Beaver, Cimarron, Harper, Texas',
        readOn: '2026-12-23',
      }),
    );

    const gaPlaced = placeDirectoryRows({
      rows: gaRow ? [gaRow] : [],
      units: [gaState],
      offices: [bodyOfficeOf(gaDa)],
      records: new Map([[gaDa.slug, gaDa]]),
      checkedAt: '2026-12-23T12:00:00.000Z',
      today: '2026-12-23',
    });
    expect(gaPlaced.holdings.map((h) => [h.officeKey, h.name])).toEqual([
      ['ga-da-western', 'Avery Mercer'],
    ]);

    const scPlaced = placeDirectoryRows({
      rows: scRow ? [scRow] : [],
      units: [scState],
      offices: [bodyOfficeOf(scSol)],
      records: new Map([[scSol.slug, scSol]]),
      checkedAt: '2026-12-23T12:00:00.000Z',
      today: '2026-12-23',
    });
    expect(scPlaced.holdings.map((h) => [h.officeKey, h.name])).toEqual([
      ['sc-solicitor-1', 'Jordan Ellis'],
    ]);

    const okPlaced = placeDirectoryRows({
      rows: okRow ? [okRow] : [],
      units: [okState],
      offices: [bodyOfficeOf(okDa)],
      records: new Map([[okDa.slug, okDa]]),
      checkedAt: '2026-12-23T12:00:00.000Z',
      today: '2026-12-23',
    });
    expect(okPlaced.holdings.map((h) => [h.officeKey, h.name])).toEqual([
      ['ok-da-1', 'Casey Quinn'],
    ]);

    // 2. Maine MPA & MCCA both resolve Prosecutorial District 1 onto York County.
    const york = rowJurisdiction('census:230016', {
      state: 'ME',
      kind: 'county',
      name: 'York County',
    });
    const yorkDa = rowOffice('me-york-da-1', {
      jurisdiction_key: york.source_key,
      office_type_id: 'district-attorney',
      title: 'District Attorney, Prosecutorial District 1',
      placeholder: false,
      seats: 1,
    });
    const mpaRow = directoryHolderOf(
      makeDirectoryRow({
        directory: 'me-mpa-district-attorneys',
        unit: { state: 'ME', kind: null, name: 'Maine', county: null },
        officeTitle: 'District Attorney, Prosecutorial District 1',
        seat: 'Prosecutorial District 1',
        holder: holder('Morgan Vance', 'Morgan', 'Vance'),
        sourceUrl: 'https://www.maineprosecutors.org/districts',
        quote: 'District 1 | Morgan Vance - District Attorney',
        readOn: '2026-12-23',
      }),
    );
    const mccaRow = directoryHolderOf(
      makeDirectoryRow({
        directory: 'me-mcca-county-officials',
        unit: { state: 'ME', kind: 'county', name: 'York County', county: 'York County' },
        officeTitle: 'District Attorney',
        holder: holder('Morgan Vance', 'Morgan', 'Vance'),
        sourceUrl: 'https://mainecounties.org/york-county',
        quote: 'York County | District Attorney | Morgan Vance',
        readOn: '2026-12-23',
      }),
    );
    const mePlaced = placeDirectoryRows({
      rows: [mpaRow, mccaRow].filter((r): r is NonNullable<typeof r> => r !== null),
      units: [york],
      offices: [bodyOfficeOf(yorkDa)],
      records: new Map([[yorkDa.slug, yorkDa]]),
      checkedAt: '2026-12-23T12:00:00.000Z',
      today: '2026-12-23',
    });
    expect(mePlaced.holdings.map((h) => [h.officeKey, h.directory, h.name])).toEqual([
      ['me-york-da-1', 'me-mpa-district-attorneys', 'Morgan Vance'],
      ['me-york-da-1', 'me-mcca-county-officials', 'Morgan Vance'],
    ]);

    // From January 1, 2027 onward, pre-2027 Maine MCCA and MPA directory rows cannot overwrite
    // certified November 2026 winners until a 2027 directory edition is published, while re-elected
    // incumbents and off-cycle county officers whose seats were not up in 2026 stay placed.
    const yorkSheriff = rowOffice('me-york-sheriff', {
      jurisdiction_key: york.source_key,
      office_type_id: 'sheriff',
      title: 'York County Sheriff',
      placeholder: false,
      seats: 1,
    });
    const yorkRegProbate = rowOffice('me-york-reg-probate', {
      jurisdiction_key: york.source_key,
      office_type_id: 'county-row-other',
      title: 'York County Register of Probate',
      placeholder: false,
      seats: 1,
    });
    const meHandoverRows = [
      directoryHolderOf(
        makeDirectoryRow({
          directory: 'me-mpa-district-attorneys',
          unit: { state: 'ME', kind: null, name: 'Maine', county: null },
          officeTitle: 'District Attorney, Prosecutorial District 1',
          seat: 'Prosecutorial District 1',
          holder: holder('Morgan Vance', 'Morgan', 'Vance'),
          sourceUrl: 'https://www.maineprosecutorsassociation.org/districts',
          quote: 'District 1 | Morgan Vance - District Attorney',
          readOn: '2027-01-01',
          asOf: '2026-01-30',
        }),
      ),
      directoryHolderOf(
        makeDirectoryRow({
          directory: 'me-mcca-county-officials',
          unit: { state: 'ME', kind: 'county', name: 'York County', county: 'York County' },
          officeTitle: 'Sheriff',
          holder: holder('Outgoing Sheriff', 'Outgoing', 'Sheriff'),
          sourceUrl: 'https://www.mainecounties.org/uploads/2026_directory_complete.pdf',
          quote: 'York County — Sheriff: Outgoing Sheriff',
          readOn: '2027-01-01',
          asOf: '2026-03-09',
        }),
      ),
      directoryHolderOf(
        makeDirectoryRow({
          directory: 'me-mcca-county-officials',
          unit: { state: 'ME', kind: 'county', name: 'York County', county: 'York County' },
          officeTitle: 'Register of Probate',
          holder: holder('Offcycle Officer', 'Offcycle', 'Officer'),
          sourceUrl: 'https://www.mainecounties.org/uploads/2026_directory_complete.pdf',
          quote: 'York County — Register of Probate: Offcycle Officer',
          readOn: '2027-01-01',
          asOf: '2026-03-09',
        }),
      ),
    ].filter((r): r is NonNullable<typeof r> => r !== null);
    const meCertifiedNov2026Winners = meCertifiedNov2026WinnersByOffice([
      {
        office_key: 'me-york-da-1',
        election_date: '2026-11-03',
        kind: 'general',
        certified: true,
        candidates: [{ name: 'Vance, Morgan', party: 'democratic', votes: 85188, winner: true }],
      },
      {
        office_key: 'me-york-sheriff',
        election_date: '2026-11-03',
        kind: 'general',
        certified: true,
        candidates: [
          { name: 'Incoming, Winner', party: 'democratic', votes: 65805, winner: true },
          { name: 'Sheriff, Outgoing', party: 'republican', votes: 39771, winner: false },
        ],
      },
    ]);
    const mePostTurnover = placeDirectoryRows({
      rows: meHandoverRows,
      units: [york],
      offices: [bodyOfficeOf(yorkDa), bodyOfficeOf(yorkSheriff), bodyOfficeOf(yorkRegProbate)],
      records: new Map([
        [yorkDa.slug, yorkDa],
        [yorkSheriff.slug, yorkSheriff],
        [yorkRegProbate.slug, yorkRegProbate],
      ]),
      meCertifiedNov2026Winners,
      checkedAt: '2027-01-01T12:00:00.000Z',
      today: '2027-01-01',
    });
    expect(mePostTurnover.holdings.map((h) => [h.officeKey, h.name])).toEqual([
      ['me-york-da-1', 'Morgan Vance'],
      ['me-york-reg-probate', 'Offcycle Officer'],
    ]);

    // Once MCCA publishes a verified 2027 directory edition (asOf >= 2027-01-01), it is accepted.
    const me2027Row = directoryHolderOf(
      makeDirectoryRow({
        directory: 'me-mcca-county-officials',
        unit: { state: 'ME', kind: 'county', name: 'York County', county: 'York County' },
        officeTitle: 'Sheriff',
        holder: holder('Appointed Sheriff', 'Appointed', 'Sheriff'),
        sourceUrl: 'https://www.mainecounties.org/uploads/2027_directory_complete.pdf',
        quote: 'York County — Sheriff: Appointed Sheriff',
        readOn: '2027-03-15',
        asOf: '2027-03-10',
      }),
    );
    const me2027Placed = placeDirectoryRows({
      rows: me2027Row ? [me2027Row] : [],
      units: [york],
      offices: [bodyOfficeOf(yorkSheriff)],
      records: new Map([[yorkSheriff.slug, yorkSheriff]]),
      meCertifiedNov2026Winners,
      checkedAt: '2027-03-15T12:00:00.000Z',
      today: '2027-03-15',
    });
    expect(me2027Placed.holdings.map((h) => [h.officeKey, h.name])).toEqual([
      ['me-york-sheriff', 'Appointed Sheriff'],
    ]);

    // 3. Kentucky KACo places Magistrates onto placeholder Fiscal Court, Commonwealth's Attorney
    // onto state:KY judicial circuit, and Sheriff onto county Sheriff.
    const kyState = rowJurisdiction('state:KY', { state: 'KY', kind: 'state', name: 'Kentucky' });
    const kyCounty = rowJurisdiction('census:210001', {
      state: 'KY',
      kind: 'county',
      name: 'McCracken County',
    });
    const kySheriff = rowOffice('ky-mccracken-sheriff', {
      jurisdiction_key: kyCounty.source_key,
      office_type_id: 'sheriff',
      title: 'McCracken County Sheriff',
      placeholder: false,
      seats: 1,
    });
    const kyMag = rowOffice('ky-mccracken-magistrate', {
      jurisdiction_key: kyCounty.source_key,
      office_type_id: 'county-commission',
      title: 'McCracken County Magistrate',
      placeholder: true,
      seats: 1,
    });
    const kyCw = rowOffice('ky-cw-2', {
      jurisdiction_key: kyState.source_key,
      office_type_id: 'district-attorney',
      title: "Commonwealth's Attorney, Second Judicial Circuit",
      placeholder: false,
      seats: 1,
    });
    const kyRows = [
      directoryHolderOf(
        makeDirectoryRow({
          directory: 'ky-kaco-officials',
          unit: {
            state: 'KY',
            kind: 'county',
            name: 'McCracken County',
            county: 'McCracken County',
          },
          officeTitle: 'Sheriff',
          holder: holder('Taylor Brooks', 'Taylor', 'Brooks'),
          sourceUrl: 'https://www.kaco.org/county-officials/',
          quote: 'McCracken County | Sheriff | Taylor Brooks',
          readOn: '2026-12-23',
        }),
      ),
      directoryHolderOf(
        makeDirectoryRow({
          directory: 'ky-kaco-officials',
          unit: {
            state: 'KY',
            kind: 'county',
            name: 'McCracken County',
            county: 'McCracken County',
          },
          officeTitle: 'Magistrate',
          bodyName: 'Fiscal Court',
          holder: holder('Devon Lane', 'Devon', 'Lane'),
          sourceUrl: 'https://www.kaco.org/county-officials/',
          quote: 'McCracken County | Magistrate | Devon Lane',
          readOn: '2026-12-23',
        }),
      ),
      directoryHolderOf(
        makeDirectoryRow({
          directory: 'ky-kaco-officials',
          unit: {
            state: 'KY',
            kind: 'county',
            name: 'McCracken County',
            county: 'McCracken County',
          },
          officeTitle: "Commonwealth's Attorney",
          holder: holder('Jamie Carter', 'Jamie', 'Carter'),
          sourceUrl: 'https://www.kaco.org/county-officials/',
          quote: "McCracken County | Commonwealth's Attorney | Jamie Carter",
          readOn: '2026-12-23',
        }),
      ),
    ].filter((r): r is NonNullable<typeof r> => r !== null);
    const kyPlaced = placeDirectoryRows({
      rows: kyRows,
      units: [kyState, kyCounty],
      offices: [bodyOfficeOf(kySheriff), bodyOfficeOf(kyMag), bodyOfficeOf(kyCw)],
      records: new Map([
        [kySheriff.slug, kySheriff],
        [kyMag.slug, kyMag],
        [kyCw.slug, kyCw],
      ]),
      checkedAt: '2026-12-23T12:00:00.000Z',
      today: '2026-12-23',
    });
    expect(kyPlaced.holdings.map((h) => [h.officeKey, h.name])).toEqual([
      ['ky-mccracken-sheriff', 'Taylor Brooks'],
      ['ky-mccracken-magistrate', 'Devon Lane'],
      ['ky-cw-2', 'Jamie Carter'],
    ]);

    // From January 4, 2027 onward, KACo directory rows are accepted seat-by-seat only when they
    // agree with the certified November 2026 winner (when one exists for that seat).
    const kyCertifiedNov2026Winners = kyCertifiedNov2026WinnersByOffice([
      {
        office_key: 'ky-mccracken-sheriff',
        election_date: '2026-11-03',
        kind: 'general',
        certified: true,
        candidates: [
          { name: 'Taylor Brooks', party: 'republican', votes: 14200, winner: true },
          { name: 'Outgoing Opponent', party: 'democratic', votes: 9100, winner: false },
        ],
      },
      {
        office_key: 'ky-mccracken-magistrate',
        election_date: '2026-11-03',
        kind: 'general',
        certified: true,
        candidates: [
          { name: 'Jordan Lane', party: 'republican', votes: 8400, winner: true },
          { name: 'Devon Lane', party: 'democratic', votes: 6100, winner: false },
        ],
      },
    ]);
    const kyPostTurnover = placeDirectoryRows({
      rows: kyRows,
      units: [kyState, kyCounty],
      offices: [bodyOfficeOf(kySheriff), bodyOfficeOf(kyMag), bodyOfficeOf(kyCw)],
      records: new Map([
        [kySheriff.slug, kySheriff],
        [kyMag.slug, kyMag],
        [kyCw.slug, kyCw],
      ]),
      kyCertifiedNov2026Winners,
      checkedAt: '2027-01-04T12:00:00.000Z',
      today: '2027-01-04',
    });
    // Sheriff matches certified winner (accepted); Magistrate is a defeated relative with the same
    // surname (rejected); Commonwealth's Attorney has no Nov 2026 certified winner (accepted).
    expect(kyPostTurnover.holdings.map((h) => [h.officeKey, h.name])).toEqual([
      ['ky-mccracken-sheriff', 'Taylor Brooks'],
      ['ky-cw-2', 'Jamie Carter'],
    ]);

    // 4. Missouri MCTA places Collector-Treasurer in township-organization counties via canonical
    // fallback while keeping standard County Treasurer exact placement.
    const moTwpCounty = rowJurisdiction('census:290001', {
      state: 'MO',
      kind: 'county',
      name: 'Barton County',
    });
    const moCollectorTreasurer = rowOffice('mo-barton-collector-treasurer', {
      jurisdiction_key: moTwpCounty.source_key,
      office_type_id: 'county-treasurer',
      title: 'Barton County Collector-Treasurer',
      placeholder: false,
      seats: 1,
    });
    const moRow = directoryHolderOf(
      makeDirectoryRow({
        directory: 'mo-mcta-treasurers',
        unit: { state: 'MO', kind: 'county', name: 'Barton County', county: 'Barton County' },
        officeTitle: 'County Treasurer',
        holder: holder('Riley Parker', 'Riley', 'Parker'),
        sourceUrl: 'https://www.mocountytreasurers.org/treasurers/',
        quote: 'Barton County | County Treasurer | Riley Parker',
        readOn: '2026-12-23',
      }),
    );
    const moPlaced = placeDirectoryRows({
      rows: moRow ? [moRow] : [],
      units: [moTwpCounty],
      offices: [bodyOfficeOf(moCollectorTreasurer)],
      records: new Map([[moCollectorTreasurer.slug, moCollectorTreasurer]]),
      checkedAt: '2026-12-23T12:00:00.000Z',
      today: '2026-12-23',
    });
    expect(moPlaced.holdings.map((h) => [h.officeKey, h.name])).toEqual([
      ['mo-barton-collector-treasurer', 'Riley Parker'],
    ]);

    // 5. Oregon SWCD Zone 1..5 and At-Large 1..2 place onto both placeholder and modeled SWCD
    // boards (rejecting out-of-bounds zones and keeping SC SPD blocked).
    const orPlaceholderUnit = rowJurisdiction('census:410101', {
      state: 'OR',
      kind: 'special_district',
      name: 'Benton Soil and Water Conservation District',
    });
    const orPlaceholderOffice = rowOffice('or-benton-swcd-board', {
      jurisdiction_key: orPlaceholderUnit.source_key,
      office_type_id: 'special-district-other',
      title: 'Benton Soil and Water Conservation District Board',
      placeholder: true,
      seats: 1,
    });
    const orModeledUnit = rowJurisdiction('census:410102', {
      state: 'OR',
      kind: 'special_district',
      name: 'Clatsop Soil and Water Conservation District',
    });
    const orModeledOffice = rowOffice('or-clatsop-swcd-board', {
      jurisdiction_key: orModeledUnit.source_key,
      office_type_id: 'soil-water-conservation-board',
      title: 'Clatsop Soil and Water Conservation District Director',
      placeholder: false,
      seats: 5,
    });
    const orRows = [
      [
        'or-oda-swcd-directors',
        'Benton Soil and Water Conservation District',
        'Zone 1',
        'Skyler Cho',
        'Skyler',
        'Cho',
      ],
      [
        'or-oda-swcd-directors',
        'Benton Soil and Water Conservation District',
        'At-Large 1',
        'Jamie Alvarez',
        'Jamie',
        'Alvarez',
      ],
      [
        'or-oda-swcd',
        'Benton Soil and Water Conservation District',
        'Zone 1',
        'Skyler Cho',
        'Skyler',
        'Cho',
      ],
      [
        'or-oda-swcd',
        'Benton Soil and Water Conservation District',
        'At-Large 1',
        'Jamie Alvarez',
        'Jamie',
        'Alvarez',
      ],
      [
        'or-oda-swcd-directors',
        'Clatsop Soil and Water Conservation District',
        'Zone 3',
        'Quinn Harrow',
        'Quinn',
        'Harrow',
      ],
      [
        'or-oda-swcd-directors',
        'Clatsop Soil and Water Conservation District',
        'Zone 9',
        'Blocked Outbounds',
        'Blocked',
        'Outbounds',
      ],
    ]
      .map(([dir, unitName, seat, full, first, last]) =>
        directoryHolderOf(
          makeDirectoryRow({
            directory: dir ?? '',
            unit: { state: 'OR', kind: 'special_district', name: unitName ?? '', county: null },
            officeTitle: 'Director',
            bodyName: 'Board of Directors',
            seat: seat ?? null,
            holder: holder(full ?? '', first ?? '', last ?? ''),
            sourceUrl:
              dir === 'or-oda-swcd'
                ? 'https://www.oregon.gov/oda/Documents/Publications/NaturalResources/SWCDDirectory.pdf'
                : 'https://maps.oda.oregon.gov/arcgis/rest/services/swcd',
            quote: `${unitName ?? ''} | ${seat ?? ''} | ${full ?? ''}`,
            readOn: '2026-12-23',
          }),
        ),
      )
      .filter((r): r is NonNullable<typeof r> => r !== null);

    const orPlaced = placeDirectoryRows({
      rows: orRows,
      units: [orPlaceholderUnit, orModeledUnit],
      offices: [bodyOfficeOf(orPlaceholderOffice), bodyOfficeOf(orModeledOffice)],
      records: new Map([
        [orPlaceholderOffice.slug, orPlaceholderOffice],
        [orModeledOffice.slug, orModeledOffice],
      ]),
      checkedAt: '2026-12-23T12:00:00.000Z',
      today: '2026-12-23',
    });
    expect(orPlaced.counts['seat_unknown']).toBe(1);
    const orMerged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: orPlaced.holdings,
      seats: new Map([
        [orPlaceholderOffice.slug, 1],
        [orModeledOffice.slug, 5],
      ]),
      placeholderBodies: new Set([orPlaceholderOffice.slug]),
      derived: [],
    });
    expect(orMerged.counts['roster_over_seats']).toBe(0);
    const bentonHolders = orMerged.officeholders.filter(
      (o) => o.office_key === orPlaceholderOffice.slug,
    );
    expect(bentonHolders).toHaveLength(2);
    // or-oda-swcd is skipped when or-oda-swcd-directors already returned rows from the same agency.
    expect(bentonHolders.every((o) => o.field_meta['person']?.confidence === 'medium')).toBe(true);
    expect(
      orMerged.officeholders
        .filter((o) => o.office_key === orModeledOffice.slug)
        .map((o) => o.seat_label),
    ).toEqual(['Zone 3']);

    // 6. TX batch 6 Grayson GOP, WA Island GOP (2026 precinct key), and WA Kitsap Dem PCOs.
    const graysonUnit = rowJurisdiction('party:TX:48181:republican', {
      state: 'TX',
      kind: 'party',
      name: 'Grayson County Republican Party',
    });
    const graysonDk = 'precinct:TX:48181:1810101';
    const graysonOffice = rowOffice('tx-grayson-rep-0101', {
      jurisdiction_key: graysonUnit.source_key,
      office_type_id: 'party-precinct-committee',
      title: 'Grayson County Republican Party Precinct Chair, Precinct 0101',
      district_key: graysonDk,
      partisan: true,
      placeholder: false,
      seats: 1,
    });
    const graysonRef = officeRef(graysonOffice.slug, {
      jurisdiction_key: graysonUnit.source_key,
      jurisdiction_kind: 'party',
      office_type_id: 'party-precinct-committee',
      district_key: graysonDk,
      county_geoid: '48181',
      origin: 's04-expand',
      ramp: 'precinct',
      party: 'republican',
      party_selection: 'primary_ballot',
      partisan: true,
      schedule: 'tx_party_primary',
      track_set: 'tx_party_office',
      template_key: 'precinct-chair',
      seats: 1,
      template_seats: 1,
      identity: `${graysonUnit.source_key}|precinct-chair|${graysonDk}`,
    });
    const graysonRow = directoryHolderOf(
      makeDirectoryRow({
        directory: 'tx-grayson-republican-precinct-chairs',
        unit: { state: 'TX', kind: null, name: 'Grayson County Republican Party', county: null },
        officeTitle: 'Precinct Chair, Precinct 0101',
        seat: '0101',
        holder: holder('Jordan Test', 'Jordan', 'Test'),
        party: 'republican',
        sourceUrl: 'https://graysongop.org/grayson-county-precinct-chairs/',
        quote:
          'Grayson County Precinct Chairs - Grayson County Republican Party … Precinct 0101 … Jordan Test',
        readOn: '2026-12-23',
      }),
    );
    const graysonPlaced = placeDirectoryRows({
      rows: graysonRow ? [graysonRow] : [],
      units: [graysonUnit],
      offices: [bodyOfficeOf(graysonOffice)],
      refs: [graysonRef],
      records: new Map([[graysonOffice.slug, graysonOffice]]),
      outcomes: { 'tx-grayson-republican-precinct-chairs': 'ok' },
      checkedAt: '2026-12-23T12:00:00.000Z',
      today: '2026-12-23',
    });
    expect(graysonPlaced.holdings.map((h) => [h.officeKey, h.rosterParty])).toEqual([
      ['tx-grayson-rep-0101', 'republican'],
    ]);

    const islandUnit = rowJurisdiction('party:WA:53029:republican', {
      state: 'WA',
      kind: 'party',
      name: 'Island County Republican Party',
    });
    const islandOffice = rowOffice('wa-island-rep-151', {
      jurisdiction_key: islandUnit.source_key,
      office_type_id: 'party-precinct-committee',
      title: 'Island County Republican Party Precinct Committee Officer, Precinct 151',
      district_key: 'precinct:WA:53029:IS00000151',
      partisan: true,
      placeholder: false,
      seats: 1,
    });
    const islandRow = directoryHolderOf(
      makeDirectoryRow({
        directory: 'wa-island-republican-pcos',
        unit: {
          state: 'WA',
          kind: null,
          name: 'Island County Republican Party',
          county: 'Island County',
        },
        officeTitle: 'Precinct Committee Officer, Precinct 151',
        seat: '151',
        holder: holder('Casey Island', 'Casey', 'Island'),
        party: 'republican',
        sourceUrl: 'https://www.islandcountygop.net/pco-s',
        quote: 'Island County Republican Party | Precinct 151 | Casey Island',
        readOn: '2026-12-23',
      }),
    );
    const kitsapUnit = rowJurisdiction('party:WA:53035:democratic', {
      state: 'WA',
      kind: 'party',
      name: 'Kitsap County Democratic Party',
    });
    const kitsapOffice = rowOffice('wa-kitsap-dem-422', {
      jurisdiction_key: kitsapUnit.source_key,
      office_type_id: 'party-precinct-committee',
      title: 'Kitsap County Democratic Party Precinct Committee Officer, Precinct 422 APPLE TREE',
      district_key: 'precinct:WA:53035:KP00000422',
      partisan: true,
      placeholder: false,
      seats: 1,
    });
    const kitsapRow = directoryHolderOf(
      makeDirectoryRow({
        directory: 'wa-kitsap-democratic-pcos',
        unit: {
          state: 'WA',
          kind: null,
          name: 'Kitsap County Democratic Party',
          county: 'Kitsap County',
        },
        officeTitle: 'Precinct Committee Officer, Precinct APPLE TREE',
        seat: 'APPLE TREE',
        holder: holder('Morgan Kitsap', 'Morgan', 'Kitsap'),
        party: 'democratic',
        sourceUrl: 'https://kitsapdemocrats.com/pcos',
        quote: 'Kitsap County Democratic Party | 422 APPLE TREE | Morgan Kitsap',
        readOn: '2026-12-23',
      }),
    );
    const waPlaced2 = placeDirectoryRows({
      rows: [islandRow, kitsapRow].filter((r): r is NonNullable<typeof r> => r !== null),
      units: [islandUnit, kitsapUnit],
      offices: [bodyOfficeOf(islandOffice), bodyOfficeOf(kitsapOffice)],
      records: new Map([
        [islandOffice.slug, islandOffice],
        [kitsapOffice.slug, kitsapOffice],
      ]),
      checkedAt: '2026-12-23T12:00:00.000Z',
      today: '2026-12-23',
    });
    expect(waPlaced2.holdings.map((h) => [h.officeKey, h.rosterParty, h.name])).toEqual([
      ['wa-island-rep-151', 'republican', 'Casey Island'],
      ['wa-kitsap-dem-422', 'democratic', 'Morgan Kitsap'],
    ]);
  });

  it('holds 2020 VTD party matches without seating, keeps Rochester Borough/Township apart, restricts bare party titles to party units, and seats non-VTD committees and LA Election Sect.', () => {
    const beaverDem = rowJurisdiction('party:PA:42007:democratic', {
      state: 'PA',
      kind: 'party',
      name: 'Beaver County Democratic Party',
    });
    const bucksDem = rowJurisdiction('party:PA:42017:democratic', {
      state: 'PA',
      kind: 'party',
      name: 'Bucks County Democratic Party',
    });
    const greeneDem = rowJurisdiction('party:MO:29077:democratic', {
      state: 'MO',
      kind: 'party',
      name: 'Greene County Democratic Party',
    });
    const laParish = rowJurisdiction('census:220001', {
      state: 'LA',
      kind: 'county',
      name: 'Acadia Parish',
    });
    const nonPartyTown = rowJurisdiction('census:420001', {
      state: 'PA',
      kind: 'city',
      name: 'Bedminster borough',
    });

    const beaverRochD1 = rowOffice('pa-beaver-dem-rochester-d1', {
      jurisdiction_key: beaverDem.source_key,
      district_key: 'tiger:vtd:42007001430',
      office_type_id: 'party-precinct-committee',
      title:
        'Beaver County Democratic Party County Committee Member, Precinct ROCHESTER DISTRICT 01',
      seats: 1,
      partisan: true,
      placeholder: true,
    });
    const beaverRochW1 = rowOffice('pa-beaver-dem-rochester-w1', {
      jurisdiction_key: beaverDem.source_key,
      district_key: 'tiger:vtd:42007001460',
      office_type_id: 'party-precinct-committee',
      title: 'Beaver County Democratic Party County Committee Member, Precinct ROCHESTER WARD 01',
      seats: 1,
      partisan: true,
      placeholder: true,
    });
    const bucksBedminster = rowOffice('pa-bucks-dem-bedminster-east', {
      jurisdiction_key: bucksDem.source_key,
      district_key: 'tiger:vtd:42017000010',
      office_type_id: 'party-precinct-committee',
      title:
        'Bucks County Democratic Party County Committee Member, Precinct BEDMINSTER DISTRICT EAST',
      seats: 1,
      partisan: true,
      placeholder: true,
    });
    const bucksStandIn = rowOffice('pa-bucks-dem-county', {
      jurisdiction_key: bucksDem.source_key,
      district_key: `county_approx:${bucksDem.source_key}`,
      office_type_id: 'party-precinct-committee',
      title: 'Bucks County Democratic Party County Committee Member',
      seats: 1,
      partisan: true,
      placeholder: true,
    });
    const greeneCountyCommittee = rowOffice('mo-greene-dem-county', {
      jurisdiction_key: greeneDem.source_key,
      district_key: `county_approx:${greeneDem.source_key}`,
      office_type_id: 'party-precinct-committee',
      title: 'Greene County Democratic Party Committeeman or Committeewoman',
      seats: 1,
      partisan: true,
      placeholder: true,
    });
    const laParishPlaceholder = rowOffice('la-acadia-police-jury', {
      jurisdiction_key: laParish.source_key,
      office_type_id: 'county-commission',
      title: 'Acadia Parish Governing Authority',
      seats: 1,
      placeholder: true,
    });
    const nonPartyCouncil = rowOffice('pa-bedminster-council', {
      jurisdiction_key: nonPartyTown.source_key,
      office_type_id: 'city-council',
      title: 'Bedminster borough Council',
      seats: 5,
      placeholder: false,
    });

    const officeRows = [
      beaverRochD1,
      beaverRochW1,
      bucksBedminster,
      bucksStandIn,
      greeneCountyCommittee,
      laParishPlaceholder,
      nonPartyCouncil,
    ];
    const bodyOffices = officeRows.map(bodyOfficeOf);
    const records = new Map(officeRows.map((o) => [o.slug, o]));

    const mkPartyRow = (
      directory: string,
      state: string,
      unitName: string,
      officeTitle: string,
      seat: string,
      party: 'democratic' | 'republican',
      first: string,
      last: string,
      url: string,
    ) => {
      const h = directoryHolderOf(
        makeDirectoryRow({
          directory,
          unit: { state, kind: null, name: unitName, county: null },
          officeTitle,
          seat,
          holder: {
            full: `${first} ${last}`,
            first,
            middle: null,
            last,
            suffix: null,
            nickname: null,
          },
          party,
          sourceUrl: url,
          quote: `${unitName} … ${seat} … ${first} ${last}`,
          readOn: '2026-12-23',
        }),
      );
      if (!h) throw new Error('expected holder');
      return h;
    };

    const laRow = directoryHolderOf(
      makeDirectoryRow({
        directory: 'la-sos-local-officials',
        unit: { state: 'LA', kind: 'county', name: 'Acadia Parish', county: null },
        officeTitle: 'Police Juror',
        bodyName: 'Police Jury',
        seat: 'Election Sect. 2',
        holder: {
          full: 'Sam Cypress',
          first: 'Sam',
          middle: null,
          last: 'Cypress',
          suffix: null,
          nickname: null,
        },
        sourceUrl: 'https://voterportal.sos.la.gov/ElectedOfficials/Office/Export?officeId=245_0',
        quote: 'Acadia Parish … Police Juror … Election Sect. 2 … Sam Cypress',
        readOn: '2026-12-23',
      }),
    );
    const nonPartyCommitteeman = directoryHolderOf(
      makeDirectoryRow({
        directory: 'pa-test-nonparty',
        unit: { state: 'PA', kind: 'city', name: 'Bedminster borough', county: null },
        officeTitle: 'Committeeman',
        bodyName: null,
        seat: 'East',
        holder: {
          full: 'Pat Civic',
          first: 'Pat',
          middle: null,
          last: 'Civic',
          suffix: null,
          nickname: null,
        },
        sourceUrl: 'https://example.gov/roster',
        quote: 'Bedminster borough | Committeeman | Pat Civic',
        readOn: '2026-12-23',
      }),
    );
    if (!laRow || !nonPartyCommitteeman) throw new Error('expected directory holders');

    const rows = [
      mkPartyRow(
        'pa-bucks-county-committee',
        'PA',
        'Bucks County Democratic Party',
        'Committeeperson',
        'Bedminster Township East',
        'democratic',
        'Avery',
        'Birch',
        'https://www.buckscounty.gov/primary.pdf',
      ),
      mkPartyRow(
        'pa-bucks-county-committee',
        'PA',
        'Bucks County Democratic Party',
        'Committeeperson',
        'Bedminster Township East',
        'democratic',
        'Jordan',
        'Cedar',
        'https://www.buckscounty.gov/primary.pdf',
      ),
      mkPartyRow(
        'pa-beaver-democratic-committee',
        'PA',
        'Beaver County Democratic Party',
        'Committeeperson',
        'Rochester Borough 1',
        'democratic',
        'Morgan',
        'Elm',
        'https://www.beavercountypa.gov/primary.pdf',
      ),
      mkPartyRow(
        'pa-beaver-democratic-committee',
        'PA',
        'Beaver County Democratic Party',
        'Committeeperson',
        'Rochester Township 1',
        'democratic',
        'Taylor',
        'Oak',
        'https://www.beavercountypa.gov/primary.pdf',
      ),
      mkPartyRow(
        'mo-greene-central-committee',
        'MO',
        'Greene County Democratic Party',
        'Central Committeeman',
        '1st Ward A',
        'democratic',
        'Casey',
        'Pine',
        'https://vote.greenecountymo.gov/primary.pdf',
      ),
      mkPartyRow(
        'mo-greene-central-committee',
        'MO',
        'Greene County Democratic Party',
        'Central Committeewoman',
        '1st Ward A',
        'democratic',
        'Riley',
        'Maple',
        'https://vote.greenecountymo.gov/primary.pdf',
      ),
      laRow,
      nonPartyCommitteeman,
    ];

    const placed = placeDirectoryRows({
      rows,
      units: [beaverDem, bucksDem, greeneDem, laParish, nonPartyTown],
      offices: bodyOffices,
      records,
      outcomes: {
        'pa-bucks-county-committee': 'ok',
        'pa-beaver-democratic-committee': 'ok',
        'mo-greene-central-committee': 'ok',
        'la-sos-local-officials': 'ok',
        'pa-test-nonparty': 'ok',
      },
      checkedAt: '2026-12-23T12:00:00.000Z',
      today: '2026-12-23',
    });

    expect(placed.counts['precinct_vtd_unverified']).toBe(2);
    expect(placed.counts['seat_unknown']).toBe(2);
    expect(placed.counts['office_not_body']).toBe(1);
    expect(placed.holdings).toHaveLength(3);
    expect(
      placed.listed
        .filter((l) => l.reason === 'precinct_vtd_unverified')
        .map((l) => [l.office_key, l.name]),
    ).toEqual([
      ['pa-bucks-dem-bedminster-east', 'Avery Birch'],
      ['pa-bucks-dem-bedminster-east', 'Jordan Cedar'],
    ]);

    const placeholderBodies = new Set([greeneCountyCommittee.slug, laParishPlaceholder.slug]);
    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: placed.holdings,
      seats: new Map(bodyOffices.map((o) => [o.slug, o.seats])),
      placeholderBodies,
      derived: [],
    });

    expect(merged.officeholders).toHaveLength(3);
    const peopleByKey = new Map(merged.people.map((p) => [p.source_key, p]));
    expect(
      merged.officeholders.map((h) => [
        h.office_key,
        peopleByKey.get(h.person_key)?.name,
        peopleByKey.get(h.person_key)?.party,
        h.seat_label,
      ]),
    ).toEqual(
      expect.arrayContaining([
        ['mo-greene-dem-county', 'Casey Pine', 'democratic', '1st Ward A'],
        ['mo-greene-dem-county', 'Riley Maple', 'democratic', '1st Ward A'],
        ['la-acadia-police-jury', 'Sam Cypress', null, 'Election Sect. 2'],
      ]),
    );
  });

  it('places county-scoped OH townships and school districts, CA SDUSD/OCDE/San Jose seats, and IA county party chairs', () => {
    const mkRef = (
      slug: string,
      jurisdictionKey: string,
      jurisdictionKind: 'county' | 'city' | 'township' | 'school_district' | 'party',
      officeTypeId: string,
      districtKey: string,
      countyGeoid: string | null,
      seats = 1,
    ) => ({
      slug,
      identity: `test:${slug}`,
      origin: 's04-expand' as const,
      template_key: null,
      office_type_id: officeTypeId,
      jurisdiction_key: jurisdictionKey,
      jurisdiction_kind: jurisdictionKind,
      district_key: districtKey,
      county_geoid: countyGeoid,
      party: null,
      party_selection: null,
      partisan: null,
      schedule: null,
      track_set: null,
      stagger: [],
      stagger_group: null,
      seats,
      body_size: null,
      term_years: null,
      pay_annual_cents: null,
      pay_range: null,
      template_seats: null,
      population: null,
    });

    // Ohio counties, duplicate-named townships, and duplicate-named school districts
    const medinaCounty = rowJurisdiction('census:391030', {
      state: 'OH',
      kind: 'county',
      name: 'Medina County',
    });
    const morganCounty = rowJurisdiction('census:391150', {
      state: 'OH',
      kind: 'county',
      name: 'Morgan County',
    });
    const morrowCounty = rowJurisdiction('census:391170', {
      state: 'OH',
      kind: 'county',
      name: 'Morrow County',
    });
    const starkCounty = rowJurisdiction('census:391510', {
      state: 'OH',
      kind: 'county',
      name: 'Stark County',
    });
    const trumbullCounty = rowJurisdiction('census:391550', {
      state: 'OH',
      kind: 'county',
      name: 'Trumbull County',
    });
    const homerMedina = rowJurisdiction('census:391031', {
      state: 'OH',
      kind: 'township',
      name: 'Homer township',
    });
    const homerMorgan = rowJurisdiction('census:391151', {
      state: 'OH',
      kind: 'township',
      name: 'Homer township',
    });
    const bethlehemStark = rowJurisdiction('census:391511', {
      state: 'OH',
      kind: 'township',
      name: 'Bethlehem township',
    });
    const bloomfieldTrumbull = rowJurisdiction('census:391551', {
      state: 'OH',
      kind: 'township',
      name: 'Bloomfield township',
    });
    const highlandMedina = rowJurisdiction('census:391036', {
      state: 'OH',
      kind: 'school_district',
      name: 'Highland Local School District',
    });
    const highlandMorrow = rowJurisdiction('census:391171', {
      state: 'OH',
      kind: 'school_district',
      name: 'Highland Local School District',
    });

    const ohOfficeRows = [
      rowOffice('oh-medina-commission', {
        jurisdiction_key: medinaCounty.source_key,
        office_type_id: 'county-commission',
        title: 'Medina County Board of Commissioners',
        seats: 3,
      }),
      rowOffice('oh-morgan-commission', {
        jurisdiction_key: morganCounty.source_key,
        office_type_id: 'county-commission',
        title: 'Morgan County Board of Commissioners',
        seats: 3,
      }),
      rowOffice('oh-morrow-commission', {
        jurisdiction_key: morrowCounty.source_key,
        office_type_id: 'county-commission',
        title: 'Morrow County Board of Commissioners',
        seats: 3,
      }),
      rowOffice('oh-stark-commission', {
        jurisdiction_key: starkCounty.source_key,
        office_type_id: 'county-commission',
        title: 'Stark County Board of Commissioners',
        seats: 3,
      }),
      rowOffice('oh-trumbull-commission', {
        jurisdiction_key: trumbullCounty.source_key,
        office_type_id: 'county-commission',
        title: 'Trumbull County Board of Commissioners',
        seats: 3,
      }),
      rowOffice('oh-homer-medina-board', {
        jurisdiction_key: homerMedina.source_key,
        office_type_id: 'township-board',
        title: 'Homer township Board of Trustees',
        seats: 3,
      }),
      rowOffice('oh-homer-morgan-board', {
        jurisdiction_key: homerMorgan.source_key,
        office_type_id: 'township-board',
        title: 'Homer township Board of Trustees',
        seats: 3,
      }),
      rowOffice('oh-bethlehem-stark-board', {
        jurisdiction_key: bethlehemStark.source_key,
        office_type_id: 'township-board',
        title: 'Bethlehem township Board of Trustees',
        seats: 3,
      }),
      rowOffice('oh-bloomfield-trumbull-board', {
        jurisdiction_key: bloomfieldTrumbull.source_key,
        office_type_id: 'township-board',
        title: 'Bloomfield township Board of Trustees',
        seats: 3,
      }),
      rowOffice('oh-highland-medina-board', {
        jurisdiction_key: highlandMedina.source_key,
        office_type_id: 'school-board',
        title: 'Highland Local School District Board of Education',
        seats: 5,
      }),
      rowOffice('oh-highland-morrow-board', {
        jurisdiction_key: highlandMorrow.source_key,
        office_type_id: 'school-board',
        title: 'Highland Local School District Board of Education',
        seats: 5,
      }),
    ];
    const ohRefs = [
      mkRef(
        'oh-medina-commission',
        medinaCounty.source_key,
        'county',
        'county-commission',
        'tiger:county:39103',
        '39103',
        3,
      ),
      mkRef(
        'oh-morgan-commission',
        morganCounty.source_key,
        'county',
        'county-commission',
        'tiger:county:39115',
        '39115',
        3,
      ),
      mkRef(
        'oh-morrow-commission',
        morrowCounty.source_key,
        'county',
        'county-commission',
        'tiger:county:39117',
        '39117',
        3,
      ),
      mkRef(
        'oh-stark-commission',
        starkCounty.source_key,
        'county',
        'county-commission',
        'tiger:county:39151',
        '39151',
        3,
      ),
      mkRef(
        'oh-trumbull-commission',
        trumbullCounty.source_key,
        'county',
        'county-commission',
        'tiger:county:39155',
        '39155',
        3,
      ),
      mkRef(
        'oh-homer-medina-board',
        homerMedina.source_key,
        'township',
        'township-board',
        'tiger:cousub:3910336106',
        '39103',
        3,
      ),
      mkRef(
        'oh-homer-morgan-board',
        homerMorgan.source_key,
        'township',
        'township-board',
        'tiger:cousub:3911536120',
        '39115',
        3,
      ),
      mkRef(
        'oh-bethlehem-stark-board',
        bethlehemStark.source_key,
        'township',
        'township-board',
        'tiger:cousub:3915106208',
        '39151',
        3,
      ),
      mkRef(
        'oh-bloomfield-trumbull-board',
        bloomfieldTrumbull.source_key,
        'township',
        'township-board',
        'tiger:cousub:3915507174',
        '39155',
        3,
      ),
      mkRef(
        'oh-highland-medina-board',
        highlandMedina.source_key,
        'school_district',
        'school-board',
        'tiger:unsd:3904849',
        '39103',
        5,
      ),
      mkRef(
        'oh-highland-morrow-board',
        highlandMorrow.source_key,
        'school_district',
        'school-board',
        'tiger:unsd:3904880',
        '39117',
        5,
      ),
    ];

    const medinaHomerRow = directoryHolderOf(
      makeDirectoryRow({
        directory: 'oh-medina-officials',
        unit: { state: 'OH', kind: 'township', name: 'Homer', county: 'Medina' },
        officeTitle: 'Trustee',
        bodyName: 'Board of Trustees',
        holder: {
          full: 'Avery Homer',
          first: 'Avery',
          middle: null,
          last: 'Homer',
          suffix: null,
          nickname: null,
        },
        sourceUrl: 'https://www.medinaco.org/directory.pdf',
        quote: 'Homer Township | Trustee | Avery Homer',
        readOn: '2026-12-23',
      }),
    );
    expect(medinaHomerRow?.unit_county).toBe('Medina');
    // Simulate a legacy stored row lacking unit_county (relies on single-county fallback).
    const medinaHighlandLegacy = directoryHolderOf(
      makeDirectoryRow({
        directory: 'oh-medina-officials',
        unit: {
          state: 'OH',
          kind: 'school_district',
          name: 'Highland Local School District',
          county: null,
        },
        officeTitle: 'Board Member',
        bodyName: 'Board of Education',
        holder: {
          full: 'Jordan Highland',
          first: 'Jordan',
          middle: null,
          last: 'Highland',
          suffix: null,
          nickname: null,
        },
        sourceUrl: 'https://www.medinaco.org/directory.pdf',
        quote: 'Highland Local School District | Board of Education | Jordan Highland',
        readOn: '2026-12-23',
      }),
    );
    const starkBethlehemRow = directoryHolderOf(
      makeDirectoryRow({
        directory: 'oh-stark-elected-officials',
        unit: { state: 'OH', kind: 'township', name: 'Bethlehem', county: 'Stark' },
        officeTitle: 'Trustee',
        bodyName: 'Board of Trustees',
        holder: {
          full: 'Taylor Stark',
          first: 'Taylor',
          middle: null,
          last: 'Stark',
          suffix: null,
          nickname: null,
        },
        sourceUrl: 'https://rpc.starkcountyohio.gov/eol.pdf',
        quote: 'Township of Bethlehem | Township Trustee | Taylor Stark',
        readOn: '2026-12-23',
      }),
    );
    const trumbullBloomfieldRow = directoryHolderOf(
      makeDirectoryRow({
        directory: 'oh-trumbull-townships',
        unit: { state: 'OH', kind: 'township', name: 'Bloomfield', county: 'Trumbull' },
        officeTitle: 'Trustee',
        bodyName: 'Board of Trustees',
        holder: {
          full: 'Casey Trumbull',
          first: 'Casey',
          middle: null,
          last: 'Trumbull',
          suffix: null,
          nickname: null,
        },
        sourceUrl: 'https://www.co.trumbull.oh.us/planning/pdfs/Directory.pdf',
        quote: 'Bloomfield Township | Trustee | Casey Trumbull',
        readOn: '2026-12-23',
      }),
    );

    const ohPlaced = placeDirectoryRows({
      rows: [medinaHomerRow, medinaHighlandLegacy, starkBethlehemRow, trumbullBloomfieldRow].filter(
        (r): r is NonNullable<typeof r> => r !== null,
      ),
      units: [
        medinaCounty,
        morganCounty,
        morrowCounty,
        starkCounty,
        trumbullCounty,
        homerMedina,
        homerMorgan,
        bethlehemStark,
        bloomfieldTrumbull,
        highlandMedina,
        highlandMorrow,
      ],
      offices: ohOfficeRows.map(bodyOfficeOf),
      refs: ohRefs,
      records: new Map(ohOfficeRows.map((o) => [o.slug, o])),
      checkedAt: '2026-12-23T12:00:00.000Z',
      today: '2026-12-23',
    });
    expect(ohPlaced.counts['unit_unmatched']).toBeUndefined();
    expect(ohPlaced.holdings.map((h) => [h.officeKey, h.name])).toEqual([
      ['oh-homer-medina-board', 'Avery Homer'],
      ['oh-highland-medina-board', 'Jordan Highland'],
      ['oh-bethlehem-stark-board', 'Taylor Stark'],
      ['oh-bloomfield-trumbull-board', 'Casey Trumbull'],
    ]);

    // California SDUSD, OCDE (Fullerton/Magnolia/Ocean View), and San Jose Districts 1/4/9
    const sdCounty = rowJurisdiction('census:060730', {
      state: 'CA',
      kind: 'county',
      name: 'San Diego County',
    });
    const ocCounty = rowJurisdiction('census:060590', {
      state: 'CA',
      kind: 'county',
      name: 'Orange County',
    });
    const impCounty = rowJurisdiction('census:060250', {
      state: 'CA',
      kind: 'county',
      name: 'Imperial County',
    });
    const venCounty = rowJurisdiction('census:061110', {
      state: 'CA',
      kind: 'county',
      name: 'Ventura County',
    });
    const scCounty = rowJurisdiction('census:060850', {
      state: 'CA',
      kind: 'county',
      name: 'Santa Clara County',
    });
    const sdusd = rowJurisdiction('census:060731', {
      state: 'CA',
      kind: 'school_district',
      name: 'San Diego City Unified School District',
    });
    const fullertonElem = rowJurisdiction('census:060591', {
      state: 'CA',
      kind: 'school_district',
      name: 'Fullerton Elementary School District',
    });
    const fullertonHigh = rowJurisdiction('census:060592', {
      state: 'CA',
      kind: 'school_district',
      name: 'Fullerton Joint Union High School District',
    });
    const magnoliaOc = rowJurisdiction('census:060593', {
      state: 'CA',
      kind: 'school_district',
      name: 'Magnolia Elementary School District',
    });
    const magnoliaImp = rowJurisdiction('census:060251', {
      state: 'CA',
      kind: 'school_district',
      name: 'Magnolia Union Elementary School District',
    });
    const oceanViewOc = rowJurisdiction('census:060594', {
      state: 'CA',
      kind: 'school_district',
      name: 'Ocean View Elementary School District',
    });
    const oceanViewVen = rowJurisdiction('census:061111', {
      state: 'CA',
      kind: 'school_district',
      name: 'Ocean View Elementary School District',
    });
    const sanJose = rowJurisdiction('census:100745', {
      state: 'CA',
      kind: 'city',
      name: 'San Jose city',
    });

    const caOfficeRows = [
      rowOffice('ca-sd-sup', {
        jurisdiction_key: sdCounty.source_key,
        office_type_id: 'county-commission',
        title: 'San Diego County Board of Supervisors',
        seats: 5,
      }),
      rowOffice('ca-oc-sup', {
        jurisdiction_key: ocCounty.source_key,
        office_type_id: 'county-commission',
        title: 'Orange County Board of Supervisors',
        seats: 5,
      }),
      rowOffice('ca-imp-sup', {
        jurisdiction_key: impCounty.source_key,
        office_type_id: 'county-commission',
        title: 'Imperial County Board of Supervisors',
        seats: 5,
      }),
      rowOffice('ca-ven-sup', {
        jurisdiction_key: venCounty.source_key,
        office_type_id: 'county-commission',
        title: 'Ventura County Board of Supervisors',
        seats: 5,
      }),
      rowOffice('ca-sc-sup', {
        jurisdiction_key: scCounty.source_key,
        office_type_id: 'county-commission',
        title: 'Santa Clara County Board of Supervisors',
        seats: 5,
      }),
      rowOffice('ca-sdusd-board', {
        jurisdiction_key: sdusd.source_key,
        office_type_id: 'school-board',
        title: 'San Diego City Unified School District Governing Board Member',
        seats: 5,
      }),
      rowOffice('ca-fullerton-elem-board', {
        jurisdiction_key: fullertonElem.source_key,
        office_type_id: 'school-board',
        title: 'Fullerton Elementary School District Governing Board Member',
        seats: 1,
        placeholder: true,
      }),
      rowOffice('ca-fullerton-high-board', {
        jurisdiction_key: fullertonHigh.source_key,
        office_type_id: 'school-board',
        title: 'Fullerton Joint Union High School District Governing Board Member',
        seats: 5,
      }),
      rowOffice('ca-magnolia-oc-board', {
        jurisdiction_key: magnoliaOc.source_key,
        office_type_id: 'school-board',
        title: 'Magnolia Elementary School District Governing Board Member',
        seats: 1,
        placeholder: true,
      }),
      rowOffice('ca-magnolia-imp-board', {
        jurisdiction_key: magnoliaImp.source_key,
        office_type_id: 'school-board',
        title: 'Magnolia Union Elementary School District Governing Board Member',
        seats: 1,
        placeholder: true,
      }),
      rowOffice('ca-ocean-view-oc-board', {
        jurisdiction_key: oceanViewOc.source_key,
        office_type_id: 'school-board',
        title: 'Ocean View Elementary School District Governing Board Member',
        seats: 1,
        placeholder: true,
      }),
      rowOffice('ca-ocean-view-ven-board', {
        jurisdiction_key: oceanViewVen.source_key,
        office_type_id: 'school-board',
        title: 'Ocean View Elementary School District Governing Board Member',
        seats: 1,
        placeholder: true,
      }),
      rowOffice('ca-sanjose-d1', {
        jurisdiction_key: sanJose.source_key,
        district_key: 'parent_fallback:census:100745:district-1',
        office_type_id: 'city-council',
        title: 'San Jose City Council Member, District 1',
        seats: 1,
      }),
      rowOffice('ca-sanjose-d4', {
        jurisdiction_key: sanJose.source_key,
        district_key: 'parent_fallback:census:100745:district-4',
        office_type_id: 'city-council',
        title: 'San Jose City Council Member, District 4',
        seats: 1,
      }),
      rowOffice('ca-sanjose-d9', {
        jurisdiction_key: sanJose.source_key,
        district_key: 'parent_fallback:census:100745:district-9',
        office_type_id: 'city-council',
        title: 'San Jose City Council Member, District 9',
        seats: 1,
      }),
    ];
    const caRefs = [
      mkRef(
        'ca-sd-sup',
        sdCounty.source_key,
        'county',
        'county-commission',
        'tiger:county:06073',
        '06073',
        5,
      ),
      mkRef(
        'ca-oc-sup',
        ocCounty.source_key,
        'county',
        'county-commission',
        'tiger:county:06059',
        '06059',
        5,
      ),
      mkRef(
        'ca-imp-sup',
        impCounty.source_key,
        'county',
        'county-commission',
        'tiger:county:06025',
        '06025',
        5,
      ),
      mkRef(
        'ca-ven-sup',
        venCounty.source_key,
        'county',
        'county-commission',
        'tiger:county:06111',
        '06111',
        5,
      ),
      mkRef(
        'ca-sc-sup',
        scCounty.source_key,
        'county',
        'county-commission',
        'tiger:county:06085',
        '06085',
        5,
      ),
      mkRef(
        'ca-sdusd-board',
        sdusd.source_key,
        'school_district',
        'school-board',
        'tiger:unsd:0634320',
        '06073',
        5,
      ),
      mkRef(
        'ca-fullerton-elem-board',
        fullertonElem.source_key,
        'school_district',
        'school-board',
        'tiger:elsd:0614760',
        '06059',
        1,
      ),
      mkRef(
        'ca-fullerton-high-board',
        fullertonHigh.source_key,
        'school_district',
        'school-board',
        'tiger:scsd:0614790',
        '06059',
        5,
      ),
      mkRef(
        'ca-magnolia-oc-board',
        magnoliaOc.source_key,
        'school_district',
        'school-board',
        'tiger:elsd:0623340',
        '06059',
        1,
      ),
      mkRef(
        'ca-magnolia-imp-board',
        magnoliaImp.source_key,
        'school_district',
        'school-board',
        'tiger:elsd:0623370',
        '06025',
        1,
      ),
      mkRef(
        'ca-ocean-view-oc-board',
        oceanViewOc.source_key,
        'school_district',
        'school-board',
        'tiger:elsd:0628140',
        '06059',
        1,
      ),
      mkRef(
        'ca-ocean-view-ven-board',
        oceanViewVen.source_key,
        'school_district',
        'school-board',
        'tiger:elsd:0628170',
        '06111',
        1,
      ),
      mkRef(
        'ca-sanjose-d1',
        sanJose.source_key,
        'city',
        'city-council',
        'parent_fallback:census:100745:district-1',
        '06085',
        1,
      ),
      mkRef(
        'ca-sanjose-d4',
        sanJose.source_key,
        'city',
        'city-council',
        'parent_fallback:census:100745:district-4',
        '06085',
        1,
      ),
      mkRef(
        'ca-sanjose-d9',
        sanJose.source_key,
        'city',
        'city-council',
        'parent_fallback:census:100745:district-9',
        '06085',
        1,
      ),
    ];

    const caRows = [
      directoryHolderOf(
        makeDirectoryRow({
          directory: 'ca-sdusd-board',
          unit: {
            state: 'CA',
            kind: 'school_district',
            name: 'San Diego Unified School District',
            county: 'San Diego',
          },
          officeTitle: 'Board Member',
          bodyName: 'Board of Education',
          seat: 'District A',
          holder: {
            full: 'Alex Rivera',
            first: 'Alex',
            middle: null,
            last: 'Rivera',
            suffix: null,
            nickname: null,
          },
          sourceUrl: 'https://www.sandiegounified.org/about/board_of_education',
          quote: 'San Diego Unified Board of Education | District A - Alex Rivera',
          readOn: '2026-12-23',
        }),
      ),
      directoryHolderOf(
        makeDirectoryRow({
          directory: 'ca-ocde-school-boards',
          unit: {
            state: 'CA',
            kind: 'school_district',
            name: 'Fullerton School District',
            county: 'Orange',
          },
          officeTitle: 'Board Member',
          bodyName: 'Board of Education',
          holder: {
            full: 'Morgan Fullerton',
            first: 'Morgan',
            middle: null,
            last: 'Fullerton',
            suffix: null,
            nickname: null,
          },
          sourceUrl: 'https://directory.ocde.us/fullerton-school-district/',
          quote: 'Fullerton School District | Board of Education | Morgan Fullerton',
          readOn: '2026-12-23',
        }),
      ),
      directoryHolderOf(
        makeDirectoryRow({
          directory: 'ca-ocde-school-boards',
          unit: {
            state: 'CA',
            kind: 'school_district',
            name: 'Magnolia School District',
            county: 'Orange',
          },
          officeTitle: 'Board Member',
          bodyName: 'Board of Education',
          holder: {
            full: 'Jamie Magnolia',
            first: 'Jamie',
            middle: null,
            last: 'Magnolia',
            suffix: null,
            nickname: null,
          },
          sourceUrl: 'https://directory.ocde.us/magnolia-school-district/',
          quote: 'Magnolia School District | Board of Education | Jamie Magnolia',
          readOn: '2026-12-23',
        }),
      ),
      directoryHolderOf(
        makeDirectoryRow({
          directory: 'ca-ocde-school-boards',
          unit: {
            state: 'CA',
            kind: 'school_district',
            name: 'Ocean View School District',
            county: 'Orange',
          },
          officeTitle: 'Board Member',
          bodyName: 'Board of Education',
          holder: {
            full: 'Riley Ocean',
            first: 'Riley',
            middle: null,
            last: 'Ocean',
            suffix: null,
            nickname: null,
          },
          sourceUrl: 'https://directory.ocde.us/ocean-view-school-district/',
          quote: 'Ocean View School District | Board of Education | Riley Ocean',
          readOn: '2026-12-23',
        }),
      ),
      directoryHolderOf(
        makeDirectoryRow({
          directory: 'ca-sanjose-council',
          unit: { state: 'CA', kind: 'city', name: 'San Jose', county: 'Santa Clara' },
          officeTitle: 'City Council',
          bodyName: 'City Council',
          seat: 'District 1',
          holder: {
            full: 'Robin One',
            first: 'Robin',
            middle: null,
            last: 'One',
            suffix: null,
            nickname: null,
          },
          sourceUrl: 'https://gisdata-csj.opendata.arcgis.com/api/download/v1/items/test/csv',
          quote: 'San Jose City Council, District 1: Robin One',
          readOn: '2026-12-23',
        }),
      ),
      directoryHolderOf(
        makeDirectoryRow({
          directory: 'ca-sanjose-council',
          unit: { state: 'CA', kind: 'city', name: 'San Jose', county: 'Santa Clara' },
          officeTitle: 'City Council',
          bodyName: 'City Council',
          seat: 'District 4',
          holder: {
            full: 'Quinn Four',
            first: 'Quinn',
            middle: null,
            last: 'Four',
            suffix: null,
            nickname: null,
          },
          sourceUrl: 'https://gisdata-csj.opendata.arcgis.com/api/download/v1/items/test/csv',
          quote: 'San Jose City Council, District 4: Quinn Four',
          readOn: '2026-12-23',
        }),
      ),
      directoryHolderOf(
        makeDirectoryRow({
          directory: 'ca-sanjose-council',
          unit: { state: 'CA', kind: 'city', name: 'San Jose', county: 'Santa Clara' },
          officeTitle: 'City Council',
          bodyName: 'City Council',
          seat: 'District 9',
          holder: {
            full: 'Skyler Nine',
            first: 'Skyler',
            middle: null,
            last: 'Nine',
            suffix: null,
            nickname: null,
          },
          sourceUrl: 'https://gisdata-csj.opendata.arcgis.com/api/download/v1/items/test/csv',
          quote: 'San Jose City Council, District 9: Skyler Nine',
          readOn: '2026-12-23',
        }),
      ),
    ].filter((r): r is NonNullable<typeof r> => r !== null);

    const caPlaced = placeDirectoryRows({
      rows: caRows,
      units: [
        sdCounty,
        ocCounty,
        impCounty,
        venCounty,
        scCounty,
        sdusd,
        fullertonElem,
        fullertonHigh,
        magnoliaOc,
        magnoliaImp,
        oceanViewOc,
        oceanViewVen,
        sanJose,
      ],
      offices: caOfficeRows.map(bodyOfficeOf),
      refs: caRefs,
      records: new Map(caOfficeRows.map((o) => [o.slug, o])),
      checkedAt: '2026-12-23T12:00:00.000Z',
      today: '2026-12-23',
    });
    expect(caPlaced.counts['unit_unmatched']).toBeUndefined();
    expect(caPlaced.counts['seat_unknown']).toBeUndefined();
    expect(caPlaced.holdings.map((h) => [h.officeKey, h.seatLabel, h.name])).toEqual([
      ['ca-sdusd-board', 'District A', 'Alex Rivera'],
      ['ca-fullerton-elem-board', null, 'Morgan Fullerton'],
      ['ca-magnolia-oc-board', null, 'Jamie Magnolia'],
      ['ca-ocean-view-oc-board', null, 'Riley Ocean'],
      ['ca-sanjose-d1', 'District 1', 'Robin One'],
      ['ca-sanjose-d4', 'District 4', 'Quinn Four'],
      ['ca-sanjose-d9', 'District 9', 'Skyler Nine'],
    ]);

    // Iowa Democratic County Chairs -> Polk County Democratic Party County Chair
    const iaPolkDem = rowJurisdiction('party:IA:19153:democratic', {
      state: 'IA',
      kind: 'party',
      name: 'Polk County Democratic Party',
    });
    const iaChairOffice = rowOffice('ia-polk-dem-county-chair', {
      jurisdiction_key: iaPolkDem.source_key,
      district_key: 'county_approx:party:IA:19153:democratic',
      office_type_id: 'party-committee',
      title: 'Polk County Democratic Party County Chair',
      seats: 1,
      partisan: true,
      placeholder: false,
    });
    const iaChairRow = directoryHolderOf(
      makeDirectoryRow({
        directory: 'ia-democratic-county-chairs',
        unit: {
          state: 'IA',
          kind: null,
          name: 'Polk County Democratic Party',
          county: 'Polk County',
        },
        officeTitle: 'County Party Chair',
        bodyName: 'Polk County Democratic Central Committee',
        seat: 'Polk County',
        holder: {
          full: 'Drew Polk',
          first: 'Drew',
          middle: null,
          last: 'Polk',
          suffix: null,
          nickname: null,
        },
        party: 'democratic',
        sourceUrl: 'https://iowademocrats.org/county-parties/',
        quote: 'Iowa Democratic Party … Polk County Chair … Drew Polk',
        readOn: '2026-12-23',
      }),
    );
    const iaPlaced = placeDirectoryRows({
      rows: iaChairRow ? [iaChairRow] : [],
      units: [iaPolkDem],
      offices: [bodyOfficeOf(iaChairOffice)],
      records: new Map([[iaChairOffice.slug, iaChairOffice]]),
      checkedAt: '2026-12-23T12:00:00.000Z',
      today: '2026-12-23',
    });
    expect(iaPlaced.counts['no_office']).toBeUndefined();
    expect(iaPlaced.holdings.map((h) => [h.officeKey, h.rosterParty, h.name])).toEqual([
      ['ia-polk-dem-county-chair', 'democratic', 'Drew Polk'],
    ]);
  });
});

describe('unsized placeholder seating for official pages, model rosters, and Texas special districts', () => {
  const councilSlug = 'or-fixture-city-council';
  const mayorSlug = 'or-fixture-city-mayor';
  const sizedSlug = 'or-sized-city-council';
  const okBoardSlug = 'ok-fixture-school-board';
  const txPlaceholderSlug = 'tx-fixture-hospital-board';
  const txModeledSlug = 'tx-fixture-mud-board';

  const mkPageHolding = (
    officeKey: string,
    kind: 'body_page' | 'roster_page',
    name: string,
    url: string,
  ): RosterHolding => {
    const [first = name, last = 'Member'] = name.split(' ');
    return {
      kind,
      officeKey,
      name,
      first,
      middle: null,
      last,
      suffix: null,
      seatLabel: null,
      since: null,
      termEnd: null,
      proof: {
        source_url: url,
        quote: `${name} Member`,
        confidence: 'medium',
        checked_at: '2026-12-23T12:00:00.000Z',
      },
      sinceProof: null,
      termEndProof: null,
      website: null,
    };
  };

  const mkDirHolding = (
    officeKey: string,
    directory: string,
    name: string,
    url: string,
  ): RosterHolding => {
    const [first = name, last = 'Member'] = name.split(' ');
    return {
      kind: 'directory',
      directory,
      officeKey,
      name,
      first,
      middle: null,
      last,
      suffix: null,
      seatLabel: null,
      since: null,
      termEnd: null,
      proof: {
        source_url: url,
        quote: `${name} Member`,
        confidence: 'medium',
        checked_at: '2026-12-23T12:00:00.000Z',
      },
      sinceProof: null,
      termEndProof: null,
      website: null,
    };
  };

  it('seats a 7-member official body page on a 1-seat unsized placeholder council without sizing the office', () => {
    const names = [
      'Avery Quill',
      'Blake Marrow',
      'Casey Birch',
      'Dana Elm',
      'Emery Pine',
      'Finley Oak',
      'Glenn Cedar',
    ];
    const seats = new Map([[councilSlug, 1]]);
    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: names.map((n) =>
        mkPageHolding(councilSlug, 'body_page', n, 'https://www.fixturecity.gov/council'),
      ),
      seats,
      placeholderBodies: new Set([councilSlug]),
      derived: [],
    });
    expect(merged.officeholders).toHaveLength(7);
    expect(merged.counts['roster_over_seats']).toBe(0);
    expect(seats.get(councilSlug)).toBe(1);
  });

  it('seats a 5-member single-page model roster on an unsized placeholder while keeping capacity receipts and failing closed on conflicts', () => {
    const ref = officeRef(councilSlug, {
      jurisdiction_kind: 'city',
      jurisdiction_key: 'census:410001',
      district_key: 'tiger:place:4100001',
      office_type_id: 'city-council',
      seats: 1,
      body_size: null,
    });
    const mayorRef = officeRef(mayorSlug, {
      jurisdiction_kind: 'city',
      jurisdiction_key: 'census:410001',
      district_key: 'tiger:place:4100001',
      office_type_id: 'mayor',
      seats: 1,
      body_size: null,
    });
    const sizedRef = officeRef(sizedSlug, {
      jurisdiction_kind: 'city',
      jurisdiction_key: 'census:410002',
      district_key: 'tiger:place:4100002',
      office_type_id: 'city-council',
      seats: 3,
      body_size: 3,
    });
    const refs = new Map([
      [councilSlug, ref],
      [mayorSlug, mayorRef],
      [sizedSlug, sizedRef],
    ]);
    const mkRow = (officeKey: string, name: string, url: string): HolderRow => ({
      name,
      office_key: officeKey,
      checked_at: '2026-12-23T10:00:00.000Z',
      unit_sha256: 'a'.repeat(64),
      quote: `${name} Councilor`,
      url,
      evidence_kind: 'page',
    });

    const fiveRows = ['Avery Quill', 'Blake Marrow', 'Casey Birch', 'Dana Elm', 'Emery Pine'].map(
      (n) => mkRow(councilSlug, n, 'https://www.fixturecity.gov/council'),
    );
    const twoMayors = ['Finley Oak', 'Glenn Cedar'].map((n) =>
      mkRow(mayorSlug, n, 'https://www.fixturecity.gov/mayor'),
    );
    const fiveOnThree = [
      'Harper Maple',
      'Indigo Alder',
      'Jordan Ash',
      'Kai Rowan',
      'Morgan Spruce',
    ].map((n) => mkRow(sizedSlug, n, 'https://www.sizedcity.gov/council'));

    const placeholderBodies = new Set([councilSlug, mayorSlug]);
    const extracted = rosterPageHoldings(
      [...fiveRows, ...twoMayors, ...fiveOnThree],
      refs,
      placeholderBodies,
    );
    // 5 councilors seated on the unsized placeholder; mayor (executive) and sized board (3 seats) stay dropped.
    expect(extracted.holdings).toHaveLength(5);
    expect(extracted.holdings.every((h) => h.officeKey === councilSlug)).toBe(true);
    expect(extracted.counts['roster_page_ambiguous']).toBe(7);
    expect(extracted.capacity.find((c) => c.office === councilSlug)).toMatchObject({
      seats: 1,
      listed: 5,
      pages: 1,
    });

    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: extracted.holdings,
      seats: new Map([
        [councilSlug, 1],
        [mayorSlug, 1],
        [sizedSlug, 3],
      ]),
      placeholderBodies: new Set([councilSlug]),
      derived: [],
    });
    expect(merged.officeholders).toHaveLength(5);
    expect(merged.counts['roster_over_seats']).toBe(0);

    // Two disagreeing model roster pages on the same unsized placeholder still fail closed.
    const conflictingPages = rosterPageHoldings(
      [
        mkRow(councilSlug, 'Avery Quill', 'https://www.fixturecity.gov/council-a'),
        mkRow(councilSlug, 'Blake Marrow', 'https://www.fixturecity.gov/council-b'),
      ],
      refs,
      new Set([councilSlug]),
    );
    expect(conflictingPages.holdings).toEqual([]);
    expect(conflictingPages.counts['roster_page_ambiguous']).toBe(2);
  });

  it('gives directory priority over conflicting body or model pages on an unsized placeholder board', () => {
    const dirNames = ['Avery Quill', 'Blake Marrow', 'Casey Birch', 'Dana Elm', 'Emery Pine'];
    const pageNames = [
      'Avery Quill',
      'Blake Marrow',
      'Casey Birch',
      'Dana Elm',
      'Finley Oak',
      'Glenn Cedar',
    ];
    const dirHoldings = dirNames.map((n) =>
      mkDirHolding(okBoardSlug, 'ok-osde-school-boards', n, 'https://sde.ok.gov/boards'),
    );
    const bodyHoldings = pageNames.map((n) =>
      mkPageHolding(okBoardSlug, 'body_page', n, 'https://www.fixture-isd.k12.ok.us/board'),
    );
    const modelHoldings = pageNames.map((n) =>
      mkPageHolding(okBoardSlug, 'roster_page', n, 'https://www.fixture-isd.k12.ok.us/members'),
    );

    // Works identically regardless of holding order (directory-first or page-first) and for both body_page and roster_page.
    for (const pair of [
      [...dirHoldings, ...bodyHoldings],
      [...bodyHoldings, ...dirHoldings],
      [...dirHoldings, ...modelHoldings],
      [...modelHoldings, ...dirHoldings],
    ]) {
      const merged = mergeRosterHolders({
        people: [],
        officeholders: [],
        holdings: pair,
        seats: new Map([[okBoardSlug, 1]]),
        placeholderBodies: new Set([okBoardSlug]),
        derived: [],
      });
      const peopleByKey = new Map(merged.people.map((p) => [p.source_key, p]));
      const seatedNames = merged.officeholders
        .map((h) => peopleByKey.get(h.person_key)?.name ?? '')
        .sort();
      expect(seatedNames).toEqual([...dirNames].sort());
      expect(merged.counts['roster_over_seats']).toBe(0);
      expect(merged.counts['roster_placeholder_directory_superseded']).toBe(2);
      // Matching members are confirmed to high confidence by the distinct official page.
      const highCount = merged.officeholders.filter(
        (h) => h.field_meta['person']?.confidence === 'high',
      ).length;
      expect(highCount).toBe(4);
    }
  });

  it('still drops non-placeholder over-seat boards and multi-name single-seat executive offices fail-closed', () => {
    const fiveNames = ['Avery Quill', 'Blake Marrow', 'Casey Birch', 'Dana Elm', 'Emery Pine'];
    const mergedSized = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: fiveNames.map((n) =>
        mkPageHolding(sizedSlug, 'body_page', n, 'https://www.sizedcity.gov/council'),
      ),
      seats: new Map([[sizedSlug, 3]]),
      placeholderBodies: new Set(),
      derived: [],
    });
    expect(mergedSized.officeholders).toEqual([]);
    expect(mergedSized.counts['roster_over_seats']).toBe(5);

    const mergedMayor = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: ['Avery Quill', 'Blake Marrow'].map((n) =>
        mkPageHolding(mayorSlug, 'body_page', n, 'https://www.fixturecity.gov/mayor'),
      ),
      seats: new Map([[mayorSlug, 1]]),
      placeholderBodies: new Set(),
      derived: [],
    });
    expect(mergedMayor.officeholders).toEqual([]);
    expect(mergedMayor.counts['roster_over_seats']).toBe(2);
  });

  it('seats statutorily elected dated Texas special-district placeholder boards with their asOf date and rejects over-seat modeled boards', () => {
    const sdUnits: readonly SdUnit[] = [
      { key: 'census:489001', name: 'FIXTURE SPECIAL UTILITY DISTRICT', countyGeoid: '48201' },
      {
        key: 'census:489002',
        name: 'FIXTURE COUNTY MUNICIPAL UTILITY DISTRICT 9',
        countyGeoid: '48201',
      },
    ];
    const sdDistricts: readonly SdDistrict[] = [
      {
        source: 'tx-spdpid',
        state: 'TX',
        district_id: '930001',
        name: 'Fixture Special Utility District',
        kind: 'Special Utility District',
        county_geoids: ['48201'],
        website: null,
        website_quote: null,
        report_year: 2026,
        source_url: 'https://assets.comptroller.texas.gov/open-data-files/spdpid-entity.csv',
      },
      {
        source: 'tx-spdpid',
        state: 'TX',
        district_id: '930002',
        name: 'Fixture County MUD No. 9',
        kind: 'Municipal Utility District',
        county_geoids: ['48201'],
        website: null,
        website_quote: null,
        report_year: 2026,
        source_url: 'https://assets.comptroller.texas.gov/open-data-files/spdpid-entity.csv',
      },
    ];
    const sdOffices: readonly SdOffice[] = [
      {
        slug: txPlaceholderSlug,
        jurisdictionKey: 'census:489001',
        officeTypeId: 'water-district-board',
        countyGeoid: '48201',
        inventory: 'placeholder',
        label: null,
      },
      {
        slug: txModeledSlug,
        jurisdictionKey: 'census:489002',
        officeTypeId: 'water-district-board',
        countyGeoid: '48201',
        inventory: 'modeled',
        label: null,
      },
    ];
    const mkSdHolder = (districtId: string, districtName: string, fullName: string) => {
      const [first = fullName, last = 'Director'] = fullName.split(' ');
      return SdHolderRowSchema.parse({
        source: 'tx-spdpid',
        state: 'TX',
        district_id: districtId,
        district_name: districtName,
        full_name: fullName,
        first_name: first,
        middle_name: null,
        last_name: last,
        suffix: null,
        title: 'Director',
        seat: null,
        term_start: null,
        term_end: null,
        selection: null,
        report_year: 2026,
        as_of: '2026-03-14',
        source_url: 'https://assets.comptroller.texas.gov/open-data-files/spdpid-related-party.csv',
        quote: `${districtName}, 2026, BrdMem, ${fullName}, Director`,
        read_on: '2026-12-23',
      });
    };

    const linked = linkSdHolders({
      districts: sdDistricts,
      holders: [
        // 5 directors on the unsized placeholder elected SUD board.
        ...['Avery Quill', 'Blake Marrow', 'Casey Birch', 'Dana Elm', 'Emery Pine'].map((n) =>
          mkSdHolder('930001', 'Fixture Special Utility District', n),
        ),
        // 6 directors on a modeled 5-seat MUD board (must fail closed in merge).
        ...[
          'Finley Oak',
          'Glenn Cedar',
          'Harper Maple',
          'Indigo Alder',
          'Jordan Ash',
          'Kai Rowan',
        ].map((n) => mkSdHolder('930002', 'Fixture County MUD No. 9', n)),
      ],
      units: sdUnits,
      offices: sdOffices,
      today: '2026-12-23',
    });
    expect(linked.links).toHaveLength(11);

    const sdHoldings = districtHoldings(linked.links, '2026-12-23T12:00:00.000Z');
    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: sdHoldings,
      seats: new Map([
        [txPlaceholderSlug, 1],
        [txModeledSlug, 5],
      ]),
      placeholderBodies: new Set([txPlaceholderSlug]),
      derived: [],
    });
    expect(merged.officeholders).toHaveLength(5);
    expect(merged.officeholders.every((h) => h.office_key === txPlaceholderSlug)).toBe(true);
    expect(
      merged.officeholders.every(
        (h) => h.field_meta['person']?.checked_at === '2026-03-14T00:00:00.000Z',
      ),
    ).toBe(true);
    expect(merged.counts['roster_over_seats']).toBe(6);
  });

  it('never drops a board to zero when code and model readers overlap, selects the richest single roster page, and excludes special-district web pages', () => {
    const names = ['Avery Quill', 'Blake Marrow', 'Casey Birch', 'Dana Elm', 'Emery Pine'];
    // Code reader found 1 name, model reader found all 5 (superset) -> all 5 seated, Avery confirmed.
    const mergedSuperset = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [
        mkPageHolding(
          councilSlug,
          'body_page',
          'Avery Quill',
          'https://www.fixturecity.gov/council',
        ),
        ...names.map((n) =>
          mkPageHolding(councilSlug, 'roster_page', n, 'https://www.fixturecity.gov/members'),
        ),
      ],
      seats: new Map([[councilSlug, 1]]),
      placeholderBodies: new Set([councilSlug]),
      placeholderPageBodies: new Set([councilSlug]),
      derived: [],
    });
    expect(mergedSuperset.officeholders).toHaveLength(5);
    expect(mergedSuperset.counts['roster_over_seats']).toBe(0);
    expect(mergedSuperset.counts['roster_confirmed']).toBe(1);

    // Partial clash between two page readers keeps the corroborated intersection (never 0).
    const mergedClash = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [
        mkPageHolding(councilSlug, 'body_page', 'Avery Quill', 'https://www.fixturecity.gov/a'),
        mkPageHolding(councilSlug, 'body_page', 'Blake Marrow', 'https://www.fixturecity.gov/a'),
        mkPageHolding(councilSlug, 'roster_page', 'Avery Quill', 'https://www.fixturecity.gov/b'),
        mkPageHolding(councilSlug, 'roster_page', 'Casey Birch', 'https://www.fixturecity.gov/b'),
      ],
      seats: new Map([[councilSlug, 1]]),
      placeholderBodies: new Set([councilSlug]),
      placeholderPageBodies: new Set([councilSlug]),
      derived: [],
    });
    expect(mergedClash.officeholders).toHaveLength(1);
    expect(mergedClash.counts['roster_over_seats']).toBe(2);

    // Model finds 5 names on /council plus 1 stray mention on /notice -> seats the 5 from /council.
    const ref = officeRef(councilSlug, {
      jurisdiction_kind: 'city',
      jurisdiction_key: 'census:410001',
      district_key: 'tiger:place:4100001',
      office_type_id: 'city-council',
      seats: 1,
      body_size: null,
    });
    const waterRef = officeRef(txPlaceholderSlug, {
      jurisdiction_kind: 'special_district',
      jurisdiction_key: 'census:489001',
      district_key: 'census:489001',
      office_type_id: 'water-district-board',
      seats: 1,
      body_size: null,
    });
    const mkRow = (officeKey: string, name: string, url: string): HolderRow => ({
      name,
      office_key: officeKey,
      checked_at: '2026-12-23T10:00:00.000Z',
      unit_sha256: 'a'.repeat(64),
      quote: `${name} Member`,
      url,
      evidence_kind: 'page',
    });
    const primaryPlusStray = rosterPageHoldings(
      [
        ...names.map((n) => mkRow(councilSlug, n, 'https://www.fixturecity.gov/council')),
        mkRow(councilSlug, 'Finley Oak', 'https://www.fixturecity.gov/notice'),
      ],
      new Map([[councilSlug, ref]]),
      new Set([councilSlug]),
    );
    expect(primaryPlusStray.holdings).toHaveLength(5);
    expect(
      primaryPlusStray.holdings.every(
        (h) => h.proof.source_url === 'https://www.fixturecity.gov/council',
      ),
    ).toBe(true);

    // Special-district web page stays rejected on unsized placeholders.
    const waterModel = rosterPageHoldings(
      names.map((n) => mkRow(txPlaceholderSlug, n, 'https://www.fixturewater.gov/board')),
      new Map([[txPlaceholderSlug, waterRef]]),
      new Set([txPlaceholderSlug]),
    );
    expect(waterModel.holdings).toEqual([]);
    expect(waterModel.counts['roster_page_ambiguous']).toBe(5);
  });

  it('keeps members of an unsized board (seat_count_known: false, placeholder: false) with seat labels through stage execution', async () => {
    const bucket = createMemoryBucket();
    const ctx = s09Context(
      bucket,
      scriptFetcher(bucket, () => undefined),
      { now: DAY_1 },
    );
    const unitKey = 'census:060501';
    const councilSlug = 'ca-fixtureville-city-council';
    const cityUnit = rowJurisdiction(unitKey, {
      name: 'Fixtureville city',
      kind: 'city',
      state: 'CA',
      census_active: true,
    });
    const unsizedOffice = rowOffice(councilSlug, {
      jurisdiction_key: unitKey,
      district_key: 'tiger:place:0605010',
      office_type_id: 'city-council',
      title: 'Fixtureville City Council',
      seats: 1,
      body_size: null,
      placeholder: false,
      seat_count_known: false,
    });
    const unsizedRef = officeRef(councilSlug, {
      jurisdiction_kind: 'city',
      jurisdiction_key: unitKey,
      district_key: 'tiger:place:0605010',
      office_type_id: 'city-council',
      seats: 1,
      body_size: null,
    });
    await writeStageOutput(bucket, 's01-base', 'CA', {
      jurisdictions: [cityUnit],
    });
    await writeStageOutput(bucket, 's04-expand', 'CA', {
      offices: [unsizedOffice],
      [OFFICE_REFS_FILE]: [unsizedRef],
    });

    const fiveMembers = [
      ['District 1', 'Avery', 'Quill'],
      ['District 2', 'Blake', 'Marrow'],
      ['District 3', 'Casey', 'Birch'],
      ['District 4', 'Devon', 'Alder'],
      ['District 5', 'Emery', 'Cedar'],
    ] as const;

    const directoryRows: DirectoryRow[] = fiveMembers.map(([seat, first, last]) =>
      makeDirectoryRow({
        directory: 'ca-roster',
        unit: { state: 'CA', name: 'Fixtureville', kind: 'city', county: null },
        officeTitle: 'City Council',
        bodyName: 'City Council',
        seat,
        holder: {
          full: `${first} ${last}`,
          first,
          middle: null,
          last,
          suffix: null,
          nickname: null,
        },
        sourceUrl: 'https://admin.cdn.sos.ca.gov/ca-roster/2026/cities-towns.pdf',
        quote: `${first} ${last}, ${seat}`,
        readOn: '2026-11-26',
      }),
    );

    const rosters: LocalRosterDeps = {
      ...rosterDeps({ count: 0 }),
      bodies: () => Promise.resolve({ bodies: [], pages: new Map() }),
      directories: (): Promise<DirectoryRead[]> =>
        Promise.resolve([
          {
            kind: 'ok',
            directory: 'ca-roster',
            rows: directoryRows,
            counts: {
              rows: directoryRows.length,
              holders: directoryRows.length,
              documents: 1,
              droppedContact: 0,
              unread: 0,
            },
            refused: [],
            failed: [],
            unreadLines: [],
          },
        ]),
    };

    const stage = makeS09Local({
      loadDiscovery: () => Promise.resolve(discovery([])),
      budget: LOCAL_REQUEST_BUDGET,
      rosters,
    });
    const res = await runStage(stage, ctx, ['CA'], { dryRun: false });
    expect(res.exitCode).toBe(0);

    const holders = await rows(bucket, 'officeholders', BOfficeholderSchema, 'CA');
    const people = await rows(bucket, 'people', BPersonSchema, 'CA');
    expect(holders).toHaveLength(5);
    expect(holders.every((h) => h.office_key === councilSlug)).toBe(true);
    expect(holders.map((h) => h.seat_label).sort()).toEqual([
      'District 1',
      'District 2',
      'District 3',
      'District 4',
      'District 5',
    ]);
    expect(people.map((p) => p.name).sort()).toEqual([
      'Avery Quill',
      'Blake Marrow',
      'Casey Birch',
      'Devon Alder',
      'Emery Cedar',
    ]);
  });

  it('runHostPool polls up to 8 distinct hosts concurrently, serializes same-host tasks, and preserves result order', async () => {
    expect(LOCAL_DIRECTORY_HOSTS_IN_FLIGHT).toBe(8);
    const items = [
      { id: 'a1', host: 'h1.gov' },
      { id: 'a2', host: 'h1.gov' },
      ...Array.from({ length: 10 }, (_, i) => ({
        id: `d${String(i)}`,
        host: `host-${String(i)}.gov`,
      })),
    ];
    let activeTotal = 0;
    let maxActiveTotal = 0;
    const activeByHost = new Map<string, number>();
    let maxPerHost = 0;

    const out = await runHostPool(items, {
      maxInFlight: LOCAL_DIRECTORY_HOSTS_IN_FLIGHT,
      hostOf: (item) => item.host,
      run: async (item) => {
        activeTotal += 1;
        maxActiveTotal = Math.max(maxActiveTotal, activeTotal);
        const hostCount = (activeByHost.get(item.host) ?? 0) + 1;
        activeByHost.set(item.host, hostCount);
        maxPerHost = Math.max(maxPerHost, hostCount);
        await new Promise((resolve) => setTimeout(resolve, item.host === 'h1.gov' ? 15 : 10));
        activeByHost.set(item.host, (activeByHost.get(item.host) ?? 1) - 1);
        activeTotal -= 1;
        return item.id;
      },
    });

    expect(out).toEqual(items.map((item) => item.id));
    expect(maxActiveTotal).toBe(8);
    expect(maxPerHost).toBe(1);
  });

  it('withoutMoSosCountyRows omits Missouri SOS county rows while keeping statewide and judicial rows', () => {
    const read: DirectoryRead = {
      kind: 'ok',
      directory: 'mo-sos-roster',
      rows: [
        makeDirectoryRow({
          directory: 'mo-sos-roster',
          unit: { state: 'MO', name: 'Adair County', kind: 'county', county: null },
          officeTitle: 'Sheriff',
          holder: holderName('Avery Quill', 'Avery', 'Quill'),
          sourceUrl: 'https://www.sos.mo.gov/CMSImages/Publications/Roster2025.pdf',
          quote: 'Adair County | Sheriff | Avery Quill',
          readOn: '2026-12-25',
        }),
        makeDirectoryRow({
          directory: 'mo-sos-roster',
          unit: { state: 'MO', name: 'St. Louis', kind: 'city', county: null },
          officeTitle: 'Sheriff',
          holder: holderName('Blake Marrow', 'Blake', 'Marrow'),
          sourceUrl: 'https://www.sos.mo.gov/CMSImages/Publications/Roster2025.pdf',
          quote: 'St. Louis | Sheriff | Blake Marrow',
          readOn: '2026-12-25',
        }),
        makeDirectoryRow({
          directory: 'mo-sos-roster',
          unit: { state: 'MO', name: 'Adair County', kind: 'county', county: null },
          officeTitle: 'Associate Circuit Judge, Adair County',
          role: 'Associate Circuit Judge',
          holder: holderName('Casey Birch', 'Casey', 'Birch'),
          sourceUrl: 'https://www.sos.mo.gov/CMSImages/Publications/Roster2025.pdf',
          quote: 'Associate Circuit Judge, Adair County | Casey Birch',
          readOn: '2026-12-25',
        }),
        makeDirectoryRow({
          directory: 'mo-sos-roster',
          unit: { state: 'MO', name: 'Missouri', kind: null, county: null },
          officeTitle: 'Governor',
          role: 'Governor',
          holder: holderName('Devon Alder', 'Devon', 'Alder'),
          sourceUrl: 'https://www.sos.mo.gov/CMSImages/Publications/Roster2025.pdf',
          quote: 'Governor | Devon Alder',
          readOn: '2026-12-25',
        }),
      ],
      counts: { documents: 1, rows: 4, holders: 4, droppedContact: 0, unread: 0 },
      refused: [],
      failed: [],
      unreadLines: [],
    };
    const filtered = withoutMoSosCountyRows(read);
    expect(filtered.kind).toBe('ok');
    if (filtered.kind !== 'ok') return;
    expect(filtered.rows.map((r) => r.officeTitle)).toEqual([
      'Associate Circuit Judge, Adair County',
      'Governor',
    ]);
  });

  it('checkpoints non-TCEQ Texas directories before TCEQ water reports start and rotates water districts across nights without losing rows', async () => {
    const bucket = createMemoryBucket();
    const cityKey = 'census:481900';
    const cityOfficeSlug = 'tx-dallas-city-mayor';
    const cityUnit = rowJurisdiction(cityKey, {
      state: 'TX',
      kind: 'city',
      name: 'Dallas',
    });
    const cityOffice = rowOffice(cityOfficeSlug, {
      jurisdiction_key: cityKey,
      district_key: 'tiger:place:4819000',
      office_type_id: 'mayor',
      title: 'Dallas Mayor',
      placeholder: false,
      seats: 1,
      body_size: null,
    });
    const cityOfficeRef = officeRef(cityOfficeSlug, {
      jurisdiction_kind: 'city',
      jurisdiction_key: cityKey,
      district_key: 'tiger:place:4819000',
      office_type_id: 'mayor',
      seats: 1,
    });

    const mudUnits = [1, 2, 3, 4].map((idx) => {
      const unitKey = `census:48900${String(idx)}`;
      const slug = `tx-mud-${String(idx)}-board-of-directors`;
      return {
        districtNumber: `1000${String(idx)}`,
        districtName: `HARRIS COUNTY MUD ${String(idx)}`,
        unit: rowJurisdiction(unitKey, {
          state: 'TX',
          kind: 'special_district',
          name: `HARRIS COUNTY MUD ${String(idx)}`,
        }),
        office: rowOffice(slug, {
          jurisdiction_key: unitKey,
          district_key: `special:48900${String(idx)}`,
          office_type_id: 'special-district-board',
          title: `HARRIS COUNTY MUD ${String(idx)} Board of Directors`,
          placeholder: false,
          seats: 5,
          body_size: 5,
        }),
        ref: officeRef(slug, {
          jurisdiction_kind: 'special_district',
          jurisdiction_key: unitKey,
          district_key: `special:48900${String(idx)}`,
          office_type_id: 'special-district-board',
          seats: 5,
          body_size: 5,
        }),
      };
    });

    await writeStageOutput(bucket, 's01-base', 'TX', {
      jurisdictions: [cityUnit, ...mudUnits.map((m) => m.unit)],
    });
    await writeStageOutput(bucket, 's04-expand', 'TX', {
      offices: [cityOffice, ...mudUnits.map((m) => m.office)],
      [OFFICE_REFS_FILE]: [cityOfficeRef, ...mudUnits.map((m) => m.ref)],
    });

    // Valid TexasWaterSchema register (min 2,900 rows, >=2,200 Active, >=1 Inactive).
    const txWaterRegister: TexasWaterRow[] = [
      ...mudUnits.map((m) => ({
        county: 'HARRIS',
        district_number: m.districtNumber,
        distict_name: m.districtName,
        district_type: 'MUNICIPAL UTILITY DISTRICT',
        activity_status: 'Active' as const,
      })),
      ...Array.from({ length: 2196 }, (_, idx) => ({
        county: 'HARRIS',
        district_number: String(20_000 + idx),
        distict_name: `EXTRA ACTIVE MUD ${String(idx + 1)}`,
        district_type: 'MUNICIPAL UTILITY DISTRICT',
        activity_status: 'Active' as const,
      })),
      ...Array.from({ length: 700 }, (_, idx) => ({
        county: 'HARRIS',
        district_number: String(90_000 + idx),
        distict_name: `INACTIVE MUD ${String(idx + 1)}`,
        district_type: 'MUNICIPAL UTILITY DISTRICT',
        activity_status: 'Inactive' as const,
      })),
    ];

    const mudHtml = (districtNumber: string, holder: string) => `
      <table>
        <tr><td>District Name:</td><td>HARRIS COUNTY MUD ${districtNumber.slice(-1)}</td></tr>
        <tr><td>Primary County:</td><td>HARRIS</td></tr>
        <tr><td>Activity Status:</td><td>Active</td></tr>
        <tr><td>Type:</td><td>MUNICIPAL UTILITY DISTRICT</td></tr>
        <tr><td>Number of Directors:</td><td>5</td></tr>
      </table>
      <h3>Officials and Consultants:</h3>
      <table>
        <tr>
          <td>PRES</td>
          <td>${holder}, President</td>
          <td>Term Expires:</td><td>05/02/2028</td>
          <td>Way Chosen:</td><td>Elected</td>
        </tr>
      </table>
    `;

    const dallasRead = (readOn: string, holder: string): DirectoryRead => ({
      kind: 'ok',
      directory: 'tx-dallas-council',
      rows: [
        makeDirectoryRow({
          directory: 'tx-dallas-council',
          unit: { state: 'TX', name: 'Dallas', kind: 'city', county: null },
          officeTitle: 'Mayor',
          bodyName: 'City Council',
          holder: {
            full: holder,
            first: holder.split(' ')[0] ?? null,
            middle: null,
            last: holder.split(' ')[1] ?? null,
            suffix: null,
            nickname: null,
          },
          sourceUrl: 'https://dallascityhall.com/government/Pages/default.aspx',
          quote: `Mayor | ${holder}`,
          readOn,
        }),
      ],
      counts: { rows: 1, holders: 1, documents: 1, droppedContact: 0, unread: 0 },
      refused: [],
      failed: [],
      unreadLines: [],
    });

    const requestedByNight: string[][] = [];
    let checkpointSeenBeforeTceq: {
      readonly outcomes: Record<string, string>;
      readonly nonTceqRows: number;
      readonly priorTceqRows: number;
    } | null = null;

    const makeNightFetcher = (
      nightLog: string[],
      replyFor: (districtNumber: string) => { kind: 'html'; html: string } | { kind: 'error' },
    ) => {
      const base = scriptFetcher(bucket, () => undefined);
      return {
        ...base,
        async stream(
          req: FetchRequest,
          consume: (
            body: Readable,
            meta: {
              status: number;
              contentType: string | null;
              etag: string | null;
              lastModified: string | null;
              contentRange: string | null;
              contentLength: number | null;
            },
          ) => Promise<'done' | 'abort'>,
        ) {
          const districtNumber = new URL(req.url).searchParams.get('districtnumber') ?? '';
          nightLog.push(districtNumber);
          const reply = replyFor(districtNumber);
          if (reply.kind === 'error') {
            return {
              kind: 'streamed' as const,
              bytes: 0,
              finalUrl: req.url,
              status: 500,
              aborted: false,
            };
          }
          const bytes = Buffer.from(reply.html, 'utf8');
          await consume(Readable.from([bytes]), {
            status: 200,
            contentType: 'text/html',
            etag: null,
            lastModified: null,
            contentRange: null,
            contentLength: bytes.length,
          });
          return {
            kind: 'streamed' as const,
            bytes: bytes.length,
            finalUrl: req.url,
            status: 200,
            aborted: false,
          };
        },
      };
    };

    const directorNames: Readonly<Record<string, string>> = {
      '10001': 'JORDAN ALVAREZ',
      '10002': 'MORGAN REID',
      '10003': 'CASEY BROOKS',
      '10004': 'DEVON ALDER',
    };

    // Night 1 (2026-12-26): checkpoint must already contain tx-dallas-council BEFORE txWaterReports starts!
    const night1Requested: string[] = [];
    requestedByNight.push(night1Requested);
    const ctxNight1 = s09Context(
      bucket,
      makeNightFetcher(night1Requested, (num) => ({
        kind: 'html',
        html: mudHtml(num, directorNames[num] ?? 'EMERY CEDAR'),
      })),
      { now: '2026-12-26T03:17:00.000Z' },
    );
    const rostersNight1: LocalRosterDeps = {
      ...rosterDeps({ count: 0 }),
      refreshDays: ROSTER_REFRESH_DAYS,
      bodies: () => Promise.resolve({ bodies: [], pages: new Map() }),
      texasWater: () => Promise.resolve(txWaterRegister),
      txWaterMaxDistricts: 2,
      directories: (_ctx, _state, _skip, _units, _tax, _mi, _league, waterTargets) => {
        // Main non-TCEQ directories pass must not receive water targets when txWaterReports runs in Phase 2.
        expect(waterTargets).toEqual([]);
        return Promise.resolve([dallasRead('2026-12-26', 'Avery Quill')]);
      },
      txWaterReports: async (ctx, targets, opts) => {
        // Verify non-TCEQ Texas lists were ALREADY saved to bucket before TCEQ starts.
        const saved = await readRosterState(
          ctxNight1,
          'TX',
          'directories',
          StoredDirectoriesSchema,
        );
        checkpointSeenBeforeTceq =
          saved === null
            ? null
            : {
                outcomes: saved.payload.outcomes,
                nonTceqRows: saved.payload.rows.filter(
                  (r) => r.directory !== TX_TCEQ_WATER_REPORTS.key,
                ).length,
                priorTceqRows: saved.payload.rows.filter(
                  (r) => r.directory === TX_TCEQ_WATER_REPORTS.key,
                ).length,
              };
        return readTxTceqWaterReports(ctx, targets, opts);
      },
    };
    const stageNight1 = makeS09Local({
      loadDiscovery: () => Promise.resolve(discovery([])),
      budget: LOCAL_REQUEST_BUDGET,
      rosters: rostersNight1,
    });
    expect((await runStage(stageNight1, ctxNight1, ['TX'], { dryRun: false })).exitCode).toBe(0);

    expect(checkpointSeenBeforeTceq).toEqual({
      outcomes: { 'tx-dallas-council': 'ok' },
      nonTceqRows: 1,
      priorTceqRows: 0,
    });
    expect(night1Requested).toEqual(['10001', '10002']);

    const afterNight1 = await readRosterState(
      ctxNight1,
      'TX',
      'directories',
      StoredDirectoriesSchema,
    );
    expect(afterNight1?.payload.tx_water_checked_on).toEqual({
      '10001': '2026-12-26',
      '10002': '2026-12-26',
    });
    expect(
      afterNight1?.payload.rows
        .filter((r) => r.directory === TX_TCEQ_WATER_REPORTS.key)
        .map((r) => tceqDistrictNumberOfRow(r))
        .sort(),
    ).toEqual(['10001', '10002']);

    // Night 2 (2026-12-27): reads next 2 never-checked districts (10003, 10004) while keeping 10001 & 10002.
    const night2Requested: string[] = [];
    const ctxNight2 = s09Context(
      bucket,
      makeNightFetcher(night2Requested, (num) => ({
        kind: 'html',
        html: mudHtml(num, directorNames[num] ?? 'EMERY CEDAR'),
      })),
      { now: '2026-12-27T03:17:00.000Z' },
    );
    let night2CheckpointTceqRows = 0;
    const stageNight2 = makeS09Local({
      loadDiscovery: () => Promise.resolve(discovery([])),
      budget: LOCAL_REQUEST_BUDGET,
      rosters: {
        ...rosterDeps({ count: 0 }),
        refreshDays: ROSTER_REFRESH_DAYS,
        bodies: () => Promise.resolve({ bodies: [], pages: new Map() }),
        texasWater: () => Promise.resolve(txWaterRegister),
        txWaterMaxDistricts: 2,
        directories: () => Promise.resolve([dallasRead('2026-12-27', 'Avery Quill')]),
        txWaterReports: async (ctx, targets, opts) => {
          const saved = await readRosterState(
            ctxNight2,
            'TX',
            'directories',
            StoredDirectoriesSchema,
          );
          night2CheckpointTceqRows =
            saved?.payload.rows.filter((r) => r.directory === TX_TCEQ_WATER_REPORTS.key).length ??
            0;
          return readTxTceqWaterReports(ctx, targets, opts);
        },
      },
    });
    expect((await runStage(stageNight2, ctxNight2, ['TX'], { dryRun: false })).exitCode).toBe(0);

    // Checkpoint preserved Night 1's water rows alongside Night 2's fresh non-TCEQ Texas lists.
    expect(night2CheckpointTceqRows).toBe(2);
    expect(night2Requested).toEqual(['10003', '10004']);

    const afterNight2 = await readRosterState(
      ctxNight2,
      'TX',
      'directories',
      StoredDirectoriesSchema,
    );
    const night2WaterRows =
      afterNight2?.payload.rows.filter((r) => r.directory === TX_TCEQ_WATER_REPORTS.key) ?? [];
    expect(night2WaterRows.map((r) => tceqDistrictNumberOfRow(r)).sort()).toEqual([
      '10001',
      '10002',
      '10003',
      '10004',
    ]);
    expect(afterNight2?.payload.tx_water_checked_on).toEqual({
      '10001': '2026-12-26',
      '10002': '2026-12-26',
      '10003': '2026-12-27',
      '10004': '2026-12-27',
    });

    // Night 3 (2026-12-28): if TCEQ throws/interrupts completely, Night 3's fresh non-TCEQ Texas
    // directories AND all 4 prior water district rows are STILL safely saved in directories.json!
    const ctxNight3 = s09Context(
      bucket,
      scriptFetcher(bucket, () => undefined),
      { now: '2026-12-28T03:17:00.000Z' },
    );
    const stageNight3 = makeS09Local({
      loadDiscovery: () => Promise.resolve(discovery([])),
      budget: LOCAL_REQUEST_BUDGET,
      rosters: {
        ...rosterDeps({ count: 0 }),
        refreshDays: ROSTER_REFRESH_DAYS,
        bodies: () => Promise.resolve({ bodies: [], pages: new Map() }),
        texasWater: () => Promise.resolve(txWaterRegister),
        txWaterMaxDistricts: 2,
        directories: () => Promise.resolve([dallasRead('2026-12-28', 'Blake Marrow')]),
        txWaterReports: () => Promise.reject(new Error('simulated timeout')),
      },
    });
    expect((await runStage(stageNight3, ctxNight3, ['TX'], { dryRun: false })).exitCode).toBe(0);

    const afterNight3 = await readRosterState(
      ctxNight3,
      'TX',
      'directories',
      StoredDirectoriesSchema,
    );
    expect(afterNight3?.payload.outcomes['tx-dallas-council']).toBe('ok');
    expect(afterNight3?.payload.rows.find((r) => r.directory === 'tx-dallas-council')?.name).toBe(
      'Blake Marrow',
    );
    expect(
      afterNight3?.payload.rows
        .filter((r) => r.directory === TX_TCEQ_WATER_REPORTS.key)
        .map((r) => tceqDistrictNumberOfRow(r))
        .sort(),
    ).toEqual(['10001', '10002', '10003', '10004']);
    expect(afterNight3?.payload.retained_checks?.[TX_TCEQ_WATER_REPORTS.key]).toBe(
      '2026-12-27T03:17:00.000Z',
    );
    // Verify Night 3 stage output includes both the fresh non-TCEQ Dallas official and all 4
    // carried rolling-batch water district directors from Dec 26 and Dec 27.
    const night3People = await rows(bucket, 'people', BPersonSchema, 'TX');
    expect(night3People.map((p) => p.name).sort()).toEqual([
      'Blake Marrow',
      'Casey Brooks',
      'Devon Alder',
      'Jordan Alvarez',
      'Morgan Reid',
    ]);
    expect(tceqDistrictReportUrl('10001')).toContain('districtnumber=10001');
  });

  it('wires computeRecentTermStart and the Dec 31 prior page index in stage 9 so unchanged undated town pages are held back after handover', async () => {
    const bucket = createMemoryBucket();
    const townKey = 'census:279999';
    const councilSlug = 'mn-fixturetown-city-council';
    const townSite = 'https://www.fixturetown.example.gov/';
    const councilUrl = 'https://www.fixturetown.example.gov/council';
    const htmlOld =
      '<main><h1>City Council</h1><table><tr><th>Name</th><th>Title</th></tr><tr><td>Alice Adams</td><td>Council Member</td></tr></table></main>';
    const htmlNew =
      '<main><h1>City Council</h1><table><tr><th>Name</th><th>Title</th></tr><tr><td>Bob Baker</td><td>Council Member</td></tr></table></main>';
    const shaOld = createHash('sha256').update(htmlOld).digest('hex');
    const shaNew = createHash('sha256').update(htmlNew).digest('hex');
    await bucket.putBytes(
      bucketKeys.rawCache(shaOld, 'html'),
      Buffer.from(htmlOld, 'utf8'),
      'text/html',
    );
    await bucket.putBytes(
      bucketKeys.rawCache(shaNew, 'html'),
      Buffer.from(htmlNew, 'utf8'),
      'text/html',
    );

    const townUnit = rowJurisdiction(townKey, {
      state: 'MN',
      kind: 'city',
      name: 'Fixturetown',
    });
    const councilOffice = rowOffice(councilSlug, {
      jurisdiction_key: townKey,
      office_type_id: 'city-council',
      title: 'Fixturetown City Council Member',
      seats: 5,
      placeholder: false,
    });
    const councilRef = officeRef(councilSlug, {
      jurisdiction_key: townKey,
      jurisdiction_kind: 'city',
      office_type_id: 'city-council',
      seats: 5,
      term_start: { month: 1, day: 1, nth_weekday: null, year_offset: 1 },
    });
    const townBody: GoverningBodyRow = {
      unit_key: townKey,
      name: 'Fixturetown City Council',
      office_type_ids: ['city-council'],
      site: townSite,
      platform: 'other',
      pages: [{ url: councilUrl, role: 'members', page_kind: 'roster' }],
      found_via: 'unit_website',
      read_on: '2026-12-26',
      terms: { url: null, read_on: '2026-12-26', decision: 'no_terms_found' },
    };

    const novElection = BElectionSchema.parse({
      source_key: `election:${councilSlug}:2026-11-03:general`,
      office_key: councilSlug,
      election_date: '2026-11-03',
      kind: 'general',
      party: null,
      turnout_class: 'midterm_general',
      elects_outright: true,
      deadline_conflict: null,
      field_meta: {},
    });

    await writeStageOutput(bucket, 's01-base', 'MN', {
      jurisdictions: [townUnit],
    });
    await writeStageOutput(bucket, 's04-expand', 'MN', {
      offices: [councilOffice],
      [OFFICE_REFS_FILE]: [councilRef],
      elections: [novElection],
    });

    const dec31Row: PageIndexRow = {
      url: councilUrl,
      host: 'www.fixturetown.example.gov',
      jurisdiction_key: townKey,
      kind: 'html',
      status: 200,
      etag: null,
      last_modified: null,
      raw_sha256: shaOld,
      text_sha256: shaOld,
      fetched_at: '2026-12-31T06:00:00.000Z',
      checked_at: '2026-12-31T06:00:00.000Z',
      selected: true,
      reason: 'body',
    };
    await writePageIndex(bucket, 'MN', [dec31Row]);
    await ensurePageIndexSnapshot(bucket, '2026-12-31', 'MN');

    const makeStage = () =>
      makeS09Local({
        loadDiscovery: () => Promise.resolve(discovery([])),
        budget: LOCAL_REQUEST_BUDGET,
        rosters: {
          ...rosterDeps({ count: 0 }),
          refreshDays: ROSTER_REFRESH_DAYS,
          directories: () => Promise.resolve([]),
          bodies: async (ctx, st) => {
            const out = await LOCAL_ROSTERS.bodies(ctx, st);
            // Provide our fixture body alongside the real readPriorPageIndex + readBodyPages path.
            const realBodies = out.bodies.some((b) => b.unit_key === townBody.unit_key)
              ? out.bodies
              : [...out.bodies, townBody];
            const priorSnap = await readPageIndexSnapshot(ctx.bucket, '2026-12-31', st);
            const { readBodyPages } = await import('./local/bodies.ts');
            return {
              bodies: realBodies,
              pages: await readBodyPages(
                ctx,
                st,
                realBodies,
                priorSnap.size > 0 ? { priorIndex: priorSnap } : undefined,
              ),
            };
          },
        },
      });

    // Verify pure buildRecentTermStarts before vs after handover.
    expect(
      buildRecentTermStarts({
        offices: [councilOffice],
        refs: [councilRef],
        template: null,
        elections: [novElection],
        results: [],
        today: '2026-12-31',
      }).size,
    ).toBe(0);
    const afterHandoverStarts = buildRecentTermStarts({
      offices: [councilOffice],
      refs: [councilRef],
      template: null,
      elections: [novElection],
      results: [],
      today: '2027-01-05',
    });
    expect(afterHandoverStarts.get(councilSlug)).toEqual({
      electionDate: '2026-11-03',
      termStartsOn: '2027-01-01',
      enforcedOn: '2027-01-01',
    });

    // 1. On Jan 5, 2027 with the exact same HTML hash as Dec 31: unchanged undated page is HELD BACK!
    await writePageIndex(bucket, 'MN', [
      {
        ...dec31Row,
        fetched_at: '2027-01-05T06:00:00.000Z',
        checked_at: '2027-01-05T06:00:00.000Z',
      },
    ]);
    const ctxJan5Unchanged = s09Context(
      bucket,
      scriptFetcher(bucket, () => undefined),
      { now: '2027-01-05T12:00:00.000Z' },
    );
    expect(
      (await runStage(makeStage(), ctxJan5Unchanged, ['MN'], { dryRun: false })).exitCode,
    ).toBe(0);
    expect(await rows(bucket, 'officeholders', BOfficeholderSchema, 'MN')).toEqual([]);
    const heldListed = await rows(bucket, 'listed_holders', ListedHolderRowSchema, 'MN');
    expect(heldListed).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'Alice Adams',
          reason: 'awaiting_page_update',
        }),
      ]),
    );

    // 2. When certified stage 7 results confirm Alice Adams won on Nov 3, she IS seated even on an unchanged page.
    await writeStageOutput(bucket, 's07-results', 'MN', {
      results: [
        BResultSchema.parse({
          source_key: `result:${councilSlug}:2026-11-03:general`,
          office_key: councilSlug,
          election_key: novElection.source_key,
          election_date: '2026-11-03',
          kind: 'general',
          party: null,
          turnout_class: 'midterm_general',
          total_votes: 820,
          winner_votes: 512,
          margin_votes: 204,
          contested: true,
          certified: true,
          source_url: 'https://electionresults.sos.mn.gov/20261103',
          checked_at: '2026-12-01T12:00:00.000Z',
          candidates: [
            { name: 'Alice Adams', party: null, votes: 512, winner: true },
            { name: 'Chris Candidate', party: null, votes: 308, winner: false },
          ],
        }),
      ],
    });
    expect(
      (await runStage(makeStage(), ctxJan5Unchanged, ['MN'], { dryRun: false })).exitCode,
    ).toBe(0);
    expect((await rows(bucket, 'people', BPersonSchema, 'MN')).map((p) => p.name)).toEqual([
      'Alice Adams',
    ]);

    // 3. Without certified results, once the page HTML hash changes after Jan 1, the new member IS seated.
    await writeStageOutput(bucket, 's07-results', 'MN', { results: [] });
    await writePageIndex(bucket, 'MN', [
      {
        ...dec31Row,
        raw_sha256: shaNew,
        text_sha256: shaNew,
        fetched_at: '2027-01-06T06:00:00.000Z',
        checked_at: '2027-01-06T06:00:00.000Z',
      },
    ]);
    const ctxJan6Changed = s09Context(
      bucket,
      scriptFetcher(bucket, () => undefined),
      { now: '2027-01-06T12:00:00.000Z' },
    );
    expect((await runStage(makeStage(), ctxJan6Changed, ['MN'], { dryRun: false })).exitCode).toBe(
      0,
    );
    expect((await rows(bucket, 'people', BPersonSchema, 'MN')).map((p) => p.name)).toEqual([
      'Bob Baker',
    ]);
  });

  it('wires WA PDC personKeyChanges through stage 9 via joinWaPdcPersonKeys so turned Last, First people keep their existing key and slug', async () => {
    const bucket = createMemoryBucket();
    const cityKey = 'census:539999';
    const councilSlug = 'wa-fixtureville-city-council-position-2';
    const cityUnit = rowJurisdiction(cityKey, {
      state: 'WA',
      kind: 'city',
      name: 'Fixtureville',
    });
    const councilOffice = rowOffice(councilSlug, {
      jurisdiction_key: cityKey,
      office_type_id: 'city-council',
      title: 'Fixtureville City Council Member, Position 2',
      seats: 1,
      placeholder: false,
    });
    const councilRef = officeRef(councilSlug, {
      jurisdiction_key: cityKey,
      jurisdiction_kind: 'city',
      office_type_id: 'city-council',
      seats: 1,
    });
    await writeStageOutput(bucket, 's01-base', 'WA', {
      jurisdictions: [cityUnit],
    });
    await writeStageOutput(bucket, 's04-expand', 'WA', {
      offices: [councilOffice],
      [OFFICE_REFS_FILE]: [councilRef],
    });

    // Seed prior run's person stored under the reversed name key (`parshley e`).
    const oldPersonKey = `roster:${councilSlug}:parshley e`;
    const oldSlug = 'parshley-dorothy-e';
    await writeStageOutput(bucket, 's09-local', 'WA', {
      people: [
        BPersonSchema.parse({
          source_key: oldPersonKey,
          slug: oldSlug,
          name: 'PARSHLEY DOROTHY E',
          first_name: 'PARSHLEY',
          middle_name: 'DOROTHY',
          last_name: 'E',
          suffix: null,
          party: null,
          photo: null,
          website: null,
          roster_only: false,
          origin: { created_by: 'bundle', key: oldPersonKey, datasets: ['crawl'] },
        }),
      ],
      officeholders: [
        BOfficeholderSchema.parse({
          source_key: `${councilSlug}|${oldPersonKey}|`,
          office_key: councilSlug,
          person_key: oldPersonKey,
          seat_label: 'Position 2',
          since: null,
          until: null,
          term_end: null,
          seat_up_next: null,
          term_limited: null,
          not_running: null,
          cash_on_hand_cents: null,
          cash_as_of: null,
          cash_source_url: null,
          field_meta: {
            person: {
              source_url:
                'https://my.pdc.wa.gov/public/registrations/financial-affairs-disclosure#500001',
              quote: 'F-1 #500001',
              confidence: 'medium',
              checked_at: '2026-12-20T00:00:00.000Z',
            },
          },
        }),
      ],
    });

    const waPdcRead: DirectoryRead = {
      kind: 'ok',
      directory: WA_PDC_OFFICIALS.key,
      rows: [
        makeDirectoryRow({
          directory: WA_PDC_OFFICIALS.key,
          unit: { state: 'WA', kind: 'city', name: 'Fixtureville', county: null },
          officeTitle: 'City Council Member',
          bodyName: 'City Council',
          seat: 'Position 2',
          holder: {
            full: 'Dorothy E Parshley',
            first: 'Dorothy',
            middle: 'E',
            last: 'Parshley',
            suffix: null,
            nickname: null,
          },
          sourceUrl:
            'https://my.pdc.wa.gov/public/registrations/financial-affairs-disclosure#500001',
          quote:
            'F-1 #500001 | City Council Member | Fixtureville | Position 2 | Dorothy E Parshley',
          readOn: '2026-12-27',
        }),
      ],
      counts: { documents: 2, rows: 1, holders: 1, droppedContact: 0, unread: 0 },
      refused: [],
      failed: [],
      unreadLines: [],
      personKeyChanges: [
        {
          personId: 'P-501',
          oldName: 'PARSHLEY DOROTHY E',
          newName: 'Dorothy E Parshley',
          oldNameKey: 'parshley e',
          newNameKey: 'dorothy parshley',
        },
      ],
    };

    const ctx = s09Context(
      bucket,
      scriptFetcher(bucket, () => undefined),
      { now: '2026-12-27T12:00:00.000Z' },
    );
    const stage = makeS09Local({
      loadDiscovery: () => Promise.resolve(discovery([])),
      budget: LOCAL_REQUEST_BUDGET,
      rosters: {
        ...rosterDeps({ count: 0 }),
        refreshDays: ROSTER_REFRESH_DAYS,
        bodies: () => Promise.resolve({ bodies: [], pages: new Map() }),
        directories: () => Promise.resolve([waPdcRead]),
      },
    });
    expect((await runStage(stage, ctx, ['WA'], { dryRun: false })).exitCode).toBe(0);

    const outPeople = await rows(bucket, 'people', BPersonSchema, 'WA');
    expect(outPeople).toHaveLength(1);
    expect(outPeople[0]).toMatchObject({
      source_key: oldPersonKey,
      slug: oldSlug,
      name: 'Dorothy E Parshley',
      first_name: 'Dorothy',
      last_name: 'Parshley',
    });

    const outHolders = await rows(bucket, 'officeholders', BOfficeholderSchema, 'WA');
    expect(outHolders).toHaveLength(1);
    expect(outHolders[0]?.person_key).toBe(oldPersonKey);

    // Persisted in StoredDirectories so cached runs retain the person key joins.
    const storedDirs = await readRosterState(ctx, 'WA', 'directories', StoredDirectoriesSchema);
    expect(storedDirs?.payload.person_key_changes?.[WA_PDC_OFFICIALS.key]).toEqual([
      {
        person_id: 'P-501',
        old_name: 'PARSHLEY DOROTHY E',
        new_name: 'Dorothy E Parshley',
        old_name_key: 'parshley e',
        new_name_key: 'dorothy parshley',
      },
    ]);
  });

  it('reconciles wa-scheduled-races against wa-pdc-officials seat-by-seat by later first day in stage 9', async () => {
    const bucket = createMemoryBucket();
    const cityKey = 'census:539998';
    const councilSlug = 'wa-riverbend-city-council';
    const cityUnit = rowJurisdiction(cityKey, {
      state: 'WA',
      kind: 'city',
      name: 'Riverbend',
    });
    const councilOffice = rowOffice(councilSlug, {
      jurisdiction_key: cityKey,
      office_type_id: 'city-council',
      title: 'Riverbend City Council',
      seats: 4,
      placeholder: false,
    });
    const councilRef = officeRef(councilSlug, {
      jurisdiction_key: cityKey,
      jurisdiction_kind: 'city',
      office_type_id: 'city-council',
      seats: 4,
    });
    await writeStageOutput(bucket, 's01-base', 'WA', {
      jurisdictions: [cityUnit],
    });
    await writeStageOutput(bucket, 's04-expand', 'WA', {
      offices: [councilOffice],
      [OFFICE_REFS_FILE]: [councilRef],
    });

    // Direct helper check: 1 agreed, 1 race_list_wins, 1 disclosure_wins, 1 needs_site_check.
    const direct = reconcileWaRaceListAndDisclosureHoldings(
      [
        {
          kind: 'directory',
          directory: WA_RACE_LIST.key,
          officeKey: councilSlug,
          name: 'Jordan T. Ellis',
          seatLabel: 'Position 1',
          since: '2024-01-01',
        },
        {
          kind: 'directory',
          directory: WA_PDC_OFFICIALS.key,
          officeKey: councilSlug,
          name: 'Jordan Ellis',
          seatLabel: 'Position 1',
          since: '2024-01-01',
        },
        {
          kind: 'directory',
          directory: WA_RACE_LIST.key,
          officeKey: councilSlug,
          name: 'Morgan Hale',
          seatLabel: 'Position 2',
          since: '2026-01-01',
        },
        {
          kind: 'directory',
          directory: WA_PDC_OFFICIALS.key,
          officeKey: councilSlug,
          name: 'Former Member',
          seatLabel: 'Position 2',
          since: '2022-01-01',
        },
        {
          kind: 'directory',
          directory: WA_RACE_LIST.key,
          officeKey: councilSlug,
          name: 'Resigned Member',
          seatLabel: 'Position 3',
          since: '2024-01-01',
        },
        {
          kind: 'directory',
          directory: WA_PDC_OFFICIALS.key,
          officeKey: councilSlug,
          name: 'Midterm Appointee',
          seatLabel: 'Position 3',
          since: '2026-04-15',
        },
        {
          kind: 'directory',
          directory: WA_RACE_LIST.key,
          officeKey: councilSlug,
          name: 'Tied Race',
          seatLabel: 'Position 4',
          since: '2026-01-01',
        },
        {
          kind: 'directory',
          directory: WA_PDC_OFFICIALS.key,
          officeKey: councilSlug,
          name: 'Tied Disclosure',
          seatLabel: 'Position 4',
          since: '2026-01-01',
        },
      ],
      new Map([[councilSlug, 4]]),
    );
    expect({
      agreed: direct.agreed,
      raceListWins: direct.raceListWins,
      disclosureWins: direct.disclosureWins,
      needsSiteCheck: direct.needsSiteCheck,
    }).toEqual({
      agreed: 1,
      raceListWins: 1,
      disclosureWins: 1,
      needsSiteCheck: 1,
    });
    expect(direct.holdings.map((h) => [h.directory, h.seatLabel, h.name])).toEqual([
      [WA_RACE_LIST.key, 'Position 1', 'Jordan T. Ellis'],
      [WA_PDC_OFFICIALS.key, 'Position 1', 'Jordan Ellis'],
      [WA_RACE_LIST.key, 'Position 2', 'Morgan Hale'],
      [WA_PDC_OFFICIALS.key, 'Position 3', 'Midterm Appointee'],
    ]);

    // Nickname vs formal-name spellings on the same seat agree and keep ONE row so downstream
    // mergeRosterHolders never treats Mike Holloway and Michael Holloway as two distinct people.
    // Short & Full / Unexpired races with no first day beat older disclosure rows (<= last vote),
    // and compound Ward + Position labels reconcile cleanly.
    const mayorSlug = 'wa-riverbend-mayor';
    const wardCouncilSlug = 'wa-riverbend-ward-council';
    const nicknameAndShort = reconcileWaRaceListAndDisclosureHoldings(
      [
        {
          kind: 'directory',
          directory: WA_RACE_LIST.key,
          officeKey: mayorSlug,
          name: 'Mike Holloway',
          first: 'Mike',
          last: 'Holloway',
          seatLabel: null,
          since: '2024-01-01',
        },
        {
          kind: 'directory',
          directory: WA_PDC_OFFICIALS.key,
          officeKey: mayorSlug,
          name: 'Michael Holloway',
          first: 'Michael',
          last: 'Holloway',
          seatLabel: null,
          since: '2024-01-01',
        },
        {
          kind: 'directory',
          directory: WA_RACE_LIST.key,
          officeKey: wardCouncilSlug,
          name: 'Avery Appointee',
          first: 'Avery',
          last: 'Appointee',
          seatLabel: 'Ward 1 Position 1',
          since: null,
          proof: {
            quote:
              'City of Riverbend | Council Ward 1 Position 1 | 4-year Short & Full term, Nonpartisan | Avery Appointee',
            checked_at: '2026-12-28T00:00:00.000Z',
          },
        },
        {
          kind: 'directory',
          directory: WA_PDC_OFFICIALS.key,
          officeKey: wardCouncilSlug,
          name: 'Departed Incumbent',
          first: 'Departed',
          last: 'Incumbent',
          seatLabel: 'Ward 01, Pos. #1',
          since: '2024-01-01',
        },
        {
          kind: 'directory',
          directory: WA_RACE_LIST.key,
          officeKey: wardCouncilSlug,
          name: 'Blair Appointee',
          first: 'Blair',
          last: 'Appointee',
          seatLabel: 'Ward 2 Position 1',
          since: null,
          proof: {
            quote:
              'City of Riverbend | Council Ward 2 Position 1 | 2-year Unexpired term, Nonpartisan | Blair Appointee',
            checked_at: '2026-12-28T00:00:00.000Z',
          },
        },
        {
          kind: 'directory',
          directory: WA_PDC_OFFICIALS.key,
          officeKey: wardCouncilSlug,
          name: 'Midyear Appointee',
          first: 'Midyear',
          last: 'Appointee',
          seatLabel: 'Ward 2 Position 1',
          since: '2026-07-15',
        },
      ],
      new Map([
        [mayorSlug, 1],
        [wardCouncilSlug, 6],
      ]),
      '2026-12-28',
    );
    expect({
      agreed: nicknameAndShort.agreed,
      raceListWins: nicknameAndShort.raceListWins,
      disclosureWins: nicknameAndShort.disclosureWins,
      needsSiteCheck: nicknameAndShort.needsSiteCheck,
    }).toEqual({
      agreed: 1,
      raceListWins: 1,
      disclosureWins: 0,
      needsSiteCheck: 1,
    });
    expect(nicknameAndShort.holdings.map((h) => [h.officeKey, h.directory, h.name])).toEqual([
      [mayorSlug, WA_PDC_OFFICIALS.key, 'Michael Holloway'],
      [wardCouncilSlug, WA_RACE_LIST.key, 'Avery Appointee'],
    ]);

    // End-to-end stage 9 run: race list + PDC reconcile seat-by-seat so Position 1 corroborates
    // to high confidence, Position 2 keeps the 2026 race-list winner, Position 3 keeps the later
    // PDC appointee, and Position 4 is held for site check without dropping Positions 1-3.
    const waRaceRead: DirectoryRead = {
      kind: 'ok',
      directory: WA_RACE_LIST.key,
      rows: [
        makeDirectoryRow({
          directory: WA_RACE_LIST.key,
          unit: { state: 'WA', kind: 'city', name: 'Riverbend', county: null },
          officeTitle: 'Council Position 1',
          seat: 'Position 1',
          holder: {
            full: 'Jordan T. Ellis',
            first: 'Jordan',
            middle: 'T.',
            last: 'Ellis',
            suffix: null,
            nickname: null,
          },
          termStart: '2024-01-01',
          termEnd: '2027-12-31',
          sourceUrl: 'https://voter.votewa.gov/ScheduledRaces.aspx?y=2027',
          quote: 'City of Riverbend | Council Position 1 | Jordan T. Ellis',
          readOn: '2026-12-27',
        }),
        makeDirectoryRow({
          directory: WA_RACE_LIST.key,
          unit: { state: 'WA', kind: 'city', name: 'Riverbend', county: null },
          officeTitle: 'Council Position 2',
          seat: 'Position 2',
          holder: {
            full: 'Morgan Hale',
            first: 'Morgan',
            middle: null,
            last: 'Hale',
            suffix: null,
            nickname: null,
          },
          termStart: '2026-01-01',
          termEnd: '2029-12-31',
          sourceUrl: 'https://voter.votewa.gov/ScheduledRaces.aspx?y=2029',
          quote: 'City of Riverbend | Council Position 2 | Morgan Hale',
          readOn: '2026-12-27',
        }),
        makeDirectoryRow({
          directory: WA_RACE_LIST.key,
          unit: { state: 'WA', kind: 'city', name: 'Riverbend', county: null },
          officeTitle: 'Council Position 3',
          seat: 'Position 3',
          holder: {
            full: 'Resigned Member',
            first: 'Resigned',
            middle: null,
            last: 'Member',
            suffix: null,
            nickname: null,
          },
          termStart: '2024-01-01',
          termEnd: '2027-12-31',
          sourceUrl: 'https://voter.votewa.gov/ScheduledRaces.aspx?y=2027',
          quote: 'City of Riverbend | Council Position 3 | Resigned Member',
          readOn: '2026-12-27',
        }),
        makeDirectoryRow({
          directory: WA_RACE_LIST.key,
          unit: { state: 'WA', kind: 'city', name: 'Riverbend', county: null },
          officeTitle: 'Council Position 4',
          seat: 'Position 4',
          holder: {
            full: 'Tied Race',
            first: 'Tied',
            middle: null,
            last: 'Race',
            suffix: null,
            nickname: null,
          },
          termStart: '2026-01-01',
          termEnd: '2029-12-31',
          sourceUrl: 'https://voter.votewa.gov/ScheduledRaces.aspx?y=2029',
          quote: 'City of Riverbend | Council Position 4 | Tied Race',
          readOn: '2026-12-27',
        }),
      ],
      counts: { documents: 2, rows: 4, holders: 4, droppedContact: 0, unread: 0 },
      refused: [],
      failed: [],
      unreadLines: [],
    };
    const waPdcRead: DirectoryRead = {
      kind: 'ok',
      directory: WA_PDC_OFFICIALS.key,
      rows: [
        makeDirectoryRow({
          directory: WA_PDC_OFFICIALS.key,
          unit: { state: 'WA', kind: 'city', name: 'Riverbend', county: null },
          officeTitle: 'City Council Member',
          bodyName: 'City Council',
          seat: 'Position 1',
          holder: {
            full: 'Jordan Ellis',
            first: 'Jordan',
            middle: null,
            last: 'Ellis',
            suffix: null,
            nickname: null,
          },
          termStart: '2024-01-01',
          sourceUrl:
            'https://my.pdc.wa.gov/public/registrations/financial-affairs-disclosure#600001',
          quote: 'F-1 #600001 | City Council Member | Riverbend | Position 1 | Jordan Ellis',
          readOn: '2026-12-27',
        }),
        makeDirectoryRow({
          directory: WA_PDC_OFFICIALS.key,
          unit: { state: 'WA', kind: 'city', name: 'Riverbend', county: null },
          officeTitle: 'City Council Member',
          bodyName: 'City Council',
          seat: 'Position 2',
          holder: {
            full: 'Former Member',
            first: 'Former',
            middle: null,
            last: 'Member',
            suffix: null,
            nickname: null,
          },
          termStart: '2022-01-01',
          sourceUrl:
            'https://my.pdc.wa.gov/public/registrations/financial-affairs-disclosure#600002',
          quote: 'F-1 #600002 | City Council Member | Riverbend | Position 2 | Former Member',
          readOn: '2026-12-27',
        }),
        makeDirectoryRow({
          directory: WA_PDC_OFFICIALS.key,
          unit: { state: 'WA', kind: 'city', name: 'Riverbend', county: null },
          officeTitle: 'City Council Member',
          bodyName: 'City Council',
          seat: 'Position 3',
          holder: {
            full: 'Midterm Appointee',
            first: 'Midterm',
            middle: null,
            last: 'Appointee',
            suffix: null,
            nickname: null,
          },
          termStart: '2026-04-15',
          sourceUrl:
            'https://my.pdc.wa.gov/public/registrations/financial-affairs-disclosure#600003',
          quote: 'F-1 #600003 | City Council Member | Riverbend | Position 3 | Midterm Appointee',
          readOn: '2026-12-27',
        }),
        makeDirectoryRow({
          directory: WA_PDC_OFFICIALS.key,
          unit: { state: 'WA', kind: 'city', name: 'Riverbend', county: null },
          officeTitle: 'City Council Member',
          bodyName: 'City Council',
          seat: 'Position 4',
          holder: {
            full: 'Tied Disclosure',
            first: 'Tied',
            middle: null,
            last: 'Disclosure',
            suffix: null,
            nickname: null,
          },
          termStart: '2026-01-01',
          sourceUrl:
            'https://my.pdc.wa.gov/public/registrations/financial-affairs-disclosure#600004',
          quote: 'F-1 #600004 | City Council Member | Riverbend | Position 4 | Tied Disclosure',
          readOn: '2026-12-27',
        }),
      ],
      counts: { documents: 1, rows: 4, holders: 4, droppedContact: 0, unread: 0 },
      refused: [],
      failed: [],
      unreadLines: [],
    };

    const ctx = s09Context(
      bucket,
      scriptFetcher(bucket, () => undefined),
      { now: '2026-12-27T12:00:00.000Z' },
    );
    const stage = makeS09Local({
      loadDiscovery: () => Promise.resolve(discovery([])),
      budget: LOCAL_REQUEST_BUDGET,
      rosters: {
        ...rosterDeps({ count: 0 }),
        refreshDays: ROSTER_REFRESH_DAYS,
        bodies: () => Promise.resolve({ bodies: [], pages: new Map() }),
        directories: () => Promise.resolve([waRaceRead, waPdcRead]),
      },
    });
    expect((await runStage(stage, ctx, ['WA'], { dryRun: false })).exitCode).toBe(0);

    const outPeople = await rows(bucket, 'people', BPersonSchema, 'WA');
    const peopleByKey = new Map(outPeople.map((p) => [p.source_key, p.name]));
    const outHolders = await rows(bucket, 'officeholders', BOfficeholderSchema, 'WA');
    const seated = outHolders
      .map((h) => [
        h.seat_label,
        peopleByKey.get(h.person_key) ?? null,
        h.field_meta['person']?.confidence ?? null,
      ])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    expect(seated).toEqual([
      ['Position 1', 'Jordan T. Ellis', 'high'],
      ['Position 2', 'Morgan Hale', 'medium'],
      ['Position 3', 'Midterm Appointee', 'medium'],
    ]);
  });

  it('places New York town council, board member, and trustee rows onto the council office and only supervisor onto the 1-seat supervisor', () => {
    const montgomery = rowJurisdiction('census:360570', {
      state: 'NY',
      kind: 'county',
      name: 'Montgomery County',
    });
    const minden = rowJurisdiction('census:360571', {
      state: 'NY',
      kind: 'township',
      name: 'Minden town',
      parent_key: montgomery.source_key,
    });
    const palatine = rowJurisdiction('census:360572', {
      state: 'NY',
      kind: 'township',
      name: 'Palatine town',
      parent_key: montgomery.source_key,
    });

    const mindenSupervisor = rowOffice('ny-minden-town-supervisor', {
      jurisdiction_key: minden.source_key,
      district_key: 'tiger:cousub:3605747592',
      office_type_id: 'township-board',
      title: 'Minden town Supervisor',
      seats: 1,
      placeholder: false,
    });
    const mindenCouncil = rowOffice('ny-minden-town-council', {
      jurisdiction_key: minden.source_key,
      district_key: 'tiger:cousub:3605747592',
      office_type_id: 'city-council',
      title: 'Minden town Council',
      seats: 1,
      placeholder: false,
      seat_count_known: false,
    });
    const mindenClerk = rowOffice('ny-minden-town-clerk', {
      jurisdiction_key: minden.source_key,
      district_key: 'tiger:cousub:3605747592',
      office_type_id: 'township-officer',
      title: 'Minden town Clerk',
      seats: 1,
      placeholder: false,
    });
    const palatineSupervisor = rowOffice('ny-palatine-town-supervisor', {
      jurisdiction_key: palatine.source_key,
      district_key: 'tiger:cousub:3605756143',
      office_type_id: 'township-board',
      title: 'Palatine town Supervisor',
      seats: 1,
      placeholder: false,
    });
    const palatineCouncil = rowOffice('ny-palatine-town-council', {
      jurisdiction_key: palatine.source_key,
      district_key: 'tiger:cousub:3605756143',
      office_type_id: 'city-council',
      title: 'Palatine town Council',
      seats: 4,
      body_size: 4,
      placeholder: false,
    });
    const palatineHighway = rowOffice('ny-palatine-town-highway', {
      jurisdiction_key: palatine.source_key,
      district_key: 'tiger:cousub:3605756143',
      office_type_id: 'township-officer',
      title: 'Palatine town Superintendent of Highways',
      seats: 1,
      placeholder: false,
    });

    const nyOffices = [
      mindenSupervisor,
      mindenCouncil,
      mindenClerk,
      palatineSupervisor,
      palatineCouncil,
      palatineHighway,
    ];
    const nyRefs = nyOffices.map((o) =>
      officeRef(o.source_key, {
        jurisdiction_kind: 'township',
        jurisdiction_key: o.jurisdiction_key,
        district_key: o.district_key,
        office_type_id: o.office_type_id,
        seats: o.seats,
      }),
    );

    const nyRow = (
      townName: string,
      officeTitle: string,
      bodyName: string | null,
      first: string,
      last: string,
    ) =>
      directoryHolderOf(
        makeDirectoryRow({
          directory: 'ny-montgomery-officials',
          unit: { state: 'NY', county: 'Montgomery', kind: 'town', name: townName },
          officeTitle,
          bodyName,
          holder: {
            full: `${first} ${last}`,
            first,
            middle: null,
            last,
            suffix: null,
            nickname: null,
          },
          sourceUrl: 'https://www.montgomerycountyny.gov/documents/government/Directory.pdf',
          quote: `${townName} | ${officeTitle} | ${first} ${last}`,
          readOn: '2026-12-26',
        }),
      );

    const placed = placeDirectoryRows({
      rows: [
        nyRow('Minden', 'Town Supervisor', 'Town Board', 'Alice', 'Alder'),
        nyRow('Minden', 'Deputy Supervisor', 'Town Board', 'Bryn', 'Birch'),
        nyRow('Minden', 'Council Member', 'Town Board', 'Carl', 'Cedar'),
        nyRow('Minden', 'Councilman', null, 'Dana', 'Dogwood'),
        nyRow('Minden', 'Councilperson', 'Town Board', 'Evan', 'Elm'),
        nyRow('Minden', 'Town Board Member', null, 'Faye', 'Fir'),
        nyRow('Minden', 'Town Clerk', null, 'Gale', 'Grove'),
        nyRow('Palatine', 'Supervisor', null, 'Hope', 'Hazel'),
        nyRow('Palatine', 'Trustee', 'Town Board', 'Ivan', 'Ivy'),
        nyRow('Palatine', 'Town Councilmember', 'Town Board', 'Jules', 'Juniper'),
        nyRow('Palatine', 'Councilman', 'Town Board', 'Kira', 'Kestrel'),
        nyRow('Palatine', 'Town Board Member', 'Town Board', 'Liam', 'Linden'),
        nyRow('Palatine', 'Highway Superintendent', null, 'Mona', 'Maple'),
      ].filter((r): r is NonNullable<typeof r> => r !== null),
      units: [montgomery, minden, palatine],
      offices: nyOffices.map(bodyOfficeOf),
      refs: nyRefs,
      records: new Map(nyOffices.map((o) => [o.source_key, o])),
      checkedAt: '2026-12-26T12:00:00.000Z',
      today: '2026-12-26',
    });

    expect(placed.holdings.map((h) => [h.officeKey, h.name])).toEqual([
      ['ny-minden-town-supervisor', 'Alice Alder'],
      ['ny-minden-town-council', 'Carl Cedar'],
      ['ny-minden-town-council', 'Dana Dogwood'],
      ['ny-minden-town-council', 'Evan Elm'],
      ['ny-minden-town-council', 'Faye Fir'],
      ['ny-minden-town-clerk', 'Gale Grove'],
      ['ny-palatine-town-supervisor', 'Hope Hazel'],
      ['ny-palatine-town-council', 'Ivan Ivy'],
      ['ny-palatine-town-council', 'Jules Juniper'],
      ['ny-palatine-town-council', 'Kira Kestrel'],
      ['ny-palatine-town-council', 'Liam Linden'],
      ['ny-palatine-town-highway', 'Mona Maple'],
    ]);

    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: placed.holdings,
      seats: new Map(nyOffices.map((o) => [o.source_key, o.seats])),
      placeholderBodies: new Set([mindenCouncil.source_key]),
      derived: [],
    });
    expect(merged.counts['roster_over_seats']).toBe(0);
    const byOffice = new Map<string, string[]>();
    const nameByPerson = new Map(merged.people.map((p) => [p.source_key, p.name]));
    for (const oh of merged.officeholders) {
      const list = byOffice.get(oh.office_key) ?? [];
      list.push(nameByPerson.get(oh.person_key) ?? '');
      byOffice.set(oh.office_key, list);
    }
    expect(byOffice.get('ny-minden-town-supervisor')).toEqual(['Alice Alder']);
    expect(byOffice.get('ny-minden-town-council')?.sort()).toEqual([
      'Carl Cedar',
      'Dana Dogwood',
      'Evan Elm',
      'Faye Fir',
    ]);
    expect(byOffice.get('ny-minden-town-clerk')).toEqual(['Gale Grove']);
    expect(byOffice.get('ny-palatine-town-supervisor')).toEqual(['Hope Hazel']);
    expect(byOffice.get('ny-palatine-town-council')?.sort()).toEqual([
      'Ivan Ivy',
      'Jules Juniper',
      'Kira Kestrel',
      'Liam Linden',
    ]);
    expect(byOffice.get('ny-palatine-town-highway')).toEqual(['Mona Maple']);
  });

  it('places Indiana and Missouri township Trustees onto the 1-seat trustee office and Board Members onto the township board without cross-contamination', () => {
    const hamilton = rowJurisdiction('census:180570', {
      state: 'IN',
      kind: 'county',
      name: 'Hamilton County',
    });
    const washington = rowJurisdiction('census:180571', {
      state: 'IN',
      kind: 'township',
      name: 'Washington township',
      parent_key: hamilton.source_key,
    });
    const inTrustee = rowOffice('in-hamilton-washington-trustee', {
      jurisdiction_key: washington.source_key,
      district_key: 'tiger:cousub:1805780612',
      office_type_id: 'township-officer',
      title: 'Washington township Trustee',
      seats: 1,
      placeholder: false,
    });
    const inBoard = rowOffice('in-hamilton-washington-board', {
      jurisdiction_key: washington.source_key,
      district_key: 'tiger:cousub:1805780612',
      office_type_id: 'township-board',
      title: 'Washington township Board',
      seats: 3,
      body_size: 3,
      placeholder: false,
    });

    const bates = rowJurisdiction('census:290130', {
      state: 'MO',
      kind: 'county',
      name: 'Bates County',
    });
    const boone = rowJurisdiction('census:290131', {
      state: 'MO',
      kind: 'township',
      name: 'Boone township',
      parent_key: bates.source_key,
    });
    const moTrustee = rowOffice('mo-bates-boone-trustee', {
      jurisdiction_key: boone.source_key,
      district_key: 'tiger:cousub:2901307210',
      office_type_id: 'township-officer',
      title: 'Boone township Trustee and Treasurer',
      seats: 1,
      placeholder: false,
    });
    const moClerk = rowOffice('mo-bates-boone-clerk', {
      jurisdiction_key: boone.source_key,
      district_key: 'tiger:cousub:2901307210',
      office_type_id: 'township-officer',
      title: 'Boone township Clerk',
      seats: 1,
      placeholder: false,
    });
    const moBoard = rowOffice('mo-bates-boone-board', {
      jurisdiction_key: boone.source_key,
      district_key: 'tiger:cousub:2901307210',
      office_type_id: 'township-board',
      title: 'Boone township Board Members',
      seats: 2,
      body_size: 2,
      placeholder: false,
    });

    const twpOffices = [inTrustee, inBoard, moTrustee, moClerk, moBoard];
    const twpRefs = twpOffices.map((o) =>
      officeRef(o.source_key, {
        jurisdiction_kind: 'township',
        jurisdiction_key: o.jurisdiction_key,
        district_key: o.district_key,
        office_type_id: o.office_type_id,
        seats: o.seats,
      }),
    );

    const makeTwpRow = (
      directory: string,
      state: string,
      county: string,
      townshipName: string,
      officeTitle: string,
      bodyName: string | null,
      first: string,
      last: string,
    ) =>
      directoryHolderOf(
        makeDirectoryRow({
          directory,
          unit: { state, county, kind: 'township', name: townshipName },
          officeTitle,
          bodyName,
          holder: {
            full: `${first} ${last}`,
            first,
            middle: null,
            last,
            suffix: null,
            nickname: null,
          },
          sourceUrl: `https://www.example.gov/${directory}`,
          quote: `${townshipName} | ${officeTitle} | ${first} ${last}`,
          readOn: '2026-12-26',
        }),
      );

    const placed = placeDirectoryRows({
      rows: [
        makeTwpRow(
          'in-hamilton-townships',
          'IN',
          'Hamilton',
          'Washington',
          'Trustee',
          'Township Board',
          'Nora',
          'North',
        ),
        makeTwpRow(
          'in-hamilton-townships',
          'IN',
          'Hamilton',
          'Washington',
          'Deputy Trustee',
          null,
          'Otis',
          'Oak',
        ),
        makeTwpRow(
          'in-hamilton-townships',
          'IN',
          'Hamilton',
          'Washington',
          'Board Member',
          null,
          'Paul',
          'Pine',
        ),
        makeTwpRow(
          'in-hamilton-townships',
          'IN',
          'Hamilton',
          'Washington',
          'Township Board Member',
          'Township Board',
          'Quinn',
          'Quince',
        ),
        makeTwpRow(
          'in-hamilton-townships',
          'IN',
          'Hamilton',
          'Washington',
          'Advisory Board Member',
          null,
          'Rosa',
          'Rowan',
        ),
        makeTwpRow('mo-bates-townships', 'MO', 'Bates', 'Boone', 'Trustee', null, 'Sam', 'Spruce'),
        makeTwpRow(
          'mo-bates-townships',
          'MO',
          'Bates',
          'Boone',
          'Township Clerk',
          'Township Board',
          'Tess',
          'Teak',
        ),
        makeTwpRow(
          'mo-bates-townships',
          'MO',
          'Bates',
          'Boone',
          'Board Member',
          null,
          'Uma',
          'Upland',
        ),
        makeTwpRow(
          'mo-bates-townships',
          'MO',
          'Bates',
          'Boone',
          'Township Board Member',
          'Township Board',
          'Vera',
          'Vine',
        ),
      ].filter((r): r is NonNullable<typeof r> => r !== null),
      units: [hamilton, washington, bates, boone],
      offices: twpOffices.map(bodyOfficeOf),
      refs: twpRefs,
      records: new Map(twpOffices.map((o) => [o.source_key, o])),
      checkedAt: '2026-12-26T12:00:00.000Z',
      today: '2026-12-26',
    });

    expect(placed.holdings.map((h) => [h.officeKey, h.name])).toEqual([
      ['in-hamilton-washington-trustee', 'Nora North'],
      ['in-hamilton-washington-board', 'Paul Pine'],
      ['in-hamilton-washington-board', 'Quinn Quince'],
      ['in-hamilton-washington-board', 'Rosa Rowan'],
      ['mo-bates-boone-trustee', 'Sam Spruce'],
      ['mo-bates-boone-clerk', 'Tess Teak'],
      ['mo-bates-boone-board', 'Uma Upland'],
      ['mo-bates-boone-board', 'Vera Vine'],
    ]);

    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: placed.holdings,
      seats: new Map(twpOffices.map((o) => [o.source_key, o.seats])),
      derived: [],
    });
    expect(merged.counts['roster_over_seats']).toBe(0);
    const byOffice = new Map<string, string[]>();
    const nameByPerson = new Map(merged.people.map((p) => [p.source_key, p.name]));
    for (const oh of merged.officeholders) {
      const list = byOffice.get(oh.office_key) ?? [];
      list.push(nameByPerson.get(oh.person_key) ?? '');
      byOffice.set(oh.office_key, list);
    }
    expect(byOffice.get('in-hamilton-washington-trustee')).toEqual(['Nora North']);
    expect(byOffice.get('in-hamilton-washington-board')?.sort()).toEqual([
      'Paul Pine',
      'Quinn Quince',
      'Rosa Rowan',
    ]);
    expect(byOffice.get('mo-bates-boone-trustee')).toEqual(['Sam Spruce']);
    expect(byOffice.get('mo-bates-boone-clerk')).toEqual(['Tess Teak']);
    expect(byOffice.get('mo-bates-boone-board')?.sort()).toEqual(['Uma Upland', 'Vera Vine']);
  });

  it('seats long single-list party precinct books over 45 rows when every row has a precinct label and at most 2 names per precinct', () => {
    expect(PARTY_PRECINCT_MAX_PER_DISTRICT).toBe(2);

    const oceanSlug = 'nj-ocean-county-republican-party-county-committee-member';
    const ilAdamsPrecinctSlug = 'il-adams-county-democratic-party-precinct-committeeperson';
    const ilCookWardSlug = 'il-cook-county-democratic-party-ward-or-township-committeeperson';
    const ilAdamsChairSlug = 'il-adams-county-democratic-party-county-chair';
    const vtdPrecinctSlug = 'pa-bucks-county-democratic-party-precinct-1';
    const councilSlug = 'nj-fixtureville-city-council';

    const officeRows = [
      rowOffice(oceanSlug, {
        jurisdiction_key: 'party:NJ:34029:republican',
        district_key: 'county_approx:party:NJ:34029:republican',
        office_type_id: 'party-precinct-committee',
        title: 'Ocean County Republican Party County Committee Member',
        seats: 1,
        body_size: null,
        placeholder: true,
        partisan: true,
      }),
      rowOffice(ilAdamsPrecinctSlug, {
        jurisdiction_key: 'party:IL:17001:democratic',
        district_key: 'county_approx:party:IL:17001:democratic',
        office_type_id: 'party-precinct-committee',
        title: 'Adams County Democratic Party Precinct Committeeperson',
        seats: 1,
        body_size: null,
        placeholder: false,
        partisan: true,
      }),
      rowOffice(ilCookWardSlug, {
        jurisdiction_key: 'party:IL:17031:democratic',
        district_key: 'county_approx:party:IL:17031:democratic',
        office_type_id: 'party-committee',
        title: 'Cook County Democratic Party Ward or Township Committeeperson',
        seats: 1,
        body_size: null,
        placeholder: true,
        partisan: true,
      }),
      rowOffice(ilAdamsChairSlug, {
        jurisdiction_key: 'party:IL:17001:democratic',
        district_key: 'county_approx:party:IL:17001:democratic',
        office_type_id: 'party-committee',
        title: 'Adams County Democratic Party County Chair',
        seats: 1,
        body_size: null,
        placeholder: false,
        partisan: true,
      }),
      rowOffice(vtdPrecinctSlug, {
        jurisdiction_key: 'party:PA:42017:democratic',
        district_key: 'tiger:vtd:420170001',
        office_type_id: 'party-precinct-committee',
        title: 'Bucks County Democratic Party Precinct Committee, Precinct 1',
        seats: 1,
        body_size: null,
        placeholder: true,
        partisan: true,
      }),
      rowOffice(councilSlug, {
        jurisdiction_key: 'census:340001',
        district_key: 'tiger:place:3400001',
        office_type_id: 'city-council',
        title: 'Fixtureville City Council',
        seats: 1,
        body_size: null,
        placeholder: true,
      }),
    ];
    const records = new Map(officeRows.map((o) => [o.slug, o]));
    const collected = collectPartyPrecinctOffices({
      offices: officeRows.map(bodyOfficeOf),
      records,
    });
    expect([...collected].sort()).toEqual([ilAdamsPrecinctSlug, ilCookWardSlug, oceanSlug].sort());

    const mkHolding = (input: {
      officeKey: string;
      index: number;
      seatLabel: string | null;
      directory?: string;
      kind?: RosterHolding['kind'];
      sourceUrl?: string;
    }): RosterHolding => {
      const first = `Member${String(input.index)}`;
      const last = `Holder${String(input.index)}`;
      const name = `${first} ${last}`;
      const kind = input.kind ?? 'directory';
      return {
        officeKey: input.officeKey,
        name,
        first,
        middle: null,
        last,
        suffix: null,
        seatLabel: input.seatLabel,
        since: null,
        sinceProof: null,
        termEnd: null,
        termEndProof: null,
        website: null,
        kind,
        ...(kind === 'directory'
          ? { directory: input.directory ?? 'nj-ocean-republican-committee' }
          : {}),
        proof: {
          source_url:
            input.sourceUrl ??
            'https://co.ocean.nj.us/WebContentFiles/28e41854-5e5c-4962-92b3-04f62c19fa8e.pdf',
          quote: `${name} — ${input.seatLabel ?? 'unlabeled'}`,
          confidence: 'medium',
          checked_at: DAY_1,
        },
      };
    };

    // 1. Ocean County NJ: 64 members across 32 distinct districts (2 per district: male & female).
    const oceanHoldings = Array.from({ length: 64 }, (_, i) =>
      mkHolding({
        officeKey: oceanSlug,
        index: i + 1,
        seatLabel: `Barnegat Township District ${String(Math.floor(i / 2) + 1)}`,
        directory: 'nj-ocean-republican-committee',
      }),
    );
    const oceanMerged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: oceanHoldings,
      seats: new Map([[oceanSlug, 1]]),
      placeholderBodies: new Set([oceanSlug]),
      partyPrecinctOffices: collected,
      derived: [],
    });
    expect(oceanMerged.officeholders).toHaveLength(64);
    expect(oceanMerged.counts['roster_over_seats']).toBe(0);

    // 2. Illinois county precinct office (seats: 1, placeholder: false): 60 distinct precincts seat cleanly.
    const ilHoldings = Array.from({ length: 60 }, (_, i) =>
      mkHolding({
        officeKey: ilAdamsPrecinctSlug,
        index: i + 100,
        seatLabel: `Precinct Quincy ${String(i + 1)}`,
        directory: 'il-sbe-officials',
        sourceUrl:
          'https://www.elections.il.gov/Downloads/ElectionOperations/PDF/partyofficials.pdf',
      }),
    );
    const ilMerged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: ilHoldings,
      seats: new Map([[ilAdamsPrecinctSlug, 1]]),
      placeholderBodies: new Set(),
      partyPrecinctOffices: collected,
      derived: [],
    });
    expect(ilMerged.officeholders).toHaveLength(60);
    expect(ilMerged.counts['roster_over_seats']).toBe(0);

    // 3. When one precinct exceeds the state's limit (including zero-padded label equivalents),
    // hold ONLY that offending precinct while seating the valid precincts and emitting a zero-PII
    // diagnostic naming the office and cause.
    const crowdedHoldings = [
      ...oceanHoldings.slice(0, 50),
      mkHolding({
        officeKey: oceanSlug,
        index: 999,
        seatLabel: 'Barnegat Township District 01',
        directory: 'nj-ocean-republican-committee',
      }),
    ];
    const crowdedMerged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: crowdedHoldings,
      seats: new Map([[oceanSlug, 1]]),
      placeholderBodies: new Set([oceanSlug]),
      partyPrecinctOffices: collected,
      derived: [],
    });
    expect(crowdedMerged.officeholders).toHaveLength(48);
    expect(crowdedMerged.counts['roster_over_seats']).toBe(3);
    expect(crowdedMerged.listed).toHaveLength(3);
    expect(crowdedMerged.overfullHolds).toHaveLength(1);
    expect(crowdedMerged.overfullHolds[0]).toMatchObject({
      officeKey: oceanSlug,
      listedCount: 51,
      heldCount: 3,
      cause: 'party_precinct_over_limit',
      detail: 'limit=2 max_precinct=3 offending_precincts=1',
    });

    // 4. Reject > 45 rows when any row lacks a printed precinct/district label.
    const unlabeledHoldings = Array.from({ length: 50 }, (_, i) =>
      mkHolding({
        officeKey: oceanSlug,
        index: i + 200,
        seatLabel: i === 49 ? null : `Toms River District ${String(i + 1)}`,
        directory: 'nj-ocean-republican-committee',
      }),
    );
    const unlabeledMerged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: unlabeledHoldings,
      seats: new Map([[oceanSlug, 1]]),
      placeholderBodies: new Set([oceanSlug]),
      partyPrecinctOffices: collected,
      derived: [],
    });
    expect(unlabeledMerged.officeholders).toHaveLength(0);
    expect(unlabeledMerged.counts['roster_over_seats']).toBe(50);

    // 5. Reject when two different directory lists report on the same party precinct office.
    const twoListHoldings = [
      ...oceanHoldings.slice(0, 30),
      ...Array.from({ length: 30 }, (_, i) =>
        mkHolding({
          officeKey: oceanSlug,
          index: i + 300,
          seatLabel: `Jackson Township District ${String(i + 1)}`,
          directory: 'nj-ocean-republican-committee-prior-year',
        }),
      ),
    ];
    const twoListMerged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: twoListHoldings,
      seats: new Map([[oceanSlug, 1]]),
      placeholderBodies: new Set([oceanSlug]),
      partyPrecinctOffices: collected,
      derived: [],
    });
    expect(twoListMerged.officeholders).toHaveLength(0);
    expect(twoListMerged.counts['roster_over_seats']).toBe(60);

    // 6. Non-party placeholder board with > 45 labeled rows stays rejected.
    const councilHoldings = Array.from({ length: 50 }, (_, i) =>
      mkHolding({
        officeKey: councilSlug,
        index: i + 400,
        seatLabel: `Ward ${String(i + 1)}`,
        directory: 'nj-municipal-roster',
      }),
    );
    const councilMerged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: councilHoldings,
      seats: new Map([[councilSlug, 1]]),
      placeholderBodies: new Set([councilSlug]),
      partyPrecinctOffices: collected,
      derived: [],
    });
    expect(councilMerged.officeholders).toHaveLength(0);
    expect(councilMerged.counts['roster_over_seats']).toBe(50);
  });

  it('seats up to 15 unsized TX constables and 16 unsized TX justices of the peace from one directory while keeping unsized non-constable offices single-seat, and seats NY town/county/city judges without acting justices', () => {
    // 1. Texas: unsized constable (cap 15), unsized JP placeholder (cap 16), and unsized mayor (cap 1).
    const harrisUnit = rowJurisdiction('county:48201', {
      state: 'TX',
      kind: 'county',
      name: 'Harris County',
    });
    const franklinUnit = rowJurisdiction('census:470001', {
      state: 'TN',
      kind: 'city',
      name: 'Franklin city',
    });
    const constableOffice = rowOffice('tx-harris-county-constable', {
      jurisdiction_key: harrisUnit.source_key,
      office_type_id: 'county-row-other',
      title: 'Harris County Constable',
      seats: 1,
      body_size: null,
      placeholder: false,
      seat_count_known: false,
    });
    const jpOffice = rowOffice('tx-harris-county-justice-of-the-peace', {
      jurisdiction_key: harrisUnit.source_key,
      office_type_id: 'trial-judge',
      title: 'Harris County Justice of the Peace',
      seats: 1,
      body_size: null,
      placeholder: true,
    });
    const tnMayorOffice = rowOffice('tn-franklin-mayor', {
      jurisdiction_key: franklinUnit.source_key,
      office_type_id: 'mayor',
      title: 'Mayor of Franklin city',
      seats: 1,
      body_size: null,
      placeholder: false,
      seat_count_known: false,
    });

    const firstNames = [
      'Avery',
      'Blake',
      'Casey',
      'Dana',
      'Emery',
      'Finley',
      'Glenn',
      'Harper',
      'Indigo',
      'Jordan',
      'Kai',
      'Logan',
      'Morgan',
      'Noel',
      'Parker',
      'Quinn',
    ];
    const mustHolder = (row: ReturnType<typeof directoryRow>) => {
      const h = directoryHolderOf(row);
      if (h === null) throw new Error(`expected DirectoryHolder for ${row.directory}`);
      return h;
    };
    const mkTxHolder = (
      directory: string,
      unitName: string,
      unitKind: 'county' | 'city',
      officeTitle: string,
      seat: string | null,
      idx: number,
    ) =>
      mustHolder(
        directoryRow({
          directory,
          unit: {
            state: unitKind === 'county' ? 'TX' : 'TN',
            kind: unitKind,
            name: unitName,
            county: null,
          },
          officeTitle,
          seat,
          holder: {
            full: `${firstNames[idx] ?? 'Alex'} Mercer`,
            first: firstNames[idx] ?? 'Alex',
            middle: null,
            last: 'Mercer',
            suffix: null,
            nickname: null,
          },
          selection: 'elected',
          sourceUrl: 'https://www.tcole.texas.gov/report.xlsx',
          quote: `${unitName} | ${officeTitle} | ${seat ?? ''}`,
          readOn: '2026-12-24',
        }),
      );

    const txPlaced = placeDirectoryRows({
      rows: [
        ...Array.from({ length: 15 }, (_, i) =>
          mkTxHolder(
            'tx-tcole-constables',
            'Harris County',
            'county',
            'Constable',
            `Precinct ${String(i + 1)}`,
            i,
          ),
        ),
        ...Array.from({ length: 16 }, (_, i) =>
          mkTxHolder(
            'tx-oca-justices-of-the-peace',
            'Harris County',
            'county',
            'Justice of the Peace',
            `Precinct ${String(Math.floor(i / 2) + 1)}, Place ${String((i % 2) + 1)}`,
            i,
          ),
        ),
        mkTxHolder('tn-mtas', 'Franklin city', 'city', 'Mayor', null, 0),
        mkTxHolder('tn-mtas', 'Franklin city', 'city', 'Mayor', null, 1),
      ],
      units: [harrisUnit, franklinUnit],
      offices: [constableOffice, jpOffice, tnMayorOffice].map(bodyOfficeOf),
      records: new Map([
        [
          constableOffice.slug,
          { title: constableOffice.title, placeholder: false, seat_count_known: false },
        ],
        [jpOffice.slug, { title: jpOffice.title, placeholder: true }],
        [
          tnMayorOffice.slug,
          { title: tnMayorOffice.title, placeholder: false, seat_count_known: false },
        ],
      ]),
      checkedAt: '2026-12-24T03:17:00.000Z',
      today: '2026-12-24',
    });

    const txMerged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: txPlaced.holdings,
      seats: new Map([
        [constableOffice.slug, 1],
        [jpOffice.slug, 1],
        [tnMayorOffice.slug, 1],
      ]),
      placeholderBodies: new Set([constableOffice.slug, jpOffice.slug]),
      placeholderPageBodies: new Set(),
      placeholderMaxSeats: new Map([
        [constableOffice.slug, 15],
        [jpOffice.slug, 16],
      ]),
      derived: [],
    });
    const seatedConstables = txMerged.officeholders.filter(
      (h) => h.office_key === constableOffice.slug,
    );
    const seatedJps = txMerged.officeholders.filter((h) => h.office_key === jpOffice.slug);
    const seatedMayors = txMerged.officeholders.filter((h) => h.office_key === tnMayorOffice.slug);
    expect(seatedConstables).toHaveLength(15);
    expect(seatedJps).toHaveLength(16);
    // Unsized TN mayor is NEVER opened to multiple names.
    expect(seatedMayors).toHaveLength(0);

    // 16 constables on an unsized constable office exceeds the 15-seat cap and fails closed.
    const overConstablePlaced = placeDirectoryRows({
      rows: Array.from({ length: 16 }, (_, i) =>
        mkTxHolder(
          'tx-tcole-constables',
          'Harris County',
          'county',
          'Constable',
          `Precinct ${String(i + 1)}`,
          i,
        ),
      ),
      units: [harrisUnit],
      offices: [bodyOfficeOf(constableOffice)],
      records: new Map([
        [
          constableOffice.slug,
          { title: constableOffice.title, placeholder: false, seat_count_known: false },
        ],
      ]),
      checkedAt: '2026-12-24T03:17:00.000Z',
      today: '2026-12-24',
    });
    const overConstableMerged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: overConstablePlaced.holdings,
      seats: new Map([[constableOffice.slug, 1]]),
      placeholderBodies: new Set([constableOffice.slug]),
      placeholderPageBodies: new Set(),
      placeholderMaxSeats: new Map([[constableOffice.slug, 15]]),
      derived: [],
    });
    expect(overConstableMerged.officeholders).toHaveLength(0);

    // 2. New York: town justices (Chautauqua/Ellington, Fulton, Monroe, Montgomery), County Judge
    // NOT landing on County Executive, and Ellington acting justice refused.
    const monroeCounty = rowJurisdiction('county:36055', {
      state: 'NY',
      kind: 'county',
      name: 'Monroe County',
    });
    const ellingtonTown = rowJurisdiction('census:139368', {
      state: 'NY',
      kind: 'township',
      name: 'Ellington town',
      parent_key: 'county:36013',
    });
    const chautauquaCounty = rowJurisdiction('county:36013', {
      state: 'NY',
      kind: 'county',
      name: 'Chautauqua County',
    });
    const nyCountyExec = rowOffice('ny-monroe-county-executive', {
      jurisdiction_key: monroeCounty.source_key,
      office_type_id: 'county-executive',
      title: 'Monroe County Executive',
      seats: 1,
      placeholder: false,
    });
    const nyCountyJudge = rowOffice('ny-monroe-county-court-judge', {
      jurisdiction_key: monroeCounty.source_key,
      office_type_id: 'trial-judge',
      title: 'Monroe County Court Judge',
      seats: 6,
      placeholder: false,
    });
    const nyEllingtonJustice = rowOffice('ny-town-justice-of-ellington-town', {
      jurisdiction_key: ellingtonTown.source_key,
      office_type_id: 'trial-judge',
      title: 'Town Justice of Ellington town',
      seats: 2,
      placeholder: false,
    });
    const nyPlaced = placeDirectoryRows({
      rows: [
        mustHolder(
          directoryRow({
            directory: 'ny-monroe-towns',
            unit: { state: 'NY', kind: 'county', name: 'Monroe County', county: null },
            officeTitle: 'County Judge',
            holder: {
              full: 'Avery Vance',
              first: 'Avery',
              middle: null,
              last: 'Vance',
              suffix: null,
              nickname: null,
            },
            selection: 'elected',
            sourceUrl: 'https://www.monroecounty.gov/directory.pdf',
            quote: 'Monroe County | County Judge | Avery Vance',
            readOn: '2026-12-24',
          }),
        ),
        mustHolder(
          directoryRow({
            directory: 'ny-chautauqua-officials',
            unit: { state: 'NY', kind: 'town', name: 'Ellington', county: 'Chautauqua' },
            officeTitle: 'Town Justice',
            holder: {
              full: 'Casey Quinn',
              first: 'Casey',
              middle: null,
              last: 'Quinn',
              suffix: null,
              nickname: null,
            },
            selection: 'elected',
            sourceUrl: 'https://chautauquacountyny.gov/directory.pdf',
            quote: 'Ellington | Town Justice | Casey Quinn',
            readOn: '2026-12-24',
          }),
        ),
        mustHolder(
          directoryRow({
            directory: 'ny-chautauqua-officials',
            unit: { state: 'NY', kind: 'town', name: 'Ellington', county: 'Chautauqua' },
            officeTitle: 'Town Justice',
            holder: {
              full: 'Riley Ellis (ACTING)',
              first: 'Riley',
              middle: null,
              last: 'Ellis',
              suffix: null,
              nickname: 'ACTING',
            },
            selection: 'elected',
            sourceUrl: 'https://chautauquacountyny.gov/directory.pdf',
            quote: 'Ellington | Town Justice | Riley Ellis (ACTING)',
            readOn: '2026-12-24',
          }),
        ),
      ],
      units: [monroeCounty, chautauquaCounty, ellingtonTown],
      offices: [nyCountyExec, nyCountyJudge, nyEllingtonJustice].map(bodyOfficeOf),
      records: new Map([
        [nyCountyExec.slug, { title: nyCountyExec.title, placeholder: false }],
        [nyCountyJudge.slug, { title: nyCountyJudge.title, placeholder: false }],
        [nyEllingtonJustice.slug, { title: nyEllingtonJustice.title, placeholder: false }],
      ]),
      checkedAt: '2026-12-24T03:17:00.000Z',
      today: '2026-12-24',
    });
    expect(nyPlaced.holdings.map((h) => [h.officeKey, h.name])).toEqual([
      [nyCountyJudge.slug, 'Avery Vance'],
      [nyEllingtonJustice.slug, 'Casey Quinn'],
    ]);
  });

  it('splits printed meeting rules into week, day, hour and place across councils, towns and districts while preserving raw text', () => {
    const units: BJurisdiction[] = [
      rowJurisdiction('census:530001', { state: STATE, kind: 'city', name: 'Fixture City' }),
      rowJurisdiction('census:530002', { state: STATE, kind: 'township', name: 'Cedar Township' }),
      rowJurisdiction('census:530003', {
        state: STATE,
        kind: 'special_district',
        name: 'Valley Fire District 1',
      }),
    ];
    const offices: Parameters<typeof placeDirectoryRows>[0]['offices'][number][] = [
      {
        slug: 'wa-fixture-city-council',
        jurisdictionKey: 'census:530001',
        officeTypeId: 'city-council',
        seats: 5,
        label: null,
      },
      {
        slug: 'wa-cedar-township-board',
        jurisdictionKey: 'census:530002',
        officeTypeId: 'township-board',
        seats: 3,
        label: null,
      },
      {
        slug: 'wa-valley-fire-district-1-board',
        jurisdictionKey: 'census:530003',
        officeTypeId: 'special-district-fire',
        seats: 5,
        label: null,
      },
    ];
    const makeRow = (
      unitName: string,
      unitKind: Parameters<typeof placeDirectoryRows>[0]['rows'][number]['unit_kind'],
      bodyName: string,
      meetingSchedule: string,
      quote: string,
    ): Parameters<typeof placeDirectoryRows>[0]['rows'][number] => ({
      directory: 'wa-fixture-meetings',
      unit_name: unitName,
      unit_kind: unitKind,
      office_title: null,
      body_name: bodyName,
      seat: null,
      name: null,
      first: null,
      middle: null,
      last: null,
      suffix: null,
      role: null,
      term_start: null,
      term_end: null,
      term_years: null,
      body_size: null,
      meeting_schedule: meetingSchedule,
      unit_site: null,
      body_page: null,
      source_url: 'https://directory.wa.gov/meetings',
      quote,
      read_on: '2026-12-26',
    });

    const placed = placeDirectoryRows({
      rows: [
        makeRow(
          'Fixture City',
          'city',
          'City Council',
          '1st and 3rd Tuesday at 7:00 p.m. in the Council Chambers',
          'Fixture City Council: 1st and 3rd Tuesday at 7:00 p.m. in the Council Chambers',
        ),
        makeRow(
          'Cedar Township',
          'township',
          'Township Board',
          'THIRD TUESDAY OF EACH MONTH',
          'Cedar Township Board: THIRD TUESDAY OF EACH MONTH',
        ),
        makeRow(
          'Valley Fire District 1',
          'special_district',
          'Board of Commissioners',
          '2nd Tuesday at 19:00 at Station 1',
          'Valley Fire District 1: 2nd Tuesday at 19:00 at Station 1',
        ),
        makeRow(
          'Valley Fire District 1',
          'special_district',
          'Board of Commissioners',
          'At the call of the Chair',
          'Valley Fire District 1: At the call of the Chair',
        ),
      ],
      units,
      offices,
      checkedAt: '2026-12-26T06:00:00.000Z',
      today: '2026-12-26',
    });

    // Existing `meeting_times` facts stay intact for rules with classifiable hours.
    const meetingFacts = placed.facts
      .filter((f) => f.field === 'meeting_times')
      .map((f) => [f.key, f.value]);
    expect(meetingFacts).toEqual([
      ['wa-fixture-city-council', ['evenings']],
      ['wa-valley-fire-district-1-board', ['evenings']],
    ]);

    // Structured rules preserve the exact printed sentence and extract week/day/hour/place,
    // keeping unparseable rules as raw text with empty/null structured fields.
    expect(
      placed.meetingRules.map((r) => ({
        office_key: r.office_key,
        raw: r.raw,
        week: r.week,
        day: r.day,
        hour: r.hour,
        place: r.place,
        classes: r.classes,
      })),
    ).toEqual([
      {
        office_key: 'wa-fixture-city-council',
        raw: '1st and 3rd Tuesday at 7:00 p.m. in the Council Chambers',
        week: '1st,3rd',
        day: 'tuesday',
        hour: '19:00',
        place: 'Council Chambers',
        classes: ['evenings'],
      },
      {
        office_key: 'wa-cedar-township-board',
        raw: 'THIRD TUESDAY OF EACH MONTH',
        week: '3rd',
        day: 'tuesday',
        hour: null,
        place: null,
        classes: null,
      },
      {
        office_key: 'wa-valley-fire-district-1-board',
        raw: '2nd Tuesday at 19:00 at Station 1',
        week: '2nd',
        day: 'tuesday',
        hour: '19:00',
        place: 'Station 1',
        classes: ['evenings'],
      },
      {
        office_key: 'wa-valley-fire-district-1-board',
        raw: 'At the call of the Chair',
        week: null,
        day: null,
        hour: null,
        place: null,
        classes: null,
      },
    ]);
    expect(placed.counts['meeting_rule_parsed']).toBe(3);
    expect(placed.counts['meeting_rule_raw_only']).toBe(1);
    expect(placed.counts['meeting_no_time']).toBe(2);
  });

  it('reports two-names-on-one-office and one-name-on-two-offices alarms in stage run checks', async () => {
    const { bucket, ctx } = await setup(DAY_1);
    const crawford = rowJurisdiction('census:187190', {
      state: 'PA',
      kind: 'county',
      name: 'Crawford County',
    });
    const adams = rowJurisdiction('census:173713', {
      state: 'PA',
      kind: 'county',
      name: 'Adams County',
    });
    const crawfordJoined = rowOffice(
      'pa-crawford-county-register-of-wills-recorder-of-deeds-and-clerk-of-orphans-court',
      {
        jurisdiction_key: crawford.source_key,
        office_type_id: 'county-row-other',
        title: "Crawford County Register of Wills, Recorder of Deeds and Clerk of Orphans' Court",
        seats: 1,
        placeholder: false,
      },
    );
    const adamsReg = rowOffice('pa-adams-county-register-of-wills-and-clerk-of-orphans-court', {
      jurisdiction_key: adams.source_key,
      office_type_id: 'county-row-other',
      title: "Adams County Register of Wills and Clerk of Orphans' Court",
      seats: 1,
      placeholder: false,
    });
    const adamsRec = rowOffice('pa-adams-county-recorder-of-deeds', {
      jurisdiction_key: adams.source_key,
      office_type_id: 'county-row-other',
      title: 'Adams County Recorder of Deeds',
      seats: 1,
      placeholder: false,
    });
    await writeStageOutput(bucket, 's01-base', 'PA', {
      jurisdictions: [crawford, adams],
    });
    await writeStageOutput(bucket, 's04-expand', 'PA', {
      offices: [crawfordJoined, adamsReg, adamsRec],
      [OFFICE_REFS_FILE]: [
        officeRef(crawfordJoined.slug, {
          jurisdiction_key: crawford.source_key,
          jurisdiction_kind: 'county',
          office_type_id: 'county-row-other',
          seats: 1,
          body_size: 1,
        }),
        officeRef(adamsReg.slug, {
          jurisdiction_key: adams.source_key,
          jurisdiction_kind: 'county',
          office_type_id: 'county-row-other',
          seats: 1,
          body_size: 1,
        }),
        officeRef(adamsRec.slug, {
          jurisdiction_key: adams.source_key,
          jurisdiction_kind: 'county',
          office_type_id: 'county-row-other',
          seats: 1,
          body_size: 1,
        }),
      ],
    });
    const module = makeS09Local({
      loadDiscovery: () => Promise.resolve(discovery([])),
      budget: LOCAL_REQUEST_BUDGET,
      rosters: {
        ...rosterDeps({ count: 0 }),
        directories: () =>
          Promise.resolve([
            {
              kind: 'ok' as const,
              directory: 'pa-pacourts-clerks',
              rows: [
                makeDirectoryRow({
                  directory: 'pa-pacourts-clerks',
                  unit: { state: 'PA', kind: 'county', name: 'Crawford County', county: null },
                  officeTitle: "Register of Wills, Recorder of Deeds and Clerk of Orphans' Court",
                  holder: {
                    full: 'Beth M. Forbes',
                    first: 'Beth',
                    middle: 'M.',
                    last: 'Forbes',
                    suffix: null,
                    nickname: null,
                  },
                  selection: 'elected',
                  sourceUrl:
                    'https://www.pacourts.us/courts/courts-of-common-pleas/registers-of-wills',
                  quote:
                    "Crawford County | Register of Wills, Recorder of Deeds and Clerk of Orphans' Court | Beth M. Forbes",
                  readOn: DAY_1.slice(0, 10),
                }),
                makeDirectoryRow({
                  directory: 'pa-pacourts-clerks',
                  unit: { state: 'PA', kind: 'county', name: 'Adams County', county: null },
                  officeTitle: "Register of Wills and Clerk of Orphans' Court",
                  holder: {
                    full: 'Karen Heflin',
                    first: 'Karen',
                    middle: null,
                    last: 'Heflin',
                    suffix: null,
                    nickname: null,
                  },
                  selection: 'elected',
                  sourceUrl:
                    'https://www.pacourts.us/courts/courts-of-common-pleas/registers-of-wills',
                  quote:
                    "Adams County | Register of Wills and Clerk of Orphans' Court | Karen Heflin",
                  readOn: DAY_1.slice(0, 10),
                }),
              ],
              counts: { rows: 2, holders: 2, documents: 1, droppedContact: 0, unread: 0 },
              refused: [],
              failed: [],
              unreadLines: [],
            },
            {
              kind: 'ok' as const,
              directory: 'pa-proda-recorders',
              rows: [
                makeDirectoryRow({
                  directory: 'pa-proda-recorders',
                  unit: { state: 'PA', kind: 'county', name: 'Crawford County', county: null },
                  officeTitle: "Register of Wills, Recorder of Deeds and Clerk of Orphans' Court",
                  holder: {
                    full: 'Marlo B. Urey',
                    first: 'Marlo',
                    middle: 'B.',
                    last: 'Urey',
                    suffix: null,
                    nickname: null,
                  },
                  selection: 'elected',
                  sourceUrl: 'https://padeeds.com/county-officials',
                  quote:
                    "Crawford County | Register of Wills, Recorder of Deeds and Clerk of Orphans' Court | Marlo B. Urey",
                  readOn: DAY_1.slice(0, 10),
                }),
                makeDirectoryRow({
                  directory: 'pa-proda-recorders',
                  unit: { state: 'PA', kind: 'county', name: 'Adams County', county: null },
                  officeTitle: 'Recorder of Deeds',
                  holder: {
                    full: 'Heflin, Karen',
                    first: 'Karen',
                    middle: null,
                    last: 'Heflin',
                    suffix: null,
                    nickname: null,
                  },
                  selection: 'elected',
                  sourceUrl: 'https://padeeds.com/county-officials',
                  quote: 'Adams County | Recorder of Deeds | Karen Heflin',
                  readOn: DAY_1.slice(0, 10),
                }),
              ],
              counts: { rows: 2, holders: 2, documents: 1, droppedContact: 0, unread: 0 },
              refused: [],
              failed: [],
              unreadLines: [],
            },
          ]),
        bodies: () => Promise.resolve({ bodies: [], pages: new Map() }),
      },
    });
    expect((await runStage(module, ctx, ['PA'], { dryRun: false })).exitCode).toBe(0);
    const meta = await readStageMeta(bucket, 's09-local', 'PA');
    const alarmCheck = meta?.checks.find((check) => check.name === 'roster_alarms');
    expect(alarmCheck?.passed).toBe(true);
    expect(alarmCheck?.detail).toContain('state=PA');
    expect(alarmCheck?.detail).toContain('two_names_one_office=1');
    expect(alarmCheck?.detail).toContain('joined_two_names=1');
    expect(alarmCheck?.detail).toContain('one_name_two_offices=1');
    expect(alarmCheck?.detail).toContain(
      `${crawfordJoined.slug}[joined:pa-pacourts-clerks+pa-proda-recorders]`,
    );
    expect(alarmCheck?.detail).toContain(`${adamsRec.slug}+${adamsReg.slug}`);
    expect(alarmCheck?.detail).not.toContain('Forbes');
    expect(alarmCheck?.detail).not.toContain('Urey');
    expect(alarmCheck?.detail).not.toContain('Heflin');
    const rostersDetail = meta?.checks.find((check) => check.name === 'rosters')?.detail ?? '';
    expect(rostersDetail).toContain('alarm_two_names_one_office=1');
    expect(rostersDetail).toContain('alarm_two_names_one_office_joined=1');
    expect(rostersDetail).toContain('alarm_one_name_two_offices=1');
  });

  it('keeps all 5 seats filled when a Texas TCEQ state report meets a 1-name page or Comptroller row', () => {
    const officePageClash = 'tx-mud-state-report-vs-one-page-name';
    const officeComptrollerOverlap = 'tx-mud-state-report-vs-comptroller';
    const mk = (
      officeKey: string,
      name: string,
      kind: RosterHolding['kind'],
      directory?: string,
    ): RosterHolding => {
      const [first = null, last = null] = name.split(' ');
      return {
        kind,
        ...(directory ? { directory } : {}),
        officeKey,
        name,
        first,
        middle: null,
        last,
        suffix: null,
        seatLabel: null,
        since: null,
        termEnd: '2028-05-06',
        website: null,
        sinceProof: null,
        termEndProof: null,
        proof: {
          source_url:
            directory === 'tx-tceq-water-reports'
              ? 'https://www14.tceq.texas.gov/iwud/reports/index.cfm?districtnumber=50001'
              : 'https://example-mud.org/board',
          quote: `${name} | Director`,
          confidence: 'medium',
          checked_at: '2026-12-26T00:00:00.000Z',
        },
      };
    };

    const fiveDirectors = [
      'Alice Mercer',
      'Brian Holloway',
      'Carla Bennett',
      'David Foster',
      'Elena Morales',
    ];
    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      derived: [],
      holdings: [
        mk(officePageClash, 'Zoe Other', 'body_page'),
        ...fiveDirectors.map((n) => mk(officePageClash, n, 'directory', 'tx-tceq-water-reports')),
        mk(officeComptrollerOverlap, 'Alice Mercer', 'special_district', 'tx-comptroller'),
        ...fiveDirectors.map((n) =>
          mk(officeComptrollerOverlap, n, 'directory', 'tx-tceq-water-reports'),
        ),
      ],
      seats: new Map([
        [officePageClash, 5],
        [officeComptrollerOverlap, 5],
      ]),
    });

    const byOffice = (key: string) =>
      merged.officeholders
        .filter((h) => h.office_key === key)
        .map((h) => merged.people.find((p) => p.source_key === h.person_key)?.name ?? '')
        .sort();

    // State report (5) + page (1 other name) never drops the board to 1 name.
    expect(byOffice(officePageClash)).toHaveLength(5);
    expect(byOffice(officePageClash)).toContain('Zoe Other');
    // State report (5) + Comptroller (1 of the same 5) confirms the overlap and keeps all 5 right directors.
    expect(byOffice(officeComptrollerOverlap)).toEqual(fiveDirectors);
  });

  it('keeps all 5 names from a town own page when va-election-winners holds only a partial subset', () => {
    const officeKey = 'va-town-council-5';
    const ownPageUrl = 'https://www.exampletown.va.gov/council';
    const winnersUrl = 'https://enr.elections.virginia.gov/cdn/results/winners-2026.csv';
    const makeHolding = (
      kind: 'body_page' | 'directory',
      first: string,
      last: string,
      checkedAt: string,
      directory?: string,
    ): RosterHolding => ({
      kind,
      ...(directory === undefined ? {} : { directory }),
      officeKey,
      name: `${first} ${last}`,
      first,
      middle: null,
      last,
      suffix: null,
      seatLabel: null,
      since: null,
      sinceProof: null,
      termEnd: null,
      termEndProof: null,
      website: null,
      proof: {
        source_url: kind === 'body_page' ? ownPageUrl : winnersUrl,
        quote: `${first} ${last}`,
        confidence: 'medium',
        checked_at: checkedAt,
      },
    });

    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [
        // Town's own 5-member council page (read slightly earlier)
        makeHolding('body_page', 'Alice', 'Adams', '2026-12-20T12:00:00.000Z'),
        makeHolding('body_page', 'Bob', 'Baker', '2026-12-20T12:00:00.000Z'),
        makeHolding('body_page', 'Carol', 'Clark', '2026-12-20T12:00:00.000Z'),
        makeHolding('body_page', 'David', 'Davis', '2026-12-20T12:00:00.000Z'),
        makeHolding('body_page', 'Eve', 'Evans', '2026-12-20T12:00:00.000Z'),
        // Partial va-election-winners subset (4 names, newer read, 3 matching + 1 older/different)
        makeHolding(
          'directory',
          'Alice',
          'Adams',
          '2026-12-26T12:00:00.000Z',
          'va-election-winners',
        ),
        makeHolding('directory', 'Bob', 'Baker', '2026-12-26T12:00:00.000Z', 'va-election-winners'),
        makeHolding(
          'directory',
          'Carol',
          'Clark',
          '2026-12-26T12:00:00.000Z',
          'va-election-winners',
        ),
        makeHolding(
          'directory',
          'Frank',
          'Foster',
          '2026-12-26T12:00:00.000Z',
          'va-election-winners',
        ),
      ],
      seats: new Map([[officeKey, 5]]),
      derived: [],
    });

    const peopleByKey = new Map(merged.people.map((p) => [p.source_key, p.name]));
    const seatedNames = merged.officeholders
      .filter((h) => h.office_key === officeKey && h.until === null)
      .map((h) => peopleByKey.get(h.person_key))
      .sort();
    // All 5 names from the town's own page stay intact (never dropped to 4) and Frank Foster is held back.
    expect(seatedNames).toEqual([
      'Alice Adams',
      'Bob Baker',
      'Carol Clark',
      'David Davis',
      'Eve Evans',
    ]);
    // Matching names are corroborated to high confidence.
    const highCount = merged.officeholders.filter(
      (h) => h.field_meta['person']?.confidence === 'high',
    ).length;
    expect(highCount).toBe(3);

    // When the office has no own page or prior holders, va-election-winners fills the empty seats.
    const emptyOfficeMerged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [
        makeHolding(
          'directory',
          'Alice',
          'Adams',
          '2026-12-26T12:00:00.000Z',
          'va-election-winners',
        ),
        makeHolding('directory', 'Bob', 'Baker', '2026-12-26T12:00:00.000Z', 'va-election-winners'),
      ],
      seats: new Map([[officeKey, 5]]),
      derived: [],
    });
    expect(emptyOfficeMerged.officeholders).toHaveLength(2);
  });

  it('allows up to 250 sitting members on unsized party-committee offices while keeping party-precinct-committee at the strict 45-seat cap', () => {
    expect(PARTY_COMMITTEE_PLACEHOLDER_MAX_SEATS).toBe(250);

    // County central committee (party-committee) receives the 250 limit.
    expect(
      partyCommitteePlaceholderLimit({
        officeTypeId: 'party-committee',
        title: 'Orange County Republican Party County Central Committee Member',
        districtKey: 'tiger:county:06059',
        isPartyChair: false,
      }),
    ).toBe(250);

    // party-precinct-committee, precinct titles, VTD offices, party chairs, and public boards MUST stay null (45-seat cap).
    expect(
      partyCommitteePlaceholderLimit({
        officeTypeId: 'party-precinct-committee',
        title: 'Maricopa County Democratic Party Precinct Committeeman',
        districtKey: 'county_approx:party:AZ:04013:democratic',
        isPartyChair: false,
      }),
    ).toBeNull();
    expect(
      partyCommitteePlaceholderLimit({
        officeTypeId: 'party-committee',
        title: 'County Party Precinct Committee Member',
        districtKey: 'tiger:county:06059',
        isPartyChair: false,
      }),
    ).toBeNull();
    expect(
      partyCommitteePlaceholderLimit({
        officeTypeId: 'party-committee',
        title: 'County Central Committee Member',
        districtKey: 'tiger:vtd:06059001',
        isPartyChair: false,
      }),
    ).toBeNull();
    expect(
      partyCommitteePlaceholderLimit({
        officeTypeId: 'party-committee',
        title: 'County Party Chair',
        districtKey: 'tiger:county:06059',
        isPartyChair: true,
      }),
    ).toBeNull();
    expect(
      partyCommitteePlaceholderLimit({
        officeTypeId: 'city-council',
        title: 'City Council Member',
        districtKey: 'tiger:place:0600001',
        isPartyChair: false,
      }),
    ).toBeNull();

    const committeeOkSlug = 'ca-sample-county-republican-party-county-central-committee-member';
    const committeeOverSlug = 'ca-overfull-county-republican-party-county-central-committee-member';
    const precinctSlug = 'az-sample-county-democratic-party-precinct-committeeman';

    const buildHoldings = (officeKey: string, directory: string, count: number): RosterHolding[] =>
      Array.from({ length: count }, (_, idx) => ({
        kind: 'directory',
        directory,
        officeKey,
        name: `Member${String(idx + 1)} Sample${String(idx + 1)}`,
        first: `Member${String(idx + 1)}`,
        middle: null,
        last: `Sample${String(idx + 1)}`,
        suffix: null,
        seatLabel: `District ${String((idx % 5) + 1)}`,
        since: null,
        termEnd: null,
        website: null,
        proof: {
          source_url: 'https://ocgop.org/leadership/',
          quote: `Member${String(idx + 1)} Sample${String(idx + 1)}`,
          confidence: 'medium',
          checked_at: DAY_1,
        },
        sinceProof: null,
        termEndProof: null,
      }));

    const placeholderMaxSeats = new Map<string, number>();
    const committeeLimit = partyCommitteePlaceholderLimit({
      officeTypeId: 'party-committee',
      title: 'Sample County Republican Party County Central Committee Member',
      districtKey: 'tiger:county:06059',
      isPartyChair: false,
    });
    const precinctLimit = partyCommitteePlaceholderLimit({
      officeTypeId: 'party-precinct-committee',
      title: 'Sample County Democratic Party Precinct Committeeman',
      districtKey: 'county_approx:party:AZ:04013:democratic',
      isPartyChair: false,
    });
    if (committeeLimit !== null) {
      placeholderMaxSeats.set(committeeOkSlug, committeeLimit);
      placeholderMaxSeats.set(committeeOverSlug, committeeLimit);
    }
    if (precinctLimit !== null) {
      placeholderMaxSeats.set(precinctSlug, precinctLimit);
    }

    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [
        ...buildHoldings(committeeOkSlug, 'ca-orange-republican-central-committee', 250),
        ...buildHoldings(committeeOverSlug, 'ca-orange-republican-central-committee', 251),
        ...buildHoldings(precinctSlug, 'az-maricopa-precinct-committeemen', 46),
      ],
      seats: new Map([
        [committeeOkSlug, 1],
        [committeeOverSlug, 1],
        [precinctSlug, 1],
      ]),
      placeholderBodies: new Set([committeeOkSlug, committeeOverSlug, precinctSlug]),
      placeholderMaxSeats,
      derived: [],
    });

    expect(merged.officeholders.filter((h) => h.office_key === committeeOkSlug)).toHaveLength(250);
    expect(merged.officeholders.filter((h) => h.office_key === committeeOverSlug)).toHaveLength(0);
    expect(merged.officeholders.filter((h) => h.office_key === precinctSlug)).toHaveLength(0);
  });

  it('handles AR, TX, KY, WI, and DC post-turnover new officers, re-elected incumbents, and per-row 60-day expiry on Jan 5 and March 5', () => {
    const mustHolder = (row: DirectoryRow) => {
      const holder = directoryHolderOf(row);
      if (holder === null) throw new Error(`invalid fixture holder: ${row.holder?.full ?? ''}`);
      return holder;
    };
    // --- Arkansas (AR_COUNTY_TERM_END = 2026-12-31) ---
    const arSite = arCounties[0];
    if (arSite === undefined) throw new Error('missing AR county fixture');
    const arUnit = rowJurisdiction('census:050001', {
      state: 'AR',
      kind: 'county',
      name: arSite.county,
      census_active: true,
    });
    const arJudge = rowOffice('ar-arkansas-county-judge', {
      jurisdiction_key: arUnit.source_key,
      district_key: `tiger:county:${arSite.fips}`,
      office_type_id: 'county-executive',
      title: `${arSite.county} Judge`,
      seats: 1,
      placeholder: false,
    });
    const arClerk = rowOffice('ar-arkansas-county-circuit-clerk', {
      jurisdiction_key: arUnit.source_key,
      district_key: `tiger:county:${arSite.fips}`,
      office_type_id: 'county-row-other',
      title: `${arSite.county} Circuit Clerk`,
      seats: 1,
      placeholder: false,
    });
    const arRefs = [
      officeRef(arJudge.slug, {
        jurisdiction_kind: 'county',
        jurisdiction_key: arUnit.source_key,
        district_key: arJudge.district_key,
        county_geoid: arSite.fips,
        template_key: 'county-judge',
        office_type_id: 'county-executive',
        seats: 1,
        origin: 's04-expand',
      }),
      officeRef(arClerk.slug, {
        jurisdiction_kind: 'county',
        jurisdiction_key: arUnit.source_key,
        district_key: arClerk.district_key,
        county_geoid: arSite.fips,
        template_key: 'circuit-clerk',
        office_type_id: 'county-row-other',
        seats: 1,
        origin: 's04-expand',
      }),
    ];
    const arRow = (
      title: string,
      first: string,
      last: string,
      readOn: string,
      firstSeenOn?: string,
    ) => ({
      ...mustHolder(
        makeDirectoryRow({
          directory: arSite.key,
          unit: { state: 'AR', kind: 'county', name: arSite.county, county: null },
          officeTitle: title,
          holder: {
            full: `${first} ${last}`,
            first,
            middle: null,
            last,
            suffix: null,
            nickname: null,
          },
          sourceUrl: arSite.url,
          quote: arQuote(arSite.county, title, `${first} ${last}`),
          readOn,
        }),
      ),
      ...(firstSeenOn !== undefined ? { first_seen_on: firstSeenOn } : {}),
    });
    const arBase = {
      units: [arUnit],
      offices: [arJudge, arClerk].map(bodyOfficeOf),
      refs: arRefs,
      records: new Map([
        [arJudge.slug, arJudge],
        [arClerk.slug, arClerk],
      ]),
    };

    // AR: Stale unchanged list -> held on Jan 5, expired on March 5.
    const arStaleRows = [
      arRow('County Judge', 'Eddie', 'Best', '2027-01-05', '2026-12-28'),
      arRow('County Circuit Clerk', 'Sarah', 'Merchant', '2027-01-05', '2026-12-28'),
    ];
    const arStaleJan5 = placeDirectoryRows({
      ...arBase,
      rows: arStaleRows,
      today: '2027-01-05',
      checkedAt: '2027-01-05T12:00:00.000Z',
    }).holdings;
    expect(arStaleJan5).toHaveLength(2);
    expect(arStaleJan5.every((h) => h.termEndedOn === '2026-12-31')).toBe(true);
    expect(
      placeDirectoryRows({
        ...arBase,
        rows: arStaleRows,
        today: '2027-03-05',
        checkedAt: '2027-03-05T12:00:00.000Z',
      }).holdings,
    ).toEqual([]);

    // AR: Re-elected Judge confirmed by certified Nov 2026 result -> clears termEndedOn on Jan 5
    // AND survives March 5, while unconfirmed stale Clerk stays held on Jan 5 and drops on March 5!
    const arCertWinners = indexCertifiedWinnersByOffice([
      {
        office_key: arJudge.slug,
        election_date: '2026-11-03',
        kind: 'general',
        certified: true,
        candidates: [{ name: 'Eddie Best', party: 'republican', votes: 3200, winner: true }],
      },
    ]);
    const arCertJan5 = placeDirectoryRows({
      ...arBase,
      rows: arStaleRows,
      certifiedWinners: arCertWinners,
      today: '2027-01-05',
      checkedAt: '2027-01-05T12:00:00.000Z',
    }).holdings;
    expect(arCertJan5.find((h) => h.officeKey === arJudge.slug)?.termEndedOn).toBeUndefined();
    expect(arCertJan5.find((h) => h.officeKey === arClerk.slug)?.termEndedOn).toBe('2026-12-31');
    const arCertMar5 = placeDirectoryRows({
      ...arBase,
      rows: arStaleRows,
      certifiedWinners: arCertWinners,
      today: '2027-03-05',
      checkedAt: '2027-03-05T12:00:00.000Z',
    }).holdings;
    expect(arCertMar5.map((h) => [h.officeKey, h.termEndedOn])).toEqual([
      [arJudge.slug, undefined],
    ]);

    // AR: Refreshed post-term list (new Circuit Clerk appears after Dec 31, re-elected Judge still
    // printed on Jan 5) -> BOTH are current (no termEndedOn) on Jan 5 AND stay active on March 5!
    const arRefreshedRows = [
      arRow('County Judge', 'Eddie', 'Best', '2027-01-05', '2026-12-28'),
      arRow('County Circuit Clerk', 'Nora', 'Newcomer', '2027-01-05', '2027-01-05'),
    ];
    for (const day of ['2027-01-05', '2027-03-05']) {
      const placed = placeDirectoryRows({
        ...arBase,
        rows: arRefreshedRows,
        today: day,
        checkedAt: `${day}T12:00:00.000Z`,
      }).holdings;
      expect(placed, `AR refreshed ${day}`).toHaveLength(2);
      expect(
        placed.every((h) => h.termEndedOn === undefined),
        `AR refreshed ${day}`,
      ).toBe(true);
    }

    // --- Texas (TX_COURT_TERM_END = 2026-12-31) ---
    const txUnit = rowJurisdiction('census:480001', {
      state: 'TX',
      kind: 'county',
      name: 'Travis County',
      census_active: true,
    });
    const txJudge = rowOffice('tx-travis-county-judge', {
      jurisdiction_key: txUnit.source_key,
      district_key: 'tiger:county:48453',
      office_type_id: 'county-executive',
      title: 'Travis County Judge',
      seats: 1,
      placeholder: false,
    });
    const txClerk = rowOffice('tx-travis-county-clerk', {
      jurisdiction_key: txUnit.source_key,
      district_key: 'tiger:county:48453',
      office_type_id: 'county-clerk',
      title: 'Travis County Clerk',
      seats: 1,
      placeholder: false,
    });
    const txRefs = [
      officeRef(txJudge.slug, {
        jurisdiction_kind: 'county',
        jurisdiction_key: txUnit.source_key,
        district_key: txJudge.district_key,
        county_geoid: '48453',
        template_key: 'county-judge',
        office_type_id: 'county-executive',
        seats: 1,
        origin: 's04-expand',
      }),
      officeRef(txClerk.slug, {
        jurisdiction_kind: 'county',
        jurisdiction_key: txUnit.source_key,
        district_key: txClerk.district_key,
        county_geoid: '48453',
        template_key: 'county-clerk',
        office_type_id: 'county-clerk',
        seats: 1,
        origin: 's04-expand',
      }),
    ];
    const txRow = (
      title: 'County Judge' | 'County Clerk',
      first: string,
      last: string,
      readOn: string,
      firstSeenOn?: string,
    ) => ({
      ...mustHolder(
        makeDirectoryRow({
          directory: 'tx-oca-county-officers',
          unit: { state: 'TX', kind: 'county', name: 'Travis County', county: null },
          officeTitle: title,
          holder: {
            full: `${first} ${last}`,
            first,
            middle: null,
            last,
            suffix: null,
            nickname: null,
          },
          sourceUrl: txElectedPage(title, 0),
          quote: txCourtQuote('Travis County', title, `${first} ${last}`),
          readOn,
        }),
      ),
      ...(firstSeenOn !== undefined ? { first_seen_on: firstSeenOn } : {}),
    });
    const txBase = {
      units: [txUnit],
      offices: [txJudge, txClerk].map(bodyOfficeOf),
      refs: txRefs,
      records: new Map([
        [txJudge.slug, txJudge],
        [txClerk.slug, txClerk],
      ]),
    };

    // TX: New judge + re-elected clerk on refreshed list stay current on Jan 5 AND March 5
    // (previously txCourtHoldPeriod closed the whole list after 60 days!).
    const txMixedRows = [
      txRow('County Judge', 'Morgan', 'Newjudge', '2027-01-05', '2027-01-05'),
      txRow('County Clerk', 'Dyana', 'Limon', '2027-01-05', '2026-12-28'),
    ];
    for (const day of ['2027-01-05', '2027-03-05']) {
      const placed = placeDirectoryRows({
        ...txBase,
        rows: txMixedRows,
        today: day,
        checkedAt: `${day}T12:00:00.000Z`,
      }).holdings;
      expect(placed, `TX refreshed ${day}`).toHaveLength(2);
      expect(
        placed.every((h) => h.termEndedOn === undefined),
        `TX refreshed ${day}`,
      ).toBe(true);
    }

    // TX: Defeated incumbent contradicted by a certified Nov result stays held on Jan 5 and drops
    // on March 5 even when the state list changed on another office!
    const txDefeatedCert = indexCertifiedWinnersByOffice([
      {
        office_key: txClerk.slug,
        election_date: '2026-11-03',
        kind: 'general',
        certified: true,
        candidates: [{ name: 'Elena Winner', party: 'democratic', votes: 95000, winner: true }],
      },
    ]);
    const txContradictedJan5 = placeDirectoryRows({
      ...txBase,
      rows: txMixedRows,
      certifiedWinners: txDefeatedCert,
      today: '2027-01-05',
      checkedAt: '2027-01-05T12:00:00.000Z',
    }).holdings;
    expect(
      txContradictedJan5.find((h) => h.officeKey === txJudge.slug)?.termEndedOn,
    ).toBeUndefined();
    expect(txContradictedJan5.find((h) => h.officeKey === txClerk.slug)?.termEndedOn).toBe(
      '2026-12-31',
    );
    const txContradictedMar5 = placeDirectoryRows({
      ...txBase,
      rows: txMixedRows,
      certifiedWinners: txDefeatedCert,
      today: '2027-03-05',
      checkedAt: '2027-03-05T12:00:00.000Z',
    }).holdings;
    expect(txContradictedMar5.map((h) => h.officeKey)).toEqual([txJudge.slug]);

    // --- Kentucky (KY_COUNTY_TERM_END = 2027-01-03) ---
    const kyAg = kySources[0];
    const kyUnit = rowJurisdiction('census:210001', {
      state: 'KY',
      kind: 'county',
      name: 'Adair County',
      census_active: true,
    });
    const kyAttorney = rowOffice('ky-adair-county-attorney', {
      jurisdiction_key: kyUnit.source_key,
      district_key: 'tiger:county:21001',
      office_type_id: 'district-attorney',
      title: 'Adair County Attorney',
      seats: 1,
      placeholder: false,
    });
    const kyRef = officeRef(kyAttorney.slug, {
      jurisdiction_kind: 'county',
      jurisdiction_key: kyUnit.source_key,
      district_key: kyAttorney.district_key,
      county_geoid: '21001',
      template_key: 'county-attorney',
      office_type_id: 'district-attorney',
      seats: 1,
      origin: 's04-expand',
    });
    const kyRow = (first: string, last: string, readOn: string, firstSeenOn?: string) => ({
      ...mustHolder(
        makeDirectoryRow({
          directory: kyAg.key,
          unit: { state: 'KY', kind: 'county', name: 'Adair County', county: null },
          officeTitle: kyAg.title,
          holder: {
            full: `${first} ${last}`,
            first,
            middle: null,
            last,
            suffix: null,
            nickname: null,
          },
          sourceUrl: kyAg.url,
          quote: ['Adair', kyAg.title, `${first} ${last}`].join(' … '),
          readOn,
        }),
      ),
      ...(firstSeenOn !== undefined ? { first_seen_on: firstSeenOn } : {}),
    });
    const kyBase = {
      units: [kyUnit],
      offices: [bodyOfficeOf(kyAttorney)],
      refs: [kyRef],
      records: new Map([[kyAttorney.slug, kyAttorney]]),
    };
    // KY undated new attorney after 2027-01-03 stays current on Jan 5 AND March 5!
    for (const day of ['2027-01-05', '2027-03-05']) {
      const placed = placeDirectoryRows({
        ...kyBase,
        rows: [kyRow('Jordan', 'Newattorney', day, '2027-01-05')],
        today: day,
        checkedAt: `${day}T12:00:00.000Z`,
      }).holdings;
      expect(placed, `KY new ${day}`).toHaveLength(1);
      expect(placed[0]?.termEndedOn, `KY new ${day}`).toBeUndefined();
    }
    // KY re-elected incumbent with editionChangedOn > 2027-01-03 loses termEndedOn on Jan 5 and stays active on March 5.
    for (const day of ['2027-01-05', '2027-03-05']) {
      const placed = placeDirectoryRows({
        ...kyBase,
        rows: [kyRow('Sam', 'Incumbent', day, '2026-12-28')],
        editionChangedOn: { [kyAg.key]: '2027-01-05' },
        today: day,
        checkedAt: `${day}T12:00:00.000Z`,
      }).holdings;
      expect(placed, `KY refreshed ${day}`).toHaveLength(1);
      expect(placed[0]?.termEndedOn, `KY refreshed ${day}`).toBeUndefined();
    }
    // KY stale unrefreshed incumbent is held on Jan 5 and expired on March 5.
    expect(
      placeDirectoryRows({
        ...kyBase,
        rows: [kyRow('Sam', 'Incumbent', '2027-01-05', '2026-12-28')],
        today: '2027-01-05',
        checkedAt: '2027-01-05T12:00:00.000Z',
      }).holdings[0]?.termEndedOn,
    ).toBe('2027-01-03');
    expect(
      placeDirectoryRows({
        ...kyBase,
        rows: [kyRow('Sam', 'Incumbent', '2027-03-05', '2026-12-28')],
        today: '2027-03-05',
        checkedAt: '2027-03-05T12:00:00.000Z',
      }).holdings,
    ).toEqual([]);

    // --- Wisconsin Circuit Clerks (WI_CIRCUIT_TERM_END = 2027-01-03) ---
    const wiUnit = rowJurisdiction('census:550025', {
      state: 'WI',
      kind: 'county',
      name: 'Dane County',
      census_active: true,
    });
    const wiOffice = rowOffice('wi-dane-county-clerk-of-circuit-court', {
      jurisdiction_key: wiUnit.source_key,
      district_key: 'tiger:county:55025',
      office_type_id: 'county-row-other',
      title: 'Dane County Clerk of Circuit Court',
      seats: 1,
      placeholder: false,
    });
    const wiRow = (first: string, last: string, readOn: string, firstSeenOn?: string) => ({
      ...mustHolder(
        makeDirectoryRow({
          directory: WI_CIRCUIT_CLERKS.key,
          unit: { state: 'WI', kind: 'county', name: 'Dane County', county: null },
          officeTitle: 'Clerk of Circuit Court',
          holder: {
            full: `${first} ${last}`,
            first,
            middle: null,
            last,
            suffix: null,
            nickname: null,
          },
          sourceUrl: WI_CIRCUIT_CLERKS.url,
          quote: `Dane ${last}, ${first}`,
          readOn,
        }),
      ),
      ...(firstSeenOn !== undefined ? { first_seen_on: firstSeenOn } : {}),
    });
    const wiBase = {
      units: [wiUnit],
      offices: [bodyOfficeOf(wiOffice)],
      records: new Map([[wiOffice.slug, wiOffice]]),
    };
    const wiReelected = wiRow('Jeff', 'Okazaki', '2027-01-05', '2026-12-20');
    const wiCert = indexCertifiedWinnersByOffice([
      {
        office_key: wiOffice.slug,
        election_date: '2026-11-03',
        kind: 'general',
        certified: true,
        candidates: [{ name: 'Jeff Okazaki', party: 'democratic', votes: 180000, winner: true }],
      },
    ]);
    for (const day of ['2027-01-05', '2027-03-05']) {
      const byCert = placeDirectoryRows({
        ...wiBase,
        rows: [wiReelected],
        certifiedWinners: wiCert,
        today: day,
        checkedAt: `${day}T12:00:00.000Z`,
      }).holdings;
      expect(byCert, `WI cert ${day}`).toHaveLength(1);
      expect(byCert[0]?.termEndedOn, `WI cert ${day}`).toBeUndefined();

      const byRefresh = placeDirectoryRows({
        ...wiBase,
        rows: [wiReelected],
        editionChangedOn: { [WI_CIRCUIT_CLERKS.key]: '2027-01-04' },
        today: day,
        checkedAt: `${day}T12:00:00.000Z`,
      }).holdings;
      expect(byRefresh, `WI refreshed ${day}`).toHaveLength(1);
      expect(byRefresh[0]?.termEndedOn, `WI refreshed ${day}`).toBeUndefined();
    }
    expect(
      placeDirectoryRows({
        ...wiBase,
        rows: [wiReelected],
        today: '2027-01-05',
        checkedAt: '2027-01-05T12:00:00.000Z',
      }).holdings[0]?.termEndedOn,
    ).toBe('2027-01-03');
    expect(
      placeDirectoryRows({
        ...wiBase,
        rows: [wiReelected],
        today: '2027-03-05',
        checkedAt: '2027-03-05T12:00:00.000Z',
      }).holdings,
    ).toEqual([]);

    // --- DC ANC (DC_ANC_TERM_END = 2027-01-01) ---
    const dcUnit = rowJurisdiction('census:124214', {
      state: 'DC',
      kind: 'city',
      name: 'Washington city',
      census_active: true,
    });
    const dcOffice = rowOffice('dc-anc-1a01', {
      jurisdiction_key: dcUnit.source_key,
      district_key: 'ward:1150000:1a01',
      office_type_id: 'city-council',
      title: ancTitle('1A01'),
      seats: 1,
      placeholder: false,
    });
    const dcRow = (first: string, last: string, readOn: string, firstSeenOn?: string) => ({
      ...mustHolder(
        makeDirectoryRow({
          directory: DC_ANC.key,
          unit: { state: 'DC', kind: 'city', name: 'Washington city', county: null },
          officeTitle: ancTitle('1A01'),
          seat: '1A01',
          holder: {
            full: `${first} ${last}`,
            first,
            middle: null,
            last,
            suffix: null,
            nickname: null,
          },
          sourceUrl: 'https://oanc.dc.gov/anc-profile/anc-1a',
          quote: `1A01 ${first} ${last}`,
          readOn,
        }),
      ),
      ...(firstSeenOn !== undefined ? { first_seen_on: firstSeenOn } : {}),
    });
    const dcBase = {
      units: [dcUnit],
      offices: [bodyOfficeOf(dcOffice)],
      records: new Map([[dcOffice.slug, dcOffice]]),
    };
    const dcReelected = dcRow('Devon', 'Brooks', '2026-12-20', '2026-12-20');
    const dcRefreshed = dcRow('Devon', 'Brooks', '2027-01-05', '2026-12-20');
    const dcCert = indexCertifiedWinnersByOffice([
      {
        office_key: dcOffice.slug,
        election_date: '2026-11-03',
        kind: 'general',
        certified: true,
        candidates: [{ name: 'Devon Brooks', party: null, votes: 840, winner: true }],
      },
    ]);
    for (const day of ['2027-01-05', '2027-03-05']) {
      const byCert = placeDirectoryRows({
        ...dcBase,
        rows: [dcReelected],
        certifiedWinners: dcCert,
        today: day,
        checkedAt: `${day}T12:00:00.000Z`,
      }).holdings;
      expect(byCert, `DC cert ${day}`).toHaveLength(1);
      expect(byCert[0]?.termEndedOn, `DC cert ${day}`).toBeUndefined();

      const byRefresh = placeDirectoryRows({
        ...dcBase,
        rows: [dcRefreshed],
        editionChangedOn: { [DC_ANC.key]: '2027-01-04' },
        today: day,
        checkedAt: `${day}T12:00:00.000Z`,
      }).holdings;
      expect(byRefresh, `DC refreshed ${day}`).toHaveLength(1);
      expect(byRefresh[0]?.termEndedOn, `DC refreshed ${day}`).toBeUndefined();
    }
    expect(
      placeDirectoryRows({
        ...dcBase,
        rows: [dcReelected],
        today: '2027-01-05',
        checkedAt: '2027-01-05T12:00:00.000Z',
      }).holdings[0]?.termEndedOn,
    ).toBe('2027-01-01');
    expect(
      placeDirectoryRows({
        ...dcBase,
        rows: [dcReelected],
        today: '2027-03-05',
        checkedAt: '2027-03-05T12:00:00.000Z',
      }).holdings,
    ).toEqual([]);
  });

  it('places ar-ade-school-boards FY=36 rows with 2026-06-30 proof dates, emits body_size facts, and retains last-good rows on total failure', () => {
    const arDistrict = rowJurisdiction('census:100571', {
      state: 'AR',
      kind: 'school_district',
      name: 'Bentonville Public Schools',
    });
    const arBoardOffice = rowOffice('ar-bentonville-school-district-board-of-directors', {
      jurisdiction_key: arDistrict.source_key,
      office_type_id: 'school-board',
      title: 'Bentonville School District Board of Directors',
      seats: 1,
      placeholder: false,
      body_size: null,
    });
    const adeRow = directoryHolderOf(
      makeDirectoryRow({
        directory: 'ar-ade-school-boards',
        unit: {
          state: 'AR',
          kind: 'school_district',
          name: 'Bentonville School District',
          county: 'Benton',
        },
        officeTitle: 'School Board Member',
        bodyName: 'Board of Education',
        holder: {
          full: 'Kelly Carlson',
          first: 'Kelly',
          middle: null,
          last: 'Carlson',
          suffix: null,
          nickname: null,
        },
        bodySize: 7,
        sourceUrl: 'https://myschoolinfo.arkansas.gov/Districts/Detail/0401000?FY=36',
        quote: 'Bentonville School District | School Board Member | Kelly Carlson',
        readOn: '2026-12-27',
        asOf: '2026-06-30',
      }),
    );
    expect(adeRow).not.toBeNull();
    expect(adeRow?.as_of).toBe('2026-06-30');

    const placed = placeDirectoryRows({
      rows: adeRow ? [adeRow] : [],
      units: [arDistrict],
      offices: [bodyOfficeOf(arBoardOffice)],
      records: new Map([[arBoardOffice.slug, arBoardOffice]]),
      outcomes: { 'ar-ade-school-boards': 'ok' },
      checkedAt: '2026-12-27T12:00:00.000Z',
      today: '2026-12-27',
    });
    expect(placed.holdings).toHaveLength(1);
    expect(placed.holdings[0]?.officeKey).toBe(arBoardOffice.slug);
    expect(placed.holdings[0]?.name).toBe('Kelly Carlson');
    expect(placed.holdings[0]?.proof.checked_at).toBe('2026-06-30T00:00:00.000Z');
    expect(
      placed.facts.some(
        (f) => f.key === arBoardOffice.slug && f.field === 'body_size' && f.value === 7,
      ),
    ).toBe(true);

    // When a later read returns format/fetch_error, carried rows with retainedChecks remain placed.
    const carried = placeDirectoryRows({
      rows: adeRow ? [adeRow] : [],
      units: [arDistrict],
      offices: [bodyOfficeOf(arBoardOffice)],
      records: new Map([[arBoardOffice.slug, arBoardOffice]]),
      outcomes: { 'ar-ade-school-boards': 'format' },
      retainedChecks: { 'ar-ade-school-boards': '2026-12-27T12:00:00.000Z' },
      attemptedAt: { 'ar-ade-school-boards': '2027-01-03T12:00:00.000Z' },
      checkedAt: '2027-01-03T12:00:00.000Z',
      today: '2027-01-03',
    });
    expect(carried.holdings).toHaveLength(1);
    expect(carried.holdings[0]?.carried).toBe(true);
    expect(carried.holdings[0]?.proof.checked_at).toBe('2026-06-30T00:00:00.000Z');
  });
});

describe('paid strong-model roster names only fill genuinely empty seats', () => {
  const mayorSlug = 'zz-fixture-city-mayor';
  const councilSlug = 'zz-fixture-city-council';
  const vacantSlug = 'zz-fixture-city-clerk';
  const heldSlug = 'zz-fixture-city-treasurer';
  const clashSlug = 'zz-fixture-city-assessor';
  const courtSlug = 'zz-fixture-city-auditor';
  const emptySlug = 'zz-fixture-city-coroner';

  function strongRow(officeKey: string, name: string, checkedAt: string): HolderRow {
    return {
      office_key: officeKey,
      name,
      unit_sha256: 'b'.repeat(64),
      url: 'https://www.fixturecity.gov/officials',
      quote: `${name} listed on official page`,
      evidence_kind: 'page',
      checked_at: checkedAt,
      model: 'claude-opus-5-6',
    };
  }

  function dirHolding(
    officeKey: string,
    directory: string,
    name: string,
    checkedAt: string,
  ): RosterHolding {
    const [first = null, last = null] = name.split(' ');
    return {
      kind: 'directory',
      directory,
      officeKey,
      name,
      first,
      middle: null,
      last,
      suffix: null,
      seatLabel: null,
      since: null,
      termEnd: null,
      proof: {
        source_url: `https://${directory}.example.gov/roster`,
        quote: `${name} (${directory})`,
        confidence: 'medium',
        checked_at: checkedAt,
      },
      sinceProof: null,
      termEndProof: null,
      website: null,
    };
  }

  it('never overwrites an existing listed holder even with a newer reading date, and skips held, vacant, clashed, and winner-hold seats while filling genuinely empty seats', () => {
    const refs = new Map<string, OfficeRefRow>([
      [
        mayorSlug,
        officeRef(mayorSlug, {
          jurisdiction_kind: 'city',
          jurisdiction_key: 'census:410099',
          district_key: 'tiger:place:4100099',
          office_type_id: 'mayor',
          seats: 1,
          body_size: 1,
        }),
      ],
      [
        councilSlug,
        officeRef(councilSlug, {
          jurisdiction_kind: 'city',
          jurisdiction_key: 'census:410099',
          district_key: 'tiger:place:4100099',
          office_type_id: 'city-council',
          seats: 2,
          body_size: 2,
        }),
      ],
      [
        vacantSlug,
        officeRef(vacantSlug, {
          jurisdiction_kind: 'city',
          jurisdiction_key: 'census:410099',
          district_key: 'tiger:place:4100099',
          office_type_id: 'city-clerk',
          seats: 1,
          body_size: 1,
        }),
      ],
      [
        heldSlug,
        officeRef(heldSlug, {
          jurisdiction_kind: 'city',
          jurisdiction_key: 'census:410099',
          district_key: 'tiger:place:4100099',
          office_type_id: 'treasurer',
          seats: 1,
          body_size: 1,
        }),
      ],
      [
        clashSlug,
        officeRef(clashSlug, {
          jurisdiction_kind: 'city',
          jurisdiction_key: 'census:410099',
          district_key: 'tiger:place:4100099',
          office_type_id: 'assessor',
          seats: 1,
          body_size: 1,
        }),
      ],
      [
        courtSlug,
        officeRef(courtSlug, {
          jurisdiction_kind: 'city',
          jurisdiction_key: 'census:410099',
          district_key: 'tiger:place:4100099',
          office_type_id: 'auditor',
          seats: 1,
          body_size: 1,
        }),
      ],
      [
        emptySlug,
        officeRef(emptySlug, {
          jurisdiction_kind: 'city',
          jurisdiction_key: 'census:410099',
          district_key: 'tiger:place:4100099',
          office_type_id: 'coroner',
          seats: 1,
          body_size: 1,
        }),
      ],
    ]);

    const NEWER = '2026-12-27T12:00:00.000Z';
    const OLDER = '2026-12-10T12:00:00.000Z';
    const extracted = rosterPageHoldings(
      [
        strongRow(mayorSlug, 'Paid Intruder', NEWER),
        strongRow(councilSlug, 'Paid Councilone', NEWER),
        strongRow(councilSlug, 'Paid Counciltwo', NEWER),
        strongRow(vacantSlug, 'Paid Vacancy', NEWER),
        strongRow(heldSlug, 'Paid Holdname', NEWER),
        strongRow(clashSlug, 'Paid Clashname', NEWER),
        strongRow(courtSlug, 'Paid Courtname', NEWER),
        strongRow(emptySlug, 'Empty Winner', NEWER),
      ],
      refs,
    );
    expect(extracted.holdings.every((h) => h.extractionModel === 'claude-opus-5-6')).toBe(true);

    // Seed an existing listed mayor and a held past-term-end treasurer from an earlier reading date.
    const baseline = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [
        dirHolding(mayorSlug, 'zz-state-dir', 'Existing Mayor', OLDER),
        {
          ...dirHolding(heldSlug, 'zz-state-dir', 'Held Treasurer', OLDER),
          termEndedOn: '2026-12-01',
          termEndedProof: {
            source_url: 'https://zz-state-dir.example.gov/roster',
            quote: 'Term ended 2026-12-01',
            confidence: 'medium',
            checked_at: OLDER,
          },
        },
      ],
      seats: new Map([
        [mayorSlug, 1],
        [heldSlug, 1],
      ]),
      derived: [],
    });

    // Regular holdings on this run:
    // - 2-seat council filled by an older structured directory (last week)
    // - 1-seat assessor has a clash between two directories (rejected -> intentionally empty)
    const merged = mergeRosterHolders({
      people: baseline.people,
      officeholders: baseline.officeholders,
      holdings: [
        dirHolding(councilSlug, 'zz-state-dir', 'Alice Morgan', OLDER),
        dirHolding(councilSlug, 'zz-state-dir', 'Robert Chen', OLDER),
        dirHolding(clashSlug, 'zz-dir-a', 'Clara Bennett', OLDER),
        dirHolding(clashSlug, 'zz-dir-b', 'David Brooks', OLDER),
        ...extracted.holdings,
      ],
      seats: new Map([
        [mayorSlug, 1],
        [councilSlug, 2],
        [vacantSlug, 1],
        [heldSlug, 1],
        [clashSlug, 1],
        [courtSlug, 1],
        [emptySlug, 1],
      ]),
      vacancies: [
        {
          office_key: vacantSlug,
          seat_label: null,
          start: null,
          end: null,
          source_url: 'https://www.fixturecity.gov/clerk',
          checked_at: OLDER,
        },
      ],
      intentionallyEmptyOffices: new Set([courtSlug]),
      derived: [],
    });

    const namesOn = (officeKey: string): string[] => {
      const byPerson = new Map(merged.people.map((p) => [p.source_key, p.name]));
      return merged.officeholders
        .filter((r) => r.office_key === officeKey && r.until === null)
        .map((r) => byPerson.get(r.person_key) ?? '')
        .sort();
    };

    // Existing listed mayor (older reading date) is completely untouched.
    expect(namesOn(mayorSlug)).toEqual(['Existing Mayor']);
    // Existing 2-seat council from older structured list is completely untouched (newer paid page never beats it).
    expect(namesOn(councilSlug)).toEqual(['Alice Morgan', 'Robert Chen']);
    // Held past-term-end treasurer stays held and is not overwritten.
    expect(namesOn(heldSlug)).toEqual(['Held Treasurer']);
    // Vacant clerk, clashed assessor, and court/winner-hold auditor stay empty.
    expect(namesOn(vacantSlug)).toEqual([]);
    expect(namesOn(clashSlug)).toEqual([]);
    expect(namesOn(courtSlug)).toEqual([]);
    // Only the genuinely empty, unheld, non-vacant, non-clashed coroner seat is filled!
    expect(namesOn(emptySlug)).toEqual(['Empty Winner']);
  });
});

describe('a directory older than the last certified vote', () => {
  const FIRST_MONDAY = {
    term_start: {
      month: 1,
      day: null,
      nth_weekday: { n: 1, weekday: 'mon' },
      year_offset: 1,
    },
  } as const;
  const seed = async (ref: Parameters<typeof officeRef>[1] = {}) => {
    const bucket = createMemoryBucket();
    const county = rowJurisdiction('census:42001', {
      state: 'PA',
      kind: 'county',
      name: 'Adams County',
    });
    const recorder = rowOffice('pa-adams-county-recorder-of-deeds', {
      jurisdiction_key: county.source_key,
      office_type_id: 'county-row-other',
      title: 'Adams County Recorder of Deeds',
      term_years: 4,
    });
    await writeStageOutput(bucket, 's01-base', 'PA', { jurisdictions: [county] });
    await writeStageOutput(bucket, 's04-expand', 'PA', {
      offices: [recorder],
      [OFFICE_REFS_FILE]: [
        officeRef(recorder.slug, {
          jurisdiction_key: county.source_key,
          jurisdiction_kind: 'county',
          office_type_id: 'county-row-other',
          seats: 1,
          body_size: 1,
          ...ref,
        }),
      ],
    });
    await writeStageOutput(bucket, 's07-results', 'PA', {
      results: [
        result(recorder.slug, '2026-11-03', {
          candidates: [
            { name: 'Dana Q. Winner', party: null, votes: 900, winner: true },
            { name: 'Lee Sitting', party: null, votes: 700, winner: false },
          ],
        }),
      ],
    });
    // The list is read again every day and says each time that it is of May.
    const night = async (today: string, asOf: string | null, name = 'Lee Sitting') => {
      const [first = '', last = ''] = name.split(' ');
      const { ctx } = await setup(`${today}T03:17:00.000Z`, bucket);
      const module = makeS09Local({
        loadDiscovery: () => Promise.resolve(discovery([])),
        budget: LOCAL_REQUEST_BUDGET,
        rosters: {
          ...rosterDeps({ count: 0 }),
          refreshDays: 0,
          bodies: () => Promise.resolve({ bodies: [], pages: new Map() }),
          directories: () =>
            Promise.resolve([
              {
                kind: 'ok' as const,
                directory: 'pa-proda-recorders',
                rows: [
                  makeDirectoryRow({
                    directory: 'pa-proda-recorders',
                    unit: { state: 'PA', kind: 'county', name: 'Adams County', county: null },
                    officeTitle: 'Recorder of Deeds',
                    holder: {
                      full: name,
                      first,
                      middle: null,
                      last,
                      suffix: null,
                      nickname: null,
                    },
                    selection: 'elected',
                    sourceUrl: 'https://padeeds.com/county-officials',
                    quote: `Adams County | Recorder of Deeds | ${name}`,
                    asOf,
                    readOn: today,
                  }),
                ],
                counts: { rows: 1, holders: 1, documents: 1, droppedContact: 0, unread: 0 },
                refused: [],
                failed: [],
                unreadLines: [],
              },
            ]),
        },
      });
      expect((await runStage(module, ctx, ['PA'], { dryRun: false })).exitCode).toBe(0);
      expect((await runStage(makeS10Derive(DEPS), ctx, ['PA'], { dryRun: false })).exitCode).toBe(
        0,
      );
      const derived: string[] = [];
      for await (const row of readStageRows(bucket, 's10-derive', 'PA', 'people', BPersonSchema)) {
        derived.push(row.name);
      }
      const holders: string[] = [];
      for (const stage of ['s09-local', 's10-derive'] as const) {
        for await (const row of readStageRows(
          bucket,
          stage,
          'PA',
          'officeholders',
          BOfficeholderSchema,
        )) {
          holders.push(`${row.source_key} ${row.since ?? 'no day'}`);
        }
      }
      const checks = (await readStageMeta(bucket, 's09-local', 'PA'))?.checks ?? [];
      return {
        holders,
        rosters: checks.find((check) => check.name === 'rosters')?.detail,
        warnings: checks.filter((check) => !check.passed).map((check) => check.detail),
        listed: (await rows(bucket, 'people', BPersonSchema, 'PA')).map((row) => row.name),
        reasons: (await rows(bucket, 'listed_holders', ListedHolderRowSchema, 'PA')).map(
          (row) => row.reason,
        ),
        files: (await readStageMeta(bucket, 's09-local', 'PA'))?.files.map((file) => file.name),
        derived,
      };
    };

    return { night, bucket };
  };

  it('gives the office to the winner once the new term has begun, through stage 10', async () => {
    const { night } = await seed(FIRST_MONDAY);
    const before = await night('2027-01-03', '2026-05-20');
    expect(before).toMatchObject({ listed: ['Lee Sitting'], reasons: [], derived: [] });
    expect(before.files).toContain('list_names');
    expect(before.files).not.toContain('later_votes');

    const after = await night('2027-01-04', '2026-05-20');
    expect(after).toMatchObject({
      listed: [],
      reasons: ['older_than_vote'],
      derived: ['Dana Q. Winner'],
    });

    // A post-handover printed date still naming the losing incumbent does not beat the certified
    // winner, while a post-handover printed date naming a new appointee takes precedence.
    const staleDateLosing = await night('2027-02-21', '2027-01-15');
    expect(staleDateLosing).toMatchObject({
      listed: [],
      reasons: ['older_than_vote'],
      derived: ['Dana Q. Winner'],
    });
    const newerAppointee = await night('2027-02-21', '2027-01-15', 'Morgan Appointee');
    expect(newerAppointee).toMatchObject({
      listed: ['Morgan Appointee'],
      reasons: [],
      derived: [],
    });
    expect(newerAppointee.files).toContain('list_days');
  });

  it('keeps the sitting member where no rule states the first day, and counts the office', async () => {
    const { night } = await seed();
    await night('2026-12-28', null);
    const after = await night('2027-02-20', null);
    expect(after).toMatchObject({ listed: ['Lee Sitting'], reasons: [], derived: [] });
    expect(after.rosters).toContain('first_day_unknown=1');
    expect(after.rosters).toContain('first_day_unknown:county-row-other=1');
  });

  it('goes on when the rows stage 10 wrote before are damaged, and says so', async () => {
    const { night, bucket } = await seed(FIRST_MONDAY);
    await night('2027-01-05', null);
    await bucket.putBytes(
      bucketKeys.stageOut('s10-derive', 'PA', 'officeholders.ndjson.gz'),
      new TextEncoder().encode('broken'),
      'application/gzip',
    );
    const after = await night('2027-01-06', null);
    expect(after.derived).toEqual(['Dana Q. Winner']);
    expect(after.warnings).toEqual(['s10-derive/officeholders is damaged: read as absent']);
  });

  it('knows a page without a day by its names from night to night', async () => {
    const { night } = await seed(FIRST_MONDAY);
    await night('2026-12-28', null);
    expect(await night('2027-02-20', null)).toMatchObject({
      listed: [],
      reasons: ['older_than_vote'],
      derived: ['Dana Q. Winner'],
    });
    // Somebody new on the page since the first day: an appointed successor.
    expect(await night('2027-02-21', null, 'New Nut')).toMatchObject({
      listed: ['New Nut'],
      reasons: [],
      derived: [],
    });
    expect(await night('2027-03-20', null, 'New Nut')).toMatchObject({
      listed: ['New Nut'],
      derived: [],
    });
  });

  it.each(['damaged', 'missing'] as const)(
    'says that its names of the nights before are %s, and starts again',
    async (loss) => {
      const { night, bucket } = await seed(FIRST_MONDAY);
      expect((await night('2026-12-28', null)).warnings).toEqual([]);
      const key = bucketKeys.stageOut('s09-local', 'PA', 'list_names.ndjson.gz');
      const broken = new TextEncoder().encode('broken');
      if (loss === 'damaged') await bucket.putBytes(key, broken, 'application/gzip');
      else await bucket.delete([key]);

      // A first reading of the member the vote replaced proves nothing, also in April.
      const after = await night('2027-04-10', null);
      expect(after.warnings).toEqual([
        `list_names_${loss}: every list counts as read for the first time`,
      ]);
      expect(after).toMatchObject({ listed: [], derived: ['Dana Q. Winner'] });
      expect(await bucket.getBytes(key)).not.toEqual(broken);
      const beside = await bucket.getBytes(
        bucketKeys.stageOut('s09-local', 'PA', 'list_names_damaged_2027_04_10.ndjson.gz'),
      );
      expect(beside === null ? null : new TextDecoder().decode(beside)).toBe(
        loss === 'damaged' ? 'broken' : null,
      );
      expect((await night('2027-04-11', null)).warnings).toEqual([]);
    },
  );

  it('shows the same holder from the same day when a new list names the winner', async () => {
    const { night } = await seed(FIRST_MONDAY);
    await night('2027-01-03', null);
    const vote = await night('2027-01-04', null);
    const holder =
      'pa-adams-county-recorder-of-deeds|result:pa-adams-county-recorder-of-deeds:dana winner|';
    expect(vote).toMatchObject({ derived: ['Dana Q. Winner'], holders: [`${holder} 2027-01-04`] });
    for (const today of ['2027-01-12', '2027-01-13', '2027-02-20']) {
      expect(await night(today, null, 'Dana Winner')).toMatchObject({
        listed: ['Dana Winner'],
        derived: [],
        holders: [`${holder} 2027-01-04`],
      });
    }
    // Somebody else on the list is another holder, from a day nobody states.
    expect((await night('2027-02-21', null, 'New Nut')).holders).toEqual([
      'pa-adams-county-recorder-of-deeds|roster:pa-adams-county-recorder-of-deeds:new nut| no day',
    ]);
  });
});

describe('site candidate page caps, short as_of dates, and AR unopposed fallback', () => {
  it('allows up to 12 pages per site candidate and caps a site with 5 or 13 pages without schema error', () => {
    const unit = rowJurisdiction('census:250001', {
      state: 'MA',
      name: 'Fixture town',
      kind: 'township',
      website: 'https://fixturema.gov/',
    });
    const makeRows = (count: number) =>
      Array.from({ length: count }, (_, idx) => ({
        directory: 'ma-town-boards',
        unit_name: 'Fixture',
        unit_kind: 'town' as const,
        office_title: 'Select Board Member',
        body_name: 'Select Board',
        seat: null,
        name: null,
        first: null,
        middle: null,
        last: null,
        suffix: null,
        role: null,
        term_start: null,
        term_end: null,
        term_years: null,
        body_size: null,
        meeting_schedule: null,
        unit_site: 'https://fixturema.gov/',
        body_page: `https://fixturema.gov/board-${String(idx + 1)}`,
        source_url: 'https://fixturema.gov/boards',
        quote: 'Fixture town board directory',
        read_on: '2026-12-28',
      }));

    const five = placeDirectoryRows({
      rows: makeRows(5),
      outcomes: { 'ma-town-boards': 'ok' },
      units: [unit],
      offices: [],
      checkedAt: '2026-12-28T05:00:00.000Z',
      today: '2026-12-28',
    });
    expect(SiteCandidatesSchema.safeParse(five.candidates).success).toBe(true);
    expect(five.candidates['census:250001']?.[0]?.pages).toHaveLength(5);

    const thirteen = placeDirectoryRows({
      rows: makeRows(13),
      outcomes: { 'ma-town-boards': 'ok' },
      units: [unit],
      offices: [],
      checkedAt: '2026-12-28T05:00:00.000Z',
      today: '2026-12-28',
    });
    expect(SiteCandidatesSchema.safeParse(thirteen.candidates).success).toBe(true);
    expect(thirteen.candidates['census:250001']?.[0]?.pages).toHaveLength(MAX_SITE_CANDIDATE_PAGES);
  });

  it('expands year and year-month as_of dates to the first day of the period while holding NY short-date county books and Richland ND / Pierce WI', async () => {
    const mkRow = (directory: string, state: string, asOf: string | null) =>
      makeDirectoryRow({
        directory,
        unit: { state, name: 'Fixture Township', kind: 'township', county: 'Fixture County' },
        officeTitle: 'Supervisor',
        holder: {
          full: 'Alex Fixture',
          first: 'Alex',
          middle: null,
          last: 'Fixture',
          suffix: null,
          nickname: null,
        },
        sourceUrl: 'https://example.gov/county-directory.pdf',
        quote: 'Fixture Township — Supervisor: Alex Fixture',
        readOn: '2026-12-28',
        asOf,
      });

    // Illinois / Michigan / North Dakota / Kansas / Wisconsin short dates keep all names with first-day as_of.
    expect(directoryHolderOf(mkRow('il-grundy-local-directory', 'IL', '2026'))?.as_of).toBe(
      '2026-01-01',
    );
    expect(directoryHolderOf(mkRow('il-livingston-local-directory', 'IL', '2026-08'))?.as_of).toBe(
      '2026-08-01',
    );
    expect(
      directoryHolderOf(mkRow('il-livingston-local-directory', 'IL', '2026-08-01'))?.as_of,
    ).toBe('2026-08-01');
    expect(directoryHolderOf(mkRow('wi-ashland-local-directory', 'WI', '2026'))?.as_of).toBe(
      '2026-01-01',
    );

    // New York short-date county local directories expand to first-day ISO as_of now that staff-word guards are enforced.
    expect(directoryHolderOf(mkRow('ny-saratoga-local-directory', 'NY', '2026-02'))?.as_of).toBe(
      '2026-02-01',
    );
    expect(directoryHolderOf(mkRow('ny-steuben-local-directory', 'NY', '2026'))?.as_of).toBe(
      '2026-01-01',
    );
    // Full ISO dates on NY county directories continue to pass.
    expect(directoryHolderOf(mkRow('ny-saratoga-local-directory', 'NY', '2026-02-01'))?.as_of).toBe(
      '2026-02-01',
    );

    // Richland ND and Pierce WI are explicitly deferred by readCountyLocalDirectory.
    expect(HELD_COUNTY_LOCAL_DIRECTORIES.has('nd-richland-townships-directory')).toBe(true);
    expect(HELD_COUNTY_LOCAL_DIRECTORIES.has('wi-pierce-local-directory')).toBe(true);
    const bucket = createMemoryBucket();
    const ctx = s09Context(
      bucket,
      scriptFetcher(bucket, () => undefined),
      { now: '2026-12-28T00:00:00Z' },
    );
    const richland = countyLocalDirectories('ND').find(
      (e) => e.directory === 'nd-richland-townships-directory',
    );
    const pierce = countyLocalDirectories('WI').find(
      (e) => e.directory === 'wi-pierce-local-directory',
    );
    expect(richland).toBeDefined();
    expect(pierce).toBeDefined();
    if (richland) {
      expect(await readCountyLocalDirectory(ctx, richland)).toEqual({
        kind: 'deferred',
        directory: 'nd-richland-townships-directory',
      });
    }
    if (pierce) {
      expect(await readCountyLocalDirectory(ctx, pierce)).toEqual({
        kind: 'deferred',
        directory: 'wi-pierce-local-directory',
      });
    }
  });

  it('treats ar-county-unopposed-notices as fallback-only so partial unopposed notices never evict a full council roster', () => {
    const officeKey = 'ar-fixture-city-council';
    const makeHolding = (
      kind: 'body_page' | 'directory',
      first: string,
      last: string,
      checkedAt: string,
      directory?: string,
    ): RosterHolding => ({
      kind,
      ...(directory === undefined ? {} : { directory }),
      officeKey,
      name: `${first} ${last}`,
      first,
      middle: null,
      last,
      suffix: null,
      seatLabel: null,
      since: null,
      sinceProof: null,
      termEnd: null,
      termEndProof: null,
      website: null,
      proof: {
        source_url:
          kind === 'body_page'
            ? 'https://example.gov/ar/cities'
            : 'https://example.gov/ar/unopposed',
        quote: `${first} ${last}`,
        confidence: 'medium',
        checked_at: checkedAt,
      },
    });
    const fullBoard = [
      ['Avery', 'One'],
      ['Bailey', 'Two'],
      ['Casey', 'Three'],
      ['Devon', 'Four'],
      ['Ellis', 'Five'],
      ['Finley', 'Six'],
    ].map(([first, last]) =>
      makeHolding('body_page', first ?? '', last ?? '', '2026-12-20T05:00:00.000Z'),
    );
    const partialNotice = [
      ['Avery', 'One'],
      ['Bailey', 'Two'],
      ['Casey', 'Three'],
    ].map(([first, last]) =>
      makeHolding(
        'directory',
        first ?? '',
        last ?? '',
        '2026-12-28T05:00:00.000Z',
        'ar-county-unopposed-notices',
      ),
    );

    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [...fullBoard, ...partialNotice],
      seats: new Map([[officeKey, 6]]),
      derived: [],
    });
    expect(merged.officeholders).toHaveLength(6);
  });

  it('excludes only a uniquely identified mayor or village president from an overfull roster page when the unit has an own mayor office, and holds all trap cases', () => {
    const councilSlug = 'tx-amarillo-fixture-city-council';
    const mayorSlug = 'tx-amarillo-fixture-mayor';
    const councilRef = cityRef(councilSlug, 'city-council', 4);
    const mayorRef = cityRef(mayorSlug, 'mayor', 1);
    const refsWithMayor = new Map([
      [councilSlug, councilRef],
      [mayorSlug, mayorRef],
    ]);
    const refsWithoutMayor = new Map([[councilSlug, councilRef]]);
    const url = 'https://fixture-city.example.gov/council';
    const rowOf = (
      officeKey: string,
      name: string,
      quote: string,
      opts?: { checkedAt?: string; rowUrl?: string; seatLabel?: string },
    ) => ({
      name,
      office_key: officeKey,
      checked_at: opts?.checkedAt ?? '2026-12-26T12:00:00.000Z',
      unit_sha256: 'a'.repeat(64),
      quote,
      url: opts?.rowUrl ?? url,
      evidence_kind: 'page' as const,
      ...(opts?.seatLabel === undefined ? {} : { seat_label: opts.seatLabel }),
    });
    const fourMembers = [
      rowOf(councilSlug, 'Avery Quill', 'Council Member Avery Quill'),
      rowOf(councilSlug, 'Blake Marrow', 'Council Member Blake Marrow'),
      rowOf(councilSlug, 'Casey Birch', 'Council Member Casey Birch'),
      rowOf(councilSlug, 'Dana Elm', 'Council Member Dana Elm'),
    ];

    // 1) Amarillo / Lake Placid / Huxley / Edgar: Mayor or Village President + full council fills.
    for (const prefix of ['Mayor', 'Village President', 'Borough President', 'Burgess']) {
      const out = rosterPageHoldings(
        [rowOf(councilSlug, 'Emery Pine', `${prefix} Emery Pine`), ...fourMembers],
        refsWithMayor,
      );
      expect(out.holdings.map((h) => h.name).sort(), prefix).toEqual([
        'Avery Quill',
        'Blake Marrow',
        'Casey Birch',
        'Dana Elm',
      ]);
      expect(out.overfullHolds, prefix).toEqual([]);
    }

    // 2) Known holder on own mayor office read same day or later excludes even when "(4 Year Term)"
    // sits between title and name, whereas an older mayor read holds the board.
    const withOwnMayorSameDay = rosterPageHoldings(
      [
        rowOf(mayorSlug, 'Emery Pine', 'Mayor Emery Pine', {
          checkedAt: '2026-12-26T12:00:00.000Z',
        }),
        rowOf(councilSlug, 'Emery Pine', 'Mayor (4 Year Term) Emery Pine', {
          checkedAt: '2026-12-26T12:00:00.000Z',
        }),
        ...fourMembers,
      ],
      refsWithMayor,
    );
    expect(
      withOwnMayorSameDay.holdings
        .filter((h) => h.officeKey === councilSlug)
        .map((h) => h.name)
        .sort(),
    ).toEqual(['Avery Quill', 'Blake Marrow', 'Casey Birch', 'Dana Elm']);
    expect(withOwnMayorSameDay.overfullHolds).toEqual([]);

    const withOlderMayorRead = rosterPageHoldings(
      [
        rowOf(mayorSlug, 'Emery Pine', 'Mayor Emery Pine', {
          checkedAt: '2026-11-01T12:00:00.000Z',
        }),
        rowOf(councilSlug, 'Emery Pine', 'Emery Pine', {
          checkedAt: '2026-12-26T12:00:00.000Z',
        }),
        ...fourMembers,
      ],
      refsWithMayor,
    );
    expect(withOlderMayorRead.holdings.filter((h) => h.officeKey === councilSlug)).toEqual([]);
    expect(withOlderMayorRead.overfullHolds).toHaveLength(1);

    // 3) Trap: five plain members -> held.
    expect(
      rosterPageHoldings(
        [rowOf(councilSlug, 'Emery Pine', 'Council Member Emery Pine'), ...fourMembers],
        refsWithMayor,
      ).overfullHolds,
    ).toHaveLength(1);

    // 4) Trap: Mayor Pro Tem, Deputy Mayor, Council President -> held.
    for (const badTitle of [
      'Mayor Pro Tem Emery Pine',
      'Deputy Mayor Emery Pine',
      'Council President Emery Pine',
      'Former Mayor Emery Pine',
      'Mayor Emery Pine (2018-2022)',
      'Mayor Emery Pine, former mayor',
      'Mayor-Elect Emery Pine',
      'Assistant to the Mayor Emery Pine',
      'Council Member Emery Pine (appointed by Mayor Jordan Vale)',
      'Mayor Jordan Vale and Council Member Emery Pine',
    ]) {
      const trapped = rosterPageHoldings(
        [rowOf(councilSlug, 'Emery Pine', badTitle), ...fourMembers],
        refsWithMayor,
      );
      expect(trapped.holdings, badTitle).toEqual([]);
      expect(trapped.overfullHolds, badTitle).toHaveLength(1);
    }

    // 5) Trap: two people called Mayor -> held.
    expect(
      rosterPageHoldings(
        [
          rowOf(councilSlug, 'Emery Pine', 'Mayor Emery Pine'),
          rowOf(councilSlug, 'Finley Oak', 'Mayor Finley Oak'),
          ...fourMembers.slice(0, 3),
        ],
        refsWithMayor,
      ).overfullHolds,
    ).toHaveLength(1);

    // 6) Trap: clerk in the list while one member is missing -> held.
    expect(
      rosterPageHoldings(
        [
          rowOf(councilSlug, 'Emery Pine', 'Mayor Emery Pine'),
          rowOf(councilSlug, 'Glenn Cedar', 'City Clerk Glenn Cedar'),
          ...fourMembers.slice(0, 3),
        ],
        refsWithMayor,
      ).overfullHolds,
    ).toHaveLength(1);

    // 7) Trap: Sulphur Springs (unit without own mayor office, or mayor in Place 5) -> held.
    expect(
      rosterPageHoldings(
        [rowOf(councilSlug, 'Emery Pine', 'Mayor Emery Pine'), ...fourMembers],
        refsWithoutMayor,
      ).overfullHolds,
    ).toHaveLength(1);
    expect(
      rosterPageHoldings(
        [
          rowOf(councilSlug, 'Emery Pine', 'Mayor Emery Pine, Place 5', { seatLabel: 'Place 5' }),
          ...fourMembers,
        ],
        refsWithMayor,
      ).overfullHolds,
    ).toHaveLength(1);

    // 8) Trap: two too many (Mayor + one extra) -> held.
    expect(
      rosterPageHoldings(
        [
          rowOf(councilSlug, 'Emery Pine', 'Mayor Emery Pine'),
          rowOf(councilSlug, 'Finley Oak', 'Council Member Finley Oak'),
          ...fourMembers,
        ],
        refsWithMayor,
      ).overfullHolds,
    ).toHaveLength(1);

    // 9) Trap: page lists exactly seats with mayor -> untouched; second page adds old member -> held.
    const exactFit = rosterPageHoldings(
      [rowOf(councilSlug, 'Emery Pine', 'Mayor Emery Pine'), ...fourMembers.slice(0, 3)],
      refsWithMayor,
    );
    expect(exactFit.holdings).toHaveLength(4);
    expect(exactFit.overfullHolds).toEqual([]);

    const twoPagesWithExactMayor = rosterPageHoldings(
      [
        rowOf(councilSlug, 'Emery Pine', 'Mayor Emery Pine', { rowUrl: `${url}/current` }),
        ...fourMembers.slice(0, 3).map((r) => ({ ...r, url: `${url}/current` })),
        rowOf(councilSlug, 'Finley Oak', 'Council Member Finley Oak', {
          rowUrl: `${url}/archive`,
        }),
      ],
      refsWithMayor,
    );
    expect(twoPagesWithExactMayor.holdings).toEqual([]);
    expect(twoPagesWithExactMayor.overfullHolds).toHaveLength(1);
  });

  it('keeps all members on multi-seat At Large and multi-seat ward labels and counts multiple labeled vacancies per ward', () => {
    const atLargeOffice = 'va-fixture-board-at-large';
    const mk = (
      officeKey: string,
      full: string,
      opts?: {
        seatLabel?: string | null;
        carried?: boolean;
        directory?: string;
        since?: string | null;
        checkedAt?: string;
      },
    ): RosterHolding => {
      const [first = full, last = 'Fixture'] = full.split(' ');
      const checkedAt = opts?.checkedAt ?? '2026-12-26T12:00:00.000Z';
      return {
        kind: 'directory',
        directory: opts?.directory ?? 'va-fixture-roster',
        officeKey,
        name: full,
        first,
        middle: null,
        last,
        suffix: null,
        seatLabel: opts?.seatLabel ?? null,
        since: opts?.since ?? null,
        sinceProof:
          opts?.since == null
            ? null
            : {
                source_url: 'https://fixture.example.gov/roster',
                quote: `${full} since ${opts.since}`,
                confidence: 'medium',
                checked_at: checkedAt,
              },
        termEnd: null,
        termEndProof: null,
        website: null,
        ...(opts?.carried === true ? { carried: true as const } : {}),
        proof: {
          source_url: 'https://fixture.example.gov/roster',
          quote: full,
          confidence: 'medium',
          checked_at: checkedAt,
        },
      };
    };

    // Board of 5 labelled "At Large": 1 new member + 4 carried keeps all 5 (not 1 of 5).
    const atLargeMerged = mergeRosterHolders({
      people: [],
      officeholders: [],
      seats: new Map([[atLargeOffice, 5]]),
      holdings: [
        mk(atLargeOffice, 'Avery One', { seatLabel: 'At Large', directory: 'list-new' }),
        mk(atLargeOffice, 'Bailey Two', {
          seatLabel: 'At Large',
          carried: true,
          directory: 'list-old',
        }),
        mk(atLargeOffice, 'Casey Three', {
          seatLabel: 'At Large',
          carried: true,
          directory: 'list-old',
        }),
        mk(atLargeOffice, 'Devon Four', {
          seatLabel: 'At Large',
          carried: true,
          directory: 'list-old',
        }),
        mk(atLargeOffice, 'Ellis Five', {
          seatLabel: 'At Large',
          carried: true,
          directory: 'list-old',
        }),
      ],
      derived: [],
    });
    expect(atLargeMerged.officeholders).toHaveLength(5);

    // Two-seat ward ("Ward 1", seats: 2): keeps both members, and with 1 vacancy keeps its 1
    // member from a gap-fill-only list (va-election-winners); with 2 vacancies in Ward 1 keeps 0.
    const wardOffice = 'va-fixture-council-ward-1';
    const wardBoth = mergeRosterHolders({
      people: [],
      officeholders: [],
      seats: new Map([[wardOffice, 2]]),
      holdings: [
        mk(wardOffice, 'Avery One', { seatLabel: 'Ward 1', directory: 'va-current' }),
        mk(wardOffice, 'Bailey Two', { seatLabel: 'Ward 1', directory: 'va-election-winners' }),
      ],
      derived: [],
    });
    expect(wardBoth.officeholders).toHaveLength(2);

    const makeVacancy = (officeKey: string, seatLabel: string) =>
      VacancyRowSchema.parse({
        office_key: officeKey,
        seat_label: seatLabel,
        start: '2026-12-01',
        end: null,
        source_url: 'https://fixture.example.gov/vacancies',
        checked_at: '2026-12-26T12:00:00.000Z',
      });

    const wardOneEmpty = mergeRosterHolders({
      people: [],
      officeholders: [],
      seats: new Map([[wardOffice, 2]]),
      vacancies: [makeVacancy(wardOffice, 'Ward 1')],
      holdings: [
        mk(wardOffice, 'Avery One', { seatLabel: 'Ward 1', directory: 'va-election-winners' }),
        mk(wardOffice, 'Bailey Two', { seatLabel: 'Ward 1', directory: 'va-election-winners' }),
      ],
      derived: [],
    });
    expect(wardOneEmpty.officeholders).toHaveLength(1);

    const wardTwoEmpty = mergeRosterHolders({
      people: [],
      officeholders: [],
      seats: new Map([[wardOffice, 2]]),
      vacancies: [makeVacancy(wardOffice, 'Ward 1'), makeVacancy(wardOffice, 'Ward 1')],
      holdings: [
        mk(wardOffice, 'Avery One', { seatLabel: 'Ward 1', directory: 'va-election-winners' }),
      ],
      derived: [],
    });
    expect(wardTwoEmpty.officeholders).toHaveLength(0);

    // Single-seat numbered slots still supersede the old holder of that exact single seat.
    const slottedOffice = 'va-fixture-board-slotted';
    const slottedMerged = mergeRosterHolders({
      people: [],
      officeholders: [],
      seats: new Map([[slottedOffice, 3]]),
      holdings: [
        mk(slottedOffice, 'Avery New', {
          seatLabel: 'Seat 1',
          since: '2026-07-01',
          directory: 'list-b',
        }),
        mk(slottedOffice, 'Avery Old', {
          seatLabel: 'Seat 1',
          since: '2023-01-01',
          directory: 'list-a',
        }),
        mk(slottedOffice, 'Bailey Two', {
          seatLabel: 'Seat 2',
          since: '2023-01-01',
          directory: 'list-a',
        }),
        mk(slottedOffice, 'Casey Three', {
          seatLabel: 'Seat 3',
          since: '2023-01-01',
          directory: 'list-a',
        }),
      ],
      derived: [],
    });
    expect(slottedMerged.people.map((p) => p.name).sort()).toEqual([
      'Avery New',
      'Bailey Two',
      'Casey Three',
    ]);
  });

  it('keeps father and son (Jr.) as two holders within one list without changing keys of stored single people', () => {
    const officeKey = 'me-north-berwick-select-board';
    const ref = cityRef(officeKey, 'township-board', 5);
    const url = 'https://fixture-northberwick.example.gov/board';

    // Page side: father and son on the same page stay two distinct holdings.
    const pageOut = rosterPageHoldings(
      [
        {
          name: 'Arthur Lane',
          office_key: officeKey,
          checked_at: '2026-12-26T12:00:00.000Z',
          unit_sha256: 'c'.repeat(64),
          quote: 'Arthur Lane, Selectman',
          url,
          evidence_kind: 'page',
        },
        {
          name: 'Arthur Lane Jr.',
          office_key: officeKey,
          checked_at: '2026-12-26T12:00:00.000Z',
          unit_sha256: 'c'.repeat(64),
          quote: 'Arthur Lane Jr., Selectman',
          url,
          evidence_kind: 'page',
        },
      ],
      new Map([[officeKey, ref]]),
    );
    expect(pageOut.holdings.map((h) => h.name).sort()).toEqual(['Arthur Lane', 'Arthur Lane Jr.']);

    // Merge side: same list keeps both, preserving father's plain person key and adding suffix to son.
    const mergedSameList = mergeRosterHolders({
      people: [],
      officeholders: [],
      seats: new Map([[officeKey, 5]]),
      holdings: pageOut.holdings,
      derived: [],
    });
    expect(mergedSameList.officeholders).toHaveLength(2);
    expect(
      mergedSameList.people
        .map((p) => [p.name, p.source_key] as const)
        .sort(([a], [b]) => a.localeCompare(b)),
    ).toEqual([
      ['Arthur Lane', `roster:${officeKey}:arthur lane`],
      ['Arthur Lane Jr.', `roster:${officeKey}:arthur lane|jr`],
    ]);

    // Two DIFFERENT lists that differ only in suffix still collapse to one holder and preserve the plain key.
    const fatherHolding = pageOut.holdings[0];
    const sonHolding = pageOut.holdings[1];
    if (fatherHolding === undefined || sonHolding === undefined) {
      throw new Error('expected two holdings');
    }
    const mergedTwoLists = mergeRosterHolders({
      people: [],
      officeholders: [],
      seats: new Map([[officeKey, 5]]),
      holdings: [
        {
          ...fatherHolding,
          proof: {
            ...fatherHolding.proof,
            source_url: 'https://site-a.example.gov/board',
          },
        },
        {
          ...sonHolding,
          proof: {
            ...sonHolding.proof,
            source_url: 'https://site-b.example.gov/board',
          },
        },
      ],
      derived: [],
    });
    expect(mergedTwoLists.officeholders).toHaveLength(1);
    expect(mergedTwoLists.people.map((p) => p.source_key)).toEqual([
      `roster:${officeKey}:arthur lane`,
    ]);

    // A single Jr. alone on a board keeps the exact existing plain person key (no key churn).
    const singleJr = mergeRosterHolders({
      people: [],
      officeholders: [],
      seats: new Map([[officeKey, 5]]),
      holdings: [sonHolding],
      derived: [],
    });
    expect(singleJr.people.map((p) => p.source_key)).toEqual([`roster:${officeKey}:arthur lane`]);
  });

  it('treats sc-ec-winners as fallback-only so a board page keeps an appointed replacement over a departed 2024 winner', () => {
    const officeKey = 'sc-example-school-board-7';
    const makeHolding = (
      kind: 'body_page' | 'directory',
      first: string,
      last: string,
      checkedAt: string,
      directory?: string,
    ): RosterHolding => ({
      kind,
      ...(directory !== undefined ? { directory } : {}),
      officeKey,
      name: `${first} ${last}`,
      first,
      middle: null,
      last,
      suffix: null,
      seatLabel: null,
      since: null,
      sinceProof: null,
      termEnd: null,
      termEndProof: null,
      website: null,
      proof: {
        source_url:
          kind === 'body_page'
            ? 'https://example.sc.gov/school-board'
            : 'https://vrems.scvotes.sc.gov/Candidate/CandidateSearch/',
        quote: `${first} ${last}`,
        confidence: 'medium',
        checked_at: checkedAt,
      },
    });

    const boardPage = [
      ['Avery', 'One'],
      ['Bailey', 'Two'],
      ['Casey', 'Three'],
      ['Devon', 'Four'],
      ['Ellis', 'Five'],
      ['Finley', 'Six'],
      ['Gray', 'Appointed'],
    ].map(([first, last]) =>
      makeHolding('body_page', first ?? '', last ?? '', '2026-12-27T12:00:00.000Z'),
    );
    const scWinners = [
      ['Avery', 'One'],
      ['Bailey', 'Two'],
      ['Casey', 'Three'],
      ['Devon', 'Four'],
      ['Ellis', 'Five'],
      ['Finley', 'Six'],
      ['Harper', 'Departed'],
    ].map(([first, last]) =>
      makeHolding(
        'directory',
        first ?? '',
        last ?? '',
        '2026-12-27T12:00:00.000Z',
        'sc-ec-winners',
      ),
    );

    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [...boardPage, ...scWinners],
      seats: new Map([[officeKey, 7]]),
      derived: [],
    });
    const peopleByKey = new Map(merged.people.map((p) => [p.source_key, p.name]));
    const seatedNames = merged.officeholders
      .filter((h) => h.office_key === officeKey && h.until === null)
      .map((h) => peopleByKey.get(h.person_key))
      .sort();
    expect(seatedNames).toEqual([
      'Avery One',
      'Bailey Two',
      'Casey Three',
      'Devon Four',
      'Ellis Five',
      'Finley Six',
      'Gray Appointed',
    ]);

    // When the board has no own page, sc-ec-winners still fills all 7 seats.
    const emptyMerged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: scWinners,
      seats: new Map([[officeKey, 7]]),
      derived: [],
    });
    expect(emptyMerged.officeholders.filter((h) => h.until === null)).toHaveLength(7);
  });

  it('seats offset-numbered subdivision districts (Greenville Areas 17-28) onto a 12-seat single-office board', () => {
    const unit = rowJurisdiction('census:210917', {
      state: 'SC',
      kind: 'school_district',
      name: 'Greenville County School District',
    });
    const boardRec = rowOffice('sc-greenville-school-board', {
      jurisdiction_key: unit.source_key,
      district_key: 'county_approx:census:210917',
      office_type_id: 'school-board',
      title: 'Greenville County School District Board of Trustees',
      seats: 12,
      body_size: 12,
      placeholder: false,
      seat_count_known: true,
    });
    const rows = Array.from({ length: 12 }, (_, idx) => {
      const area = 17 + idx;
      const converted = directoryHolderOf(
        makeDirectoryRow({
          directory: 'sc-ec-winners',
          unit: {
            state: 'SC',
            name: 'Greenville County School District',
            kind: 'school_district',
            county: 'Greenville County',
          },
          officeTitle: 'School Board Trustee',
          bodyName: 'School Board',
          seat: `Area ${String(area)}`,
          holder: {
            full: `Jordan Trustee${String(area)}`,
            first: 'Jordan',
            middle: null,
            last: `Trustee${String(area)}`,
            suffix: null,
            nickname: null,
          },
          sourceUrl: 'https://vrems.scvotes.sc.gov/Candidate/CandidateSearch/',
          quote: `School Board, ${String(area)} Greenville County … Jordan Trustee${String(area)}`,
          readOn: '2026-12-27',
        }),
      );
      if (converted === null) throw new Error('expected valid directory holder');
      return converted;
    });

    const placed = placeDirectoryRows({
      units: [unit],
      offices: [bodyOfficeOf(boardRec)],
      records: new Map([[boardRec.slug, boardRec]]),
      rows,
      checkedAt: '2026-12-27T12:00:00.000Z',
      today: '2026-12-27',
    });

    expect(placed.listed).toEqual([]);
    expect(placed.holdings).toHaveLength(12);
    expect(placed.holdings.map((h) => h.seatLabel)).toEqual(
      Array.from({ length: 12 }, (_, idx) => `Area ${String(17 + idx)}`),
    );
  });

  it('treats wi-type-a-spring-notices as fallback-only so partial spring notices never cut a full board', () => {
    const officeKey = 'wi-fixture-school-board';
    const makeHolding = (
      kind: 'body_page' | 'directory',
      first: string,
      last: string,
      checkedAt: string,
      directory?: string,
    ): RosterHolding => ({
      kind,
      ...(directory === undefined ? {} : { directory }),
      officeKey,
      name: `${first} ${last}`,
      first,
      middle: null,
      last,
      suffix: null,
      seatLabel: null,
      since: null,
      sinceProof: null,
      termEnd: null,
      termEndProof: null,
      website: null,
      proof: {
        source_url:
          kind === 'body_page'
            ? 'https://example.gov/wi/board'
            : 'https://example.gov/wi/type-a-notice',
        quote: `${first} ${last}`,
        confidence: 'medium',
        checked_at: checkedAt,
      },
    });
    const fullBoard = [
      ['Alex', 'One'],
      ['Blake', 'Two'],
      ['Casey', 'Three'],
      ['Devon', 'Four'],
      ['Ellis', 'Five'],
      ['Finley', 'Six'],
      ['Rob', 'Seven'],
    ].map(([first, last]) =>
      makeHolding('body_page', first ?? '', last ?? '', '2026-12-20T05:00:00.000Z'),
    );
    const springNotice = [
      ['Alex', 'One'],
      ['Blake', 'Two'],
      ['Robert', 'Seven'],
    ].map(([first, last]) =>
      makeHolding(
        'directory',
        first ?? '',
        last ?? '',
        '2026-12-28T05:00:00.000Z',
        'wi-type-a-spring-notices',
      ),
    );

    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [...fullBoard, ...springNotice],
      seats: new Map([[officeKey, 7]]),
      derived: [],
    });
    expect(merged.officeholders).toHaveLength(7);
  });
});

describe('mergeRosterHolders person key joining for normalized WA PDC names', () => {
  const waOffice = 'wa-fixtureville-city-council-position-2';
  const oldKey = rosterPersonKey(waOffice, 'alderman e');
  const newKey = rosterPersonKey(waOffice, 'dorothy alderman');
  const keyChange = {
    personId: 'P-501',
    oldName: 'ALDERMAN DOROTHY E',
    newName: 'Dorothy E Alderman',
    oldNameKey: 'alderman e',
    newNameKey: 'dorothy alderman',
  };
  const waProof = {
    source_url: 'https://my.pdc.wa.gov/public/registrations/financial-affairs-disclosure#500001',
    quote: 'F-1 #500001 | City Council Member | Fixtureville | Position 2 | Dorothy E Alderman',
    confidence: 'medium' as const,
    checked_at: '2026-12-27T03:00:00.000Z',
  };
  const normalizedHolding = {
    kind: 'directory' as const,
    directory: WA_PDC_OFFICIALS.key,
    officeKey: waOffice,
    name: 'Dorothy E Alderman',
    first: 'Dorothy',
    middle: 'E',
    last: 'Alderman',
    suffix: null,
    seatLabel: 'Position 2',
    since: '2024-01-01',
    termEnd: '2027-12-31',
    proof: waProof,
    sinceProof: waProof,
    termEndProof: waProof,
    website: null,
  };

  it('reuses the existing person key and slug from previousPeople so renamed officials keep their page', () => {
    const priorPerson = BPersonSchema.parse({
      source_key: oldKey,
      slug: 'alderman-dorothy-e-wa-fixtureville',
      name: 'ALDERMAN DOROTHY E',
      first_name: 'ALDERMAN',
      middle_name: 'DOROTHY',
      last_name: 'E',
      suffix: null,
      party: null,
      photo: null,
      website: null,
      roster_only: false,
      origin: { created_by: 'bundle', key: oldKey, datasets: ['crawl'] },
    });

    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [normalizedHolding],
      seats: new Map([[waOffice, 1]]),
      derived: [],
      personKeyChanges: [keyChange],
      previousPeople: [priorPerson],
    });

    expect(merged.counts['roster_person_key_joined']).toBe(1);
    expect(merged.people).toHaveLength(1);
    expect(merged.people[0]).toMatchObject({
      source_key: oldKey,
      slug: 'alderman-dorothy-e-wa-fixtureville',
      name: 'Dorothy E Alderman',
      first_name: 'Dorothy',
      middle_name: 'E',
      last_name: 'Alderman',
    });
    expect(merged.officeholders).toHaveLength(1);
    expect(merged.officeholders[0]?.person_key).toBe(oldKey);
    expect(merged.people.some((p) => p.source_key === newKey)).toBe(false);
  });

  it('confirms an existing current officeholder by oldPersonKey, updates their display name to First-Last, and corroborates with a second source', () => {
    const existingPerson = BPersonSchema.parse({
      source_key: oldKey,
      slug: 'alderman-dorothy-e-wa-fixtureville',
      name: 'ALDERMAN DOROTHY E',
      first_name: 'ALDERMAN',
      middle_name: 'DOROTHY',
      last_name: 'E',
      suffix: null,
      party: null,
      photo: null,
      website: null,
      roster_only: false,
      origin: { created_by: 'bundle', key: oldKey, datasets: ['crawl'] },
    });
    const existingHolder = BOfficeholderSchema.parse({
      source_key: `${waOffice}|${oldKey}|2024-01-01`,
      office_key: waOffice,
      person_key: oldKey,
      seat_label: 'Position 2',
      since: '2024-01-01',
      until: null,
      term_end: null,
      seat_up_next: null,
      term_limited: null,
      not_running: null,
      cash_on_hand_cents: null,
      cash_as_of: null,
      cash_source_url: null,
      field_meta: {
        person: {
          source_url: 'https://data.wa.gov/d/ehbc-shxw',
          quote: 'ALDERMAN DOROTHY E',
          confidence: 'medium',
          checked_at: '2026-12-20T03:00:00.000Z',
        },
      },
    });
    const cityPageHolding = {
      kind: 'body_page' as const,
      officeKey: waOffice,
      name: 'Dorothy E Alderman',
      first: 'Dorothy',
      middle: 'E',
      last: 'Alderman',
      suffix: null,
      seatLabel: 'Position 2',
      since: null,
      termEnd: null,
      proof: {
        source_url: 'https://fixtureville.wa.gov/council',
        quote: 'Position 2 — Dorothy E Alderman',
        confidence: 'medium' as const,
        checked_at: '2026-12-27T04:00:00.000Z',
      },
      sinceProof: null,
      termEndProof: null,
      website: null,
    };

    const merged = mergeRosterHolders({
      people: [existingPerson],
      officeholders: [existingHolder],
      holdings: [normalizedHolding, cityPageHolding],
      seats: new Map([[waOffice, 1]]),
      derived: [],
      personKeyChanges: [keyChange],
    });

    expect(merged.counts['roster_person_key_joined']).toBe(1);
    expect(merged.counts['roster_confirmed']).toBe(2);
    expect(merged.counts['roster_over_seats']).toBe(0);
    expect(merged.people).toHaveLength(1);
    expect(merged.people[0]).toMatchObject({
      source_key: oldKey,
      slug: 'alderman-dorothy-e-wa-fixtureville',
      name: 'Dorothy E Alderman',
      first_name: 'Dorothy',
      last_name: 'Alderman',
    });
    expect(merged.officeholders).toHaveLength(1);
    expect(merged.officeholders[0]?.person_key).toBe(oldKey);
    expect(merged.officeholders[0]?.field_meta['person']?.confidence).toBe('high');
  });

  it('reuses oldPersonKey when present in the frozen people slug registry even without previousPeople', () => {
    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [normalizedHolding],
      seats: new Map([[waOffice, 1]]),
      derived: [],
      personKeyChanges: [keyChange],
      registeredPersonKeys: new Set([oldKey]),
    });

    expect(merged.counts['roster_person_key_joined']).toBe(1);
    expect(merged.people).toHaveLength(1);
    expect(merged.people[0]?.source_key).toBe(oldKey);
    expect(merged.people[0]?.name).toBe('Dorothy E Alderman');
  });

  it('persists person_key_changes in StoredDirectoriesSchema', () => {
    const parsed = StoredDirectoriesSchema.parse({
      rows: [],
      outcomes: { [WA_PDC_OFFICIALS.key]: 'ok' },
      person_key_changes: {
        [WA_PDC_OFFICIALS.key]: [
          {
            person_id: keyChange.personId,
            old_name: keyChange.oldName,
            new_name: keyChange.newName,
            old_name_key: keyChange.oldNameKey,
            new_name_key: keyChange.newNameKey,
          },
        ],
      },
    });
    expect(parsed.person_key_changes?.[WA_PDC_OFFICIALS.key]).toHaveLength(1);
  });

  it('places Ohio CCAO and Oregon Blue Book multi-seat county boards alongside single-seat row officers', () => {
    const ohUnit = rowJurisdiction('county:39049', {
      state: 'OH',
      kind: 'county',
      name: 'Franklin County',
    });
    const ohCommission = rowOffice('oh-franklin-county-commission', {
      jurisdiction_key: ohUnit.source_key,
      office_type_id: 'county-commission',
      title: 'County commissioner, Franklin County',
      seats: 3,
      placeholder: false,
    });
    const ohAuditor = rowOffice('oh-franklin-county-auditor', {
      jurisdiction_key: ohUnit.source_key,
      office_type_id: 'county-auditor',
      title: 'Franklin County Auditor',
      seats: 1,
      placeholder: false,
    });
    const orUnit = rowJurisdiction('county:41051', {
      state: 'OR',
      kind: 'county',
      name: 'Multnomah County',
    });
    const orCommission = rowOffice('or-multnomah-county-commission', {
      jurisdiction_key: orUnit.source_key,
      office_type_id: 'county-commission',
      title: 'County commissioner, Multnomah County',
      seats: 4,
      placeholder: false,
    });
    const orSheriff = rowOffice('or-multnomah-county-sheriff', {
      jurisdiction_key: orUnit.source_key,
      office_type_id: 'county-sheriff',
      title: 'Multnomah County Sheriff',
      seats: 1,
      placeholder: false,
    });

    const mk = (
      directory: string,
      state: string,
      unitName: string,
      officeTitle: string,
      first: string,
      last: string,
    ) =>
      directoryHolderOf(
        makeDirectoryRow({
          directory,
          unit: { state, kind: 'county', name: unitName, county: null },
          officeTitle,
          bodyName: null,
          seat: null,
          holder: {
            full: `${first} ${last}`,
            first,
            middle: null,
            last,
            suffix: null,
            nickname: null,
          },
          sourceUrl: 'https://example.gov/county-roster',
          quote: `${unitName} | ${officeTitle} | ${first} ${last}`,
          readOn: '2026-12-29',
        }),
      );

    const rowsInput = [
      mk('oh-ccao-county-officials', 'OH', 'Franklin County', 'Commissioner', 'Avery', 'One'),
      mk('oh-ccao-county-officials', 'OH', 'Franklin County', 'Commissioner', 'Bailey', 'Two'),
      mk('oh-ccao-county-officials', 'OH', 'Franklin County', 'Commissioner', 'Casey', 'Three'),
      mk('oh-ccao-county-officials', 'OH', 'Franklin County', 'Auditor', 'Devon', 'Four'),
      mk(
        'or-sos-bluebook-counties',
        'OR',
        'Multnomah County',
        'County Commissioner',
        'Ellis',
        'Five',
      ),
      mk(
        'or-sos-bluebook-counties',
        'OR',
        'Multnomah County',
        'County Commissioner',
        'Finley',
        'Six',
      ),
      mk('or-sos-bluebook-counties', 'OR', 'Multnomah County', 'Sheriff', 'Harper', 'Seven'),
    ].filter((r): r is NonNullable<typeof r> => r !== null);

    const placed = placeDirectoryRows({
      rows: rowsInput,
      units: [ohUnit, orUnit],
      offices: [ohCommission, ohAuditor, orCommission, orSheriff].map(bodyOfficeOf),
      records: new Map([ohCommission, ohAuditor, orCommission, orSheriff].map((o) => [o.slug, o])),
      checkedAt: '2026-12-29T12:00:00.000Z',
      today: '2026-12-29',
    });

    expect(placed.holdings.map((h) => [h.officeKey, h.name])).toEqual([
      [ohCommission.slug, 'Avery One'],
      [ohCommission.slug, 'Bailey Two'],
      [ohCommission.slug, 'Casey Three'],
      [ohAuditor.slug, 'Devon Four'],
      [orCommission.slug, 'Ellis Five'],
      [orCommission.slug, 'Finley Six'],
      [orSheriff.slug, 'Harper Seven'],
    ]);
  });

  it('drops a single TX TEA Board Assistant Secretary row only when the board has seats + 1 rows', () => {
    const officeKey = 'tx-fixture-isd-board';
    const mk = (first: string, last: string, role?: string): RosterHolding => ({
      kind: 'directory',
      directory: 'tx-tea-school-boards',
      officeKey,
      name: `${first} ${last}`,
      first,
      middle: null,
      last,
      suffix: null,
      seatLabel: null,
      since: null,
      sinceProof: null,
      termEnd: null,
      termEndProof: null,
      website: null,
      proof: {
        source_url: 'https://tealprod.tea.state.tx.us/AskTED',
        quote: `${first} ${last} | ${role ?? 'Board Member'}`,
        confidence: 'medium',
        checked_at: '2026-12-29T06:00:00.000Z',
      },
      ...(role === undefined ? {} : { role }),
    });

    const sevenTrustees = [
      mk('Avery', 'One', 'Board President'),
      mk('Bailey', 'Two', 'Board Vice President'),
      mk('Casey', 'Three', 'Board Secretary'),
      mk('Devon', 'Four', 'Board Member'),
      mk('Ellis', 'Five', 'Board Member'),
      mk('Finley', 'Six', 'Board Member'),
      mk('Harper', 'Seven', 'Board Member'),
    ];
    const assistant = mk('Jordan', 'Staff', 'Board Assistant Secretary');

    const overByOne = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [...sevenTrustees, assistant],
      seats: new Map([[officeKey, 7]]),
      derived: [],
    });
    expect(overByOne.counts['roster_over_seats_held_offices'] ?? 0).toBe(0);
    expect(overByOne.officeholders).toHaveLength(7);
    const placedPersonKeys = new Set(overByOne.officeholders.map((o) => o.person_key));
    expect(
      overByOne.people.some((p) => placedPersonKeys.has(p.source_key) && p.name === 'Jordan Staff'),
    ).toBe(false);

    // Within modeled seat count: keep the Board Assistant Secretary row.
    const withinSeats = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [...sevenTrustees.slice(0, 6), assistant],
      seats: new Map([[officeKey, 7]]),
      derived: [],
    });
    expect(withinSeats.officeholders).toHaveLength(7);
    const withinKeys = new Set(withinSeats.officeholders.map((o) => o.person_key));
    expect(
      withinSeats.people.some((p) => withinKeys.has(p.source_key) && p.name === 'Jordan Staff'),
    ).toBe(true);
  });

  it('lets Connecticut OnBoardGOV win over CT State Register on shared offices while retaining Register-only offices', () => {
    const mk = (officeKey: string, directory: string, name: string): RosterHolding => {
      const [first = name, last = name] = name.split(' ');
      return {
        kind: 'directory',
        directory,
        officeKey,
        name,
        first,
        middle: null,
        last,
        suffix: null,
        seatLabel: null,
        since: null,
        sinceProof: null,
        termEnd: null,
        termEndProof: null,
        website: null,
        proof: {
          source_url: 'https://example.gov/ct',
          quote: `${officeKey} | ${name}`,
          confidence: 'medium',
          checked_at: '2026-12-29T06:00:00.000Z',
        },
      };
    };

    const filtered = preferOnBoardOverCtRegister([
      mk('ct-waterford-selectmen', 'ct-sots-register', 'Older Register'),
      mk('ct-waterford-selectmen', 'onboardgov', 'Portal Member'),
      mk('ct-waterford-clerk', 'ct-sots-register', 'Register Clerk'),
    ]);
    expect(filtered.map((h) => [h.officeKey, h.directory, h.name])).toEqual([
      ['ct-waterford-selectmen', 'onboardgov', 'Portal Member'],
      ['ct-waterford-clerk', 'ct-sots-register', 'Register Clerk'],
    ]);
  });

  it('wires the same-name different-county guard into bodyFacts and rejects wrong-county collisions at the stage level', async () => {
    const runCollisionScenario = async (pageHtml: string) => {
      const { bucket, ctx } = await setup(DAY_1);
      const butlerCountyKey = 'county:42019';
      const lancasterCountyKey = 'county:42071';
      const clayButlerKey = 'census:420191';
      const clayLancasterKey = 'census:420711';
      const clayButlerSlug = 'pa-clay-township-butler-supervisors';
      const clayLancasterSlug = 'pa-clay-township-lancaster-supervisors';

      await writeStageOutput(bucket, 's01-base', STATE, {
        jurisdictions: [
          rowJurisdiction(butlerCountyKey, {
            kind: 'county',
            name: 'Butler County',
            state: STATE,
          }),
          rowJurisdiction(lancasterCountyKey, {
            kind: 'county',
            name: 'Lancaster County',
            state: STATE,
          }),
          rowJurisdiction(clayButlerKey, {
            kind: 'township',
            name: 'Clay Township',
            state: STATE,
            parent_key: butlerCountyKey,
            website: null,
          }),
          rowJurisdiction(clayLancasterKey, {
            kind: 'township',
            name: 'Clay Township',
            state: STATE,
            parent_key: lancasterCountyKey,
            website: null,
          }),
        ],
      });
      await writeStageOutput(bucket, 's04-expand', STATE, {
        [OFFICE_REFS_FILE]: [
          officeRef(clayButlerSlug, {
            identity: `${clayButlerKey}|township-board|at-large`,
            office_type_id: 'township-board',
            jurisdiction_key: clayButlerKey,
            jurisdiction_kind: 'township',
            county_geoid: '42019',
            seats: 3,
            body_size: 3,
          }),
          officeRef(clayLancasterSlug, {
            identity: `${clayLancasterKey}|township-board|at-large`,
            office_type_id: 'township-board',
            jurisdiction_key: clayLancasterKey,
            jurisdiction_kind: 'township',
            county_geoid: '42071',
            seats: 3,
            body_size: 3,
          }),
        ],
        offices: [
          rowOffice(clayButlerSlug, {
            jurisdiction_key: clayButlerKey,
            office_type_id: 'township-board',
            title: 'Clay Township Board of Supervisors',
            seats: 3,
          }),
          rowOffice(clayLancasterSlug, {
            jurisdiction_key: clayLancasterKey,
            office_type_id: 'township-board',
            title: 'Clay Township Board of Supervisors',
            seats: 3,
          }),
        ],
      });

      const membersUrl = 'https://claytownship.example.org/supervisors';
      const checkedAt = '2026-11-25T06:10:04.027Z';
      const clayBody: GoverningBodyRow = {
        unit_key: clayButlerKey,
        office_type_ids: ['township-board'],
        name: 'Clay Township',
        site: 'https://claytownship.example.org/',
        platform: 'other',
        pages: [{ url: membersUrl, role: 'members', page_kind: 'roster' }],
        found_via: 'site_table',
        read_on: '2026-11-20',
        terms: { url: null, read_on: '2026-11-20', decision: 'no_terms_found' },
      };

      const module = makeS09Local({
        loadDiscovery: () => Promise.resolve(discovery([])),
        budget: LOCAL_REQUEST_BUDGET,
        rosters: {
          ...rosterDeps({ count: 0 }),
          directories: () => Promise.resolve([]),
          bodies: () =>
            Promise.resolve({
              bodies: [clayBody],
              pages: new Map([[membersUrl, { url: membersUrl, html: pageHtml, checkedAt }]]),
            }),
        },
      });
      const result = await runStage(module, ctx, [STATE], { dryRun: false });
      expect(result.exitCode).toBe(0);
      const holders = await rows(bucket, 'officeholders', BOfficeholderSchema);
      const meta = await readStageMeta(bucket, 's09-local', STATE);
      const rostersCheck = meta?.checks.find((c) => c.name === 'rosters');
      return { holders, rostersDetail: rostersCheck?.detail ?? '' };
    };

    const rosterTable = `
      <table>
        <thead><tr><th>Name</th><th>Title</th></tr></thead>
        <tbody>
          <tr><td>Arthur Lane</td><td>Supervisor</td></tr>
          <tr><td>Clara Benton</td><td>Supervisor</td></tr>
          <tr><td>David Harper</td><td>Supervisor</td></tr>
        </tbody>
      </table>`;

    // Wrong-county collision (Lancaster County text on Butler County's Clay Township unit) MUST be rejected.
    const wrongCounty = await runCollisionScenario(
      `<main><h1>Clay Township Board of Supervisors</h1><p>Serving Lancaster County, PA.</p>${rosterTable}</main>`,
    );
    expect(wrongCounty.holders).toHaveLength(0);
    expect(wrongCounty.rostersDetail).toContain('body_same_name_county_rejected=1');

    // Unproven page mentioning neither county MUST also be rejected for an ambiguous multi-county name.
    const unproven = await runCollisionScenario(
      `<main><h1>Clay Township Board of Supervisors</h1>${rosterTable}</main>`,
    );
    expect(unproven.holders).toHaveLength(0);
    expect(unproven.rostersDetail).toContain('body_same_name_county_rejected=1');

    // Page explicitly naming Butler County MUST be accepted and populate all 3 supervisors.
    const rightCounty = await runCollisionScenario(
      `<main><h1>Clay Township Board of Supervisors</h1><p>Located in Butler County, PA.</p>${rosterTable}</main>`,
    );
    expect(rightCounty.holders).toHaveLength(3);
    expect(rightCounty.rostersDetail).not.toContain('body_same_name_county_rejected=');
  });

  it('holds an entire county local directory book in placeDirectoryRows when one sized office gets more than twice its seats', () => {
    const town = rowJurisdiction('census:360991', {
      state: 'NY',
      kind: 'township',
      name: 'Fixture town',
    });
    const supervisorOffice = bodyOfficeOf(
      rowOffice('ny-fixture-town-supervisor', {
        jurisdiction_key: town.source_key,
        office_type_id: 'township-board',
        title: 'Fixture town Supervisor',
        seats: 1,
        placeholder: false,
      }),
    );
    const clerkOffice = bodyOfficeOf(
      rowOffice('ny-fixture-town-clerk', {
        jurisdiction_key: town.source_key,
        office_type_id: 'township-officer',
        title: 'Fixture town Clerk',
        seats: 1,
        placeholder: false,
      }),
    );
    const mkHolder = (officeTitle: string, first: string, last: string) => {
      const h = directoryHolderOf(
        makeDirectoryRow({
          directory: 'ny-saratoga-local-directory',
          unit: { state: 'NY', name: 'Fixture', kind: 'town', county: null },
          officeTitle,
          holder: {
            full: `${first} ${last}`,
            first,
            middle: null,
            last,
            suffix: null,
            nickname: null,
          },
          sourceUrl: 'https://example.gov/county-book.pdf',
          quote: `Fixture ${officeTitle}: ${first} ${last}`,
          readOn: '2026-12-28',
          asOf: '2026-02-01',
        }),
      );
      if (h === null) throw new Error('expected valid directory holder');
      return h;
    };

    const placed = placeDirectoryRows({
      rows: [
        mkHolder('Supervisor', 'Alice', 'One'),
        mkHolder('Supervisor', 'Robert', 'Two'),
        mkHolder('Supervisor', 'Carol', 'Three'),
        mkHolder('Town Clerk', 'David', 'Four'),
      ],
      units: [town],
      offices: [supervisorOffice, clerkOffice],
      checkedAt: '2026-12-28T08:00:00.000Z',
      today: '2026-12-28',
    });

    // 3 unique names on 1-seat Supervisor (> 2 * 1) holds the entire county book, including Clerk.
    expect(placed.holdings).toHaveLength(0);
    expect(placed.counts['directory_over_seat_book_held']).toBe(1);
  });
});

describe('partial directory lists merge onto a chosen full board without replacing it', () => {
  const makeHolding = (
    officeKey: string,
    kind: 'body_page' | 'directory',
    first: string,
    last: string,
    checkedAt: string,
    overrides: Partial<RosterHolding> = {},
  ): RosterHolding => ({
    kind,
    officeKey,
    name: `${first} ${last}`,
    first,
    middle: null,
    last,
    suffix: null,
    seatLabel: null,
    since: null,
    sinceProof: null,
    termEnd: null,
    termEndProof: null,
    website: null,
    proof: {
      source_url:
        kind === 'body_page'
          ? 'https://example.gov/board-members'
          : 'https://example.gov/election-winners',
      quote: `${first} ${last}`,
      confidence: 'medium',
      checked_at: checkedAt,
    },
    ...overrides,
  });

  const seatedNames = (out: ReturnType<typeof mergeRosterHolders>, officeKey: string): string[] => {
    const names = new Map(out.people.map((p) => [p.source_key, p.name]));
    return out.officeholders
      .filter((h) => h.office_key === officeKey && h.until === null)
      .map((h) => names.get(h.person_key) ?? '')
      .sort();
  };

  it('classifies partial winner, vacancy, notice, and audit directories separately from full boards', () => {
    for (const key of [
      'in-audit-officials',
      'ca-ceda-2024-winners',
      'ca-cfmr009-unopposed',
      'vt-sos-town-meetings',
      'mn-town-results',
      'mn-paper-town-notices',
      'sd-vacancy-notices',
      'az-maricopa-newly-elected-boards',
      'ny-fire-district-winners-2026',
      'fl-dos-elected',
      'vt-sos-nov-2026-winners',
      'sc-ec-winners',
      'co-sda-transparency',
      'fl-special-district-notices',
      'va-election-winners',
    ]) {
      expect(PARTIAL_DIRECTORIES.has(key), key).toBe(true);
      expect(directoryCoverageOf(key), key).toBe('partial');
    }
    expect(directoryCoverageOf('ca-sos-roster')).toBe('full');
    expect(directoryCoverageOf(undefined)).toBe('full');
  });

  it('keeps five people on a five-seat board when a partial list adds two new members for ended or labeled seats', () => {
    const officeKey = 'az-fixture-school-board-5';
    const fullBoard = [
      makeHolding(officeKey, 'body_page', 'Alice', 'Alder', '2026-11-15T12:00:00.000Z', {
        termEnd: '2028-12-31',
      }),
      makeHolding(officeKey, 'body_page', 'Ben', 'Birch', '2026-11-15T12:00:00.000Z', {
        termEnd: '2028-12-31',
      }),
      makeHolding(officeKey, 'body_page', 'Cara', 'Cedar', '2026-11-15T12:00:00.000Z', {
        termEnd: '2028-12-31',
      }),
      makeHolding(officeKey, 'body_page', 'Dan', 'Dogwood', '2026-11-15T12:00:00.000Z', {
        termEnd: '2026-12-31',
      }),
      makeHolding(officeKey, 'body_page', 'Eva', 'Elm', '2026-11-15T12:00:00.000Z', {
        termEnd: '2026-12-31',
      }),
    ];
    const partialWinners = [
      makeHolding(officeKey, 'directory', 'Finn', 'Fir', '2026-12-27T12:00:00.000Z', {
        directory: 'az-maricopa-newly-elected-boards',
        since: '2027-01-01',
        termEnd: '2030-12-31',
      }),
      makeHolding(officeKey, 'directory', 'Gina', 'Grove', '2026-12-27T12:00:00.000Z', {
        directory: 'az-maricopa-newly-elected-boards',
        since: '2027-01-01',
        termEnd: '2030-12-31',
      }),
    ];

    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [...fullBoard, ...partialWinners],
      seats: new Map([[officeKey, 5]]),
      derived: [],
    });

    expect(seatedNames(merged, officeKey)).toEqual([
      'Alice Alder',
      'Ben Birch',
      'Cara Cedar',
      'Finn Fir',
      'Gina Grove',
    ]);
    expect(merged.officeholders).toHaveLength(5);

    // Seat-labeled partial replacements also preserve the other three sitting members.
    const labeledOffice = 'az-fixture-labeled-board-5';
    const labeledBoard = [1, 2, 3, 4, 5].map((n) =>
      makeHolding(
        labeledOffice,
        'body_page',
        `Member${String(n)}`,
        'Stone',
        '2026-11-15T12:00:00.000Z',
        {
          seatLabel: `Seat ${String(n)}`,
        },
      ),
    );
    const labeledWinners = [
      makeHolding(labeledOffice, 'directory', 'Nora', 'North', '2026-12-27T12:00:00.000Z', {
        directory: 'az-maricopa-newly-elected-boards',
        seatLabel: 'Seat 4',
        since: '2027-01-01',
      }),
      makeHolding(labeledOffice, 'directory', 'Owen', 'Oak', '2026-12-27T12:00:00.000Z', {
        directory: 'az-maricopa-newly-elected-boards',
        seatLabel: 'Seat 5',
        since: '2027-01-01',
      }),
    ];
    const mergedLabeled = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [...labeledBoard, ...labeledWinners],
      seats: new Map([[labeledOffice, 5]]),
      derived: [],
    });
    expect(seatedNames(mergedLabeled, labeledOffice)).toEqual([
      'Member1 Stone',
      'Member2 Stone',
      'Member3 Stone',
      'Nora North',
      'Owen Oak',
    ]);
  });

  it('leaves four sitting fire commissioners in place when one fire winner arrives', () => {
    const fireBoard = 'ny-fire-board-5';
    const fullBoard = [
      makeHolding(fireBoard, 'body_page', 'Alice', 'Ash', '2026-12-01T12:00:00.000Z', {
        termEnd: '2027-12-31',
      }),
      makeHolding(fireBoard, 'body_page', 'Bob', 'Brook', '2026-12-01T12:00:00.000Z', {
        termEnd: '2028-12-31',
      }),
      makeHolding(fireBoard, 'body_page', 'Clara', 'Creek', '2026-12-01T12:00:00.000Z', {
        termEnd: '2029-12-31',
      }),
      makeHolding(fireBoard, 'body_page', 'David', 'Dale', '2026-12-01T12:00:00.000Z', {
        termEnd: '2030-12-31',
      }),
      makeHolding(fireBoard, 'body_page', 'Erin', 'Edge', '2026-12-01T12:00:00.000Z', {
        termEnd: '2026-12-31',
      }),
    ];
    const oneWinner = [
      makeHolding(fireBoard, 'directory', 'Frank', 'Flame', '2026-12-27T12:00:00.000Z', {
        directory: 'ny-fire-district-winners-2026',
        since: '2027-01-01',
        termEnd: '2031-12-31',
      }),
    ];

    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [...fullBoard, ...oneWinner],
      seats: new Map([[fireBoard, 5]]),
      derived: [],
    });

    expect(seatedNames(merged, fireBoard)).toEqual([
      'Alice Ash',
      'Bob Brook',
      'Clara Creek',
      'David Dale',
      'Frank Flame',
    ]);

    // When nobody knows which seat was up, keep all five sitting members and hold the fire winner.
    const unknownSeatBoard = [
      makeHolding(fireBoard, 'body_page', 'Alice', 'Ash', '2026-12-01T12:00:00.000Z'),
      makeHolding(fireBoard, 'body_page', 'Bob', 'Brook', '2026-12-01T12:00:00.000Z'),
      makeHolding(fireBoard, 'body_page', 'Clara', 'Creek', '2026-12-01T12:00:00.000Z'),
      makeHolding(fireBoard, 'body_page', 'David', 'Dale', '2026-12-01T12:00:00.000Z'),
      makeHolding(fireBoard, 'body_page', 'Erin', 'Edge', '2026-12-01T12:00:00.000Z'),
    ];
    const heldWinner = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [...unknownSeatBoard, ...oneWinner],
      seats: new Map([[fireBoard, 5]]),
      derived: [],
    });
    expect(seatedNames(heldWinner, fireBoard)).toEqual([
      'Alice Ash',
      'Bob Brook',
      'Clara Creek',
      'David Dale',
      'Erin Edge',
    ]);
    expect(heldWinner.counts['roster_partial_held']).toBe(1);
  });

  it('does not let a newer unchanged page send partial winners away', () => {
    const officeKey = 'az-unchanged-page-board-5';
    // Re-fetched on 2027-01-15, but names have not changed since 2026-10-01 (`firstSeenOn`).
    const unchangedPage = [
      makeHolding(officeKey, 'body_page', 'Alice', 'Alder', '2027-01-15T12:00:00.000Z', {
        firstSeenOn: '2026-10-01',
        seatLabel: 'Seat 1',
      }),
      makeHolding(officeKey, 'body_page', 'Ben', 'Birch', '2027-01-15T12:00:00.000Z', {
        firstSeenOn: '2026-10-01',
        seatLabel: 'Seat 2',
      }),
      makeHolding(officeKey, 'body_page', 'Cara', 'Cedar', '2027-01-15T12:00:00.000Z', {
        firstSeenOn: '2026-10-01',
        seatLabel: 'Seat 3',
      }),
      makeHolding(officeKey, 'body_page', 'Dan', 'Dogwood', '2027-01-15T12:00:00.000Z', {
        firstSeenOn: '2026-10-01',
        seatLabel: 'Seat 4',
      }),
      makeHolding(officeKey, 'body_page', 'Eva', 'Elm', '2027-01-15T12:00:00.000Z', {
        firstSeenOn: '2026-10-01',
        seatLabel: 'Seat 5',
      }),
    ];
    const winners = [
      makeHolding(officeKey, 'directory', 'Finn', 'Fir', '2026-12-27T12:00:00.000Z', {
        directory: 'az-maricopa-newly-elected-boards',
        seatLabel: 'Seat 4',
        since: '2027-01-01',
      }),
      makeHolding(officeKey, 'directory', 'Gina', 'Grove', '2026-12-27T12:00:00.000Z', {
        directory: 'az-maricopa-newly-elected-boards',
        seatLabel: 'Seat 5',
        since: '2027-01-01',
      }),
    ];

    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [...unchangedPage, ...winners],
      seats: new Map([[officeKey, 5]]),
      derived: [],
    });

    expect(seatedNames(merged, officeKey)).toEqual([
      'Alice Alder',
      'Ben Birch',
      'Cara Cedar',
      'Finn Fir',
      'Gina Grove',
    ]);
  });

  it('prevents a 2024 winner who later left from returning when a newer full list omits them', () => {
    const officeKey = 'ca-fixture-board-5';
    // Full board updated in 2026-06-01 (after the 2024 winner's term began on 2024-12-06) with 4
    // sitting members (1 open seat after the 2024 winner resigned).
    const newerFullList = [
      makeHolding(officeKey, 'body_page', 'Alice', 'Alder', '2026-06-01T12:00:00.000Z', {
        listedOn: '2026-06-01',
        seatLabel: 'Area 1',
        termEnd: '2028-12-01',
      }),
      makeHolding(officeKey, 'body_page', 'Ben', 'Birch', '2026-06-01T12:00:00.000Z', {
        listedOn: '2026-06-01',
        seatLabel: 'Area 3',
        termEnd: '2028-12-01',
      }),
      makeHolding(officeKey, 'body_page', 'Cara', 'Cedar', '2026-06-01T12:00:00.000Z', {
        listedOn: '2026-06-01',
        seatLabel: 'Area 4',
        termEnd: '2028-12-01',
      }),
      makeHolding(officeKey, 'body_page', 'Dan', 'Dogwood', '2026-06-01T12:00:00.000Z', {
        listedOn: '2026-06-01',
        seatLabel: 'Area 5',
        termEnd: '2028-12-01',
      }),
    ];
    const departedWinner2024 = [
      makeHolding(officeKey, 'directory', 'Eva', 'Exited', '2026-12-27T12:00:00.000Z', {
        directory: 'ca-ceda-2024-winners',
        seatLabel: 'Area 2',
        since: '2024-12-06',
        listedOn: '2024-11-05',
        termEnd: '2028-12-01',
      }),
    ];

    const mergedOpenSeat = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [...newerFullList, ...departedWinner2024],
      seats: new Map([[officeKey, 5]]),
      derived: [],
    });
    expect(seatedNames(mergedOpenSeat, officeKey)).toEqual([
      'Alice Alder',
      'Ben Birch',
      'Cara Cedar',
      'Dan Dogwood',
    ]);
    expect(mergedOpenSeat.counts['roster_partial_stale_held']).toBe(1);

    // Also does not overwrite a replacement appointee in Area 2 on the newer full list.
    const withAppointee = [
      ...newerFullList,
      makeHolding(officeKey, 'body_page', 'Holly', 'Heath', '2026-06-01T12:00:00.000Z', {
        listedOn: '2026-06-01',
        seatLabel: 'Area 2',
        termEnd: '2028-12-01',
      }),
    ];
    const mergedAppointed = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [...withAppointee, ...departedWinner2024],
      seats: new Map([[officeKey, 5]]),
      derived: [],
    });
    expect(seatedNames(mergedAppointed, officeKey)).toEqual([
      'Alice Alder',
      'Ben Birch',
      'Cara Cedar',
      'Dan Dogwood',
      'Holly Heath',
    ]);
    expect(mergedAppointed.counts['roster_partial_stale_held']).toBe(1);
  });

  it('never combines two partial winner-only lists into a full board together', () => {
    const officeKey = 'ca-two-partial-lists-5';
    const partialListA = [
      makeHolding(officeKey, 'directory', 'Alice', 'Alder', '2026-12-20T12:00:00.000Z', {
        directory: 'ca-ceda-2024-winners',
        listedOn: '2024-11-05',
      }),
      makeHolding(officeKey, 'directory', 'Ben', 'Birch', '2026-12-20T12:00:00.000Z', {
        directory: 'ca-ceda-2024-winners',
        listedOn: '2024-11-05',
      }),
      makeHolding(officeKey, 'directory', 'Cara', 'Cedar', '2026-12-20T12:00:00.000Z', {
        directory: 'ca-ceda-2024-winners',
        listedOn: '2024-11-05',
      }),
    ];
    const partialListB = [
      makeHolding(officeKey, 'directory', 'Dan', 'Dogwood', '2026-12-27T12:00:00.000Z', {
        directory: 'ca-cfmr009-unopposed',
        listedOn: '2026-11-03',
      }),
      makeHolding(officeKey, 'directory', 'Eva', 'Elm', '2026-12-27T12:00:00.000Z', {
        directory: 'ca-cfmr009-unopposed',
        listedOn: '2026-11-03',
      }),
    ];

    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [...partialListA, ...partialListB],
      seats: new Map([[officeKey, 5]]),
      derived: [],
    });

    // Only the newer single partial list seats its two names; the two partial lists do not merge
    // into a fabricated five-member full board.
    expect(seatedNames(merged, officeKey)).toEqual(['Dan Dogwood', 'Eva Elm']);
    expect(merged.officeholders).toHaveLength(2);
    expect(merged.counts['roster_partial_held']).toBe(3);
  });

  it('enforces shared non-person phrase guard, single-seat conflict holds, city clerk/treasurer title matching, and federal title exclusion in placeDirectoryRows', () => {
    const city = rowJurisdiction('census:998101', {
      kind: 'city',
      name: 'Oakridge city',
      state: 'CA',
      census_active: true,
    });
    const district = rowJurisdiction('census:998102', {
      kind: 'special_district',
      name: 'Cedar Water District',
      state: 'CA',
      census_active: true,
    });
    const county = rowJurisdiction('census:998103', {
      kind: 'county',
      name: 'Maple County',
      state: 'GA',
      census_active: true,
    });
    const council = rowOffice('ca-oakridge-city-council', {
      title: 'Oakridge city Council',
      jurisdiction_key: city.source_key,
      district_key: 'tiger:place:0699101',
      office_type_id: 'city-council',
      seats: 5,
      body_size: 5,
    });
    const mayor = rowOffice('ca-oakridge-city-mayor', {
      title: 'Oakridge city Mayor',
      jurisdiction_key: city.source_key,
      district_key: 'tiger:place:0699101',
      office_type_id: 'mayor',
      seats: 1,
    });
    const waterBoard = rowOffice('ca-cedar-water-board', {
      title: 'Cedar Water District Board of Directors',
      jurisdiction_key: district.source_key,
      district_key: 'tiger:county:06001',
      office_type_id: 'special-district-other',
      seats: 5,
      body_size: 5,
    });
    const coroner = rowOffice('ga-maple-county-coroner', {
      title: 'Maple County Coroner',
      jurisdiction_key: county.source_key,
      district_key: 'tiger:county:13991',
      office_type_id: 'county-row-other',
      seats: 1,
    });
    const allOffices = [council, mayor, waterBoard, coroner];
    const makeDirHolder = (
      unitName: string,
      unitKind: DirectoryHolder['unit_kind'],
      officeTitle: string,
      bodyName: string | null,
      full: string,
      first: string,
      last: string,
      directory: string,
    ): DirectoryHolder => ({
      directory,
      unit_name: unitName,
      unit_kind: unitKind,
      office_title: officeTitle,
      body_name: bodyName,
      seat: null,
      name: full,
      first,
      middle: null,
      last,
      suffix: null,
      role: null,
      term_start: null,
      term_end: '2028-12-31',
      term_years: null,
      body_size: null,
      meeting_schedule: null,
      unit_site: null,
      body_page: null,
      source_url: 'https://example.gov/directory',
      quote: `${officeTitle}: ${full}`,
      read_on: '2026-12-28',
    });

    const placed = placeDirectoryRows({
      rows: [
        // Real surnames Lake, Place, Law, Hall stay allowed on council.
        makeDirHolder(
          'Oakridge',
          'city',
          'Councilmember',
          'City Council',
          'Alice Lake',
          'Alice',
          'Lake',
          'ca-fixture-local-directory',
        ),
        makeDirHolder(
          'Oakridge',
          'city',
          'Councilmember',
          'City Council',
          'Susan Hall',
          'Susan',
          'Hall',
          'ca-fixture-local-directory',
        ),
        // Page/menu words dropped by shared guard even on retained directory rows.
        makeDirHolder(
          'Oakridge',
          'city',
          'Councilmember',
          'City Council',
          'Next Election',
          'Next',
          'Election',
          'ca-fixture-local-directory',
        ),
        makeDirHolder(
          'Oakridge',
          'city',
          'Councilmember',
          'City Council',
          'Even Year Law',
          'Even',
          'Law',
          'ca-fixture-local-directory',
        ),
        // City Clerk & City Treasurer must never land on City Council when no clerk/treasurer office exists.
        makeDirHolder(
          'Oakridge',
          'city',
          'City Clerk',
          'City Council',
          'Morgan Birch',
          'Morgan',
          'Birch',
          'ca-fixture-local-directory',
        ),
        makeDirHolder(
          'Oakridge',
          'city',
          'City Treasurer',
          'City Council',
          'Taylor Pine',
          'Taylor',
          'Pine',
          'ca-fixture-local-directory',
        ),
        // One-seat Mayor with two conflicting names from one directory holds both (shows none).
        makeDirHolder(
          'Oakridge',
          'city',
          'Mayor',
          null,
          'Robert Place',
          'Robert',
          'Place',
          'ca-fixture-local-directory',
        ),
        makeDirHolder(
          'Oakridge',
          'city',
          'Mayor',
          null,
          'David Law',
          'David',
          'Law',
          'ca-fixture-local-directory',
        ),
        // Special-district board Treasurer stays a board member!
        makeDirHolder(
          'Cedar Water District',
          'special_district',
          'Treasurer',
          'Board of Directors',
          'Jordan Alder',
          'Jordan',
          'Alder',
          'ca-fixture-local-directory',
        ),
        // Federal title never fills a county office.
        makeDirHolder(
          'Maple County',
          'county',
          'United States Senator',
          null,
          'Casey Spruce',
          'Casey',
          'Spruce',
          'ga-fixture-local-directory',
        ),
        // Valid county coroner stays placed.
        makeDirHolder(
          'Maple County',
          'county',
          'Coroner',
          null,
          'Riley Willow',
          'Riley',
          'Willow',
          'ga-fixture-local-directory',
        ),
      ],
      units: [city, district, county],
      offices: allOffices.map(bodyOfficeOf),
      records: new Map(allOffices.map((o) => [o.slug, o])),
      checkedAt: '2026-12-28T05:00:00.000Z',
      today: '2026-12-28',
    });

    expect(placed.holdings.map((h) => [h.officeKey, h.name])).toEqual([
      ['ca-oakridge-city-council', 'Alice Lake'],
      ['ca-oakridge-city-council', 'Susan Hall'],
      ['ca-cedar-water-board', 'Jordan Alder'],
      ['ga-maple-county-coroner', 'Riley Willow'],
    ]);
    expect(placed.counts['non_person_name']).toBe(2);
    expect(placed.counts['directory_single_seat_conflict_held']).toBe(2);
  });

  it('triggers incremental directory refreshes for newly-wired gated party-committee readers when absent from stored outcomes', () => {
    const emptyStored = (state: string) => ({
      state,
      source: 'directories' as const,
      read_on: '2026-12-30',
      read_at: '2026-12-30T12:00:00.000Z',
      payload: StoredDirectoriesSchema.parse({ rows: [], outcomes: {} }),
    });
    const withOutcomes = (state: string, keys: readonly string[]) => ({
      state,
      source: 'directories' as const,
      read_on: '2026-12-30',
      read_at: '2026-12-30T12:00:00.000Z',
      payload: StoredDirectoriesSchema.parse({
        rows: [],
        outcomes: Object.fromEntries(keys.map((k) => [k, 'ok'])),
      }),
    });

    const today = '2026-12-31';
    for (const st of [
      'AZ',
      'CA',
      'FL',
      'IL',
      'IN',
      'LA',
      'MA',
      'MI',
      'MT',
      'NH',
      'NJ',
      'OH',
      'PA',
      'WY',
    ]) {
      expect(gatedPartyDirectoryRefreshDue(st, today, emptyStored(st)), st).toBe(true);
    }

    // Once recorded in stored outcomes, the refresh predicate returns false.
    expect(
      gatedPartyDirectoryRefreshDue('IN', today, withOutcomes('IN', ['in-precinct-committeemen'])),
    ).toBe(false);
    expect(
      gatedPartyDirectoryRefreshDue('FL', today, withOutcomes('FL', ['fl-enr-party-rosters'])),
    ).toBe(false);
    expect(
      gatedPartyDirectoryRefreshDue(
        'MT',
        today,
        withOutcomes('MT', [
          'mt-flathead-precinct-committee',
          'mt-cascade-precinct-committee',
          'mt-ravalli-precinct-committee',
          'mt-fergus-precinct-committee',
          'mt-carbon-precinct-committee',
        ]),
      ),
    ).toBe(false);
    expect(
      gatedPartyDirectoryRefreshDue(
        'AZ',
        today,
        withOutcomes('AZ', [
          'az-maricopa-precinct-committeemen',
          'az-pima-precinct-committeemen',
          'az-pinal-precinct-committeemen',
          'az-cochise-precinct-committeemen',
          'az-yuma-precinct-committeemen',
          'az-gila-precinct-committeemen',
          'az-la-paz-precinct-committeemen',
          'az-greenlee-precinct-committeemen',
          'az-maricopa-republican-ld-chairs',
        ]),
      ),
    ).toBe(false);

    // Outside the active term window, period-gated readers stay quiet.
    expect(gatedPartyDirectoryRefreshDue('IN', '2030-07-01', emptyStored('IN'))).toBe(false);
    expect(gatedPartyDirectoryRefreshDue('FL', '2029-01-01', emptyStored('FL'))).toBe(false);
    expect(gatedPartyDirectoryRefreshDue('MT', '2028-08-01', emptyStored('MT'))).toBe(false);
    expect(gatedPartyDirectoryRefreshDue('AZ', '2030-08-01', emptyStored('AZ'))).toBe(false);
    expect(
      gatedPartyDirectoryRefreshDue(
        'AZ',
        '2028-11-01',
        withOutcomes('AZ', ['az-maricopa-republican-ld-chairs']),
      ),
    ).toBe(false);
    expect(gatedPartyDirectoryRefreshDue('CA', '2029-01-01', emptyStored('CA'))).toBe(false);
  });

  it('keeps unsized county party central committees (MD) out of partyPrecinctOffices so all members seat', () => {
    const mdAlleganySlug = 'md-allegany-county-democratic-party-central-committee-member';
    const mdBaltimoreSlug = 'md-baltimore-city-democratic-party-central-committee-member';
    const officeRows = [
      rowOffice(mdAlleganySlug, {
        jurisdiction_key: 'party:MD:24001:democratic',
        district_key: 'county_approx:party:MD:24001:democratic',
        office_type_id: 'party-committee',
        title: 'Allegany County Democratic Party Central Committee Member',
        seats: 1,
        body_size: null,
        placeholder: true,
        partisan: true,
      }),
      rowOffice(mdBaltimoreSlug, {
        jurisdiction_key: 'party:MD:24510:democratic',
        district_key: 'county_approx:party:MD:24510:democratic',
        office_type_id: 'party-committee',
        title: 'Baltimore City Democratic Party Central Committee Member',
        seats: 1,
        body_size: null,
        placeholder: true,
        partisan: true,
      }),
    ];
    const records = new Map(officeRows.map((o) => [o.slug, o]));
    const partyPrecinctOffices = collectPartyPrecinctOffices({
      offices: officeRows.map(bodyOfficeOf),
      records,
    });
    expect(partyPrecinctOffices.has(mdAlleganySlug)).toBe(false);
    expect(partyPrecinctOffices.has(mdBaltimoreSlug)).toBe(false);

    const alleganyHoldings = Array.from({ length: 6 }, (_, i) => ({
      kind: 'directory' as const,
      directory: 'md-manual-democratic-central-committees',
      officeKey: mdAlleganySlug,
      name: `Member${String(i + 1)} Allegany`,
      first: `Member${String(i + 1)}`,
      middle: null,
      last: 'Allegany',
      suffix: null,
      seatLabel: null,
      since: null,
      sinceProof: null,
      termEnd: '2030-12-01',
      termEndProof: null,
      website: null,
      proof: {
        source_url: 'https://msa.maryland.gov/msa/mdmanual/40party/html/deml.html',
        quote: `ALLEGANY COUNTY DEMOCRATIC CENTRAL COMMITTEE … Member${String(i + 1)} Allegany`,
        confidence: 'medium' as const,
        checked_at: DAY_1,
      },
    }));
    const baltimoreHoldings = Array.from({ length: 39 }, (_, i) => ({
      kind: 'directory' as const,
      directory: 'md-manual-democratic-central-committees',
      officeKey: mdBaltimoreSlug,
      name: `Member${String(i + 1)} Baltimore`,
      first: `Member${String(i + 1)}`,
      middle: null,
      last: 'Baltimore',
      suffix: null,
      seatLabel: `Legislative District ${String((i % 6) + 40)}`,
      since: null,
      sinceProof: null,
      termEnd: '2030-12-01',
      termEndProof: null,
      website: null,
      proof: {
        source_url: 'https://msa.maryland.gov/msa/mdmanual/40party/html/deml.html',
        quote: `BALTIMORE CITY DEMOCRATIC CENTRAL COMMITTEE … Member${String(i + 1)} Baltimore`,
        confidence: 'medium' as const,
        checked_at: DAY_1,
      },
    }));

    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [...alleganyHoldings, ...baltimoreHoldings],
      seats: new Map([
        [mdAlleganySlug, 1],
        [mdBaltimoreSlug, 1],
      ]),
      placeholderBodies: new Set([mdAlleganySlug, mdBaltimoreSlug]),
      placeholderMaxSeats: new Map([
        [mdAlleganySlug, 250],
        [mdBaltimoreSlug, 250],
      ]),
      partyPrecinctOffices,
      derived: [],
    });
    expect(merged.counts.roster_over_seats).toBe(0);
    expect(merged.officeholders.filter((h) => h.office_key === mdAlleganySlug)).toHaveLength(6);
    expect(merged.officeholders.filter((h) => h.office_key === mdBaltimoreSlug)).toHaveLength(39);
  });

  it('treats sc-ethics-local as fallback-only so official conservation and SPD boards never overfill', () => {
    const swcdSlug = 'sc-cherokee-county-soil-conservation-district-commissioners';
    const dnrHoldings = ['Alice One', 'Bob Two', 'Carol Three'].map((full) => {
      const [first = '', last = ''] = full.split(' ');
      return {
        kind: 'directory' as const,
        officeKey: swcdSlug,
        name: full,
        first,
        middle: null,
        last,
        suffix: null,
        seatLabel: null,
        since: null,
        sinceProof: null,
        termEnd: '2029-01-31',
        termEndProof: null,
        website: null,
        proof: {
          source_url: 'https://www.dnr.sc.gov/conservation/cherokee.html',
          quote: full,
          confidence: 'medium' as const,
          checked_at: DAY_1,
        },
      };
    });
    const ethicsHoldings = ['Alice One', 'Bob Two', 'Carol Three', 'Former Four'].map((full) => {
      const [first = '', last = ''] = full.split(' ');
      return {
        kind: 'directory' as const,
        directory: 'sc-ethics-local',
        officeKey: swcdSlug,
        name: full,
        first,
        middle: null,
        last,
        suffix: null,
        seatLabel: null,
        since: null,
        sinceProof: null,
        termEnd: null,
        termEndProof: null,
        website: null,
        proof: {
          source_url: 'https://ethicsfiling.sc.gov/api/Ethics/Get/Public/Search/For/Sei/Reports',
          quote: `${full} | Elected`,
          confidence: 'medium' as const,
          checked_at: DAY_1,
        },
      };
    });
    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [...ethicsHoldings, ...dnrHoldings],
      seats: new Map([[swcdSlug, 3]]),
      derived: [],
    });
    expect(merged.counts.roster_over_seats).toBe(0);
    expect(merged.officeholders.filter((h) => h.office_key === swcdSlug)).toHaveLength(3);
  });

  it('confirms a single-seat sitting wikidata holder by given-name spelling variant without duplicating', () => {
    const mayorSlug = 'id-lewiston-city-mayor';
    const wdPerson = BPersonSchema.parse({
      source_key: 'wikidata:Q12345',
      slug: 'dan-johnson',
      name: 'Dan Johnson',
      first_name: 'Dan',
      middle_name: null,
      last_name: 'Johnson',
      suffix: null,
      party: null,
      photo: null,
      website: null,
      roster_only: false,
      origin: { created_by: 'bundle', key: 'wikidata:Q12345', datasets: ['wikidata'] },
    });
    const wdHolder = BOfficeholderSchema.parse({
      source_key: `${mayorSlug}|wikidata:Q12345|2022-01-01`,
      office_key: mayorSlug,
      person_key: 'wikidata:Q12345',
      seat_label: null,
      since: '2022-01-01',
      until: null,
      term_end: null,
      seat_up_next: null,
      term_limited: null,
      not_running: null,
      cash_on_hand_cents: null,
      cash_as_of: null,
      cash_source_url: null,
      field_meta: {
        person: {
          source_url: 'https://www.wikidata.org/entity/Q12345',
          quote: 'Q12345: position held mayor',
          confidence: 'medium',
          checked_at: DAY_1,
        },
      },
    });
    const merged = mergeRosterHolders({
      people: [wdPerson],
      officeholders: [wdHolder],
      holdings: [
        {
          kind: 'body_page',
          officeKey: mayorSlug,
          name: 'Daniel Johnson',
          first: 'Daniel',
          middle: null,
          last: 'Johnson',
          suffix: null,
          seatLabel: null,
          since: null,
          sinceProof: null,
          termEnd: null,
          termEndProof: null,
          website: null,
          proof: {
            source_url: 'https://www.cityoflewiston.org/mayor',
            quote: 'Mayor Daniel Johnson',
            confidence: 'medium',
            checked_at: DAY_1,
          },
        },
      ],
      seats: new Map([[mayorSlug, 1]]),
      derived: [],
    });
    expect(merged.counts.roster_over_seats).toBe(0);
    expect(merged.officeholders).toHaveLength(1);
    expect(merged.officeholders[0]?.person_key).toBe('wikidata:Q12345');
    expect(merged.people.map((p) => p.source_key)).toEqual(['wikidata:Q12345']);
  });

  it('places pinned Ohio and Idaho numberedPrecincts lists onto migrated precinct: offices when no 2020 VTD offices remain', () => {
    // 1. Ohio pinned list (`oh-henry-central-committee` in numberedPrecincts):
    const henryUnit = rowJurisdiction('party:OH:39069:republican', {
      state: 'OH',
      kind: 'party',
      name: 'Henry County Republican Party',
    });
    const henryOffice = rowOffice('oh-henry-rep-napoleon-1', {
      jurisdiction_key: henryUnit.source_key,
      office_type_id: 'party-precinct-committee',
      title:
        'Henry County Republican Party County Central Committee Member, Precinct NAPOLEON CITY 1.0',
      district_key: 'precinct:OH:39069:NAPOLEON_1',
      partisan: true,
      placeholder: false,
      seats: 1,
    });
    const henryRow = directoryHolderOf(
      makeDirectoryRow({
        directory: 'oh-henry-central-committee',
        unit: {
          state: 'OH',
          kind: null,
          name: 'Henry County Republican Party',
          county: null,
        },
        officeTitle: 'County Central Committee Member, Precinct NAPOLEON CITY 1.0',
        seat: 'NAPOLEON CITY 1.0',
        holder: {
          full: 'Casey Buckeye',
          first: 'Casey',
          middle: null,
          last: 'Buckeye',
          suffix: null,
          nickname: null,
        },
        party: 'republican',
        sourceUrl: 'https://www.henrycountyohio.gov/301/Republican-Central-Committee',
        quote: 'Republican Central Committee … Napoleon - Precinct 1 … Casey Buckeye',
        readOn: '2026-12-23',
      }),
    );
    const ohPlaced = placeDirectoryRows({
      rows: henryRow ? [henryRow] : [],
      units: [henryUnit],
      offices: [bodyOfficeOf(henryOffice)],
      records: new Map([[henryOffice.slug, henryOffice]]),
      outcomes: { 'oh-henry-central-committee': 'ok' },
      checkedAt: '2026-12-23T12:00:00.000Z',
      today: '2026-12-23',
    });
    expect(ohPlaced.holdings.map((h) => [h.officeKey, h.name])).toEqual([
      ['oh-henry-rep-napoleon-1', 'Casey Buckeye'],
    ]);

    // 2. Idaho pinned list (`id-twin-falls-committee` in numberedPrecincts):
    const tfUnit = rowJurisdiction('party:ID:16083:republican', {
      state: 'ID',
      kind: 'party',
      name: 'Twin Falls County Republican Party',
    });
    const tfOffice = rowOffice('id-tf-rep-buhl01', {
      jurisdiction_key: tfUnit.source_key,
      office_type_id: 'party-precinct-committee',
      title: 'Twin Falls County Republican Party Precinct Committeeman, Precinct Buhl 01',
      district_key: 'precinct:ID:16083:BUHL_01',
      partisan: true,
      placeholder: false,
      seats: 1,
    });
    const tfRow = directoryHolderOf(
      makeDirectoryRow({
        directory: 'id-twin-falls-committee',
        unit: {
          state: 'ID',
          kind: null,
          name: 'Twin Falls County Republican Party',
          county: null,
        },
        officeTitle: 'Precinct Committeeman, Precinct Buhl 01',
        seat: 'Buhl 01',
        holder: {
          full: 'Morgan Sawtooth',
          first: 'Morgan',
          middle: null,
          last: 'Sawtooth',
          suffix: null,
          nickname: null,
        },
        party: 'republican',
        asOf: '2026-10-09',
        bodyPage:
          'https://twinfallscounty.org/wp-content/uploads/Republican-Party-Precinct-Committeemen-Updated-10-9-2026.docx',
        sourceUrl: 'https://twinfallscounty.org/election/committeemen/',
        quote:
          'Precinct Committeemen … Republican-Party-Precinct-Committeemen-Updated-10-9-2026 … Buhl 1 … Morgan … Sawtooth',
        readOn: '2026-12-23',
      }),
    );
    const idPlaced = placeDirectoryRows({
      rows: tfRow ? [tfRow] : [],
      units: [tfUnit],
      offices: [bodyOfficeOf(tfOffice)],
      records: new Map([[tfOffice.slug, tfOffice]]),
      outcomes: { 'id-twin-falls-committee': 'ok' },
      checkedAt: '2026-12-23T12:00:00.000Z',
      today: '2026-12-23',
    });
    expect(idPlaced.holdings.map((h) => [h.officeKey, h.name])).toEqual([
      ['id-tf-rep-buhl01', 'Morgan Sawtooth'],
    ]);
  });
});
