import { beforeAll, describe, expect, it } from 'vitest';
import { repoRoot } from '../../lib/paths.ts';
import {
  CRAWL,
  KNOWN_STATES,
  LOCAL,
  MONDAY_RUN,
  MONEY,
  NOW,
  RESULTS,
  SHARED_HOST,
  WA_ELECTION_NIGHT,
  input,
  request,
  stateRun,
} from './__fixtures__/zz-dispatches.ts';
import {
  STATE_JOB_CAP,
  admit,
  dispatchRunGroup,
  parseScope,
  partitionProblems,
  splitIntoLists,
} from './admission.ts';
import type { AdmissionInput, Decision, DispatchRequest } from './admission.ts';
import { conflictMatrix, coordinatedResources } from './matrix.ts';
import { readWorkflowFacts } from './workflow-facts.ts';
import type { RunGroup } from './workflow-facts.ts';

const runGroups: Record<string, RunGroup> = {};
let coordinated: ReadonlySet<string> = new Set();

beforeAll(async () => {
  const facts = await readWorkflowFacts(repoRoot());
  for (const entry of facts) runGroups[entry.workflow] = entry.runGroup;
  coordinated = coordinatedResources(conflictMatrix(facts));
});

function decide(fields: Partial<AdmissionInput>): Decision[] {
  const given = input(runGroups, { coordinated, ...fields });
  const decisions = admit(given);
  expect(partitionProblems(given.requests, decisions, KNOWN_STATES)).toEqual([]);
  return decisions;
}

function only(decisions: readonly Decision[], id: string): Decision {
  const found = decisions.find((entry) => entry.id === id);
  if (found === undefined) throw new Error(`no decision ${id}`);
  return found;
}

describe('the run group of a dispatch', () => {
  it('follows the workflow: named results and history lists in their own group, all in the workflow', () => {
    const results = runGroups[RESULTS];
    if (results === undefined) throw new Error('no results workflow');
    expect(results.splitCommands).toEqual(['history', 'results']);
    expect(dispatchRunGroup(results, 'history', 'WA')).toBe('pipeline-results-WA');
    expect(dispatchRunGroup(results, 'results', 'all')).toBe('pipeline-results');
    expect(dispatchRunGroup(results, 'money', 'WA')).toBe('pipeline-results');
  });
});

describe('overlapping named and all-state dispatches', () => {
  it('admits a list beside another list, and holds every dispatch that shares a state', () => {
    const decisions = decide({
      active: [stateRun('running-WA-OR', 'WA,OR')],
      requests: [
        request({ id: 'all', states: 'all' }),
        request({ id: 'or', states: 'OR', requestedAt: '2027-01-05T14:01:00.000Z' }),
        request({ id: 'ca', states: 'CA', requestedAt: '2027-01-05T14:02:00.000Z' }),
      ],
    });
    expect(only(decisions, 'all')).toMatchObject({
      verdict: 'hold',
      reasons: ['state_busy', 'state_job_cap'],
      runGroup: 'pipeline-results',
      notBefore: '2027-01-05T18:00:00.000Z',
    });
    expect(only(decisions, 'or')).toMatchObject({ verdict: 'hold', reasons: ['state_busy'] });
    expect(only(decisions, 'ca')).toMatchObject({
      verdict: 'admit',
      states: ['CA'],
      runGroup: 'pipeline-results-CA',
    });
  });

  it('holds a second dispatch for the same list: its waiting run could be replaced', () => {
    const decisions = decide({
      requests: [
        request({ id: 'first', states: 'NV' }),
        request({ id: 'second', states: 'NV', requestedAt: '2027-01-05T14:05:00.000Z' }),
      ],
    });
    expect(only(decisions, 'first').verdict).toBe('admit');
    expect(only(decisions, 'second')).toMatchObject({
      verdict: 'hold',
      reasons: ['run_group_busy', 'state_busy'],
    });
  });

  it('never sends a dispatch into a run group that already holds a run (a lost pending run)', () => {
    const scheduled = {
      id: 'schedule-15',
      workflow: RESULTS,
      runGroup: 'pipeline-results',
      states: ['AZ'],
      stateResource: 'pipeline-results-state',
      resources: [],
      endsBy: '2027-01-05T16:00:00.000Z',
    };
    const decisions = decide({
      active: [scheduled],
      requests: [request({ id: 'money', command: 'money', states: 'all', stateResource: null })],
    });
    expect(only(decisions, 'money')).toMatchObject({
      verdict: 'hold',
      reasons: ['run_group_busy'],
      notBefore: '2027-01-05T16:00:00.000Z',
    });
  });
});

describe('live and history on one state', () => {
  it('holds history for a state inside its election night, and admits it for another state', () => {
    const decisions = decide({
      liveWindows: [WA_ELECTION_NIGHT],
      requests: [
        request({ id: 'history-WA', command: 'history', states: 'WA', lane: 'history' }),
        request({ id: 'history-CA', command: 'history', states: 'CA', lane: 'history' }),
        request({ id: 'results-WA', command: 'results', states: 'WA', lane: 'live' }),
      ],
    });
    expect(only(decisions, 'results-WA').verdict).toBe('admit');
    expect(only(decisions, 'history-WA')).toMatchObject({
      verdict: 'hold',
      // A results and a history dispatch for one list share its run group, as well as the state.
      reasons: ['live_window', 'run_group_busy', 'state_busy'],
      notBefore: WA_ELECTION_NIGHT.to,
    });
    expect(only(decisions, 'history-CA').verdict).toBe('admit');
  });

  it('holds a history run that would still hold its states at the Monday run', () => {
    const late = '2027-01-11T08:00:00.000Z';
    const decisions = decide({
      now: late,
      liveWindows: [MONDAY_RUN],
      requests: [
        request({
          id: 'history-NC',
          command: 'history',
          states: 'NC',
          lane: 'history',
          requestedAt: late,
        }),
      ],
    });
    expect(only(decisions, 'history-NC')).toMatchObject({
      verdict: 'hold',
      reasons: ['live_window', 'state_job_cap'],
    });
    // Short enough to end before the Monday run, it goes.
    const short = decide({
      now: late,
      liveWindows: [MONDAY_RUN],
      requests: [
        request({
          id: 'short',
          command: 'history',
          states: 'NC',
          lane: 'history',
          minutes: 120,
          requestedAt: late,
        }),
      ],
    });
    expect(only(short, 'short').verdict).toBe('admit');
  });

  it('refuses history for all states, which would hold every live run behind it, and offers lists', () => {
    const decisions = decide({
      requests: [
        request({ id: 'history-all', command: 'history', states: 'all', lane: 'history' }),
      ],
    });
    expect(only(decisions, 'history-all')).toEqual({
      id: 'history-all',
      verdict: 'reject',
      reasons: ['history_all'],
    });
    const lists = splitIntoLists(KNOWN_STATES);
    expect(lists).toHaveLength(3);
    expect(lists.every((list) => list.split(',').length <= STATE_JOB_CAP)).toBe(true);
    expect(lists.join(',').split(',').sort()).toEqual([...KNOWN_STATES].sort());
    const tooLong = KNOWN_STATES.slice(0, STATE_JOB_CAP + 1).join(',');
    expect(
      only(
        decide({ requests: [request({ id: 'wide', command: 'history', states: tooLong })] }),
        'wide',
      ),
    ).toMatchObject({ verdict: 'reject', reasons: ['list_over_cap'] });
  });
});

describe('the D-1025 cap of 20 state jobs across runs', () => {
  it('admits lists while the running state jobs stay at 20 or fewer', () => {
    const fifteen = KNOWN_STATES.slice(0, 15).join(',');
    const decisions = decide({
      active: [stateRun('running-15', fifteen)],
      requests: [
        request({ id: 'eight', states: KNOWN_STATES.slice(20, 28).join(',') }),
        request({
          id: 'five',
          states: KNOWN_STATES.slice(30, 35).join(','),
          requestedAt: '2027-01-05T14:10:00.000Z',
        }),
      ],
    });
    expect(only(decisions, 'eight')).toMatchObject({ verdict: 'hold', reasons: ['state_job_cap'] });
    expect(only(decisions, 'five').verdict).toBe('admit');
  });
});

describe('concurrent consumers of one key', () => {
  const fec = (id: string, workflow: string, requestedAt: string): DispatchRequest =>
    request({
      id,
      workflow,
      command: workflow === MONEY ? 'money-state' : 'money',
      states: 'all',
      stateResource: null,
      resources: ['fec-api-key'],
      requestedAt,
    });

  it('starts one FEC consumer at a time while the key has no shared pace', () => {
    expect(coordinated.has('fec-api-key')).toBe(false);
    const decisions = decide({
      requests: [
        fec('results-money', RESULTS, '2027-01-05T14:00:00.000Z'),
        fec('money-dispatch', MONEY, '2027-01-05T14:01:00.000Z'),
      ],
    });
    expect(only(decisions, 'results-money').verdict).toBe('admit');
    expect(only(decisions, 'money-dispatch')).toMatchObject({
      verdict: 'hold',
      reasons: ['single_writer'],
      notBefore: '2027-01-05T21:15:00.000Z',
    });
  });

  it('admits both once something across runners coordinates the key', () => {
    const decisions = decide({
      coordinated: new Set([...coordinated, 'fec-api-key']),
      requests: [
        fec('results-money', RESULTS, '2027-01-05T14:00:00.000Z'),
        fec('money-dispatch', MONEY, '2027-01-05T14:01:00.000Z'),
      ],
    });
    expect(decisions.map((entry) => entry.verdict)).toEqual(['admit', 'admit']);
  });

  it('holds a Corpus Law reader while another writes the ledger', () => {
    const decisions = decide({
      active: [
        {
          id: 'collect',
          workflow: CRAWL,
          runGroup: 'pipeline-crawl',
          states: [],
          stateResource: null,
          resources: ['corpus-law-ledger'],
          endsBy: '2027-01-05T17:00:00.000Z',
        },
      ],
      requests: [
        request({
          id: 'local',
          workflow: LOCAL,
          command: 'local-bodies',
          states: 'TX',
          stateResource: null,
          resources: ['corpus-law-ledger'],
        }),
      ],
    });
    expect(only(decisions, 'local')).toMatchObject({ verdict: 'hold', reasons: ['single_writer'] });
  });
});

describe('host cooldown', () => {
  it('holds every dispatch that reaches a host until its cooldown ends, and only those', () => {
    const until = '2027-01-05T15:30:00.000Z';
    const decisions = decide({
      cooldowns: [
        { host: SHARED_HOST, until },
        { host: 'old.example.gov', until: '2027-01-05T14:00:00.000Z' },
      ],
      requests: [
        request({ id: 'shared', states: 'NV', hosts: [SHARED_HOST] }),
        request({ id: 'other', states: 'UT', hosts: ['old.example.gov'] }),
      ],
    });
    expect(only(decisions, 'shared')).toEqual({
      id: 'shared',
      verdict: 'hold',
      reasons: ['host_cooldown'],
      states: ['NV'],
      runGroup: 'pipeline-results-NV',
      notBefore: until,
    });
    expect(only(decisions, 'other').verdict).toBe('admit');
  });
});

describe('scope', () => {
  it('refuses an empty or invalid scope and never reads it as every state', () => {
    for (const states of ['', ' ', 'wa', 'XX', 'WA;CA', 'all,WA', 'W A']) {
      const decisions = decide({ requests: [request({ id: 'bad', states })] });
      expect(only(decisions, 'bad').verdict, states).toBe('reject');
      expect('states' in only(decisions, 'bad'), states).toBe(false);
    }
    expect(parseScope(' CA , NV ', KNOWN_STATES)).toEqual({ states: ['CA', 'NV'] });
    expect(parseScope('', KNOWN_STATES)).toEqual({ reason: 'empty_scope' });
  });

  it('refuses a workflow it has no run group for', () => {
    const decisions = decide({
      requests: [request({ id: 'unknown', workflow: 'pipeline-none.yml' })],
    });
    expect(only(decisions, 'unknown')).toMatchObject({
      verdict: 'reject',
      reasons: ['unknown_workflow'],
    });
  });
});

describe('determinism and the partition', () => {
  const requests = [
    request({ id: 'a', states: 'WA', lane: 'history', command: 'history' }),
    request({ id: 'b', states: 'WA', lane: 'live' }),
    request({ id: 'c', states: 'CA,NV', lane: 'current' }),
    request({ id: 'd', states: 'CA', lane: 'correction' }),
  ];

  it('decides the same whatever the order of the requests, live first', () => {
    const forward = decide({ requests });
    const backward = decide({ requests: [...requests].reverse() });
    expect(backward).toEqual(forward);
    expect(forward.map((entry) => `${entry.id}:${entry.verdict}`)).toEqual([
      'b:admit',
      'c:admit',
      'd:hold',
      'a:hold',
    ]);
  });

  it('finds a request left without a decision, a duplicate, and a changed scope', () => {
    const decisions = admit(input(runGroups, { coordinated, requests, now: NOW }));
    expect(partitionProblems(requests, decisions.slice(1), KNOWN_STATES)).toEqual([
      'b: 0 decisions',
    ]);
    const first = decisions[0];
    if (first === undefined) throw new Error('no decision');
    expect(partitionProblems(requests, [...decisions, first], KNOWN_STATES)).toEqual([
      'b: 2 decisions',
    ]);
    const widened = decisions.map((entry) =>
      entry.id === 'c' && entry.verdict === 'admit' ? { ...entry, states: KNOWN_STATES } : entry,
    );
    expect(partitionProblems(requests, widened, KNOWN_STATES)).toEqual(['c: states changed']);
  });
});
