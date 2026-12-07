import { describe, expect, it } from 'vitest';
import { resultsDue } from './s07-results-plan.ts';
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

  it('canvass mode once a day until the certified label is seen', () => {
    // Every hour of a day ten days after the election: only the 06:37 local run selects the state.
    const day = Array.from({ length: 24 }, (_, hour) =>
      plan(`2027-11-12T${String(hour).padStart(2, '0')}:37:00.000Z`),
    );
    expect(day.filter((entries) => entries.length > 0)).toEqual([
      [{ state: 'WA', mode: 'canvass' }],
    ]);
    // 06:37 in Los Angeles is 14:37 UTC in standard time.
    expect(plan('2027-11-12T14:37:00.000Z')).toEqual([{ state: 'WA', mode: 'canvass' }]);
    // Once the newest export carries the certified label the daily run stops.
    const certified = state({ certifiedSeen: new Map([[ELECTION, true]]) });
    expect(plan('2027-11-12T14:37:00.000Z', [certified])).toEqual([]);
    // 45 days past is still due; 46 is not.
    expect(plan('2027-12-17T14:37:00.000Z')).toEqual([{ state: 'WA', mode: 'canvass' }]);
    expect(plan('2027-12-18T14:37:00.000Z')).toEqual([]);
  });

  it('weekly on Mondays otherwise', () => {
    // Monday 2027-11-29 11:37 UTC: every state, whatever its elections.
    const monday = '2027-11-29T11:37:00.000Z';
    expect(
      plan(monday, [state({ electionDates: [] }), state({ state: 'US', electionDates: [] })]),
    ).toEqual([
      { state: 'WA', mode: 'weekly' },
      { state: 'US', mode: 'weekly' },
    ]);
    // Monday's other hours and Tuesday's 11:37 select nothing.
    expect(plan('2027-11-29T12:37:00.000Z', [state({ electionDates: [] })])).toEqual([]);
    expect(plan('2027-11-30T11:37:00.000Z', [state({ electionDates: [] })])).toEqual([]);
    // A state in its canvass at its Monday canvass run is read in canvass mode.
    const eastern = state({ state: 'NC', zone: 'America/New_York', electionDates: ['2027-11-20'] });
    expect(plan(monday, [eastern])).toEqual([{ state: 'NC', mode: 'canvass' }]);
  });

  it('no mode, no run', () => {
    // A Wednesday afternoon with no election near: nothing is read.
    expect(
      plan('2027-10-13T20:37:00.000Z', [state(), state({ state: 'MN', electionDates: [] })]),
    ).toEqual([]);
    expect(plan('2027-10-13T20:37:00.000Z', [])).toEqual([]);
  });
});
