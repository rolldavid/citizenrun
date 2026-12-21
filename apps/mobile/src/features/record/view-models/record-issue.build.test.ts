import { describe, expect, it, vi } from 'vitest';

import { HOUSE, SENATE, TOPIC_A, TOPIC_B, body, record, topic } from './record-fixture-builders';
import {
  initialBody,
  initialGroup,
  issueBodies,
  recordIssueParams,
  toPagedStatus,
  topicOf,
  voteFocusStep,
} from './record-issue.build';
import { recordPriorOffice } from './record-section.fixtures';
import { voteRow } from './vote-fixture-builders';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));

const TWO_BODIES = record({
  bodies: [body({ body: SENATE }), body({ body: HOUSE, stage: 'listed' })],
  topics: [topic({ topic: TOPIC_A, listedCount: 4 }), topic({ topic: TOPIC_B, listedCount: 2 })],
});
const BODIES = issueBodies(TWO_BODIES);
const WITH_LARGER = topic({ topic: TOPIC_A, listedCount: 4, largerCount: 2 });
const NO_LARGER = topic({ topic: TOPIC_A, listedCount: 4 });

describe('topicOf', () => {
  it('finds a topic and gives null for an issue not listed', () => {
    expect(topicOf(TWO_BODIES, TOPIC_B.issueId)?.topicName).toBe(TOPIC_B.name);
    expect(topicOf(TWO_BODIES, 'climate')).toBeNull();
  });
});

describe('issueBodies', () => {
  it('an earlier office is a body of the votes screen', () => {
    const bodies = issueBodies(recordPriorOffice.data.record);
    expect(bodies.map((body) => body.bodyKey)).toEqual(['zz-senate', 'zz-house']);
    expect(initialBody(bodies, null)).toBe('zz-senate');
    expect(initialBody(bodies, 'zz-house')).toBe('zz-house');
  });

  it('keeps the order sent', () => {
    expect(BODIES).toEqual([
      { bodyKey: 'zz-senate', name: 'Fixture Senate', stage: 'directed', asOf: '2026-11-01' },
      { bodyKey: 'zz-house', name: 'Fixture House', stage: 'listed', asOf: '2026-11-01' },
    ]);
  });
});

describe('initialBody', () => {
  it('gives null with one body', () => {
    expect(initialBody(BODIES.slice(0, 1), 'zz-senate')).toBeNull();
    expect(initialBody([], null)).toBeNull();
  });

  it('gives the requested body when shown, the first otherwise', () => {
    expect(initialBody(BODIES, 'zz-house')).toBe('zz-house');
    expect(initialBody(BODIES, 'zz-assembly')).toBe('zz-senate');
    expect(initialBody(BODIES, null)).toBe('zz-senate');
  });
});

describe('initialGroup', () => {
  it('gives larger only when asked and the topic has larger bills', () => {
    expect(initialGroup(WITH_LARGER, 'larger')).toBe('larger');
    expect(initialGroup(NO_LARGER, 'larger')).toBe('votes');
    expect(initialGroup(WITH_LARGER, 'votes')).toBe('votes');
    expect(initialGroup(WITH_LARGER, null)).toBe('votes');
  });
});

describe('toPagedStatus', () => {
  const idle = {
    isPending: false,
    isError: false,
    hasData: true,
    isFetchingNextPage: false,
    isRefetching: false,
    hasNextPage: true,
    isFetchNextPageError: false,
  };

  it('reads each input', () => {
    expect(toPagedStatus({ ...idle, isPending: true, hasData: false })).toBe('loading');
    expect(toPagedStatus({ ...idle, isError: true, hasData: false })).toBe('moreFailed');
    expect(toPagedStatus({ ...idle, isFetchNextPageError: true })).toBe('moreFailed');
    expect(toPagedStatus({ ...idle, isFetchingNextPage: true })).toBe('loadingMore');
    expect(toPagedStatus({ ...idle, isRefetching: true, hasNextPage: false })).toBe('loadingMore');
    expect(toPagedStatus({ ...idle, hasNextPage: false })).toBe('end');
    expect(toPagedStatus(idle)).toBe('ready');
  });

  it('takes the first rule that applies', () => {
    // A failed refetch with pages kept is not a failed first page.
    expect(toPagedStatus({ ...idle, isError: true, hasNextPage: false })).toBe('end');
    expect(toPagedStatus({ ...idle, isFetchNextPageError: true, isFetchingNextPage: true })).toBe(
      'moreFailed',
    );
  });
});

describe('voteFocusStep', () => {
  const ROWS = [voteRow({ n: 101 }), voteRow({ n: 102 })];
  const base = {
    rollCallKey: ROWS[1]?.rollCallKey ?? '',
    group: 'votes' as const,
    groupFromUrl: false,
    largerCount: 1,
    rows: ROWS,
    status: 'ready' as const,
    triedLarger: false,
  };
  const missing = voteRow({ n: 199 }).rollCallKey;

  it('found once the row is loaded', () => {
    expect(voteFocusStep(base)).toBe('found');
    expect(voteFocusStep({ ...base, status: 'loadingMore' })).toBe('found');
  });

  it('waits for a page in flight', () => {
    expect(voteFocusStep({ ...base, rollCallKey: missing, status: 'loading' })).toBe('wait');
    expect(voteFocusStep({ ...base, rollCallKey: missing, status: 'loadingMore' })).toBe('wait');
  });

  it('fetches more while pages remain', () => {
    expect(voteFocusStep({ ...base, rollCallKey: missing })).toBe('fetchMore');
  });

  it('switches to the larger bills once when the votes end without it', () => {
    expect(voteFocusStep({ ...base, rollCallKey: missing, status: 'end' })).toBe('switchToLarger');
    expect(voteFocusStep({ ...base, rollCallKey: missing, status: 'moreFailed' })).toBe(
      'switchToLarger',
    );
  });

  it('stops after the larger bills', () => {
    expect(voteFocusStep({ ...base, rollCallKey: missing, status: 'end', triedLarger: true })).toBe(
      'stop',
    );
    expect(
      voteFocusStep({
        ...base,
        rollCallKey: missing,
        group: 'larger',
        status: 'end',
        triedLarger: true,
      }),
    ).toBe('stop');
    expect(voteFocusStep({ ...base, rollCallKey: missing, status: 'end', largerCount: 0 })).toBe(
      'stop',
    );
  });

  it('stops when the group came from the URL', () => {
    expect(
      voteFocusStep({ ...base, rollCallKey: missing, status: 'end', groupFromUrl: true }),
    ).toBe('stop');
  });
});

describe('recordIssueParams', () => {
  it('takes the first present focus', () => {
    expect(
      recordIssueParams({ vote: 'v1', family: 'f1', quote: 'q1', topicLine: '1' }).focus,
    ).toEqual({ param: 'vote', value: 'v1' });
    expect(recordIssueParams({ family: 'f1', quote: 'q1' }).focus).toEqual({
      param: 'family',
      value: 'f1',
    });
    expect(recordIssueParams({ quote: 'q1', topicLine: '1' }).focus).toEqual({
      param: 'quote',
      value: 'q1',
    });
    expect(recordIssueParams({ topicLine: '1' }).focus).toEqual({ param: 'topicLine', value: '1' });
    expect(recordIssueParams({ topicLine: 'yes' }).focus).toBeNull();
    expect(recordIssueParams({}).focus).toBeNull();
  });

  it('reads the body as given and the group when it is one of the two', () => {
    expect(recordIssueParams({ body: 'zz-house', group: 'larger' })).toEqual({
      focus: null,
      body: 'zz-house',
      group: 'larger',
    });
    expect(recordIssueParams({ group: 'votes' }).group).toBe('votes');
    expect(recordIssueParams({ group: 'all' }).group).toBeNull();
    expect(recordIssueParams({ body: ['zz-house', 'zz-senate'] }).body).toBe('zz-house');
  });
});
