// The records build's cases on the memory bucket (the same cases run against the store in
// build.int.test.ts), then the 30-day member-vote rule (D-945) and the merge of a state's daily rows.
import { describe, expect, it } from 'vitest';
import { BMemberAttendanceSchema, BundlePointerSchema } from '@citizenrun/shared';
import { bucketKeys } from '../lib/bucket.ts';
import { recordsAsOf } from '../bundle/coverage.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  RECENT_VOTE_DAYS,
  asIngested,
  recentFrom,
  runRecordsBatch,
  runRecordsBuild,
  RecordsScopeError,
} from './build.ts';
import { bundleRollCall } from './build-rows.ts';
import { classifyRollCalls, decideRollCalls } from './motion-rules.ts';
import { recordsBuildCases } from './build-cases.ts';
import {
  buildContext,
  fixtureInputs,
  publishFullBundle,
  writeFixtureHome,
  writeIngest,
} from './build-testing.ts';
import { readLabelQueue } from './label-queue.ts';
import { readScopeOutput } from './bundle-rows.ts';
import type { ScopeRows } from './bundle-rows.ts';
import { combineDaily, mergeDailyAdditions, writeDailyAdditions } from './openstates.ts';
import type { DailyRows } from './openstates.ts';
import {
  NOW,
  RC,
  WA_BILLS,
  WA_MEMBERS,
  WA_VOTES,
  fullRows,
  washingtonIngest,
} from './__fixtures__/build/zz-world.ts';

// Each case runs the build several times; a slow runner gets room beyond the default.
describe('records-build on the memory bucket', { timeout: 20_000 }, () => {
  recordsBuildCases(() => Promise.resolve(createMemoryBucket()));
});

describe('records batches', { timeout: 30000 }, () => {
  it('pins one full edition and matches successive single builds, including label writes and restarts', async () => {
    const serial = createMemoryBucket();
    const batched = createMemoryBucket();
    const inputs = await fixtureInputs();
    await writeFixtureHome(serial, inputs);
    await writeFixtureHome(batched, inputs);
    const reads = new Set<string>();
    const ctx = buildContext({
      ...batched,
      async getBytes(key) {
        if (key.startsWith('bundles/') && key.endsWith('.ndjson.gz')) {
          if (reads.has(key)) throw new Error('full bundle read twice');
          reads.add(key);
          if (reads.size === 1) {
            // A new publication midway through the read must not split people from terms.
            await batched.putJson(
              bucketKeys.pointer('full'),
              {
                kind: 'full',
                version: '20261202T020000Z-full',
                manifest: 'bundles/20261202T020000Z-full/manifest.json',
                published_at: '2026-12-02T02:00:00.000Z',
              },
              BundlePointerSchema,
            );
          }
        }
        return batched.getBytes(key);
      },
    });
    const scopes = ['US', 'WA'];
    const expected = [];
    for (const scope of scopes)
      expected.push(await runRecordsBuild(buildContext(serial), scope, { inputs }));
    expect(await runRecordsBatch(ctx, scopes, { inputs })).toEqual(expected);
    expect(reads.size).toBe(3);
    expect(await readLabelQueue(batched)).toEqual(await readLabelQueue(serial));
    for (const scope of scopes) {
      expect((await readScopeOutput(ctx, scope))?.rows).toEqual(
        (await readScopeOutput(buildContext(serial), scope))?.rows,
      );
    }
    await publishFullBundle(batched);
    const before = await readLabelQueue(batched);
    await runRecordsBatch(buildContext(batched), scopes, { inputs });
    expect(await readLabelQueue(batched)).toEqual(before);
  });
  it('rejects invalid scope lists before accessing the full edition or writing any state', async () => {
    const inputs = await fixtureInputs();
    const bucket = createMemoryBucket();
    for (const scopes of [[], ['WA', 'US', 'WA'], ['WA', 'ZZ']]) {
      await expect(
        runRecordsBatch(buildContext(bucket), scopes, { inputs }),
      ).rejects.toBeInstanceOf(RecordsScopeError);
    }
    expect(bucket.keys()).toEqual([]);
  });
});

async function usRowsAt(now: string): Promise<ScopeRows> {
  const bucket = createMemoryBucket();
  const inputs = await fixtureInputs();
  await writeFixtureHome(bucket, inputs);
  await runRecordsBuild(buildContext(bucket, { now }), 'US', { inputs });
  const output = await readScopeOutput(buildContext(bucket, { now }), 'US');
  if (output === null) throw new Error('the scope has no complete output');
  return output.rows;
}

function rollCallKeys(rows: ScopeRows): string[] {
  return rows.roll_calls.map((row) => row.source_key);
}

function votesOf(rows: ScopeRows, rollCall: string): number {
  return rows.member_votes.filter((vote) => vote.roll_call_key === rollCall).length;
}

/** True when any claim of the output names the roll call (as evidence or otherwise). */
function inAnyClaim(rows: ScopeRows, rollCall: string): boolean {
  return rows.position_claims.some((claim) => JSON.stringify(claim).includes(rollCall));
}

describe('roll calls of the last 30 days carry their member votes', { timeout: 30_000 }, () => {
  // H.R. 4003 has no label; its passage was voted on 2025-03-05.
  it('the window is the 30 days before the run', () => {
    expect(RECENT_VOTE_DAYS).toBe(30);
    expect(recentFrom('2025-03-15')).toBe('2025-02-13');
    expect(recentFrom('2025-04-05')).toBe('2025-03-06');
  });

  it('a 10-day-old unlabelled roll call keeps its member votes and is in no claim', async () => {
    const rows = await usRowsAt('2025-03-15T10:00:00.000Z');
    expect(rollCallKeys(rows)).toContain(RC.passage4003);
    expect(votesOf(rows, RC.passage4003)).toBe(6);
    expect(rows.measures.map((row) => row.source_key)).toContain('congress:119:hr:4003');
    expect(rows.measure_labels.some((label) => label.measure_key === 'congress:119:hr:4003')).toBe(
      false,
    );
    expect(inAnyClaim(rows, RC.passage4003)).toBe(false);
  });

  it('a 31-day-old unlabelled roll call loses them', async () => {
    const rows = await usRowsAt('2025-04-05T10:00:00.000Z');
    expect(rollCallKeys(rows)).not.toContain(RC.passage4003);
    expect(votesOf(rows, RC.passage4003)).toBe(0);
  });

  it('a labelled roll call keeps them at any age', async () => {
    for (const now of ['2025-03-15T10:00:00.000Z', '2025-04-05T10:00:00.000Z', NOW]) {
      const rows = await usRowsAt(now);
      expect(rollCallKeys(rows), now).toContain(RC.passage4001);
      expect(votesOf(rows, RC.passage4001), now).toBeGreaterThan(0);
    }
  });

  it('uses dated current state holders for the check without publishing unlinked records', async () => {
    const bucket = createMemoryBucket();
    const inputs = await fixtureInputs();
    await writeFixtureHome(bucket, inputs);
    const full = fullRows();
    for (const holder of full.officeholders) {
      if (holder['person_key'] === WA_MEMBERS[1]) holder['since'] = '2025-03-10';
      if (holder['person_key'] === WA_MEMBERS[2]) holder['since'] = '2025-03-11';
    }
    await publishFullBundle(bucket, full);
    const ingest = washingtonIngest();
    await writeIngest(bucket, 'WA', {
      ...ingest,
      memberVotes: ingest.memberVotes.filter((row) => row.person_key === WA_MEMBERS[0]),
      members: ingest.members.filter((row) => row.person_key === WA_MEMBERS[0]),
    });
    const { log, lines } = captureLogger();
    const ctx = buildContext(bucket, { log });
    await runRecordsBuild(ctx, 'WA', { inputs });
    const result = await readScopeOutput(ctx, 'WA');
    expect(result?.rows.record_body_members.map((row) => row.person_key)).toEqual([WA_MEMBERS[0]]);
    const done = lines.find((line) => line.parsed['event'] === 'stage.done')?.parsed;
    expect(done?.['bodies']).toContainEqual(
      expect.objectContaining({
        bodyKey: 'wa-house',
        members: 1,
        completeness_total: 2,
        completeness_passed: 1,
      }),
    );
  });

  it('a recent committee vote is still never sent out', async () => {
    const bucket = createMemoryBucket();
    const inputs = await fixtureInputs();
    await writeFixtureHome(bucket, inputs);
    // Washington's committee vote on bill A was voted on 2025-03-10.
    const now = '2025-03-20T10:00:00.000Z';
    await runRecordsBuild(buildContext(bucket, { now }), 'WA', { inputs });
    const output = await readScopeOutput(buildContext(bucket, { now }), 'WA');
    const keys = (output?.rows.roll_calls ?? []).map((row) => row.source_key);
    expect(keys).not.toContain(WA_VOTES.committeeA);
    // Bills B and C have no label; their passages are sent out within the window.
    expect(keys).toEqual(expect.arrayContaining([WA_VOTES.passageB, WA_VOTES.passageC]));
  });

  it('emits is_current false past membership automatically for a former state legislator and former US House member with verified IDs', async () => {
    const bucket = createMemoryBucket();
    const inputs = await fixtureInputs();
    await writeFixtureHome(bucket, inputs);

    // Move WA_MEMBERS[0] out of wa-house into an ended term (e.g., now running for mayor)
    // and move HOUSE_MEMBERS[0] out of us-house into an ended term (e.g., running for governor/senate).
    const full = fullRows();
    const formerWaRep = WA_MEMBERS[0] ?? '';
    const formerHouseRep = 'bioguide:Z900001';
    for (const holder of full.officeholders) {
      if (holder['person_key'] === formerWaRep) {
        holder['since'] = '2023-01-09';
        holder['until'] = '2025-06-01';
      }
      if (holder['person_key'] === formerHouseRep) {
        holder['since'] = '2023-01-03';
        holder['until'] = '2025-06-01';
      }
    }
    await publishFullBundle(bucket, full);

    await runRecordsBuild(buildContext(bucket), 'WA', { inputs });
    const waOutput = await readScopeOutput(buildContext(bucket), 'WA');
    const waFormer = waOutput?.rows.record_body_members.find(
      (row) => row.body_key === 'wa-house' && row.person_key === formerWaRep,
    );
    expect(waFormer).toMatchObject({
      body_key: 'wa-house',
      person_key: formerWaRep,
      office_key: null,
      is_current: false,
    });
    expect(waFormer?.last_day).not.toBeNull();
    expect((waFormer?.votes_cast ?? 0) > 0).toBe(true);

    await runRecordsBuild(buildContext(bucket), 'US', { inputs });
    const usOutput = await readScopeOutput(buildContext(bucket), 'US');
    const usFormer = usOutput?.rows.record_body_members.find(
      (row) => row.body_key === 'us-house' && row.person_key === formerHouseRep,
    );
    expect(usFormer).toMatchObject({
      body_key: 'us-house',
      person_key: formerHouseRep,
      office_key: null,
      is_current: false,
    });
    expect(usFormer?.last_day).not.toBeNull();
    expect((usFormer?.votes_cast ?? 0) > 0).toBe(true);
  });
});

const DAILY_VOTE = 'openstates:ocd-vote/00000000-0000-4000-8000-000000000299';

/** One new roll call on bill B, read by the daily path five days before the run. */
function dailyRows(): DailyRows {
  const ingest = washingtonIngest();
  const template = ingest.rollCalls.find((row) => row.source_key === WA_VOTES.passageB);
  if (template === undefined) throw new Error('the fixture roll call is missing');
  const rollCall = {
    ...template,
    source_key: DAILY_VOTE,
    roll_number: '9',
    vote_date: '2026-12-03',
    source_url: 'https://votes.example.test/daily-9',
  };
  return {
    rollCalls: [rollCall],
    memberVotes: WA_MEMBERS.map((person, i) => ({
      source_key: `${DAILY_VOTE}|${person}`,
      roll_call_key: DAILY_VOTE,
      person_key: person,
      option: i < 3 ? ('yes' as const) : ('no' as const),
    })),
    members: [],
    measures: ingest.measures.filter((row) => row.source_key === WA_BILLS.b),
    versions: [],
    sponsors: [],
  };
}

describe("records-build --scope <ST> merges the state's daily rows by roll-call key", () => {
  it('a daily roll call joins the monthly output and goes out with its member votes', async () => {
    const bucket = createMemoryBucket();
    const inputs = await fixtureInputs();
    await writeFixtureHome(bucket, inputs);
    const ctx = buildContext(bucket);
    await writeDailyAdditions(ctx, 'WA', dailyRows(), {
      source: 'wa-lws',
      counts: {},
      conflicts: [],
    });
    await runRecordsBuild(ctx, 'WA', { inputs });
    const output = await readScopeOutput(buildContext(bucket), 'WA');
    const rows = output?.rows;
    expect(rows?.roll_calls.map((row) => row.source_key)).toContain(DAILY_VOTE);
    expect(rows?.member_votes.filter((vote) => vote.roll_call_key === DAILY_VOTE)).toHaveLength(4);
    // The monthly roll calls are all still there.
    expect(rows?.roll_calls.map((row) => row.source_key)).toContain(WA_VOTES.passageA);
  });

  it('a cached option cannot fill a gap in a refreshed roll call', () => {
    const previous = dailyRows();
    const next = { ...previous, memberVotes: previous.memberVotes.slice(1) };
    const unrelated = washingtonIngest();
    const combined = combineDaily(
      {
        ...previous,
        rollCalls: [...previous.rollCalls, ...unrelated.rollCalls],
        memberVotes: [...previous.memberVotes, ...unrelated.memberVotes],
      },
      next,
    );
    expect(combined.memberVotes).toEqual([...unrelated.memberVotes, ...next.memberVotes]);
    const merged = mergeDailyAdditions({ ...next, datasets: {} }, previous);
    expect(merged.output.memberVotes).toEqual(next.memberVotes);
    expect(merged.conflicts).toEqual([]);
  });

  it("the monthly row stands: a member's other option is a conflict, the same vote under another id a duplicate", () => {
    const monthly = { ...washingtonIngest(), datasets: {} };
    const first = monthly.rollCalls[0];
    const vote = monthly.memberVotes[0];
    if (first === undefined || vote === undefined) throw new Error('the fixture is empty');
    const daily: DailyRows = {
      rollCalls: [{ ...first, source_key: DAILY_VOTE }, ...dailyRows().rollCalls],
      memberVotes: [{ ...vote, option: vote.option === 'yes' ? 'no' : 'yes' }],
      members: [],
      measures: [],
      versions: [],
      sponsors: [],
    };
    const merged = mergeDailyAdditions(monthly, daily);
    // The first daily row is the monthly passage of bill A under another id: a duplicate.
    expect(merged.duplicates).toBe(1);
    expect(merged.added).toBe(1);
    expect(merged.conflicts).toEqual([
      { source_key: vote.source_key, dump_option: vote.option, daily_option: expect.any(String) },
    ]);
    expect(
      merged.output.memberVotes.find((row) => row.source_key === vote.source_key)?.option,
    ).toBe(vote.option);
    expect(merged.output.rollCalls).toHaveLength(monthly.rollCalls.length + 1);
  });
});

describe('the coverage stats carry a records-as-of line per body', () => {
  it("each body of a built scope with its latest vote date and the output's build time", async () => {
    const bucket = createMemoryBucket();
    const inputs = await fixtureInputs();
    await writeFixtureHome(bucket, inputs);
    const ctx = buildContext(bucket);
    await runRecordsBuild(ctx, 'WA', { inputs });
    const lines = await recordsAsOf(ctx, ['WA', 'NC']);
    // NC has no output and is left out.
    expect([...lines.keys()]).toEqual(['WA']);
    const wa = lines.get('WA') ?? [];
    expect(wa.map((row) => row.body_key)).toEqual(['legistar:seattle', 'wa-house', 'wa-senate']);
    expect(wa.find((row) => row.body_key === 'wa-house')?.as_of).toBe('2025-03-10');
    expect(wa.find((row) => row.body_key === 'wa-senate')?.as_of).toBeNull();
    expect(wa.every((row) => row.built_at.length > 0)).toBe(true);
  });
});

describe('held_back preservation through asIngested', () => {
  it('keeps held_back and held_back_reason through classify/decide so bundleRollCall never publishes mismatched votes', () => {
    const sample = washingtonIngest().rollCalls[0];
    if (sample === undefined) throw new Error('missing roll call fixture');
    const heldRow = {
      ...sample,
      held_back: true,
      held_back_reason: 'tally_mismatch' as const,
    };
    const ingested = asIngested(heldRow);
    expect(ingested.held_back).toBe(true);
    expect(ingested.held_back_reason).toBe('tally_mismatch');

    const classified = classifyRollCalls(null, [ingested]);
    const decided = decideRollCalls(classified, []);
    const [firstDecided] = decided;
    expect(firstDecided).toBeDefined();
    if (firstDecided === undefined) throw new Error('expected decided roll call');
    expect(firstDecided.held_back).toBe(true);
    expect(firstDecided.held_back_reason).toBe('tally_mismatch');
    expect(bundleRollCall(firstDecided)).toBeNull();
  });

  it('excludes held_back roll calls from attendance figures and chamberRollCalls member totals', async () => {
    const cleanBucket = createMemoryBucket();
    const heldBucket = createMemoryBucket();
    const inputs = await fixtureInputs();
    await writeFixtureHome(cleanBucket, inputs);
    await writeFixtureHome(heldBucket, inputs);

    const wa = washingtonIngest();
    const firstRc = wa.rollCalls[0];
    const firstVote = wa.memberVotes.find((v) => v.roll_call_key === firstRc?.source_key);
    if (firstRc === undefined || firstVote === undefined) {
      throw new Error('missing WA roll call fixture');
    }
    const extraKey = 'openstates:ocd-vote/00000000-0000-4000-8000-00000000f999';
    const extraRc = {
      ...firstRc,
      source_key: extraKey,
      roll_number: '999',
      vote_date: '2025-03-11',
    };
    const extraVote = {
      ...firstVote,
      source_key: `${extraKey}|${firstVote.person_key}`,
      roll_call_key: extraKey,
      option: 'no' as const,
    };
    const waDatasets = {
      'openstates-dump': {
        edition: '2026-11',
        downloaded_on: '2026-12-07',
        source_url: 'https://data.openstates.org/postgres/monthly/2026-11-public.pgdump',
      },
    };
    await writeIngest(
      cleanBucket,
      'WA',
      {
        ...wa,
        rollCalls: [...wa.rollCalls, extraRc],
        memberVotes: [...wa.memberVotes, extraVote],
      },
      waDatasets,
    );
    await writeIngest(
      heldBucket,
      'WA',
      {
        ...wa,
        rollCalls: [
          ...wa.rollCalls,
          { ...extraRc, held_back: true, held_back_reason: 'tally_mismatch' as const },
        ],
        memberVotes: [...wa.memberVotes, extraVote],
      },
      waDatasets,
    );

    const cleanCtx = buildContext(cleanBucket);
    const heldCtx = buildContext(heldBucket);
    await runRecordsBuild(cleanCtx, 'WA', { inputs });
    await runRecordsBuild(heldCtx, 'WA', { inputs });

    const cleanOut = await readScopeOutput(cleanCtx, 'WA');
    const heldOut = await readScopeOutput(heldCtx, 'WA');
    if (cleanOut === null || heldOut === null) throw new Error('expected WA scope outputs');

    expect(heldOut.rows.roll_calls.some((row) => row.source_key === extraKey)).toBe(false);
    expect(heldOut.rows.member_votes.some((row) => row.roll_call_key === extraKey)).toBe(false);

    const cleanMembers = new Map(
      cleanOut.rows.record_body_members
        .filter((m) => m.body_key === 'wa-house')
        .map((m) => [m.person_key, m]),
    );
    const heldMembers = new Map(
      heldOut.rows.record_body_members
        .filter((m) => m.body_key === 'wa-house')
        .map((m) => [m.person_key, m]),
    );
    expect(heldMembers.size).toBeGreaterThan(0);
    for (const [personKey, cleanMember] of cleanMembers) {
      const heldMember = heldMembers.get(personKey);
      expect(heldMember?.roll_calls_in_service).toBe(cleanMember.roll_calls_in_service - 1);
    }

    const cleanSessionAtt = new Map(
      cleanOut.service.member_attendance
        .map((row) => BMemberAttendanceSchema.parse(row))
        .filter((a) => a.body_key === 'wa-house' && a.period_kind === 'session')
        .map((a) => [`${a.person_key}|${a.period_key}`, a]),
    );
    const heldSessionAtt = new Map(
      heldOut.service.member_attendance
        .map((row) => BMemberAttendanceSchema.parse(row))
        .filter((a) => a.body_key === 'wa-house' && a.period_kind === 'session')
        .map((a) => [`${a.person_key}|${a.period_key}`, a]),
    );
    expect(heldSessionAtt.size).toBeGreaterThan(0);
    for (const [key, cleanAtt] of cleanSessionAtt) {
      const heldAtt = heldSessionAtt.get(key);
      expect(heldAtt?.roll_calls_held).toBe(cleanAtt.roll_calls_held - 1);
      if (cleanAtt.person_key === firstVote.person_key) {
        expect(heldAtt?.present).toBe(cleanAtt.present - 1);
      }
    }
  });
});
