import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';
import { bucketKeys, recordsStateKey, selectionKey, versionMapKey } from '../lib/bucket.ts';
import type * as DataFilesModule from '../lib/data-files.ts';
import type { RecordsBodyEntry } from '../lib/data-files.ts';
import { makeFetcher, removeStateDirs } from '../lib/fetch/test-fakes.ts';
import { runStage } from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import { dumpUrl } from '../sources/openstates-dump/range.ts';
import { decodeCopyField } from '../sources/openstates-dump/tables.ts';
import type { DumpTableName } from '../sources/openstates-dump/tables.ts';
import { rangeHandler } from '../sources/openstates-dump/testing-dump.ts';
import { captureLogger } from '../testing/capture-log.ts';
import type { MemoryBucket } from '../testing/memory-bucket.ts';
import { fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { readPreviousReport, readRecordsRows } from './io.ts';
import { createRecordsOpenstatesStage, datedVersions } from './openstates.ts';
import { sha256Of } from './openstates-build.ts';
import {
  FIXTURE_BODIES,
  excerptDump,
  field,
  readExcerpts,
  stubRecordsMethod,
  writeRestoredTables,
} from './openstates.fixtures.ts';
import type { Excerpt } from './openstates.fixtures.ts';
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
};

async function run(opts: RunOptions = {}) {
  const excerpts = clone(await readExcerpts());
  opts.mutate?.(excerpts);
  const { log, lines } = captureLogger();
  const dump = opts.dump ?? excerptDump(excerpts);
  const made = await makeFetcher({ handler: rangeHandler({ [dumpUrl('2026-11')]: dump }), log });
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

// Each first case to read a shared run makes it: a whole stage run over every table.
describe('s13-records-openstates over the 2026-11 excerpts', { timeout: 120_000 }, () => {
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
