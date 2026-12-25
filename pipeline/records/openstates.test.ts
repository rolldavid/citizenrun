import { createHash } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';
import { bucketKeys, recordsStateKey, selectionKey, versionMapKey } from '../lib/bucket.ts';
import type * as DataFilesModule from '../lib/data-files.ts';
import type { RecordsAliasesFile, RecordsBodyEntry } from '../lib/data-files.ts';
import { makeFetcher, removeStateDirs, TestClock } from '../lib/fetch/test-fakes.ts';
import { runStage } from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import { dumpUrl } from '../sources/openstates-dump/range.ts';
import { openRestoredTables } from '../sources/openstates-dump/source.ts';
import { decodeCopyField } from '../sources/openstates-dump/tables.ts';
import type { DumpTableName } from '../sources/openstates-dump/tables.ts';
import { rangeHandler } from '../sources/openstates-dump/testing-dump.ts';
import { captureLogger } from '../testing/capture-log.ts';
import type { MemoryBucket } from '../testing/memory-bucket.ts';
import { fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { runDumpCheck } from './build-dump-check.ts';
import { readPreviousReport, readRecordsRows } from './io.ts';
import {
  createRecordsOpenstatesStage,
  datedVersions,
  ingestStateVotes,
  normaliseVoterName,
  readStateDumpRows,
} from './openstates.ts';
import { billSourceUrl, measureSourceUrl, sha256Of } from './openstates-build.ts';
import { textToLabel } from './versions.ts';
import {
  FIXTURE_BODIES,
  excerptDump,
  field,
  readExcerpts,
  stubRecordsMethod,
  writeRestoredTables,
} from './openstates.fixtures.ts';
import type { Excerpt } from './openstates.fixtures.ts';
import { publishFixtureFullBundle } from './own-words.fixtures.ts';
import {
  DumpCursorSchema,
  RecordsMeasureRowSchema,
  RecordsMemberServiceRowSchema,
  RecordsMemberVoteRowSchema,
  RecordsRollCallRowSchema,
  RecordsSponsorRowSchema,
  RecordsVersionRowSchema,
  SelectionRowSchema,
} from './rows.ts';
import type { RecordsIngestFile } from './rows.ts';
import type { RecordsMethod } from './types.ts';

const holder = vi.hoisted(() => ({ bodies: null as null | readonly unknown[] }));

vi.mock('../lib/data-files', async (importOriginal) => {
  const real = await importOriginal<typeof DataFilesModule>();
  const fixtures = await import('./openstates.fixtures.ts');
  const emptyDir = mkdtempSync(join(tmpdir(), 'records-bodies-'));
  return {
    ...real,
    loadRecordsFiles: () => ({
      ...real.loadRecordsFiles(emptyDir),
      bodies: (holder.bodies ?? fixtures.FIXTURE_BODIES) as readonly RecordsBodyEntry[],
    }),
  };
});

const STAGE = 's13-records-openstates';
const NOW = new Date('2026-12-03T12:00:00.000Z');

// The vote events of the excerpts (2026-11 dump).
const TX_ARTEFACTS = 'ocd-vote/801672b2-e9c9-4eb4-9a23-baaaacbee2aa'; // tx-house, 2025-06-02
const TX_HOUSE_2 = 'ocd-vote/f0f4d203-b418-4663-9276-f393b8824dc8'; // tx-house, 2025-09-03
const TX_SENATE = 'ocd-vote/d57a37ea-5c53-4989-8bd6-8fae6b23be5b'; // tx-senate, 2025-09-04
const NC_HOUSE_1 = 'ocd-vote/f56d9c66-6340-462a-9761-1b2951f58ede'; // nc-house, 2026-10-07
const NC_HOUSE_2 = 'ocd-vote/f9512d52-0e9c-4f1f-9a0e-815b5a444bc1'; // nc-house, 2026-10-07
const NC_SENATE_1 = 'ocd-vote/96b6d2db-d97d-48b2-ae4d-6d3adc64a965'; // nc-senate, no unlinked row
const DC_EVENT = 'ocd-vote/e92de8cc-8f74-4351-8ba3-5b2719e4b7c8';
const NC_LEGISLATURE = 'ocd-organization/32aab083-d7a0-44e0-9b95-a7790c542605';
// Bills: HB 562 (NC, has a searchable text), HB 377 (NC, no text, no abstract).
const HB562 = 'ocd-bill/fc120490-1efe-4cb2-bac9-ecdb9b3b0828';
const HB377 = 'ocd-bill/14115a1e-0a08-4f65-ba22-a7df139c3d69';
const DC_BILL = 'ocd-bill/75bf2492-f82e-4ed6-ba44-82284ea403f4';

afterEach(async () => {
  holder.bodies = null;
  await removeStateDirs();
});

type Excerpts = Map<DumpTableName, Excerpt>;

function clone(excerpts: Excerpts): Excerpts {
  return new Map(
    [...excerpts].map(([table, excerpt]) => [table, { ...excerpt, lines: [...excerpt.lines] }]),
  );
}

function excerptOf(excerpts: Excerpts, table: DumpTableName): Excerpt {
  const found = excerpts.get(table);
  if (found === undefined) throw new Error(`no excerpt of ${table}`);
  return found;
}

/** Sets one column of every line `match` accepts (a change made by the test, never saved). */
function setField(
  excerpt: Excerpt,
  match: (line: string) => boolean,
  column: string,
  value: string,
): void {
  const columns =
    /\(([^)]*)\)/
      .exec(excerpt.copyStmt)?.[1]
      ?.split(',')
      .map((c) => c.trim()) ?? [];
  const at = columns.indexOf(column);
  excerpt.lines.forEach((line, i) => {
    if (!match(line)) return;
    const fields = line.split('\t');
    fields[at] = value;
    excerpt.lines[i] = fields.join('\t');
  });
}

function removeLines(excerpt: Excerpt, match: (line: string) => boolean): number {
  const before = excerpt.lines.length;
  excerpt.lines = excerpt.lines.filter((line) => !match(line));
  return before - excerpt.lines.length;
}

const has = (excerpt: Excerpt, column: string, value: string) => (line: string) =>
  field(excerpt, line, column) === value;

type RunOptions = {
  mutate?: (excerpts: Excerpts) => void;
  method?: RecordsMethod;
  restore?: boolean;
  dump?: Uint8Array;
  /** Writes to the home bucket before the run (a published full bundle). */
  prepare?: (bucket: MemoryBucket) => Promise<void>;
};

async function run(opts: RunOptions = {}) {
  const excerpts = clone(await readExcerpts());
  opts.mutate?.(excerpts);
  const { log, lines } = captureLogger();
  const dump = opts.dump ?? excerptDump(excerpts);
  const made = await makeFetcher({ handler: rangeHandler({ [dumpUrl('2026-11')]: dump }), log });
  await opts.prepare?.(made.bucket as MemoryBucket);
  const ctx = fixtureContext({ bucket: made.bucket, fetcher: made.fetcher, now: NOW, log });
  let restore: { dir: string; month: string } | null = null;
  if (opts.restore === true) {
    const dir = mkdtempSync(join(tmpdir(), 'records-restore-'));
    await writeRestoredTables(excerpts, dir);
    restore = { dir, month: '2026-11' };
  }
  const method = opts.method ?? stubRecordsMethod();
  const stage = createRecordsOpenstatesStage(method, { states: ['NC', 'TX'], restore });
  const result = await runStage(stage, ctx, ['NC', 'TX'], { dryRun: false });
  return {
    excerpts,
    ctx,
    result,
    lines,
    bucket: made.bucket as MemoryBucket,
    transport: made.transport,
  };
}

async function rows<T>(
  ctx: RunContext,
  state: string,
  file: RecordsIngestFile,
  schema: z.ZodType<T>,
): Promise<T[]> {
  const out: T[] = [];
  for await (const row of readRecordsRows(ctx, STAGE, state, file, schema)) out.push(row);
  return out;
}

async function report(ctx: RunContext, state: string) {
  const found = await readPreviousReport(ctx, STAGE, state);
  if (found === null) throw new Error(`no report for ${state}`);
  return found;
}

const rollCallsOf = (ctx: RunContext, state: string) =>
  rows(ctx, state, 'roll_calls', RecordsRollCallRowSchema);

/** An object's text, gunzipped when it is a `.gz` object. */
async function textOf(bucket: MemoryBucket, key: string): Promise<string> {
  const bytes = (await bucket.getBytes(key)) ?? new Uint8Array();
  return key.endsWith('.gz')
    ? gunzipSync(bytes).toString('utf8')
    : Buffer.from(bytes).toString('utf8');
}
/** A run made once and shared by the cases that read it (each run is a whole stage run). */
function once<T>(make: () => Promise<T>): () => Promise<T> {
  let made: Promise<T> | null = null;
  return () => (made ??= make());
}

const selecting = (bill: string) =>
  stubRecordsMethod({ selected: (key) => key === `openstates:${bill}` });

/** The excerpts as saved, HB 562 selected for labelling. */
const plain = once(() => run({ method: selecting(HB562) }));
/** The same rows from restored tables. */
const restored = once(() => run({ method: selecting(HB562), restore: true }));

/** Voters the mixed run's test changes pick, read back by the cases. */
const picked = {
  noParty: '',
  partialStart: '',
  noChamber: '',
  other: '',
  excused: '',
  notVoting: '',
};
const NC_SENATE_ORG = 'ocd-organization/6347dffa-4778-4dc0-97d7-fd4db3ff5328';

/**
 * Test changes, each to rows no other case of this run reads: one NC Senate voter's party
 * memberships removed; two NC House options changed; one NC Senate voter's start made `2023` and
 * another's chamber memberships removed; an NC House event moved onto the General Assembly; one
 * Texas event's vote counts removed; an off-host page listed first for HB 377 (selected).
 */
const mixed = once(() =>
  run({
    method: selecting(HB377),
    mutate: (excerpts) => {
      const votes = excerptOf(excerpts, 'opencivicdata_personvote');
      const memberships = excerptOf(excerpts, 'opencivicdata_membership');
      const orgs = excerptOf(excerpts, 'opencivicdata_organization');
      const linkedOf = (event: string) =>
        votes.lines
          .filter(
            (l) =>
              field(votes, l, 'vote_event_id') === event && field(votes, l, 'voter_id') !== '\\N',
          )
          .map((l) => ({
            line: l,
            voter: field(votes, l, 'voter_id'),
            option: field(votes, l, 'option'),
          }));

      const senate = linkedOf(NC_SENATE_1);
      picked.noParty = senate[0]?.voter ?? '';
      const parties = new Set(
        orgs.lines.filter(has(orgs, 'classification', 'party')).map((l) => field(orgs, l, 'id')),
      );
      removeLines(
        memberships,
        (l) =>
          field(memberships, l, 'person_id') === picked.noParty &&
          parties.has(field(memberships, l, 'organization_id')),
      );
      const withStart = senate
        .map((v) => v.voter)
        .filter((p) => p !== picked.noParty)
        .filter((p) =>
          memberships.lines.some(
            (l) =>
              field(memberships, l, 'person_id') === p &&
              field(memberships, l, 'organization_id') === NC_SENATE_ORG &&
              field(memberships, l, 'start_date') !== '',
          ),
        );
      picked.partialStart = withStart[0] ?? '';
      picked.noChamber = withStart[1] ?? '';
      const inChamber = (person: string) => (l: string) =>
        field(memberships, l, 'person_id') === person &&
        field(memberships, l, 'organization_id') === NC_SENATE_ORG;
      setField(memberships, inChamber(picked.partialStart), 'start_date', '2023');
      removeLines(memberships, inChamber(picked.noChamber));

      const house = linkedOf(NC_HOUSE_2);
      picked.notVoting = house.find((v) => v.option === 'not voting')?.voter ?? '';
      const changeable = house.filter((v) => v.voter !== picked.notVoting);
      picked.other = changeable[0]?.voter ?? '';
      picked.excused = changeable[1]?.voter ?? '';
      const voteOf = (voter: string) => (l: string) =>
        field(votes, l, 'vote_event_id') === NC_HOUSE_2 && field(votes, l, 'voter_id') === voter;
      setField(votes, voteOf(picked.other), 'option', 'other');
      setField(votes, voteOf(picked.excused), 'option', 'excused');

      const events = excerptOf(excerpts, 'opencivicdata_voteevent');
      setField(events, has(events, 'id', NC_HOUSE_1), 'organization_id', NC_LEGISLATURE);

      const counts = excerptOf(excerpts, 'opencivicdata_votecount');
      removeLines(counts, has(counts, 'vote_event_id', TX_HOUSE_2));

      const sources = excerptOf(excerpts, 'opencivicdata_billsource');
      const h377 = sources.lines.find(has(sources, 'bill_id', HB377)) ?? '';
      sources.lines.unshift(
        h377.replace(field(sources, h377, 'url'), 'https://example.org/fixture-bill-page'),
      );
    },
  }),
);

/** Dates the third run's test change sets on HB 562's version rows; one is left empty. */
const HB562_DATES: Readonly<Record<string, string>> = {
  Filed: '2025-03-27',
  'Edition 1': '2025-03-27',
  'Edition 2': '2025-06-10T00:00:00',
  Ratified: '2026-07-30',
  'SL 2026-58': '',
};

/**
 * Test changes: every member-vote row of one NC Senate event removed, and the Texas artefact
 * event left with its two artefact rows only; one NC vote link made http and another given an
 * http link before its https one; dates set on HB 562's versions (selected).
 */
const third = once(() =>
  run({
    method: selecting(HB562),
    mutate: (excerpts) => {
      const votes = excerptOf(excerpts, 'opencivicdata_personvote');
      removeLines(votes, has(votes, 'vote_event_id', NC_SENATE_1));
      removeLines(
        votes,
        (l) =>
          field(votes, l, 'vote_event_id') === TX_ARTEFACTS &&
          !['Present', 'Absent'].includes(field(votes, l, 'voter_name')),
      );
      const sources = excerptOf(excerpts, 'opencivicdata_votesource');
      const senate = sources.lines.find(has(sources, 'vote_event_id', NC_SENATE_1)) ?? '';
      const house = sources.lines.find(has(sources, 'vote_event_id', NC_HOUSE_1)) ?? '';
      setField(
        sources,
        (l) => l === senate,
        'url',
        field(sources, senate, 'url').replace('https://', 'http://'),
      );
      sources.lines.unshift(
        house.replace(
          field(sources, house, 'url'),
          `${field(sources, house, 'url').replace('https://', 'http://')}/older`,
        ),
      );
      const v = excerptOf(excerpts, 'opencivicdata_billversion');
      for (const [note, date] of Object.entries(HB562_DATES)) {
        setField(
          v,
          (l) => field(v, l, 'bill_id') === HB562 && field(v, l, 'note') === note,
          'date',
          date,
        );
      }
    },
  }),
);

const memberVotesOf = (ctx: RunContext, state: string, event: string) =>
  rows(ctx, state, 'member_votes', RecordsMemberVoteRowSchema).then((all) =>
    all.filter((v) => v.roll_call_key === `openstates:${event}`),
  );

const rollCallOf = async (ctx: RunContext, state: string, event: string) =>
  (await rollCallsOf(ctx, state)).find((r) => r.source_key === `openstates:${event}`);

function rawTextOf(excerpts: Excerpts, bill: string): string {
  const texts = excerptOf(excerpts, 'opencivicdata_searchablebill');
  const line = texts.lines.find(has(texts, 'bill_id', bill)) ?? '';
  return (decodeCopyField(field(texts, line, 'raw_text')) ?? '').normalize('NFC');
}

/**
 * Adds a line made from `like` with `changes` set, by column name (a change made by the test,
 * never saved).
 */
function addLike(excerpt: Excerpt, like: string, changes: Readonly<Record<string, string>>): void {
  const columns =
    /\(([^)]*)\)/
      .exec(excerpt.copyStmt)?.[1]
      ?.split(',')
      .map((c) => c.trim().replace(/^"|"$/g, '')) ?? [];
  const fields = like.split('\t');
  for (const [column, value] of Object.entries(changes)) {
    const at = columns.indexOf(column);
    if (at === -1) throw new Error(`no column ${column}`);
    fields[at] = value;
  }
  excerpt.lines.push(fields.join('\t'));
}

/** A current NC House member of the own-words fixture full bundle, and a person who is none. */
const NC_MEMBER = 'ocd-person/00000000-0000-4000-8000-000000000004';
const NOT_MEMBER = 'ocd-person/00000000-0000-4000-8000-0000000000ff';
const SPONSORED_BILL = 'ocd-bill/00000000-0000-4000-8000-0000000000c1';
const OTHER_BILL = 'ocd-bill/00000000-0000-4000-8000-0000000000c2';

/** Two made-up NC bills with no vote event: one a current member sponsored, one another person. */
function addUnvotedBills(excerpts: Excerpts): void {
  const bills = excerptOf(excerpts, 'opencivicdata_bill');
  const sponsorships = excerptOf(excerpts, 'opencivicdata_billsponsorship');
  const texts = excerptOf(excerpts, 'opencivicdata_searchablebill');
  const bill = bills.lines.find(has(bills, 'id', HB562)) ?? '';
  const sponsorship = sponsorships.lines[0] ?? '';
  const text = texts.lines.find(has(texts, 'bill_id', HB562)) ?? '';
  for (const [n, id, person] of [
    [1, SPONSORED_BILL, NC_MEMBER],
    [2, OTHER_BILL, NOT_MEMBER],
  ] as const) {
    addLike(bills, bill, {
      id,
      identifier: `HB 900${String(n)}`,
      title: `Fixture Unvoted Act ${String(n)}`,
      first_action_date: '2026-02-02',
    });
    addLike(sponsorships, sponsorship, {
      id: `00000000-0000-4000-8000-0000000000d${String(n)}`,
      bill_id: id,
      primary: 't',
      person_id: person,
      entity_type: 'person',
    });
    addLike(texts, text, {
      id: String(900_000 + n),
      bill_id: id,
      raw_text: `A fixture text of unvoted bill ${String(n)}.`,
    });
  }
}

// Each first case to read a shared run makes it: a whole stage run over every table.
describe('s13-records-openstates over the 2026-11 excerpts', { timeout: 120_000 }, () => {
  it('sponsors read for unvoted measures; texts only for selected ones (rules 6 and 7)', async () => {
    const { ctx, bucket } = await run({
      method: selecting(HB562),
      mutate: addUnvotedBills,
      prepare: publishFixtureFullBundle,
    });
    const measures = await rows(ctx, 'NC', 'measures', RecordsMeasureRowSchema);
    expect(measures.map((row) => row.source_key)).toContain(`openstates:${SPONSORED_BILL}`);
    expect(measures.map((row) => row.source_key)).not.toContain(`openstates:${OTHER_BILL}`);
    const sponsors = await rows(ctx, 'NC', 'measure_sponsors', RecordsSponsorRowSchema);
    expect(
      sponsors
        .filter((row) => row.measure_key === `openstates:${SPONSORED_BILL}`)
        .map((row) => [row.person_key, row.role]),
    ).toEqual([[`openstates:${NC_MEMBER}`, 'primary']]);
    expect(sponsors.some((row) => row.measure_key === `openstates:${OTHER_BILL}`)).toBe(false);
    // The texts read are the selected bills' only.
    const cached = bucket.keys().filter((key) => key.startsWith('cache/text/'));
    expect(cached).toContain(bucketKeys.textCache(sha256Of('A fixture text of unvoted bill 1.')));
    expect(cached).not.toContain(
      bucketKeys.textCache(sha256Of('A fixture text of unvoted bill 2.')),
    );
    const versions = await rows(ctx, 'NC', 'measure_versions', RecordsVersionRowSchema);
    expect(versions.map((row) => row.measure_key).sort()).toEqual(
      [`openstates:${HB562}`, `openstates:${SPONSORED_BILL}`].sort(),
    );
    const selection = await rows(ctx, 'NC', 'selection', SelectionRowSchema);
    expect(selection.find((row) => row.measure_key === `openstates:${SPONSORED_BILL}`)).toEqual({
      body_key: 'nc-house',
      measure_key: `openstates:${SPONSORED_BILL}`,
      selected: true,
      basis: 'sponsorship',
      reason: 'sponsorship',
      lopsided_only: false,
      screen: null,
    });
    const counts = (await report(ctx, 'NC')).counts;
    expect(counts['selected_sponsorship']).toBe(1);
    expect(counts['measures_unvoted']).toBe(1);
    expect(counts['selected_texts']).toBe(2);
  });

  it('with no published full bundle the unvoted bills are read and none is kept', async () => {
    const { ctx, lines } = await run({ method: selecting(HB562), mutate: addUnvotedBills });
    const measures = await rows(ctx, 'NC', 'measures', RecordsMeasureRowSchema);
    expect(measures.map((row) => row.source_key)).not.toContain(`openstates:${SPONSORED_BILL}`);
    expect((await report(ctx, 'NC')).counts['current_members_unknown']).toBe(1);
    expect(JSON.stringify(lines)).toContain('records.current_members_unknown');
  });

  it('writes both states, the state files after _meta.json, and the cursor', async () => {
    const { ctx, result, bucket } = await plain();
    expect(result.exitCode).toBe(0);
    expect(result.summaries.map((s) => [s.state, s.status])).toEqual([
      ['NC', 'done'],
      ['TX', 'done'],
    ]);
    expect((await rollCallsOf(ctx, 'NC')).map((r) => r.source_key).sort()).toEqual(
      [NC_HOUSE_1, NC_HOUSE_2, NC_SENATE_1, 'ocd-vote/1cd87371-a8d6-4ee0-9b49-0e35764129ed']
        .map((id) => `openstates:${id}`)
        .sort(),
    );
    const tx = await rollCallsOf(ctx, 'TX');
    expect(tx.map((r) => r.body_key).sort()).toEqual(['tx-house', 'tx-house', 'tx-senate']);
    for (const body of ['nc-house', 'nc-senate', 'tx-house', 'tx-senate']) {
      expect(await bucket.head(versionMapKey(body))).not.toBeNull();
      expect(await bucket.head(selectionKey(body))).not.toBeNull();
    }
    const cursor = await bucket.getJson(recordsStateKey('dump-cursor.json'), DumpCursorSchema);
    expect(cursor?.states['NC']).toEqual({
      dump_month: '2026-11',
      last_modified: 'Sun, 01 Nov 2026 01:37:31 GMT',
      finished_at: NOW.toISOString(),
      window_from: '2023-01-01',
    });
    expect(cursor?.states['TX']?.dump_month).toBe('2026-11');
    const nc = await report(ctx, 'NC');
    expect(nc.transport).toBe('fetch');
    expect(nc.source_hosts).toEqual(['www.ncleg.gov']);
    expect((await report(ctx, 'TX')).source_hosts).toEqual([
      'capitol.texas.gov',
      'journals.house.texas.gov',
      'journals.senate.texas.gov',
    ]);
  });

  it('Present with no id is dropped and counted', async () => {
    const { ctx, excerpts } = await plain();
    const votes = excerptOf(excerpts, 'opencivicdata_personvote');
    const ofEvent = votes.lines.filter(has(votes, 'vote_event_id', TX_ARTEFACTS));
    const linked = ofEvent.filter((line) => field(votes, line, 'voter_id') !== '\\N');
    const artefacts = ofEvent.filter((l) =>
      ['Present', 'Absent'].includes(field(votes, l, 'voter_name')),
    );
    expect(artefacts.map((l) => field(votes, l, 'voter_id'))).toEqual(['\\N', '\\N']);
    expect((await report(ctx, 'TX')).counts['artefact_rows']).toBe(2);
    expect(await memberVotesOf(ctx, 'TX', TX_ARTEFACTS)).toHaveLength(linked.length);
  });

  it('missing party membership gives no party tallies', async () => {
    expect(
      (await rollCallOf((await plain()).ctx, 'NC', NC_SENATE_1))?.party_tallies,
    ).not.toBeNull();
    const { ctx } = await mixed();
    expect(picked.noParty).not.toBe('');
    expect((await rollCallOf(ctx, 'NC', NC_SENATE_1))?.party_tallies).toBeNull();
  });

  it('an unlinked row gives no party tallies', async () => {
    const { ctx, excerpts } = await plain();
    const votes = excerptOf(excerpts, 'opencivicdata_personvote');
    const unlinked = votes.lines.filter(
      (l) =>
        field(votes, l, 'vote_event_id') === NC_HOUSE_1 && field(votes, l, 'voter_id') === '\\N',
    );
    expect(unlinked.length).toBeGreaterThan(0);
    expect((await rollCallOf(ctx, 'NC', NC_HOUSE_1))?.party_tallies).toBeNull();
    // Every Texas event of the excerpt has an unlinked row.
    expect((await report(ctx, 'TX')).counts['no_party_tallies']).toBe(3);
  });

  it('tallies by party key byte order', async () => {
    const { ctx } = await plain();
    const tallies = (await rollCallOf(ctx, 'NC', NC_SENATE_1))?.party_tallies ?? [];
    expect(tallies.map((t) => t.party)).toEqual(['democratic', 'republican']);
    const votes = await memberVotesOf(ctx, 'NC', NC_SENATE_1);
    const sum = (key: 'yes' | 'no' | 'other') => tallies.reduce((s, t) => s + t[key], 0);
    expect(sum('yes')).toBe(votes.filter((v) => v.option === 'yes').length);
    expect(sum('no')).toBe(votes.filter((v) => v.option === 'no').length);
    expect(sum('other')).toBe(votes.filter((v) => v.option !== 'yes' && v.option !== 'no').length);
  });

  it('options', async () => {
    const { ctx } = await mixed();
    const votes = await memberVotesOf(ctx, 'NC', NC_HOUSE_2);
    const option = (voter: string) =>
      votes.find((v) => v.person_key === `openstates:${voter}`)?.option;
    expect(picked.notVoting).not.toBe('');
    expect(option(picked.notVoting)).toBe('not_voting');
    expect(option(picked.other)).toBe('not_voting');
    expect(option(picked.excused)).toBe('excused');
    expect(votes.some((v) => v.option === 'absent')).toBe(true);
  });

  it('link rate', async () => {
    const { ctx, excerpts } = await plain();
    const votes = excerptOf(excerpts, 'opencivicdata_personvote');
    const tx = new Set([TX_ARTEFACTS, TX_HOUSE_2, TX_SENATE]);
    const all = votes.lines.filter((l) => tx.has(field(votes, l, 'vote_event_id')));
    const linked = all.filter((l) => field(votes, l, 'voter_id') !== '\\N');
    const found = await report(ctx, 'TX');
    expect(found.rates['link_rate']).toBeCloseTo(linked.length / all.length, 12);
    expect(found.rates['artefact_share']).toBeCloseTo(2 / all.length, 12);
    expect(found.counts['member_rows']).toBe(all.length);
    expect(found.counts['linked_rows']).toBe(linked.length);
  });

  it('service dates', async () => {
    const { ctx } = await mixed();
    const members = await rows(ctx, 'NC', 'members', RecordsMemberServiceRowSchema);
    const of = (person: string) =>
      members.find((m) => m.body_key === 'nc-senate' && m.person_key === `openstates:${person}`);
    expect(of(picked.partialStart)).toMatchObject({
      basis: 'chamber_membership',
      first_day: '2023-01-01',
    });
    // No chamber membership: the first and last linked roll call (both on 2026-07-29).
    expect(of(picked.noChamber)).toMatchObject({
      basis: 'linked_roll_calls',
      first_day: '2026-07-29',
      last_day: '2026-07-29',
    });
    expect(
      members.some(
        (m) =>
          m.basis === 'chamber_membership' && m.person_key !== `openstates:${picked.partialStart}`,
      ),
    ).toBe(true);
  });

  it('window', async () => {
    holder.bodies = FIXTURE_BODIES.map((b) =>
      b.key === 'nc-house' ? { ...b, window_from: '2026-10-08' } : b,
    );
    const { ctx } = await run();
    const nc = await rollCallsOf(ctx, 'NC');
    expect(nc.filter((r) => r.body_key === 'nc-house')).toEqual([]);
    expect(nc.filter((r) => r.body_key === 'nc-senate')).toHaveLength(2);
    const found = await report(ctx, 'NC');
    expect(found.counts['vote_events_before_window']).toBe(2);
    expect(found.counts['window_from_unknown']).toBe(1);
  });

  it('legislature organization skipped', async () => {
    const { ctx } = await mixed();
    const nc = await rollCallsOf(ctx, 'NC');
    expect(nc.map((r) => r.source_key)).not.toContain(`openstates:${NC_HOUSE_1}`);
    expect((await report(ctx, 'NC')).counts['vote_events_other_org']).toBe(1);
  });

  it('District not read', async () => {
    const { ctx, bucket, result } = await plain();
    expect(result.summaries.map((s) => s.state)).toEqual(['NC', 'TX']);
    const outputs = bucket.keys().filter((key) => key.startsWith('stage-out/'));
    expect(outputs.some((key) => key.includes('/DC/'))).toBe(false);
    for (const key of outputs) {
      const text = await textOf(bucket, key);
      expect(text).not.toContain(DC_EVENT);
      expect(text).not.toContain(DC_BILL);
    }
    expect((await report(ctx, 'NC')).counts['vote_events_other_org']).toBeUndefined();
  });

  it('counts from votecount, else from member rows', async () => {
    const fromCounts = await rollCallOf((await plain()).ctx, 'TX', TX_ARTEFACTS);
    expect([
      fromCounts?.yes_count,
      fromCounts?.no_count,
      fromCounts?.present_count,
      fromCounts?.not_voting_count,
    ]).toEqual([126, 12, null, 2]);
    const { ctx, excerpts } = await mixed();
    const votes = excerptOf(excerpts, 'opencivicdata_personvote');
    const ofEvent = votes.lines.filter(has(votes, 'vote_event_id', TX_HOUSE_2));
    const count = (option: string) =>
      ofEvent.filter((l) => field(votes, l, 'option') === option).length;
    const row = await rollCallOf(ctx, 'TX', TX_HOUSE_2);
    expect(row?.yes_count).toBe(count('yes'));
    expect(row?.no_count).toBe(count('no'));
    expect(row?.present_count).toBe(0);
    expect(row?.not_voting_count).toBe(ofEvent.length - count('yes') - count('no'));
    expect((await report(ctx, 'TX')).counts['counts_from_member_rows']).toBe(1);
  });

  it('a vote event with counts and no member-vote line is tally_only', async () => {
    const { ctx } = await third();
    const nc = await rollCallsOf(ctx, 'NC');
    const tallyOnly = nc.find((r) => r.source_key === `openstates:${NC_SENATE_1}`);
    expect(tallyOnly?.tally_only).toBe(true);
    expect([tallyOnly?.yes_count, tallyOnly?.no_count, tallyOnly?.not_voting_count]).toEqual([
      34, 3, 13,
    ]);
    expect(tallyOnly?.party_tallies).toBeNull();
    expect(nc.filter((r) => r.tally_only)).toHaveLength(1);
    expect((await report(ctx, 'NC')).counts['roll_calls_tally_only']).toBe(1);
    const tx = await rollCallsOf(ctx, 'TX');
    expect(tx.find((r) => r.source_key === `openstates:${TX_ARTEFACTS}`)?.tally_only).toBe(false);
    expect(tx.every((r) => !r.tally_only)).toBe(true);
    expect((await report(ctx, 'TX')).counts['roll_calls_tally_only']).toBeUndefined();
  });

  it('https source preferred; http upgraded and counted', async () => {
    const { ctx } = await third();
    expect((await rollCallOf(ctx, 'NC', NC_SENATE_1))?.source_url).toBe(
      'https://www.ncleg.gov/Legislation/Votes/RollCallVoteTranscript/2025/S/697',
    );
    expect((await rollCallOf(ctx, 'NC', NC_HOUSE_1))?.source_url).toBe(
      'https://www.ncleg.gov/Legislation/Votes/RollCallVoteTranscript/2025E1/H/7',
    );
    expect((await report(ctx, 'NC')).counts['source_url_upgraded']).toBe(1);
    expect((await report((await plain()).ctx, 'NC')).counts['source_url_upgraded']).toBeUndefined();
  });

  it.each(['CA', 'CO', 'FL', 'GA', 'IA', 'MA', 'MD', 'MS', 'NH', 'NM', 'OK', 'VA', 'VT'] as const)(
    'replays an unchanged %s dump once and only marks a committed stage',
    async (state) => {
      const lower = state.toLowerCase();
      const excerpts = clone(await readExcerpts());
      const bodies = FIXTURE_BODIES.filter((b) => b.state === 'NC').map((b) => ({
        ...b,
        state: state,
        scope: state,
        key: b.key.replace('nc-', lower + '-'),
      }));
      holder.bodies = bodies;
      for (const table of excerpts.values()) {
        table.lines.forEach((line, i) => {
          table.lines[i] = line.replaceAll('state:nc/', 'state:' + lower + '/');
        });
      }
      const reviewed = ['NH', 'MA', 'GA'].includes(state);
      const aliases = new Map<string, RecordsAliasesFile>();
      const first = { source_name: 'Synthetic Alias', person: 'openstates:' + PERSON_X };
      const second = { source_name: 'Other Fixture', person: 'openstates:' + PERSON_Z };
      if (reviewed) {
        const votes = excerptOf(excerpts, 'opencivicdata_personvote');
        const match = (l: string) =>
          field(votes, l, 'vote_event_id') === NC_SENATE_1 &&
          field(votes, l, 'voter_id') === PERSON_X;
        setField(votes, match, 'voter_name', first.source_name);
        setField(votes, match, 'voter_id', '\\N');
      }
      const dump = excerptDump(excerpts);
      const { bucket, fetcher } = await makeFetcher({
        // Many range reads advance the fake clock by minutes during one real
        // second. Start it before the lock folder's real mtime so a release
        // in progress cannot be mistaken for a stale ownerless lock.
        clock: new TestClock('2024-01-01T00:00:00Z'),
        handler: rangeHandler({ [dumpUrl('2026-11')]: dump }),
      });
      const { log } = captureLogger();
      const ctx = fixtureContext({ bucket, fetcher, now: NOW, log });
      const cursor = recordsStateKey('dump-cursor.json');
      const old = {
        dump_month: '2026-11',
        last_modified: 'Sun, 01 Nov 2026 01:37:31 GMT',
        finished_at: '2026-12-01T00:00:00.000Z',
      };
      await bucket.putJson(cursor, { states: { [state]: old, NC: old } }, DumpCursorSchema);
      const check = () => runDumpCheck(ctx, { bodies, aliases, scope: state });
      const read = async (runId: string, repair: boolean, dryRun = false) => {
        const stage = createRecordsOpenstatesStage(stubRecordsMethod(), {
          states: [state],
          aliases,
          ...(repair ? { repairScope: state } : {}),
        });
        const result = await runStage(stage, { ...ctx, runId }, [state], { dryRun });
        return result.summaries[0]?.status;
      };
      if (reviewed) {
        expect((await check()).isNew).toBe(state === 'MA');
        if (state !== 'MA') expect(await read('pending', true)).toBe('skipped');
        aliases.set(state, [first, second]);
      }
      expect((await check()).isNew).toBe(true);
      expect(await read('weekly', false)).toBe('skipped');
      const invalid = new Uint8Array(dump);
      invalid[6] = 16; // unsupported dump format
      const bad = await makeFetcher({
        bucket,
        handler: rangeHandler({ [dumpUrl('2026-11')]: invalid }),
      });
      const failed = await runStage(
        createRecordsOpenstatesStage(stubRecordsMethod(), {
          states: [state],
          aliases,
          repairScope: state,
        }),
        { ...ctx, runId: 'failed', fetcher: bad.fetcher },
        [state],
        { dryRun: false },
      );
      expect(failed.summaries[0]?.failedChecks).toEqual(['dump_format_changed']);
      expect((await check()).isNew).toBe(true);
      expect(await read('trial', true, true)).toBe('done');
      expect((await check()).isNew).toBe(true);
      expect((await bucket.getJson(cursor, DumpCursorSchema))?.states[state]).toEqual(old);
      expect(await read('repair', true)).toBe('done');
      expect((await rollCallsOf(ctx, state)).length).toBeGreaterThan(0);
      expect((await bucket.getJson(cursor, DumpCursorSchema))?.states).toEqual({
        [state]: old,
        NC: old,
      });
      expect((await check()).isNew).toBe(false);
      expect(await read('repeat', true)).toBe('skipped');
      if (reviewed) {
        const linked = async () =>
          (await memberVotesOf(ctx, state, NC_SENATE_1)).some((v) => v.person_key === first.person);
        expect(await linked()).toBe(true);
        aliases.set(state, [second, { ...first, source_name: '  Synthetic   Alias ' }]);
        expect((await check()).isNew).toBe(false);
        aliases.set(state, [second, { ...first, person: second.person }]);
        expect((await check()).isNew).toBe(true);
        aliases.set(state, [first]);
        expect((await check()).isNew).toBe(true);
        expect(await read('updated', true)).toBe('done');
        expect((await check()).isNew).toBe(false);
        aliases.clear();
        expect((await check()).isNew).toBe(true);
        await bucket.delete(['pipeline-state/records/dump-reader/' + lower + '.json']);
        expect((await check()).isNew).toBe(true);
        expect(await read('withdraw', true)).toBe('done');
        expect(await linked()).toBe(false);
        expect((await check()).isNew).toBe(false);
        expect(await read('empty', true)).toBe('skipped');
        aliases.set(state, [first]);
      }
      await bucket.delete([bucketKeys.stageMeta(STAGE, state)]);
      expect((await check()).isNew).toBe(true);
    },
  );

  it('re-reads an unchanged dump when a state window moves earlier and skips once caught up', async () => {
    const excerpts = clone(await readExcerpts());
    const dump = excerptDump(excerpts);
    const { bucket, fetcher } = await makeFetcher({
      clock: new TestClock('2024-01-01T00:00:00Z'),
      handler: rangeHandler({ [dumpUrl('2026-11')]: dump }),
    });
    const { log } = captureLogger();
    const ctx = fixtureContext({ bucket, fetcher, now: NOW, log });
    const cursorKey = recordsStateKey('dump-cursor.json');
    await bucket.putJson(
      cursorKey,
      {
        states: {
          NC: {
            dump_month: '2026-11',
            last_modified: 'Sun, 01 Nov 2026 01:37:31 GMT',
            finished_at: '2026-12-01T00:00:00.000Z',
          },
          TX: {
            dump_month: '2026-11',
            last_modified: 'Sun, 01 Nov 2026 01:37:31 GMT',
            finished_at: '2026-12-01T00:00:00.000Z',
            window_from: '2017-01-01',
          },
        },
      },
      DumpCursorSchema,
    );
    const previousBodies = holder.bodies;
    holder.bodies = FIXTURE_BODIES.map((b) =>
      b.state === 'NC' || b.state === 'TX' ? { ...b, window_from: '2017-01-11' } : b,
    );
    try {
      const first = await runStage(
        createRecordsOpenstatesStage(stubRecordsMethod(), { states: ['NC', 'TX'] }),
        { ...ctx, runId: 'window-expand' },
        ['NC', 'TX'],
        { dryRun: false },
      );
      expect(first.summaries.map((s) => [s.state, s.status])).toEqual([
        ['NC', 'done'],
        ['TX', 'skipped'],
      ]);
      const updated = await bucket.getJson(cursorKey, DumpCursorSchema);
      expect(updated?.states['NC']?.window_from).toBe('2017-01-11');
      const second = await runStage(
        createRecordsOpenstatesStage(stubRecordsMethod(), { states: ['NC', 'TX'] }),
        { ...ctx, runId: 'window-settled' },
        ['NC', 'TX'],
        { dryRun: false },
      );
      expect(second.summaries.map((s) => [s.state, s.status])).toEqual([
        ['NC', 'skipped'],
        ['TX', 'skipped'],
      ]);
    } finally {
      holder.bodies = previousBodies;
    }
  });

  it('bill source by official host', async () => {
    const { ctx } = await mixed();
    const measures = await rows(ctx, 'NC', 'measures', RecordsMeasureRowSchema);
    expect(measures.find((m) => m.source_key === `openstates:${HB377}`)?.source_url).toBe(
      'https://www.ncleg.gov/BillLookUp/2025/H377',
    );
    // In the excerpt each Texas bill's ftp link comes first; the https page is taken.
    const tx = await rows((await plain()).ctx, 'TX', 'measures', RecordsMeasureRowSchema);
    expect(tx.map((m) => new URL(m.source_url ?? '').hostname)).toEqual([
      'capitol.texas.gov',
      'capitol.texas.gov',
      'capitol.texas.gov',
    ]);
    expect((await report(ctx, 'NC')).counts['measures_no_source']).toBeUndefined();
  });

  it('upgrades only verified California regular-session bill links and preserves the raw sources', () => {
    const host = 'leginfo.legislature.ca.gov';
    const counts = {};
    for (const [session, identifier, id] of [
      ['20232024', 'AB 37', '202320240AB37'],
      ['20252026', 'SB 237', '202520260SB237'],
    ] as const) {
      const suffix = host + '/faces/billNavClient.xhtml?bill_id=' + id;
      const raw = 'http://' + suffix;
      const sources = Object.freeze(['http://example.test/bill', raw]);
      expect(measureSourceUrl(sources, [host], { state: 'CA', session, identifier }, counts)).toBe(
        'https://' + suffix,
      );
      expect(sources[1]).toBe(raw);
      expect(billSourceUrl(sources, [host])).toBeNull();
    }
    expect(counts).toEqual({ bill_source_url_upgraded: 2 });
  });

  it('keeps HTTPS precedence and rejects unverified bill hosts, sessions, identities and paths', () => {
    const host = 'leginfo.legislature.ca.gov';
    const raw = 'http://' + host + '/faces/billNavClient.xhtml?bill_id=202320240AB37';
    const bill = { state: 'CA', session: '20232024', identifier: 'AB 37' };
    const counts = {};
    const other = 'https://example.test/bill';
    const secure = raw.replace('http:', 'https:');
    expect(measureSourceUrl([raw, other], [host], bill, counts)).toBe(other);
    expect(measureSourceUrl([other, raw, secure], [host], bill, counts)).toBe(secure);
    for (const hosts of [[], ['*.ca.gov'], ['assembly.ca.gov']]) {
      expect(measureSourceUrl([raw], hosts, bill, counts)).toBeNull();
    }
    for (const source of [
      raw.replace(host, host + '.example.test'),
      raw.replace(host, 'sub.' + host),
      raw.replace(host, 'user@' + host),
      raw.replace(host, host + ':80'),
      raw.replace('billNavClient', 'billVotesClient'),
      raw.replace('AB37', 'SB37'),
      raw.replace('AB37', 'AB38'),
      raw.replace('202320240', '202520260'),
      raw + '&redirect=example.test',
      raw + '#section',
    ]) {
      expect(measureSourceUrl([source], [host], bill, counts)).toBeNull();
    }
    for (const change of [
      { state: 'NC' },
      { identifier: 'SB 37' },
      { session: undefined },
      { session: '20232024 Special Session 1' },
    ]) {
      expect(measureSourceUrl([raw], [host], { ...bill, ...change }, counts)).toBeNull();
    }
    for (const [session, identifier] of [
      ['20232028', 'AB 37'],
      ['20242025', 'AB 37'],
      ['20232024', 'ACR 37'],
      ['20232024', 'AB 0'],
    ] as const) {
      const id = session + '0' + identifier.replace(' ', '');
      expect(
        measureSourceUrl(
          [raw.replace('202320240AB37', id)],
          [host],
          { state: 'CA', session, identifier },
          counts,
        ),
      ).toBeNull();
    }
    expect(counts).toEqual({});
  });

  it('text only for selected bills', async () => {
    const { ctx, bucket, excerpts } = await plain();
    const texts = excerptOf(excerpts, 'opencivicdata_searchablebill');
    const textBills = texts.lines.map((l) => field(texts, l, 'bill_id'));
    expect(textBills).toContain(HB562);
    expect(textBills.length).toBeGreaterThan(1);
    // The excerpt's bills have no abstract, so the one text written is the selected bill's.
    const cached = bucket.keys().filter((key) => key.startsWith('cache/text/'));
    expect(cached).toEqual([bucketKeys.textCache(sha256Of(rawTextOf(excerpts, HB562)))]);
    expect(await rows(ctx, 'NC', 'measure_versions', RecordsVersionRowSchema)).toHaveLength(1);
    expect((await report(ctx, 'NC')).counts['selected_texts']).toBe(1);
  });

  it("version key from the raw text's hash", async () => {
    const { ctx, excerpts } = await plain();
    const raw = rawTextOf(excerpts, HB562);
    const [version] = await rows(ctx, 'NC', 'measure_versions', RecordsVersionRowSchema);
    const sha = sha256Of(raw);
    expect(version?.version_code).toBe(`t${sha.slice(0, 12)}`);
    expect(version?.source_key).toBe(`openstates:${HB562}@t${sha.slice(0, 12)}`);
    expect(version?.text_basis).toBe('whole');
    expect(version?.text_sha256).toBe(sha);
    expect(version?.full_text_chars).toBe(Array.from(raw).length);
    expect(version?.raw_sha256).toBeNull();
    expect(version?.units_from_summary).toBe(false);
    const rollCalls = await rollCallsOf(ctx, 'NC');
    expect(rollCalls.find((r) => r.measure_key === `openstates:${HB562}`)?.version_key).toBe(
      version?.source_key,
    );
  });

  it('writes a mixed version with embedded COPY controls without changing the source text', async () => {
    const evidence = 'The prior appropriation is rescinded.';
    const { ctx, excerpts } = await run({
      method: { ...selecting(HB562), textToLabel },
      mutate: (tables) => {
        const bills = excerptOf(tables, 'opencivicdata_searchablebill');
        setField(
          bills,
          has(bills, 'bill_id', HB562),
          'raw_text',
          'Section 1\\t' + evidence + '\\rNext section',
        );
      },
    });
    const raw = rawTextOf(excerpts, HB562);
    expect(raw).toBe('Section 1\t' + evidence + '\rNext section');
    const [version] = await rows(ctx, 'NC', 'measure_versions', RecordsVersionRowSchema);
    expect(version?.text_sha256).toBe(sha256Of(raw));
    expect(version?.code_half).toEqual({ mixed: true, quote: evidence });
  });

  it('title version when no text', async () => {
    const { ctx } = await mixed();
    const [version] = await rows(ctx, 'NC', 'measure_versions', RecordsVersionRowSchema);
    expect(version?.measure_key).toBe(`openstates:${HB377}`);
    expect(version?.version_code).toBe('title');
    expect(version?.text_basis).toBe('title');
    expect(version?.text_sha256).toBeNull();
    expect(version?.full_text_chars).toBeNull();
  });

  it('version dates and notes carried', async () => {
    // The 2026-11 dump gives no NC or TX version a date: every row is counted undated.
    const first = await plain();
    const versionRows = excerptOf(first.excerpts, 'opencivicdata_billversion');
    const ncBills = (await rows(first.ctx, 'NC', 'measures', RecordsMeasureRowSchema)).map((m) =>
      m.source_key.slice('openstates:'.length),
    );
    const ncVersionRows = versionRows.lines.filter((l) =>
      ncBills.includes(field(versionRows, l, 'bill_id')),
    );
    const plainReport = await report(first.ctx, 'NC');
    expect(plainReport.counts['version_rows_undated']).toBe(ncVersionRows.length);
    expect(plainReport.counts['bills_without_version_dates']).toBe(ncBills.length);
    expect(plainReport.counts['bills_with_version_dates']).toBeUndefined();
    const [undated] = await rows(first.ctx, 'NC', 'measure_versions', RecordsVersionRowSchema);
    expect(undated?.dated_versions).toEqual([]);
    expect(undated?.version_date).toBeNull();

    // With the test's dates: in date order, the Ratified note among them unchanged.
    const { ctx } = await third();
    const [version] = await rows(ctx, 'NC', 'measure_versions', RecordsVersionRowSchema);
    expect(version?.dated_versions).toEqual([
      { date: '2025-03-27', note: 'Edition 1' },
      { date: '2025-03-27', note: 'Filed' },
      { date: '2025-06-10', note: 'Edition 2' },
      { date: '2026-07-30', note: 'Ratified' },
    ]);
    expect(version?.version_date).toBe('2026-07-30');
    const found = await report(ctx, 'NC');
    expect(found.counts['bills_with_version_dates']).toBe(1);
    expect(found.counts['bills_without_version_dates']).toBe(ncBills.length - 1);
    expect(found.counts['version_rows_undated']).toBe(ncVersionRows.length - 4);
  });

  it('datedVersions', () => {
    expect(datedVersions([{ date: '2023-04-18T00:00:00', note: 'Introduced' }]).versions).toEqual([
      { date: '2023-04-18', note: 'Introduced' },
    ]);
    expect(
      datedVersions([
        { date: '2023', note: 'a' },
        { date: '', note: 'b' },
        { date: null, note: 'c' },
        { date: '2023-04', note: 'd' },
      ]),
    ).toEqual({ versions: [], undated: 4, cut: 0 });
    expect(datedVersions([{ date: '2023-05-01', note: '  Enrolled ' }]).versions).toEqual([
      { date: '2023-05-01', note: 'Enrolled' },
    ]);
    expect(datedVersions([{ date: '2023-05-01', note: '   ' }]).versions).toEqual([
      { date: '2023-05-01', note: null },
    ]);
    const many = Array.from({ length: 105 }, (_, i) => ({
      date: `2023-01-${String((i % 28) + 1).padStart(2, '0')}`,
      note: `n${String(i).padStart(3, '0')}`,
    }));
    const kept = datedVersions(many);
    expect(kept.versions).toHaveLength(100);
    expect(kept.cut).toBe(5);
    // The five earliest are cut: the four of 2023-01-01 and the first of 2023-01-02.
    expect(kept.versions[0]).toEqual({ date: '2023-01-02', note: 'n029' });
    expect(
      datedVersions([
        { date: '2023-02-01', note: 'B' },
        { date: '2023-02-01', note: null },
        { date: '2023-02-01', note: 'A' },
      ]).versions.map((v) => v.note),
    ).toEqual([null, 'A', 'B']);
    expect(
      datedVersions([{ date: '2023-02-01', note: 'x'.repeat(250) }]).versions[0]?.note,
    ).toHaveLength(200);
  });

  it("one state's failure leaves another written", async () => {
    const { ctx, result } = await run({
      mutate: (excerpts) => {
        const sessions = excerptOf(excerpts, 'opencivicdata_legislativesession');
        // Test change: a North Carolina session identifier no roll-call row can hold.
        setField(sessions, has(sessions, 'identifier', '2025E1'), 'identifier', 'X'.repeat(60));
      },
    });
    expect(result.exitCode).toBe(1);
    expect(result.summaries.map((s) => [s.state, s.status])).toEqual([
      ['NC', 'failed'],
      ['TX', 'done'],
    ]);
    expect(await rollCallsOf(ctx, 'TX')).toHaveLength(3);
    expect(await rollCallsOf(ctx, 'NC')).toEqual([]);
  });

  it('restore path gives the same rows', async () => {
    const fetched = await plain();
    const other = await restored();
    expect(other.result.exitCode).toBe(0);
    expect(other.transport.pages()).toEqual([]);
    for (const state of ['NC', 'TX']) {
      for (const [file, schema] of [
        ['roll_calls', RecordsRollCallRowSchema],
        ['member_votes', RecordsMemberVoteRowSchema],
        ['members', RecordsMemberServiceRowSchema],
        ['measures', RecordsMeasureRowSchema],
        ['measure_versions', RecordsVersionRowSchema],
        ['measure_sponsors', RecordsSponsorRowSchema],
        ['selection', SelectionRowSchema],
      ] as const) {
        expect(await rows(other.ctx, state, file, schema as z.ZodType)).toEqual(
          await rows(fetched.ctx, state, file, schema as z.ZodType),
        );
      }
      const a = await report(fetched.ctx, state);
      const b = await report(other.ctx, state);
      expect(a.transport).toBe('fetch');
      expect(b.transport).toBe('restore');
      expect(b.counts).toEqual(a.counts);
      expect(b.rates).toEqual(a.rates);
    }
    const cursor = await other.bucket.getJson(
      recordsStateKey('dump-cursor.json'),
      DumpCursorSchema,
    );
    expect(cursor?.states['NC']).toMatchObject({ dump_month: '2026-11', last_modified: 'restore' });
  });

  it('a restored folder without a table fails with dump_table_missing', async () => {
    const excerpts = clone(await readExcerpts());
    excerpts.delete('opencivicdata_votesource');
    const dir = mkdtempSync(join(tmpdir(), 'records-restore-'));
    await writeRestoredTables(excerpts, dir);
    const made = await makeFetcher({ handler: rangeHandler({}) });
    const ctx = fixtureContext({ bucket: made.bucket, fetcher: made.fetcher, now: NOW });
    const stage = createRecordsOpenstatesStage(stubRecordsMethod(), {
      restore: { dir, month: '2026-11' },
    });
    const result = await runStage(stage, ctx, ['NC', 'TX'], { dryRun: false });
    expect(result.exitCode).toBe(1);
    expect(result.summaries.map((s) => s.failedChecks)).toEqual([
      ['dump_table_missing'],
      ['dump_table_missing'],
    ]);
  });

  it('a refused range or a changed format keeps the last output and asks for the local fetch', async () => {
    const dump = excerptDump(await readExcerpts());
    const ignoring = await makeFetcher({
      handler: rangeHandler({ [dumpUrl('2026-11')]: dump }, { ignoreRange: true }),
    });
    const ctx = fixtureContext({ bucket: ignoring.bucket, fetcher: ignoring.fetcher, now: NOW });
    const refused = await runStage(
      createRecordsOpenstatesStage(stubRecordsMethod()),
      ctx,
      ['NC', 'TX'],
      {
        dryRun: false,
      },
    );
    expect(refused.summaries.map((s) => s.failedChecks)).toEqual([
      ['dump_range_refused'],
      ['dump_range_refused'],
    ]);
    const bucket = ignoring.bucket as MemoryBucket;
    const failed = bucket.keys().filter((key) => key.includes('_failed-'));
    expect(failed).toHaveLength(2);
    expect(await textOf(bucket, failed[0] ?? '')).toContain(
      'status=200; fallback=local_fetch_requested',
    );
    expect(bucket.keys().filter((key) => key.endsWith('_meta.json'))).toEqual([]);

    const changed = new Uint8Array(dump);
    changed[6] = 16;
    const other = await makeFetcher({ handler: rangeHandler({ [dumpUrl('2026-11')]: changed }) });
    const ctx2 = fixtureContext({ bucket: other.bucket, fetcher: other.fetcher, now: NOW });
    const result = await runStage(
      createRecordsOpenstatesStage(stubRecordsMethod()),
      ctx2,
      ['NC', 'TX'],
      {
        dryRun: false,
      },
    );
    expect(result.summaries.map((s) => s.failedChecks)).toEqual([
      ['dump_format_changed'],
      ['dump_format_changed'],
    ]);
    const failed2 = (other.bucket as MemoryBucket).keys().filter((key) => key.includes('_failed-'));
    expect(await textOf(other.bucket as MemoryBucket, failed2[0] ?? '')).toContain(
      'version=1.16; fallback=local_fetch_requested',
    );
  });

  it('logs and outputs hold no voter name', async () => {
    const { lines, bucket, excerpts } = await plain();
    const votes = excerptOf(excerpts, 'opencivicdata_personvote');
    const names = new Set(
      votes.lines
        .map((l) => decodeCopyField(field(votes, l, 'voter_name')) ?? '')
        .filter((name) => name.length >= 4 && !['Present', 'Absent'].includes(name)),
    );
    expect(names.size).toBeGreaterThan(100);
    const outputs: string[] = [];
    for (const key of bucket
      .keys()
      .filter((k) => k.startsWith('stage-out/') || k.startsWith('pipeline-state/'))) {
      outputs.push(await textOf(bucket, key));
    }
    const logText = lines.map((line) => line.raw).join('\n');
    for (const name of names) {
      for (const text of [...outputs, logText]) {
        expect(text.includes(`"${name}"`)).toBe(false);
      }
    }
  });
});

// --- The alias step (PIPE-records-openstates step 4) ---

const NC_SENATE_2 = 'ocd-vote/1cd87371-a8d6-4ee0-9b49-0e35764129ed'; // nc-senate, 2026-07-29
// Three NC Senate voters linked by id on both NC Senate events, and one other NC Senate member.
const PERSON_X = 'ocd-person/1ba98521-ee10-414a-9cf0-8b389ad02ffe';
const PERSON_Z = 'ocd-person/da2ebbae-4f50-4a95-927d-359ed2a9a42b';
const PERSON_LINKED = 'ocd-person/75860d99-3e31-4c38-b511-734f76477c9b';
const PERSON_OTHER = 'ocd-person/a370c6f1-338d-49c3-a0b4-41e885dc0d80';
/** PERSON_X's NC Senate membership: from 2023-01-01, no end. */
const MEMBERSHIP_X = 'ocd-membership/be182c43-20a7-493c-aa0a-84719fc9f460';
/** A Texas House member whose membership (from 2020-01-11, no end) holds 2025-06-02. */
const TX_HOUSE_MEMBER = 'ocd-person/5ff88048-ebd8-4ac3-af9c-d02e1305ef37';

/** The `voter_name` of `person`'s row on `event`, decoded. */
function voterName(excerpts: Excerpts, event: string, person: string): string {
  const votes = excerptOf(excerpts, 'opencivicdata_personvote');
  const line =
    votes.lines.find(
      (l) => field(votes, l, 'vote_event_id') === event && field(votes, l, 'voter_id') === person,
    ) ?? '';
  return decodeCopyField(field(votes, line, 'voter_name')) ?? '';
}

/**
 * Test changes: PERSON_X's row on NC_SENATE_1 loses its voter id and its name is written with
 * a second word after two spaces; PERSON_Z's row on NC_SENATE_2 loses its voter id.
 */
function unlinkTwo(excerpts: Excerpts): void {
  const votes = excerptOf(excerpts, 'opencivicdata_personvote');
  const rowOf = (event: string, person: string) => (l: string) =>
    field(votes, l, 'vote_event_id') === event && field(votes, l, 'voter_id') === person;
  const x = rowOf(NC_SENATE_1, PERSON_X);
  setField(votes, x, 'voter_name', `${voterName(excerpts, NC_SENATE_1, PERSON_X)}  Fixture`);
  setField(votes, x, 'voter_id', '\\N');
  setField(votes, rowOf(NC_SENATE_2, PERSON_Z), 'voter_id', '\\N');
}

/** PERSON_X's alias as the owner would write it: one space, padded; it matches the changed row. */
const aliasOfX = (excerpts: Excerpts) => ({
  source_name: ` ${voterName(excerpts, NC_SENATE_1, PERSON_X)} Fixture `,
  person: `openstates:${PERSON_X}`,
});

type AliasRunOptions = {
  /** The alias files, from the excerpts as saved (before `mutate`). */
  aliases: (excerpts: Excerpts) => ReadonlyMap<string, RecordsAliasesFile>;
  mutate?: (excerpts: Excerpts) => void;
};

/** A whole stage run, as `run` makes it, with alias files and HB 562 selected. */
async function aliasRun(opts: AliasRunOptions) {
  const excerpts = clone(await readExcerpts());
  const aliases = opts.aliases(excerpts);
  opts.mutate?.(excerpts);
  const { log, lines } = captureLogger();
  const made = await makeFetcher({
    handler: rangeHandler({ [dumpUrl('2026-11')]: excerptDump(excerpts) }),
    log,
  });
  const ctx = fixtureContext({ bucket: made.bucket, fetcher: made.fetcher, now: NOW, log });
  const stage = createRecordsOpenstatesStage(selecting(HB562), { states: ['NC', 'TX'], aliases });
  const result = await runStage(stage, ctx, ['NC', 'TX'], { dryRun: false });
  return { excerpts, ctx, result, lines, bucket: made.bucket as MemoryBucket };
}

/** The two rows unlinked, no alias file. */
const unlinked = once(() => aliasRun({ aliases: () => new Map(), mutate: unlinkTwo }));
/**
 * The two rows unlinked, with alias files: NC holds PERSON_X's alias, PERSON_Z's name in upper
 * case, and PERSON_LINKED's name given to PERSON_OTHER; TX holds the option word `Present` given to
 * a serving Texas House member.
 */
const aliased = once(() =>
  aliasRun({
    aliases: (excerpts) =>
      new Map([
        [
          'NC',
          [
            aliasOfX(excerpts),
            {
              source_name: voterName(excerpts, NC_SENATE_2, PERSON_Z).toUpperCase(),
              person: `openstates:${PERSON_Z}`,
            },
            {
              source_name: voterName(excerpts, NC_SENATE_1, PERSON_LINKED),
              person: `openstates:${PERSON_OTHER}`,
            },
          ],
        ],
        ['TX', [{ source_name: 'Present', person: `openstates:${TX_HOUSE_MEMBER}` }]],
      ]),
    mutate: unlinkTwo,
  }),
);
/** As `aliased` for PERSON_X alone, with PERSON_X's NC Senate membership ended the day before the vote. */
const outside = once(() =>
  aliasRun({
    aliases: (excerpts) => new Map([['NC', [aliasOfX(excerpts)]]]),
    mutate: (excerpts) => {
      unlinkTwo(excerpts);
      const memberships = excerptOf(excerpts, 'opencivicdata_membership');
      setField(memberships, has(memberships, 'id', MEMBERSHIP_X), 'end_date', '2026-07-28');
    },
  }),
);
/** The excerpts as saved, with an NC alias file whose one name no row carries. */
const noMatch = once(() =>
  aliasRun({
    aliases: () =>
      new Map([['NC', [{ source_name: 'Fixture Nobody', person: `openstates:${PERSON_X}` }]]]),
  }),
);

const personsOf = async (ctx: RunContext, state: string, event: string) =>
  (await memberVotesOf(ctx, state, event)).map((v) => v.person_key).sort();

function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('missing');
  return value;
}

/** One state's rows read from the excerpts as saved, as the intake reads them. */
async function stateRows(state: string, collectNames: boolean) {
  const dir = mkdtempSync(join(tmpdir(), 'records-restore-'));
  await writeRestoredTables(await readExcerpts(), dir);
  const bodies = FIXTURE_BODIES.filter((body) => body.state === state);
  const read = await readStateDumpRows(await openRestoredTables(dir), [{ state, bodies }], {
    log: captureLogger().log,
    aliases: new Map(),
    collectNames,
  });
  return { bodies, rows: must(read.rows.get(state)) };
}

describe('the alias step over the 2026-11 excerpts', { timeout: 120_000 }, () => {
  it("an alias links an unlinked row inside the person's chamber service", async () => {
    const before = await unlinked();
    const after = await aliased();
    const x = `openstates:${PERSON_X}`;
    expect(await personsOf(before.ctx, 'NC', NC_SENATE_1)).not.toContain(x);
    expect(await personsOf(after.ctx, 'NC', NC_SENATE_1)).toContain(x);
    // One more linked row: the event's member votes are again those of the excerpts as saved.
    expect(await memberVotesOf(after.ctx, 'NC', NC_SENATE_1)).toEqual(
      await memberVotesOf((await plain()).ctx, 'NC', NC_SENATE_1),
    );
    expect((await memberVotesOf(after.ctx, 'NC', NC_SENATE_1)).length).toBe(
      (await memberVotesOf(before.ctx, 'NC', NC_SENATE_1)).length + 1,
    );
    const a = await report(after.ctx, 'NC');
    const b = await report(before.ctx, 'NC');
    expect(a.counts['alias_rows']).toBe(1);
    expect(b.counts['alias_rows']).toBe(0);
    expect(a.counts['linked_rows']).toBe((b.counts['linked_rows'] ?? 0) + 1);
    expect(a.counts['unlinked_rows']).toBe((b.counts['unlinked_rows'] ?? 0) - 1);
    expect(a.counts['member_votes']).toBe((b.counts['member_votes'] ?? 0) + 1);
  });

  it("an alias outside the person's chamber service links nothing and is counted", async () => {
    const before = await unlinked();
    const { ctx } = await outside();
    expect(await personsOf(ctx, 'NC', NC_SENATE_1)).not.toContain(`openstates:${PERSON_X}`);
    expect(await memberVotesOf(ctx, 'NC', NC_SENATE_1)).toEqual(
      await memberVotesOf(before.ctx, 'NC', NC_SENATE_1),
    );
    const found = await report(ctx, 'NC');
    expect(found.counts['alias_rows']).toBe(0);
    expect(found.counts['alias_rows_outside_service']).toBe(1);
    expect(found.counts['unlinked_rows']).toBe(
      (await report(before.ctx, 'NC')).counts['unlinked_rows'],
    );
  });

  it('an option word is an artefact even when an alias names it', async () => {
    const { ctx } = await aliased();
    const tx = await report(ctx, 'TX');
    expect(tx.counts['artefact_rows']).toBe(2);
    expect(tx.counts['alias_rows']).toBe(0);
    expect(tx.counts['alias_rows_outside_service']).toBe(0);
    expect(await memberVotesOf(ctx, 'TX', TX_ARTEFACTS)).toEqual(
      await memberVotesOf((await plain()).ctx, 'TX', TX_ARTEFACTS),
    );
  });

  it('a row with a voter id is never re-linked by an alias', async () => {
    const { ctx } = await aliased();
    const linked = `openstates:${PERSON_LINKED}`;
    for (const event of [NC_SENATE_1, NC_SENATE_2]) {
      const votes = await memberVotesOf(ctx, 'NC', event);
      expect(votes.filter((v) => v.person_key === linked)).toHaveLength(1);
      expect(votes.filter((v) => v.person_key === `openstates:${PERSON_OTHER}`)).toHaveLength(1);
    }
    // PERSON_X's row is the only one the NC aliases link.
    expect((await report(ctx, 'NC')).counts['alias_rows']).toBe(1);
    // The same with every voter name held (the intake's read), so the alias's name is at hand.
    const { bodies, rows: ncRows } = await stateRows('NC', true);
    const ingest = (aliases: RecordsAliasesFile | null) =>
      ingestStateVotes({
        state: 'NC',
        bodies,
        rows: ncRows,
        aliases,
        method: stubRecordsMethod(),
        collectNames: true,
        checkedAt: NOW.toISOString(),
      });
    const saved = await readExcerpts();
    const withAlias = ingest([
      {
        source_name: voterName(saved, NC_SENATE_1, PERSON_LINKED),
        person: `openstates:${PERSON_OTHER}`,
      },
    ]);
    expect(withAlias.memberVotes).toEqual(ingest(null).memberVotes);
    expect(withAlias.counts['alias_rows']).toBe(0);
    expect(withAlias.counts['alias_rows_outside_service']).toBe(0);
  });

  it('an alias-linked row counts as linked for party tallies', async () => {
    // With PERSON_X's row unlinked, NC_SENATE_1 has one unlinked row and no party tallies.
    expect((await rollCallOf((await unlinked()).ctx, 'NC', NC_SENATE_1))?.party_tallies).toBeNull();
    const tallies = (await rollCallOf((await aliased()).ctx, 'NC', NC_SENATE_1))?.party_tallies;
    expect(tallies).not.toBeNull();
    expect(tallies).toEqual(
      (await rollCallOf((await plain()).ctx, 'NC', NC_SENATE_1))?.party_tallies,
    );
    // By hand: the excerpt's 50 rows of the event, every one a linked member's.
    const sum = (tallies ?? []).reduce((n, t) => n + t.yes + t.no + t.other, 0);
    expect(sum).toBe(50);
  });

  it('names match after trimming and collapsing spaces, not across case', async () => {
    expect(normaliseVoterName('  Fixture \t  Name  ')).toBe('Fixture Name');
    expect(normaliseVoterName('Fixture Rémy')).toBe('Fixture Rémy');
    expect(normaliseVoterName('FIXTURE')).toBe('FIXTURE');
    const { ctx } = await aliased();
    // PERSON_X's row (two spaces in the dump, padded in the alias) is linked.
    expect(await personsOf(ctx, 'NC', NC_SENATE_1)).toContain(`openstates:${PERSON_X}`);
    // PERSON_Z's alias is the name in upper case: no link, and not counted outside service.
    expect(await personsOf(ctx, 'NC', NC_SENATE_2)).not.toContain(`openstates:${PERSON_Z}`);
    const nc = await report(ctx, 'NC');
    expect(nc.counts['alias_rows']).toBe(1);
    expect(nc.counts['alias_rows_outside_service']).toBe(0);
    expect(nc.counts['unlinked_rows']).toBe(5);
  });

  it('the report gives link_rate by id and link_rate_with_aliases', async () => {
    // NC: four events of 118, 118, 50 and 50 rows; four rows unlinked in the excerpt and two more
    // unlinked by the test; one of those two linked again by alias.
    const nc = await report((await aliased()).ctx, 'NC');
    expect(nc.counts['member_rows']).toBe(336);
    expect(nc.rates['link_rate']).toBeCloseTo(330 / 336, 12);
    expect(nc.rates['link_rate_with_aliases']).toBeCloseTo(331 / 336, 12);
    const none = await report((await unlinked()).ctx, 'NC');
    expect(none.rates['link_rate']).toBeCloseTo(330 / 336, 12);
    expect(none.rates['link_rate_with_aliases']).toBe(none.rates['link_rate']);
    // TX: 152, 150 and 30 rows, twelve with no voter id (two of them artefacts); no alias link.
    const tx = await report((await aliased()).ctx, 'TX');
    expect(tx.rates['link_rate']).toBeCloseTo(320 / 332, 12);
    expect(tx.rates['link_rate_with_aliases']).toBe(tx.rates['link_rate']);
    // As saved, with no alias file, the three keys are written.
    const saved = await report((await plain()).ctx, 'NC');
    expect(saved.counts['alias_rows']).toBe(0);
    expect(saved.counts['alias_rows_outside_service']).toBe(0);
    expect(saved.rates['link_rate_with_aliases']).toBe(saved.rates['link_rate']);
  });

  it('with no alias file the outputs equal those of a run with an alias file that matches no row', async () => {
    const a = (await plain()).bucket;
    const b = (await noMatch()).bucket;
    // The robots cache and each `_meta.json` carry the wall clock; `_meta.json`'s file list is compared.
    const written = (bucket: MemoryBucket) =>
      bucket
        .keys()
        .filter((key) => !key.startsWith('cache/robots/'))
        .sort();
    expect(written(b)).toEqual(written(a));
    const sha = async (bucket: MemoryBucket, key: string): Promise<string> =>
      createHash('sha256')
        .update((await bucket.getBytes(key)) ?? new Uint8Array())
        .digest('hex');
    let compared = 0;
    for (const key of written(a)) {
      if (key.endsWith('_meta.json')) {
        const files = async (bucket: MemoryBucket) =>
          (JSON.parse(await textOf(bucket, key)) as { files: unknown }).files;
        expect(await files(b)).toEqual(await files(a));
      } else {
        expect(await sha(b, key)).toBe(await sha(a, key));
      }
      compared += 1;
    }
    expect(compared).toBeGreaterThan(10);
  });

  it('ingestStateVotes gives the rows the stage writes', async () => {
    const { ctx } = await plain();
    const { bodies, rows: ncRows } = await stateRows('NC', false);
    const method = selecting(HB562);
    const votes = ingestStateVotes({
      state: 'NC',
      bodies,
      rows: ncRows,
      aliases: null,
      method,
      collectNames: false,
      checkedAt: NOW.toISOString(),
    });
    const bySource = <T extends { source_key: string }>(list: T[]) =>
      list.sort((a, b) => (a.source_key < b.source_key ? -1 : a.source_key > b.source_key ? 1 : 0));
    expect(bySource(votes.memberVotes.map((v) => RecordsMemberVoteRowSchema.parse(v)))).toEqual(
      bySource(await rows(ctx, 'NC', 'member_votes', RecordsMemberVoteRowSchema)),
    );
    const memberKey = (m: { body_key: string; person_key: string }) =>
      `${m.body_key}|${m.person_key}`;
    expect(
      votes.members
        .map((m) => RecordsMemberServiceRowSchema.parse(m))
        .sort((a, b) => (memberKey(a) < memberKey(b) ? -1 : 1)),
    ).toEqual(await rows(ctx, 'NC', 'members', RecordsMemberServiceRowSchema));
    // The roll calls, tied and decided as the stage does, through the roll-call schema.
    const versions = await rows(ctx, 'NC', 'measure_versions', RecordsVersionRowSchema);
    const decided = bodies.flatMap((body) => {
      const classified = votes.rollCalls.get(body.key) ?? [];
      const versionMap = method.tieVersions({
        bodyKey: body.key,
        tier: 'state',
        rollCalls: classified,
        versions,
        today: ctx.today,
      });
      return method.decide({ bodyKey: body.key, rollCalls: classified, versionMap });
    });
    const order = (r: { vote_date: string; source_key: string }) =>
      `${r.vote_date}|${r.source_key}`;
    expect(
      decided
        .map((r) => RecordsRollCallRowSchema.parse(r))
        .sort((a, b) => (order(a) < order(b) ? -1 : 1)),
    ).toEqual(await rollCallsOf(ctx, 'NC'));
    expect(votes.counts['member_rows']).toBe((await report(ctx, 'NC')).counts['member_rows']);
    expect(votes.rates).toEqual((await report(ctx, 'NC')).rates);
  });

  it('byBody splits the counts per chamber and per option word', async () => {
    const { bodies, rows: txRows } = await stateRows('TX', false);
    const input = {
      state: 'TX',
      bodies,
      rows: txRows,
      aliases: null,
      method: stubRecordsMethod(),
      collectNames: false,
      checkedAt: NOW.toISOString(),
    };
    const votes = ingestStateVotes(input);
    // By hand from the excerpt: tx-house's two events hold 152 and 150 rows, seven and four with
    // no voter id, of which `Present` and `Absent` (on the first) are artefacts; tx-senate's one
    // event holds 30 rows, one with no voter id.
    expect(Object.fromEntries(votes.byBody)).toEqual({
      'tx-house': {
        rows: 302,
        linkedIds: 291,
        linkedAliases: 0,
        artefactRows: 2,
        unlinkedRows: 9,
        aliasRowsOutsideService: 0,
        artefactsByWord: { present: 1, absent: 1 },
      },
      'tx-senate': {
        rows: 30,
        linkedIds: 29,
        linkedAliases: 0,
        artefactRows: 0,
        unlinkedRows: 1,
        aliasRowsOutsideService: 0,
        artefactsByWord: {},
      },
    });
    expect(votes.names).toEqual({ unlinked: [], linked: [] });
    // With names collected (the intake's call): every unlinked row and every id-linked row.
    const named = ingestStateVotes({
      ...input,
      rows: (await stateRows('TX', true)).rows,
      collectNames: true,
    });
    expect(Object.fromEntries(named.byBody)).toEqual(Object.fromEntries(votes.byBody));
    expect(named.names.unlinked).toHaveLength(10);
    expect(named.names.linked).toHaveLength(320);
    expect(named.names.unlinked.filter((n) => n.bodyKey === 'tx-senate')).toHaveLength(1);
    expect(named.names.linked.every((n) => n.person.startsWith('openstates:ocd-person/'))).toBe(
      true,
    );
  });

  it('logs and outputs hold no voter name with an alias file present', async () => {
    const { lines, bucket, excerpts } = await aliased();
    const votes = excerptOf(excerpts, 'opencivicdata_personvote');
    const names = new Set(
      votes.lines
        .map((l) => decodeCopyField(field(votes, l, 'voter_name')) ?? '')
        .filter((name) => name.length >= 4 && !['Present', 'Absent'].includes(name)),
    );
    expect(names.size).toBeGreaterThan(100);
    const outputs: string[] = [];
    for (const key of bucket
      .keys()
      .filter((k) => k.startsWith('stage-out/') || k.startsWith('pipeline-state/'))) {
      outputs.push(await textOf(bucket, key));
    }
    const logText = lines.map((line) => line.raw).join('\n');
    for (const name of names) {
      for (const text of [...outputs, logText]) {
        expect(text.includes(`"${name}"`)).toBe(false);
      }
    }
  });
});

// --- Single chambers and the District (D-730): one chamber rule for every state ---

/** A `source: openstates` single chamber of a state, made from the first fixture body. */
function singleChamber(key: string, state: string, sort: number): RecordsBodyEntry {
  const [first] = FIXTURE_BODIES;
  if (first === undefined) throw new Error('no fixture body');
  return {
    ...first,
    key,
    name: 'Fixture Legislature',
    scope: state,
    state,
    office_type_ids: ['state-senate'],
    official_hosts: [],
    sort,
  };
}

/** A whole stage run over the excerpts for `states`, with `bodies` as the body registry. */
async function runWith(
  states: readonly string[],
  bodies: readonly RecordsBodyEntry[],
  mutate?: (excerpts: Excerpts) => void,
) {
  holder.bodies = bodies;
  const excerpts = clone(await readExcerpts());
  mutate?.(excerpts);
  const { log } = captureLogger();
  const made = await makeFetcher({
    handler: rangeHandler({ [dumpUrl('2026-11')]: excerptDump(excerpts) }),
    log,
  });
  const ctx = fixtureContext({ bucket: made.bucket, fetcher: made.fetcher, now: NOW, log });
  const stage = createRecordsOpenstatesStage(stubRecordsMethod(), { states, restore: null });
  const result = await runStage(stage, ctx, [...states], { dryRun: false });
  return { ctx, result, bucket: made.bucket as MemoryBucket };
}

/**
 * The SHA-256 of every file a run writes, by key: a gzipped file's by its text (a gzip header
 * names the platform that wrote it), `_meta.json` by its file list (it carries the wall clock),
 * and the robots cache left out (the wall clock too).
 */
async function writtenDigests(bucket: MemoryBucket): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const key of bucket
    .keys()
    .filter((k) => !k.startsWith('cache/robots/'))
    .sort()) {
    const bytes = key.endsWith('_meta.json')
      ? JSON.stringify((JSON.parse(await textOf(bucket, key)) as { files: unknown }).files)
      : key.endsWith('.gz')
        ? await textOf(bucket, key)
        : ((await bucket.getBytes(key)) ?? new Uint8Array());
    out[key] = createHash('sha256').update(bytes).digest('hex');
  }
  return out;
}

/** The digests of the plain run's files, taken from the code before single chambers were read. */
const PLAIN_DIGESTS: Readonly<Record<string, string>> = {
  'cache/text/be5f45be76a6160f8b33db776bb536f3a8442e509cc10ba8cccab14f648f50e2.txt.gz':
    'be5f45be76a6160f8b33db776bb536f3a8442e509cc10ba8cccab14f648f50e2',
  'pipeline-state/records/dump-cursor.json':
    '6c255bce2f4af1566c6ae3bba9dd517294c3fd6e9f1d38832081e644ba16d225',
  'pipeline-state/records/selection/nc-house.ndjson.gz':
    'dc325f430ef2fdca027b93cc5a4dad7ab613e719079167c0f3ca17dc960dc70b',
  'pipeline-state/records/selection/nc-senate.ndjson.gz':
    '12ee8e11561bd123dc76772acb1981bbb5cebad85851c62148631d4f8380de03',
  'pipeline-state/records/selection/tx-house.ndjson.gz':
    '2e678ddf7bfceb3dd8f76339fd4a64aa66a13dec754328bb5ce7496b77093d7f',
  'pipeline-state/records/selection/tx-senate.ndjson.gz':
    '41f23da0ff6c240fb43b86869ba760ae70fe3094901a4cfe2846298e63595dc0',
  'pipeline-state/records/version-map/nc-house.ndjson.gz':
    'a720121f7213d6744f6f757c8a17c58be4c0540c9255c1c083259f1624181f02',
  'pipeline-state/records/version-map/nc-senate.ndjson.gz':
    '39304b5078f79ffe84e19c1665df3d30520a0a2b499aaf776c0359b2fbe41a4d',
  'pipeline-state/records/version-map/tx-house.ndjson.gz':
    '643b96cde6c99d8a9c6cc3803c4732a685c3d41b9310acb662c5fbc68f98082d',
  'pipeline-state/records/version-map/tx-senate.ndjson.gz':
    '5a87c4588db9f836691468aeb4d4758b10f25cd21e594df22b6f66095e825d83',
  'stage-out/s13-records-openstates/NC/_meta.json':
    '01bf6636563e1601488638d9e0d5b47eeee6f056d69aa0a53b5beeacacccd974',
  'stage-out/s13-records-openstates/NC/measure_sponsors.ndjson.gz':
    'e7e02395d7e946623f6a74e3d83c1e56dee720e9b7b95d0fdc101c1d618e2b84',
  'stage-out/s13-records-openstates/NC/measure_versions.ndjson.gz':
    '353c5e095750b96b81232e8ab40bdba255f61ad079bf387bcea84478cf763dc7',
  'stage-out/s13-records-openstates/NC/measures.ndjson.gz':
    '34d2d78ed964d77281802f8bb54c9a2dfa53d0e9196c6c715185f5422b8eb090',
  'stage-out/s13-records-openstates/NC/member_votes.ndjson.gz':
    '42d836e79ca25bf638cf8b0c053ff7f12ce186240e053c4766a821aa5fa089b5',
  'stage-out/s13-records-openstates/NC/members.ndjson.gz':
    '55ab6719e335f3e1e166af47e3cdbd624893068327978572445053b3775aa722',
  'stage-out/s13-records-openstates/NC/report.json':
    '2611eb671cef740af7f6bfec4da986e7ad260e00cc30e41c2d3dfe0ce03d3cb7',
  'stage-out/s13-records-openstates/NC/roll_calls.ndjson.gz':
    '3f230d12a26adeacb12f05c8e6532d3a3f4aba377523128fe00db6e2d2018994',
  'stage-out/s13-records-openstates/NC/selection.ndjson.gz':
    'e5272b58e834affdcf49178322d45dacc3862831d9be744066e095e3896e4094',
  'stage-out/s13-records-openstates/TX/_meta.json':
    'df406d222bccb37f16634660b5ce6667c53d9f8f037f36184ffd6358092a66cd',
  'stage-out/s13-records-openstates/TX/measure_sponsors.ndjson.gz':
    'd58c6e8b8b371dea56b7ac35995aa3b9b5bd28a1761ed1e8d2ace50d66c18055',
  'stage-out/s13-records-openstates/TX/measure_versions.ndjson.gz':
    'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
  'stage-out/s13-records-openstates/TX/measures.ndjson.gz':
    '7c04fda5ddeafa9e717aa45ac3bb3ef50751549edfb14b06f9183334eaba4bc9',
  'stage-out/s13-records-openstates/TX/member_votes.ndjson.gz':
    'c5369a8d61de94af8a9a3a8a8e29f00bdf5e1fd0fb0d7eae52f60f0aa52abc8a',
  'stage-out/s13-records-openstates/TX/members.ndjson.gz':
    '32d7a229fdefd9bee7662ae25fac1945831a95acb2c3af0254d033f4eb833455',
  'stage-out/s13-records-openstates/TX/report.json':
    '9f7e097758c3599c1947523388586be9006df41cbb639f6a591b73f531a9097d',
  'stage-out/s13-records-openstates/TX/roll_calls.ndjson.gz':
    '7ddeccf10cc7fed5e536212283cc598b736737650e525ace7cfed7ed290985a6',
  'stage-out/s13-records-openstates/TX/selection.ndjson.gz':
    '609f84ae11904d72b6f9e18a355f651a92ec3671763e1161386e166666a8495c',
};

describe('single chambers and the District', { timeout: 120_000 }, () => {
  it('a legislature organization of a state that registers <st>-legislature is ingested under that key', async () => {
    const { ctx, result } = await runWith(
      ['NC', 'TX'],
      [...FIXTURE_BODIES, singleChamber('nc-legislature', 'NC', 130)],
      (excerpts) => {
        // A test change: one NC House event moved onto the General Assembly's organization.
        const events = excerptOf(excerpts, 'opencivicdata_voteevent');
        setField(events, has(events, 'id', NC_HOUSE_1), 'organization_id', NC_LEGISLATURE);
      },
    );
    expect(result.exitCode).toBe(0);
    const nc = await rollCallsOf(ctx, 'NC');
    expect(nc.find((r) => r.source_key === `openstates:${NC_HOUSE_1}`)?.body_key).toBe(
      'nc-legislature',
    );
    expect(nc.filter((r) => r.body_key === 'nc-legislature')).toHaveLength(1);
    expect(nc.filter((r) => r.body_key === 'nc-house')).toHaveLength(1);
    expect((await report(ctx, 'NC')).counts['vote_events_other_org']).toBeUndefined();
  });

  it('a legislature organization of a state that registers none is skipped and counted vote_events_other_org', async () => {
    const { ctx } = await runWith(['NC', 'TX'], FIXTURE_BODIES, (excerpts) => {
      const events = excerptOf(excerpts, 'opencivicdata_voteevent');
      setField(events, has(events, 'id', NC_HOUSE_1), 'organization_id', NC_LEGISLATURE);
    });
    const nc = await rollCallsOf(ctx, 'NC');
    expect(nc.map((r) => r.source_key)).not.toContain(`openstates:${NC_HOUSE_1}`);
    expect(nc.some((r) => r.body_key === 'nc-legislature')).toBe(false);
    expect((await report(ctx, 'NC')).counts['vote_events_other_org']).toBe(1);
  });

  it("the District's jurisdiction is read as DC when dc-legislature is registered", async () => {
    const { ctx, result } = await runWith(
      ['DC'],
      [...FIXTURE_BODIES, singleChamber('dc-legislature', 'DC', 1410)],
    );
    expect(result.summaries.map((s) => [s.state, s.status])).toEqual([['DC', 'done']]);
    const dc = await rollCallsOf(ctx, 'DC');
    expect(dc.map((r) => [r.source_key, r.body_key])).toEqual([
      [`openstates:${DC_EVENT}`, 'dc-legislature'],
    ]);
    expect(dc[0]?.measure_key).toBe(`openstates:${DC_BILL}`);
    const counts = (await report(ctx, 'DC')).counts;
    expect(counts['jurisdiction_missing']).toBeUndefined();
    expect(counts['vote_events_other_org']).toBeUndefined();
  });

  it('with no single-chamber body registered every output file is byte-identical to the output before this change', async () => {
    const digests = await writtenDigests((await plain()).bucket);
    expect(Object.keys(digests).length).toBeGreaterThan(10);
    expect(digests).toEqual(PLAIN_DIGESTS);
  });
});

describe('DL-S21-C3, C4 and C8 ingest fixes', () => {
  it('extractRollNumber prefers source sequence numbers and chronological timestamps over random UUID tails', async () => {
    const { extractRollNumber } = await import('./openstates-build.ts');
    expect(
      extractRollNumber({
        id: 'ocd-vote/06e789f7-f7c1-43af-b3dc-5467ddddda0c',
        dedupeKey: 'https://webserver.rilegislature.gov/HVotes/votereport.asp?id=22296',
        identifier: '',
        startDateRaw: '2025-06-20',
        sources: [],
      }),
    ).toBe('22296');
    expect(
      extractRollNumber({
        id: 'ocd-vote/056d26c0-1aac-4ceb-aaaf-f6a9492cc92a',
        dedupeKey: null,
        identifier:
          '5/29/2026--Veto sustained--http://legislature.vermont.gov/bill/loadBillRollCallDetails/2026/188',
        startDateRaw: '2026-05-29',
        sources: [],
      }),
    ).toBe('188');
    expect(
      extractRollNumber({
        id: 'ocd-vote/ffa925de-1111-4444-8888-111111111111',
        dedupeKey:
          'https://www.palegis.us/house/roll-calls/summary?sessYr=2025&sessInd=0&rcNum=794#HB 1663',
        identifier: 'RC#794',
        startDateRaw: '2025-12-17T20:26:00+00:00',
        sources: [],
      }),
    ).toBe('794');
    expect(
      extractRollNumber({
        id: 'ocd-vote/003abb30-0f24-4c2f-9b5a-025386b92bd2',
        dedupeKey: '11146',
        identifier: '',
        startDateRaw: '2024-04-18T05:00:00+00:00',
        sources: [],
      }),
    ).toBe('11146');
    const earlier = extractRollNumber({
      id: 'ocd-vote/ffffffff-0000-4000-8000-ffffffffffff',
      dedupeKey: null,
      identifier: '',
      startDateRaw: '2025-06-12T18:10:00+00:00',
      sources: [],
    });
    const later = extractRollNumber({
      id: 'ocd-vote/00000000-0000-4000-8000-000000000000',
      dedupeKey: null,
      identifier: '',
      startDateRaw: '2025-06-12T18:49:17+00:00',
      sources: [],
    });
    expect(earlier < later).toBe(true);
    expect(
      extractRollNumber({
        id: 'ocd-vote/801672b2-e9c9-4eb4-9a23-baaaacbee2aa',
        dedupeKey: null,
        identifier: '',
        startDateRaw: '2025-06-02',
        sources: [],
      }),
    ).toBe('baaaacbee2aa');
  });

  it('resolveRollCallPassed corrects OR, WY and NE dump results that disagree with chamber action text', async () => {
    const { resolveRollCallPassed } = await import('./openstates-build.ts');
    expect(
      resolveRollCallPassed('or-senate', 'Third reading. Carried by Dembrow. Bill failed.', 'pass'),
    ).toEqual({ passed: false, corrected: true });
    expect(
      resolveRollCallPassed(
        'or-senate',
        'Rules suspended. Senate failed to adopt Conference Committee Report and repass bill.',
        'pass',
      ),
    ).toEqual({ passed: false, corrected: true });
    expect(resolveRollCallPassed('wy-house', 'H Failed Introduction 41-20-1-0-0', 'pass')).toEqual({
      passed: false,
      corrected: true,
    });
    expect(resolveRollCallPassed('wy-senate', 'S Failed Introduction 18-13-0-0-0', 'pass')).toEqual(
      { passed: false, corrected: true },
    );
    expect(
      resolveRollCallPassed('ne-legislature', 'Enrollment and Review ER13 adopted', 'fail'),
    ).toEqual({ passed: true, corrected: true });
    expect(
      resolveRollCallPassed(
        'ne-legislature',
        'Failed to advance to Enrollment and Review Initial',
        'fail',
      ),
    ).toEqual({ passed: false, corrected: false });
    // Chambers outside OR/WY/NE keep the dump result untouched.
    expect(resolveRollCallPassed('tx-house', 'Bill failed.', 'pass')).toEqual({
      passed: true,
      corrected: false,
    });
  });

  it('deduplicates Vermont House veto votes spelled overriden when canonical overridden exists', () => {
    const baseEvent = {
      orgId: 'ocd-organization/vt-house',
      bodyKey: 'vt-house',
      sessionId: 'sess-2026',
      motionClassification: '{passage}',
      voteDate: '2026-05-29',
      result: 'pass',
      billId: 'ocd-bill/11111111-1111-4111-8111-111111111111',
      counts: new Map([
        ['yes', 105],
        ['no', 40],
      ]),
      votes: [],
      sources: ['https://legislature.vermont.gov/bill/loadBillRollCallDetails/2026/188'],
    };
    const rows = {
      extract: {
        state: 'VT',
        sessions: new Map([['sess-2026', '2025-2026']]),
        chambers: new Map([['ocd-organization/vt-house', 'vt-house']]),
        events: [
          {
            ...baseEvent,
            id: 'ocd-vote/11111111-1111-4111-8111-111111111111',
            identifier:
              '5/29/2026--Veto overriden--http://legislature.vermont.gov/bill/loadBillRollCallDetails/2026/188',
            motionText: 'Veto of the Governor overriden by a vote of Yeas = 105, Nays = 40',
          },
          {
            ...baseEvent,
            id: 'ocd-vote/22222222-2222-4222-8222-222222222222',
            identifier:
              '5/29/2026--Veto overridden--http://legislature.vermont.gov/bill/loadBillRollCallDetails/2026/188',
            motionText: 'Veto of the Governor overridden by a vote of Yeas = 105, Nays = 40',
          },
        ],
        bills: new Map(),
        counts: {},
      },
      partyOrgs: new Map<string, string>(),
      memberships: new Map(),
      parties: { canonical: new Set<string>(), aliases: {}, nonpartisan: [] },
      voterNames: new Map(),
    };
    const out = ingestStateVotes({
      state: 'VT',
      bodies: [singleChamber('vt-house', 'VT', 1)],
      rows,
      aliases: null,
      method: stubRecordsMethod(),
      collectNames: false,
      checkedAt: '2026-12-21T00:00:00Z',
    });
    expect(out.counts['vt_veto_deduped']).toBe(1);
    expect(out.rollCalls.get('vt-house')).toHaveLength(1);
    expect(out.rollCalls.get('vt-house')?.[0]?.motion_text).toContain('overridden');
    expect(out.rollCalls.get('vt-house')?.[0]?.roll_number).toBe('188');
  });
});
