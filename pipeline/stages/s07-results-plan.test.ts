import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { BElectionSchema, BResultSchema } from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { StageMetaSchema } from '../lib/runner.ts';
import type { StageId } from '../lib/runner.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import type { DarkStateAlertPayload } from '../ops/dark-states.ts';
import { runStateResults } from '../sources/state-results/index.ts';
import { TalliesFileSchema } from '../sources/state-results/store.ts';
import { ResultsFetchError } from '../sources/state-results/types.ts';
import { STATE_RESULTS_SOURCES } from '../sources/state-results/index.ts';
import type { StateResultsSource } from '../sources/state-results/types.ts';
import { SOURCE as neCanvassBookSource } from '../sources/state-results/ne-canvass-book.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { filingsRunContext } from '../testing/filings.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { CERTIFICATION_FILE, CertificationRowSchema } from './deadlines/certification.ts';
import {
  ELECTION_NIGHT_MIN_INTERVAL_MINUTES,
  auditVoteDayResults,
  hasOfficialCertificationEvidence,
  planElectionNightWave,
  readElectionNightQueue,
  readResultsPartCompletion,
  resultsDue,
  resultsPlanStates,
  resultsWriteLockGroup,
  writeElectionNightQueue,
  writeResultsPartCompletion,
} from './s07-results-plan.ts';
import type { ElectionNightJurisdiction, ResultsPlanState } from './s07-results-plan.ts';
import { OFFICE_REFS_FILE, OfficeRefRowSchema } from './shared/office-ref.ts';

async function writeStageRows(
  bucket: DataBucket,
  stage: StageId,
  stateCode: string,
  name: string,
  rows: readonly unknown[],
): Promise<{ readonly name: string; readonly rows: number; readonly sha256: string }> {
  const key = bucketKeys.stageOut(stage, stateCode, `${name}.ndjson.gz`);
  const body = gzipSync(Buffer.from(`${rows.map((r) => JSON.stringify(r)).join('\n')}\n`));
  const bytes = new Uint8Array(body);
  await bucket.putBytes(key, bytes, 'application/gzip');
  return {
    name,
    rows: rows.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
}

const LOS_ANGELES = 'America/Los_Angeles';
// A Tuesday general election.
const ELECTION = '2027-11-02';

function state(over: Partial<ResultsPlanState> = {}): ResultsPlanState {
  return {
    state: 'WA',
    electionDates: [ELECTION],
    zone: LOS_ANGELES,
    pollsCloseLocal: '20:00',
    electionNightReads: true,
    certifiedSeen: new Map(),
    lastFinishedAt: null,
    ...over,
  };
}

function plan(now: string, states: readonly ResultsPlanState[] = [state()]) {
  return resultsDue({ states, now: new Date(now) });
}

describe('resultsDue', () => {
  it('election night mode schedules only after local poll close and enforces minimum interval', () => {
    // Monday weekly already finished so Tuesday morning before poll close is not a missed-Monday carryover.
    const waElectionDay = state({
      lastFinishedByPart: { all: '2027-11-01T12:00:00.000Z', state: null, election_night: null },
    });
    // 00:37 and 19:37 local on election day are BEFORE 20:00 polls close -> NOT scheduled.
    expect(plan('2027-11-02T07:37:00.000Z', [waElectionDay])).toEqual([]);
    expect(plan('2027-11-03T02:37:00.000Z', [waElectionDay])).toEqual([]);

    // 20:37 and 23:37 local on election day and 05:37 local the next day (Los Angeles UTC-7) -> scheduled.
    for (const at of [
      '2027-11-03T03:37:00.000Z',
      '2027-11-03T06:37:00.000Z',
      '2027-11-03T12:37:00.000Z',
    ]) {
      const due = plan(at);
      expect(due, at).toEqual([
        {
          state: 'WA',
          mode: 'election_night',
          nextDueAt: new Date(
            Date.parse(at) + ELECTION_NIGHT_MIN_INTERVAL_MINUTES * 60_000,
          ).toISOString(),
        },
      ]);
    }

    // Minimum 30-minute interval: a read finished 15 minutes ago skips; 30 minutes ago is due again.
    expect(
      plan('2027-11-03T03:52:00.000Z', [
        state({ lastFinishedByPart: { election_night: '2027-11-03T03:37:00.000Z' } }),
      ]),
    ).toEqual([]);
    expect(
      plan('2027-11-03T04:07:00.000Z', [
        state({ lastFinishedByPart: { election_night: '2027-11-03T03:37:00.000Z' } }),
      ]),
    ).toMatchObject([{ state: 'WA', mode: 'election_night' }]);

    // 06:37 the next day is no longer election night: it is the day's canvass run.
    expect(plan('2027-11-03T13:37:00.000Z')).toEqual([{ state: 'WA', mode: 'canvass' }]);
    // A state whose host does not allow election-night reading has no election-night mode.
    expect(plan('2027-11-03T03:37:00.000Z', [state({ electionNightReads: false })])).toEqual([]);
    expect(plan('2027-11-03T03:37:00.000Z', [state({ pollsCloseLocal: null })])).toEqual([]);
  });

  it('canvass mode runs once a day from 06:00 local onward, retries if missed, and continues past 60 days up to 120 days while uncertified', () => {
    // Before 06:00 local (13:37 UTC = 05:37 PST) is too early.
    expect(plan('2027-11-12T13:37:00.000Z')).toEqual([]);
    // 06:37 in Los Angeles is 14:37 UTC in standard time.
    expect(plan('2027-11-12T14:37:00.000Z')).toEqual([{ state: 'WA', mode: 'canvass' }]);
    // If the 06:37 run was missed (lastFinishedAt still yesterday), 07:37 local retries.
    expect(
      plan('2027-11-12T15:37:00.000Z', [state({ lastFinishedAt: '2027-11-11T14:45:00.000Z' })]),
    ).toEqual([{ state: 'WA', mode: 'canvass' }]);
    // Once today's canvass run finishes at 06:42 local (14:42 UTC), later hours skip the state.
    expect(
      plan('2027-11-12T15:37:00.000Z', [state({ lastFinishedAt: '2027-11-12T14:42:00.000Z' })]),
    ).toEqual([]);
    // Once the newest export carries the certified label the daily run stops.
    const certified = state({ certifiedSeen: new Map([[ELECTION, true]]) });
    expect(plan('2027-11-12T14:37:00.000Z', [certified])).toEqual([]);
    // For a 2026-11-03 election without certification, daily canvass continues through day 120 and stops on day 121 without an unresolved policy.
    const nov2026 = state({ electionDates: ['2026-11-03'] });
    expect(plan('2027-01-02T14:37:00.000Z', [nov2026])).toEqual([{ state: 'WA', mode: 'canvass' }]);
    expect(plan('2027-01-03T14:37:00.000Z', [nov2026])).toEqual([{ state: 'WA', mode: 'canvass' }]);
    expect(plan('2027-03-03T14:37:00.000Z', [nov2026])).toEqual([{ state: 'WA', mode: 'canvass' }]);
    expect(plan('2027-03-04T14:37:00.000Z', [nov2026])).toEqual([]);
  });

  it('(a) one certified county on a date never suppresses canvass checks for a second county on that same date', () => {
    const twoCounties = state({
      state: 'CA',
      electionDates: ['2027-11-02'],
      electionNightReads: false,
      pollsCloseLocal: null,
      certifiedSeen: new Map([['2027-11-02', true]]),
      certificationScopes: [
        {
          electionDate: '2027-11-02',
          issuer: 'ca-county-results',
          reportingUnit: 'county-alpha',
          certified: true,
        },
        {
          electionDate: '2027-11-02',
          issuer: 'ca-county-results',
          reportingUnit: 'county-beta',
          certified: false,
        },
      ],
    });
    // County Alpha is certified, but County Beta is still uncertified -> canvass stays due.
    expect(plan('2027-11-12T15:37:00.000Z', [twoCounties])).toEqual([
      { state: 'CA', mode: 'canvass' },
    ]);

    // Once County Beta is also certified -> canvass stops.
    const bothCertified: ResultsPlanState = {
      ...twoCounties,
      certificationScopes: [
        {
          electionDate: '2027-11-02',
          issuer: 'ca-county-results',
          reportingUnit: 'county-alpha',
          certified: true,
        },
        {
          electionDate: '2027-11-02',
          issuer: 'ca-county-results',
          reportingUnit: 'county-beta',
          certified: true,
        },
      ],
    };
    expect(plan('2027-11-12T15:37:00.000Z', [bothCertified])).toEqual([]);
  });

  it('(b) a file mentioning certification in an unrelated note does not mark the race certified', async () => {
    const unrelatedNote = Buffer.from(
      [
        'Unofficial Election Night Summary',
        'Note: county certification is scheduled for December 15.',
        'Disclaimer: pending certification by the canvassing board; not yet certified.',
      ].join('\n'),
      'utf8',
    );
    expect(await hasOfficialCertificationEvidence(unrelatedNote, 'certification')).toBe(false);
    expect(await hasOfficialCertificationEvidence(unrelatedNote, 'Official Results')).toBe(false);

    const officialHeader = Buffer.from(
      'Official Canvass Results\nCounty: Pine\nMayor: Jordan Vale, 1200\n',
      'utf8',
    );
    expect(await hasOfficialCertificationEvidence(officialHeader, 'Official Canvass Results')).toBe(
      true,
    );
  });

  it('(c) on Monday Dec 28 at 15:20 UTC, a --part state canvass finish at 15:01 does NOT suppress Monday weekly --part all', () => {
    const caMonday = state({
      state: 'CA',
      zone: LOS_ANGELES,
      electionDates: ['2026-12-27'],
      pollsCloseLocal: null,
      electionNightReads: false,
      certifiedSeen: new Map([['2026-12-27', false]]),
      lastFinishedByPart: { state: null, all: null },
    });

    // At 15:20 UTC (07:20 PST) with no finish yet: canvass is selected first.
    expect(plan('2026-12-28T15:20:00.000Z', [caMonday])).toEqual([
      { state: 'CA', mode: 'canvass' },
    ]);

    // After --part state finishes at 15:01 UTC (07:01 PST), Monday weekly --part all is STILL due at 15:20 and 16:20 UTC!
    const afterCanvassOnly: ResultsPlanState = {
      ...caMonday,
      lastFinishedAt: '2026-12-28T15:01:00.000Z',
      lastFinishedByPart: {
        state: '2026-12-28T15:01:00.000Z',
        all: '2026-12-21T11:45:00.000Z',
      },
    };
    expect(plan('2026-12-28T15:20:00.000Z', [afterCanvassOnly])).toEqual([
      { state: 'CA', mode: 'weekly' },
    ]);
    expect(plan('2026-12-28T16:20:00.000Z', [afterCanvassOnly])).toEqual([
      { state: 'CA', mode: 'weekly' },
    ]);

    // Once --part all finishes at 16:40 UTC Monday, neither canvass nor weekly runs again Monday.
    const afterWeekly: ResultsPlanState = {
      ...afterCanvassOnly,
      lastFinishedByPart: {
        state: '2026-12-28T16:40:00.000Z',
        all: '2026-12-28T16:40:00.000Z',
      },
    };
    expect(plan('2026-12-28T17:37:00.000Z', [afterWeekly])).toEqual([]);
  });

  it('(d) weekly runs on Mondays and carries a missed Monday across Tuesday until --part all finishes', () => {
    // Monday 2027-11-29 11:37 UTC: every state, whatever its elections.
    const monday = '2027-11-29T11:37:00.000Z';
    expect(
      plan(monday, [state({ electionDates: [] }), state({ state: 'US', electionDates: [] })]),
    ).toEqual([
      { state: 'WA', mode: 'weekly' },
      { state: 'US', mode: 'weekly' },
    ]);
    // Late Monday start still runs weekly when nothing finished yet since Monday 11:00 UTC.
    expect(
      plan('2027-11-29T12:03:00.000Z', [
        state({ electionDates: [], lastFinishedByPart: { all: '2027-11-22T11:45:00.000Z' } }),
      ]),
    ).toEqual([{ state: 'WA', mode: 'weekly' }]);
    // Monday before 11:00 UTC selects nothing.
    expect(plan('2027-11-29T10:37:00.000Z', [state({ electionDates: [] })])).toEqual([]);

    // Missed Monday carries across Tuesday (02:37 UTC and 11:37 UTC)!
    const missedMonday = state({
      electionDates: [],
      lastFinishedByPart: { state: '2027-11-29T15:01:00.000Z', all: '2027-11-22T11:45:00.000Z' },
    });
    expect(plan('2027-11-30T02:37:00.000Z', [missedMonday])).toEqual([
      { state: 'WA', mode: 'weekly' },
    ]);
    expect(plan('2027-11-30T11:37:00.000Z', [missedMonday])).toEqual([
      { state: 'WA', mode: 'weekly' },
    ]);

    // Once weekly --part all finishes on Monday >= 11:00 UTC or on Tuesday, Tuesday skips it.
    expect(
      plan('2027-11-30T11:37:00.000Z', [
        state({
          electionDates: [],
          lastFinishedByPart: { all: '2027-11-29T12:15:00.000Z' },
        }),
      ]),
    ).toEqual([]);
    expect(
      plan('2027-11-30T13:37:00.000Z', [
        state({
          electionDates: [],
          lastFinishedByPart: { all: '2027-11-30T12:05:00.000Z' },
        }),
      ]),
    ).toEqual([]);

    // Wednesday skips routine weekly.
    expect(plan('2027-12-01T11:37:00.000Z', [missedMonday])).toEqual([]);

    // A state in its canvass on Monday runs canvass ahead of weekly states.
    const eastern = state({ state: 'NC', zone: 'America/New_York', electionDates: ['2027-11-20'] });
    expect(plan(monday, [state({ state: 'US', electionDates: [] }), eastern])).toEqual([
      { state: 'NC', mode: 'canvass' },
      { state: 'US', mode: 'weekly' },
    ]);
  });

  it('a weekly run that was missed is made up on another day, once', () => {
    const quiet = state({ electionDates: [], lastFinishedAt: '2027-11-22T11:45:00.000Z' });
    const catchUp = (missedSince: string, states = [quiet]) =>
      resultsDue({
        states,
        now: new Date('2027-12-01T15:00:00.000Z'),
        missedSince: new Date(missedSince),
      });
    // Not read since before Monday 2027-11-29 11:00 UTC: the Wednesday reads it.
    expect(catchUp('2027-11-24T11:37:00.000Z')).toEqual([{ state: 'WA', mode: 'weekly' }]);
    // Only hours after the Monday run were missed, or the state was read since: nothing to make up.
    expect(catchUp('2027-11-29T12:37:00.000Z')).toEqual([]);
    expect(
      catchUp('2027-11-24T11:37:00.000Z', [
        { ...quiet, lastFinishedAt: '2027-11-30T10:00:00.000Z' },
      ]),
    ).toEqual([]);
  });

  it('(e) unresolved canvasses, recounts, and litigation stay due past 120 days under explicit named policy until resolved', () => {
    const day150 = '2027-04-02T15:37:00.000Z'; // 150 days after 2026-11-03

    // Without an active unresolved policy, day 150 is no longer due.
    expect(
      plan(day150, [state({ electionDates: ['2026-11-03'], electionNightReads: false })]),
    ).toEqual([]);

    for (const policy of ['unresolved_canvass', 'recount_pending', 'litigation_hold'] as const) {
      const held = state({
        electionDates: ['2026-11-03'],
        electionNightReads: false,
        unresolvedPolicies: [{ electionDate: '2026-11-03', policy, resolved: false }],
      });
      expect(plan(day150, [held]), policy).toEqual([{ state: 'WA', mode: 'canvass' }]);

      // Once explicitly resolved, day 150 stops polling.
      const resolved: ResultsPlanState = {
        ...held,
        unresolvedPolicies: [{ electionDate: '2026-11-03', policy, resolved: true }],
      };
      expect(plan(day150, [resolved]), `${policy} resolved`).toEqual([]);
    }
  });

  it('no mode, no run', () => {
    expect(
      plan('2027-10-13T20:37:00.000Z', [state(), state({ state: 'MN', electionDates: [] })]),
    ).toEqual([]);
    expect(plan('2027-10-13T20:37:00.000Z', [])).toEqual([]);
  });

  it('persists part completion separately and reads it back in resultsPlanStates', async () => {
    const bucket = createMemoryBucket();
    const runAt = new Date('2027-01-04T12:10:00.000Z');
    const ctx = filingsRunContext({ bucket, now: runAt });
    await bucket.putJson(
      bucketKeys.stageMeta('s07-results', 'MN'),
      {
        stage: 's07-results',
        state: 'MN',
        run_id: 'fixture-run',
        started_at: '2027-01-04T12:05:00.000Z',
        finished_at: runAt.toISOString(),
        git_sha: null,
        files: [],
        checks: [],
        datasets: {},
      },
      StageMetaSchema,
    );
    // Legacy metadata without part-completion file keeps backward-compatible behavior.
    const [mnLegacy] = await resultsPlanStates(ctx, ['MN']);
    expect(mnLegacy?.lastFinishedAt).toBe(runAt.toISOString());
    expect(
      resultsDue({
        states: mnLegacy === undefined ? [] : [mnLegacy],
        now: new Date('2027-01-04T12:37:00.000Z'),
      }),
    ).toEqual([]);

    // Recording --part state alone leaves --part all null so Monday weekly stays due.
    await writeResultsPartCompletion(ctx, 'MN', 'state', runAt.toISOString());
    expect(await readResultsPartCompletion(ctx, 'MN')).toMatchObject({
      state: runAt.toISOString(),
      all: null,
    });
    const [mnSplit] = await resultsPlanStates(ctx, ['MN']);
    expect(
      resultsDue({
        states: mnSplit === undefined ? [] : [mnSplit],
        now: new Date('2027-01-04T12:37:00.000Z'),
      }),
    ).toEqual([{ state: 'MN', mode: 'weekly' }]);
  });
});

describe('planElectionNightWave (no runner sleep, staggered by publisher & zone)', () => {
  it('handles 51 simultaneous eligible synthetic jurisdictions, a split-zone state, and a deliberately blocked/embargoed publisher receiving 0 requests', async () => {
    const electionDate = '2027-11-02';
    const zones = [
      'America/New_York',
      'America/Chicago',
      'America/Denver',
      'America/Los_Angeles',
    ] as const;
    const publishers = [
      'results-east.example.invalid',
      'results-central.example.invalid',
      'results-west.example.invalid',
      'clarity-shared.example.invalid',
      'enhanced-shared.example.invalid',
      'sos-direct-a.example.invalid',
      'sos-direct-b.example.invalid',
      'sos-direct-c.example.invalid',
      'sos-direct-d.example.invalid',
      'sos-direct-e.example.invalid',
      'sos-direct-f.example.invalid',
    ] as const;
    const blockedPublisher = 'embargoed-host.example.invalid';

    // 51 simultaneous eligible synthetic jurisdictions (all past 20:00 local at 2027-11-03T04:07:00Z).
    const all51: ElectionNightJurisdiction[] = PIPELINE_STATES.map((entry, idx) => ({
      id: `synth-${entry.code}`,
      state: entry.code,
      electionDates: [electionDate],
      zone: zones[idx % zones.length] ?? 'America/New_York',
      pollsCloseLocal: '19:00',
      publisher: publishers[idx % publishers.length] ?? 'results-east.example.invalid',
      electionNightReads: true,
      sourceStatus: 'export',
      minIntervalMinutes: 30,
      hostBudgetPerHour: 12,
    }));

    // Split-zone state (e.g. Eastern 19:00 + Central 19:00 = 01:00 UTC):
    // At 2027-11-03T00:37:00Z (19:37 Eastern / 18:37 Central), Eastern is closed but Central is still open!
    const splitZoneState: ElectionNightJurisdiction = {
      id: 'split-zone-FL',
      state: 'FL',
      electionDates: [electionDate],
      zone: 'America/New_York',
      pollsCloseLocal: '19:00',
      splitZones: [
        { zone: 'America/New_York', pollsCloseLocal: '19:00' },
        { zone: 'America/Chicago', pollsCloseLocal: '19:00' },
      ],
      publisher: 'fl-split.example.invalid',
      electionNightReads: true,
      sourceStatus: 'export',
      minIntervalMinutes: 30,
      hostBudgetPerHour: 12,
    };

    // Deliberately blocked & embargoed publishers: MUST receive 0 requests!
    const blockedJurisdiction: ElectionNightJurisdiction = {
      id: 'blocked-ZZ',
      state: 'ZZ',
      electionDates: [electionDate],
      zone: 'America/New_York',
      pollsCloseLocal: '19:00',
      publisher: blockedPublisher,
      electionNightReads: true,
      blocked: true,
      sourceStatus: 'export',
    };
    const embargoedJurisdiction: ElectionNightJurisdiction = {
      id: 'embargoed-ZY',
      state: 'ZY',
      electionDates: [electionDate],
      zone: 'America/New_York',
      pollsCloseLocal: '19:00',
      publisher: blockedPublisher,
      electionNightReads: true,
      embargoed: true,
      sourceStatus: 'export',
    };

    // Check 1: Before the split-zone state's later (Central) zone closes.
    // On 2027-11-02 (still DST before Nov 7): 23:37 UTC = 19:37 EDT (closed) / 18:37 CDT (still open).
    const beforeSecondZoneClose = planElectionNightWave({
      now: new Date('2027-11-02T23:37:00.000Z'),
      jurisdictions: [splitZoneState, blockedJurisdiction, embargoedJurisdiction],
    });
    expect(beforeSecondZoneClose.scheduled).toEqual([]);
    expect(beforeSecondZoneClose.enqueuedNext).toEqual([
      expect.objectContaining({ id: 'split-zone-FL', reason: 'before_poll_close' }),
    ]);
    expect(beforeSecondZoneClose.publisherRequestCounts[blockedPublisher]).toBe(0);

    // Check 2: At 04:07 UTC (all 4 continental zones past 19:00/20:00 local close, including split-zone FL).
    const wave = planElectionNightWave({
      now: new Date('2027-11-03T04:07:00.000Z'),
      jurisdictions: [...all51, splitZoneState, blockedJurisdiction, embargoedJurisdiction],
      maxParallel: 20,
      maxConcurrentPerPublisher: 2,
      staggerSecondsPerSlot: 15,
    });

    // Respects maxParallel cap (20) without any sleeping runner.
    expect(wave.scheduled).toHaveLength(20);
    // Deliberately blocked/embargoed publisher receives EXACTLY 0 requests.
    expect(wave.publisherRequestCounts[blockedPublisher]).toBe(0);
    expect(wave.blocked.map((b) => b.id).sort()).toEqual(['blocked-ZZ', 'embargoed-ZY']);
    // Split-zone FL is now past both zones' closes (either scheduled in wave 0 or enqueued for wave capacity).
    const flScheduledOrQueued =
      wave.scheduled.some((s) => s.id === 'split-zone-FL') ||
      wave.enqueuedNext.some((d) => d.id === 'split-zone-FL' && d.reason !== 'before_poll_close');
    expect(flScheduledOrQueued).toBe(true);
    expect(
      wave.enqueuedNext.some((d) => d.id === 'split-zone-FL' && d.reason === 'before_poll_close'),
    ).toBe(false);

    // Preserves per-publisher concurrency cap (<= 2 per publisher in a single wave) and staggers across zones.
    for (const [pub, count] of Object.entries(wave.publisherRequestCounts)) {
      if (pub === blockedPublisher) {
        expect(count).toBe(0);
      } else {
        expect(count, pub).toBeLessThanOrEqual(2);
      }
    }
    const scheduledZones = new Set(wave.scheduled.map((s) => s.zone));
    expect(scheduledZones.size).toBe(4);

    // Every scheduled item enqueues nextDueAt (+30 min) and uses the shared per-state write lock.
    for (const item of wave.scheduled) {
      expect(item.nextDueAt).toBe('2027-11-03T04:37:00.000Z');
      expect(item.writeLockKey).toBe(resultsWriteLockGroup(item.state));
    }

    // Remaining eligible items are enqueued for the next wave rather than dropped.
    expect(wave.scheduled.length + wave.enqueuedNext.length).toBe(52);

    // Durable election-night queue round-trip check.
    const bucket = createMemoryBucket();
    const ctx = filingsRunContext({ bucket, now: new Date('2027-11-03T04:07:00.000Z') });
    await writeElectionNightQueue(
      ctx,
      wave.scheduled.map((item) => ({
        id: item.id,
        state: item.state,
        publisher: item.publisher,
        zone: item.zone,
        next_due_at: item.nextDueAt,
        reason: 'enqueued_followup',
      })),
    );
    const queued = await readElectionNightQueue(ctx);
    expect(queued).toHaveLength(20);
    expect(queued[0]?.next_due_at).toBe('2027-11-03T04:37:00.000Z');
  });

  it('resultsPlanStates skips live-listing sources gracefully under NO_FETCHER (e.g. NE)', async () => {
    const bucket = createMemoryBucket();
    const ctx = filingsRunContext({
      bucket,
      now: new Date('2027-01-04T12:10:00.000Z'),
    });
    const [ne] = await resultsPlanStates(ctx, ['NE']);
    expect(ne?.state).toBe('NE');
    expect(Array.isArray(ne?.electionDates)).toBe(true);
  });

  it('emits results_state.vote_day from the store per vote day so a spring election never hides an empty November', async () => {
    const bucket = createMemoryBucket();
    const now = new Date('2026-12-29T14:00:00.000Z');
    const captured = captureLogger();
    const ctx = filingsRunContext({ bucket, now, log: captured.log });

    const fieldMeta = {
      election_date: {
        source_url: 'https://example.gov/elections',
        checked_at: '2026-10-01T00:00:00.000Z',
        quote: 'Election scheduled.',
        confidence: 'high' as const,
      },
    };
    const electionRows = [
      // Spring election (2026-09-15, within 120 days) with stored contests & placed result.
      BElectionSchema.parse({
        source_key: 'wi-spring-seat|2026-09-15|general|',
        office_key: 'wi-spring-seat',
        election_date: '2026-09-15',
        kind: 'general',
        party: null,
        turnout_class: 'spring_local',
        deadline_conflict: null,
        elects_outright: true,
        field_meta: fieldMeta,
      }),
      // November general (2026-11-03, 56 days ago) with ZERO stored contests!
      BElectionSchema.parse({
        source_key: 'wi-nov-sheriff|2026-11-03|general|',
        office_key: 'wi-nov-sheriff',
        election_date: '2026-11-03',
        kind: 'general',
        party: null,
        turnout_class: 'midterm_general',
        deadline_conflict: null,
        elects_outright: true,
        field_meta: fieldMeta,
      }),
    ];
    const electionFile = await writeStageRows(
      bucket,
      's04-expand',
      'WI',
      'elections',
      electionRows,
    );
    const officeRefFile = await writeStageRows(bucket, 's04-expand', 'WI', OFFICE_REFS_FILE, [
      OfficeRefRowSchema.parse({
        slug: 'wi-nov-sheriff',
        identity: 'census:550001|sheriff|tiger:county:55001',
        origin: 's04-expand',
        template_key: 'sheriff',
        office_type_id: 'sheriff',
        jurisdiction_key: 'census:550001',
        jurisdiction_kind: 'county',
        district_key: 'tiger:county:55001',
        county_geoid: '55001',
        party: null,
        party_selection: null,
        partisan: true,
        schedule: 'wi_county_officer_2006',
        track_set: 'wi_county_partisan',
        stagger: [],
        stagger_group: null,
        seats: 1,
        body_size: 1,
        term_years: 4,
        pay_annual_cents: null,
        pay_range: null,
        template_seats: 1,
        population: 20000,
        term_start: {
          month: 1,
          day: null,
          nth_weekday: { n: 1, weekday: 'mon' },
          year_offset: 1,
        },
      }),
    ]);
    await bucket.putJson(
      bucketKeys.stageMeta('s04-expand', 'WI'),
      {
        stage: 's04-expand',
        state: 'WI',
        run_id: 'fixture',
        started_at: '2026-12-28T00:00:00.000Z',
        finished_at: '2026-12-28T00:05:00.000Z',
        git_sha: null,
        files: [electionFile, officeRefFile],
        checks: [],
        datasets: {},
      },
      StageMetaSchema,
    );

    const certFile = await writeStageRows(bucket, 's05-deadlines', 'WI', CERTIFICATION_FILE, [
      CertificationRowSchema.parse({
        election_key: 'wi-nov-sheriff|2026-11-03|general|',
        date: '2026-12-01',
        citation: 'Wis. Stat. 7.70',
        source_url: 'https://docs.legis.wisconsin.gov/statutes/statutes/7/70',
        quote: 'Canvass completed by December 1.',
      }),
    ]);
    await bucket.putJson(
      bucketKeys.stageMeta('s05-deadlines', 'WI'),
      {
        stage: 's05-deadlines',
        state: 'WI',
        run_id: 'fixture',
        started_at: '2026-12-28T00:00:00.000Z',
        finished_at: '2026-12-28T00:01:00.000Z',
        git_sha: null,
        files: [certFile],
        checks: [],
        datasets: {},
      },
      StageMetaSchema,
    );

    // Store contests ONLY for the 2026-09-15 spring date, NOT for 2026-11-03.
    const springTallies = TalliesFileSchema.parse({
      exports: [
        {
          source_id: 'wi-county-canvass',
          object_key: 'datasets/wi-county-canvass-20260915/2026-09-20/canvass.pdf',
          source_sha256: 'a'.repeat(64),
          parser_version: 1,
          certified_stated: true,
          tallies: [
            {
              contestName: 'Spring Seat',
              jurisdictionText: 'Adams County',
              districtText: null,
              partyText: null,
              electionLabel: 'General',
              magnitude: 1,
              candidates: [{ name: 'Sample Winner', partyText: null, votes: 400, writeIn: false }],
              writeInTotal: 0,
            },
          ],
        },
      ],
    });
    await bucket.putBytes(
      bucketKeys.resultsState('WI', '2026-09-15'),
      new Uint8Array(gzipSync(Buffer.from(JSON.stringify(springTallies), 'utf8'))),
      'application/gzip',
    );
    const springResultFile = await writeStageRows(bucket, 's07-results', 'WI', 'results', [
      BResultSchema.parse({
        source_key: 'wi-spring-seat|2026-09-15|general|',
        office_key: 'wi-spring-seat',
        election_key: 'wi-spring-seat|2026-09-15|general|',
        election_date: '2026-09-15',
        kind: 'general',
        party: null,
        turnout_class: 'spring_local',
        total_votes: 400,
        winner_votes: 400,
        margin_votes: null,
        contested: false,
        candidates: [{ name: 'Sample Winner', party: null, votes: 400, winner: true }],
        certified: true,
        source_url: 'https://www.co.portage.wi.gov/canvass.pdf',
        checked_at: '2026-12-28T12:00:00.000Z',
      }),
    ]);
    await bucket.putJson(
      bucketKeys.stageMeta('s07-results', 'WI'),
      {
        stage: 's07-results',
        state: 'WI',
        run_id: 'fixture',
        started_at: '2026-12-28T12:00:00.000Z',
        finished_at: '2026-12-28T12:05:00.000Z',
        git_sha: null,
        files: [springResultFile],
        checks: [],
        datasets: {},
      },
      StageMetaSchema,
    );

    const planStates = await resultsPlanStates(ctx, ['WI']);
    const alerts: DarkStateAlertPayload[] = [];
    const { statuses, alert } = await auditVoteDayResults(ctx, planStates, {
      sendAlert: (payload) => {
        alerts.push(payload);
        return Promise.resolve();
      },
    });

    const spring = statuses.find((s) => s.election_date === '2026-09-15');
    const nov = statuses.find((s) => s.election_date === '2026-11-03');
    expect(spring).toMatchObject({ contests: 1, placed: 1, status: 'fine' });
    expect(nov).toMatchObject({
      state: 'WI',
      election_date: '2026-11-03',
      offices_voted: 1,
      first_term_start: '2027-01-04',
      contests: 0,
      placed: 0,
      reason: 'not_posted',
      status: 'dark',
    });
    expect(alert.shouldSend).toBe(true);
    expect(alerts).toHaveLength(1);

    const voteDayLogs = captured.lines
      .map((l) => l.parsed)
      .filter((e) => e['event'] === 'results_state.vote_day');
    expect(voteDayLogs).toHaveLength(2);
    expect(voteDayLogs.find((e) => e['election_date'] === '2026-11-03')).toMatchObject({
      state: 'WI',
      offices_voted: 1,
      first_term_start: '2027-01-04',
      contests: 0,
      placed: 0,
      reason: 'not_posted',
    });
  });

  it('logs not_posted, no_browser, and fetch_failed with reason, election_date, and host in runStateResults', async () => {
    const bucket = createMemoryBucket();
    const captured = captureLogger();
    const ctx = filingsRunContext({
      bucket,
      now: new Date('2026-11-15T15:00:00.000Z'),
      log: captured.log,
    });
    const parseContext = {
      state: 'WY',
      today: '2026-11-15',
      checkedAt: '2026-11-15T15:00:00.000Z',
      jurisdictions: [],
      districts: [],
      offices: [],
      elections: [
        {
          key: 'wy-gov|2026-11-03|general|',
          officeSlug: 'wy-gov',
          date: '2026-11-03',
          kind: 'general' as const,
          party: null,
        },
      ],
      tracks: [],
      officeholders: [],
    };
    const mkSource = (
      id: StateResultsSource['id'],
      fetchImpl: StateResultsSource['fetchDate'],
    ): StateResultsSource => ({
      id,
      state: 'WY',
      status: 'export',
      parserVersion: 1,
      listDates: () => Promise.resolve(['2026-11-03']),
      fetchDate: fetchImpl,
      parse: () => Promise.resolve([]),
    });

    await runStateResults(ctx, 'WY', {
      parseContext,
      certificationByElectionKey: new Map(),
      sources: [
        mkSource('wy-sos-results', () => Promise.resolve(null)),
        mkSource('nd-enr-results', () =>
          Promise.reject(
            new ResultsFetchError('nd-enr-results', 'needs_browser', 'results.example.gov'),
          ),
        ),
        mkSource('ar-results', () =>
          Promise.reject(new ResultsFetchError('ar-results', 'timeout', 'results.tally-enr.com')),
        ),
      ],
    });

    const events = captured.lines.map((l) => l.parsed);
    expect(events.find((e) => e['event'] === 'results_export.not_posted')).toMatchObject({
      state: 'WY',
      source: 'wy-sos-results',
      election_date: '2026-11-03',
      reason: 'not_posted',
    });
    expect(events.find((e) => e['event'] === 'results_export.no_browser')).toMatchObject({
      state: 'WY',
      source: 'nd-enr-results',
      election_date: '2026-11-03',
      reason: 'no_browser',
      host: 'results.example.gov',
    });
    expect(events.find((e) => e['event'] === 'results_export.fetch_failed')).toMatchObject({
      state: 'WY',
      source: 'ar-results',
      election_date: '2026-11-03',
      reason: 'timeout',
      host: 'results.tally-enr.com',
    });
  });

  it('calls listDates on every registered results source under a no-fetcher stub without throwing', async () => {
    const bucket = createMemoryBucket();
    const captured = captureLogger();
    const noFetchCtx = filingsRunContext({
      bucket,
      now: new Date('2026-12-30T12:00:00.000Z'),
      log: captured.log,
    });
    // Direct ne-canvass-book listDates returns null cleanly when outside requests are disabled.
    await expect(neCanvassBookSource.listDates(noFetchCtx)).resolves.toBeNull();

    // Every registered source in STATE_RESULTS_SOURCES must succeed or return null without throwing.
    const failures: string[] = [];
    for (const [state, sources] of Object.entries(STATE_RESULTS_SOURCES)) {
      for (const source of sources) {
        try {
          const dates = await source.listDates(noFetchCtx);
          expect(dates === null || Array.isArray(dates)).toBe(true);
        } catch (error) {
          failures.push(
            `${state}/${source.id}: ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`,
          );
        }
      }
    }
    expect(failures).toEqual([]);

    // resultsPlanStates completes across Nebraska and other states without a fetcher.
    const planned = await resultsPlanStates(noFetchCtx, ['NE', 'WY']);
    expect(planned.map((entry) => entry.state)).toEqual(['NE', 'WY']);
  });

  it('logs a throwing source in resultsPlanStates and continues planning remaining sources', async () => {
    const bucket = createMemoryBucket();
    const captured = captureLogger();
    const ctx = filingsRunContext({
      bucket,
      now: new Date('2026-12-30T12:00:00.000Z'),
      log: captured.log,
    });
    const neSources = STATE_RESULTS_SOURCES.NE;
    const target = neSources?.[0];
    expect(target).toBeDefined();
    if (target === undefined) return;

    const spy = vi
      .spyOn(target, 'listDates')
      .mockRejectedValueOnce(new Error('unexpected listing boom'));
    try {
      const planned = await resultsPlanStates(ctx, ['NE', 'WY']);
      expect(planned.map((entry) => entry.state)).toEqual(['NE', 'WY']);
      const warn = captured.lines.find(
        (line) => line.parsed['event'] === 'results_plan.source_list_dates_failed',
      );
      expect(warn?.parsed).toMatchObject({
        state: 'NE',
        source: target.id,
        errorClass: 'Error',
      });
    } finally {
      spy.mockRestore();
    }
  });
});
