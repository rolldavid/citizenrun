import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import { StageMetaSchema } from '../lib/runner.ts';
import { filingsRunContext } from '../testing/filings.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { resultsDue, resultsPlanStates } from './s07-results-plan.ts';
import type { ResultsPlanState } from './s07-results-plan.ts';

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
  it('election night mode inside the window', () => {
    // 00:37, 20:37 and 23:37 on the election date and 05:37 the next day, Los Angeles (UTC-7).
    for (const at of [
      '2027-11-02T07:37:00.000Z',
      '2027-11-03T03:37:00.000Z',
      '2027-11-03T06:37:00.000Z',
      '2027-11-03T12:37:00.000Z',
    ]) {
      expect(plan(at), at).toEqual([{ state: 'WA', mode: 'election_night' }]);
    }
    // 06:37 the next day (still daylight time) is no longer election night: it is the day's canvass run.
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
    // For a 2026-11-03 election without certification, daily canvass does NOT stop on Jan 2 (day 60);
    // it continues on Jan 3 (day 61) through Mar 3 (day 120) and stops on Mar 4 (day 121).
    const nov2026 = state({ electionDates: ['2026-11-03'] });
    expect(plan('2027-01-02T14:37:00.000Z', [nov2026])).toEqual([{ state: 'WA', mode: 'canvass' }]);
    expect(plan('2027-01-03T14:37:00.000Z', [nov2026])).toEqual([{ state: 'WA', mode: 'canvass' }]);
    expect(plan('2027-03-03T14:37:00.000Z', [nov2026])).toEqual([{ state: 'WA', mode: 'canvass' }]);
    expect(plan('2027-03-04T14:37:00.000Z', [nov2026])).toEqual([]);
  });

  it('weekly on Mondays runs even after a late start until a run finishes on or after 11:00 UTC', () => {
    // Monday 2027-11-29 11:37 UTC: every state, whatever its elections.
    const monday = '2027-11-29T11:37:00.000Z';
    expect(
      plan(monday, [state({ electionDates: [] }), state({ state: 'US', electionDates: [] })]),
    ).toEqual([
      { state: 'WA', mode: 'weekly' },
      { state: 'US', mode: 'weekly' },
    ]);
    // A late Monday start (12:03 UTC or 15:37 UTC) still runs weekly when nothing finished yet since 11:00 UTC.
    expect(
      plan('2027-11-29T12:03:00.000Z', [
        state({ electionDates: [], lastFinishedAt: '2027-11-22T11:45:00.000Z' }),
      ]),
    ).toEqual([{ state: 'WA', mode: 'weekly' }]);
    // Once Monday's weekly run finishes at 12:15 UTC, subsequent Monday hours skip the state.
    expect(
      plan('2027-11-29T13:37:00.000Z', [
        state({ electionDates: [], lastFinishedAt: '2027-11-29T12:15:00.000Z' }),
      ]),
    ).toEqual([]);
    // Monday before 11:00 UTC and Tuesday 11:37 UTC select nothing.
    expect(plan('2027-11-29T10:37:00.000Z', [state({ electionDates: [] })])).toEqual([]);
    expect(plan('2027-11-30T11:37:00.000Z', [state({ electionDates: [] })])).toEqual([]);
    // A state in its canvass at its Monday canvass run is read in canvass mode, ahead of weekly states.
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

  it('no mode, no run', () => {
    // A Wednesday afternoon with no election near: nothing is read.
    expect(
      plan('2027-10-13T20:37:00.000Z', [state(), state({ state: 'MN', electionDates: [] })]),
    ).toEqual([]);
    expect(plan('2027-10-13T20:37:00.000Z', [])).toEqual([]);
  });

  it('resultsPlanStates reads lastFinishedAt from s07-results stage metadata', async () => {
    const bucket = createMemoryBucket();
    // 12:10 UTC on Monday 2027-01-04 is 06:10 CST in MN (after both 11:00 UTC and 06:00 local).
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
    const [mn] = await resultsPlanStates(ctx, ['MN']);
    expect(mn?.lastFinishedAt).toBe(runAt.toISOString());
    // Because MN finished after both 11:00 UTC and 06:00 CST on Monday 2027-01-04, 12:37 UTC skips it.
    expect(
      resultsDue({
        states: mn === undefined ? [] : [mn],
        now: new Date('2027-01-04T12:37:00.000Z'),
      }),
    ).toEqual([]);
  });
});
