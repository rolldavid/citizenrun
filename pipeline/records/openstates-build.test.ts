import { describe, expect, it } from 'vitest';
import { bundleRollCall } from './build-rows.ts';
import { classifyRollCalls, decideRollCalls } from './motion-rules.ts';
import {
  UTC_ROLL_CALL_TIMEZONES,
  buildRollCall,
  extractRollNumber,
  resolveRollCallVoteDate,
} from './openstates-build.ts';
import type { Counts, PartyLookup, RawBill, RawEvent, RawVote } from './openstates-build.ts';

const CHECKED_AT = '2026-04-01T12:00:00.000Z';
const VOTE_ID = 'ocd-vote/00000000-0000-4000-8000-00000000e101';
const BILL_ID = 'ocd-bill/00000000-0000-4000-8000-00000000b101';
const ORG_ID = 'ocd-organization/00000000-0000-4000-8000-0000000000c1';
const SESSION_ID = '00000000-0000-4000-8000-000000000051';

const person = (n: number): string =>
  `ocd-person/00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const EMPTY_LOOKUP: PartyLookup = {
  partyOrgs: new Map(),
  memberships: new Map(),
  parties: { aliases: new Map(), nonpartisan: new Set() },
};

const SAMPLE_BILL: RawBill = {
  id: BILL_ID,
  identifier: 'HB 1001',
  title: 'An Act Concerning State Records',
  classification: '{bill}',
  subject: '{}',
  sessionId: SESSION_ID,
  fromOrgId: ORG_ID,
  abstracts: [],
  versions: [],
  sponsors: [],
  sources: ['https://arkleg.state.ar.us/Bills/Detail?id=HB1001'],
};

function makeVotes(option: string, count: number, startAt = 1): RawVote[] {
  return Array.from({ length: count }, (_, i) => ({
    option,
    voterId: person(startAt + i),
    artefact: false,
  }));
}

function makeEvent(overrides: Partial<RawEvent> = {}): RawEvent {
  return {
    id: VOTE_ID,
    orgId: ORG_ID,
    bodyKey: 'ar-house',
    sessionId: SESSION_ID,
    motionText: 'Do Pass',
    motionClassification: '{passage}',
    voteDate: '2026-03-18',
    result: 'pass',
    billId: BILL_ID,
    counts: new Map([
      ['yes', 80],
      ['no', 5],
    ]),
    votes: [],
    sources: ['https://arkleg.state.ar.us/Bills/Votes?id=1001'],
    ...overrides,
  };
}

function build(event: RawEvent, counts: Counts = {}) {
  return buildRollCall(
    event,
    {
      sessionIdentifier: '2026',
      bill: SAMPLE_BILL,
      lookup: EMPTY_LOOKUP,
      checkedAt: CHECKED_AT,
    },
    counts,
  );
}

describe('buildRollCall tally-overflow guard', () => {
  it('holds back an Arkansas-style roll call with no_count: 5 and 7 named no votes and excludes it from bundleRollCall', () => {
    const counts: Counts = {};
    const event = makeEvent({
      counts: new Map([
        ['yes', 80],
        ['no', 5],
      ]),
      votes: [...makeVotes('yes', 80, 1), ...makeVotes('no', 7, 100)],
    });

    const built = build(event, counts);
    expect(built).not.toBeNull();
    expect(built?.rollCall.held_back).toBe(true);
    expect(built?.rollCall.held_back_reason).toBe('tally_mismatch');
    expect(counts['roll_calls_held_back_tally_overflow']).toBe(1);

    if (built === null) throw new Error('expected roll call');
    const classified = classifyRollCalls(null, [built.rollCall]);
    const [decided] = decideRollCalls(classified, []);
    expect(decided?.held_back).toBe(true);
    expect(decided?.held_back_reason).toBe('tally_mismatch');
    expect(decided === undefined ? null : bundleRollCall(decided)).toBeNull();
  });

  it('holds back a roll call with explicit no_count: 0 when absent members are listed as no', () => {
    const counts: Counts = {};
    const event = makeEvent({
      counts: new Map([
        ['yes', 90],
        ['no', 0],
      ]),
      votes: [...makeVotes('yes', 90, 1), ...makeVotes('no', 3, 200)],
    });

    const built = build(event, counts);
    expect(built?.rollCall.held_back).toBe(true);
    expect(built?.rollCall.held_back_reason).toBe('tally_mismatch');
    expect(counts['roll_calls_held_back_tally_overflow']).toBe(1);
  });

  it('holds back a roll call with yes_count: 10 and 12 named yes votes', () => {
    const counts: Counts = {};
    const event = makeEvent({
      counts: new Map([
        ['yes', 10],
        ['no', 5],
      ]),
      votes: [...makeVotes('yes', 12, 1), ...makeVotes('no', 5, 100)],
    });

    const built = build(event, counts);
    expect(built?.rollCall.held_back).toBe(true);
    expect(built?.rollCall.held_back_reason).toBe('tally_mismatch');
    expect(counts['roll_calls_held_back_tally_overflow']).toBe(1);
  });

  it('does not hold back when fewer named votes than stated (e.g. yes_count: 10, 8 named yes votes)', () => {
    const counts: Counts = {};
    const event = makeEvent({
      counts: new Map([
        ['yes', 10],
        ['no', 4],
      ]),
      votes: [...makeVotes('yes', 8, 1), ...makeVotes('no', 3, 100)],
    });

    const built = build(event, counts);
    expect(built).not.toBeNull();
    expect(built?.rollCall.held_back).toBeUndefined();
    expect(built?.rollCall.held_back_reason).toBeUndefined();
    expect(counts['roll_calls_held_back_tally_overflow']).toBeUndefined();

    if (built === null) throw new Error('expected roll call');
    const [decided] = decideRollCalls(classifyRollCalls(null, [built.rollCall]), []);
    expect(decided === undefined ? null : bundleRollCall(decided)).not.toBeNull();
  });

  it('does not hold back when a stated count is omitted (Hawaii-style missing yes count or empty votecount)', () => {
    const hawaiiCounts: Counts = {};
    const hawaiiEvent = makeEvent({
      bodyKey: 'hi-house',
      counts: new Map([['no', 2]]),
      votes: [...makeVotes('yes', 48, 1), ...makeVotes('no', 2, 100)],
    });
    const hawaii = build(hawaiiEvent, hawaiiCounts);
    expect(hawaii?.rollCall.held_back).toBeUndefined();
    expect(hawaiiCounts['roll_calls_held_back_tally_overflow']).toBeUndefined();

    const emptyCounts: Counts = {};
    const emptyEvent = makeEvent({
      counts: new Map(),
      votes: [...makeVotes('yes', 20, 1), ...makeVotes('no', 5, 100)],
    });
    const fallback = build(emptyEvent, emptyCounts);
    expect(fallback?.rollCall.held_back).toBeUndefined();
    expect(emptyCounts['roll_calls_held_back_tally_overflow']).toBeUndefined();
  });

  it('counts distinct linked voters once and ignores artefact rows when checking overflow', () => {
    const counts: Counts = {};
    const repeated = makeVotes('yes', 5, 1);
    const event = makeEvent({
      counts: new Map([
        ['yes', 5],
        ['no', 2],
      ]),
      votes: [
        ...repeated,
        ...repeated,
        { option: 'yes', voterId: null, artefact: true },
        ...makeVotes('no', 2, 100),
      ],
    });

    const built = build(event, counts);
    expect(built?.rollCall.held_back).toBeUndefined();
    expect(counts['roll_calls_held_back_tally_overflow']).toBeUndefined();
  });

  it('does not hold back a Wyoming/Iowa-style call where an unlinked name splits into two rows', () => {
    const counts: Counts = {};
    const event = makeEvent({
      bodyKey: 'wy-house',
      counts: new Map([
        ['yes', 50],
        ['no', 10],
      ]),
      votes: [
        ...makeVotes('yes', 49, 1),
        { option: 'yes', voterId: null, artefact: false },
        { option: 'yes', voterId: null, artefact: false },
        ...makeVotes('no', 10, 100),
      ],
    });

    const built = build(event, counts);
    expect(built).not.toBeNull();
    expect(built?.rollCall.held_back).toBeUndefined();
    expect(counts['roll_calls_held_back_tally_overflow']).toBeUndefined();
  });

  it('holds back a merged roll call where named rows exceed stated total and a linked member has conflicting choices', () => {
    const counts: Counts = {};
    const conflictVoters = [1, 2, 3, 4, 5].flatMap((n): RawVote[] => [
      { option: 'yes', voterId: person(n), artefact: false },
      { option: 'no', voterId: person(n), artefact: false },
    ]);
    const event = makeEvent({
      bodyKey: 'ny-senate',
      counts: new Map([
        ['yes', 30],
        ['no', 20],
      ]),
      votes: [
        ...makeVotes('yes', 25, 10),
        ...makeVotes('yes', 25, 10),
        ...makeVotes('no', 20, 100),
        ...makeVotes('no', 20, 100),
        ...conflictVoters,
      ],
    });

    const built = build(event, counts);
    expect(built).not.toBeNull();
    expect(built?.rollCall.held_back).toBe(true);
    expect(built?.rollCall.held_back_reason).toBe('tally_mismatch');
    expect(counts['roll_calls_held_back_tally_overflow']).toBe(1);
    expect(counts['conflicting_member_votes']).toBe(5);
  });
});

describe('extractRollNumber intra-day ordering across UTC midnight', () => {
  it('sorts an evening UTC vote (01:30Z next UTC day) after an afternoon vote (19:30Z) on the same local day', () => {
    const afternoonRaw = '2026-03-18T19:30:00+00:00';
    const eveningRaw = '2026-03-19T01:30:00+00:00';
    const afternoonDate = resolveRollCallVoteDate('OH', afternoonRaw).date;
    const eveningDate = resolveRollCallVoteDate('OH', eveningRaw).date;
    expect(afternoonDate).toBe('2026-03-18');
    expect(eveningDate).toBe('2026-03-18');

    const afternoonEvent = makeEvent({
      id: 'ocd-vote/00000000-0000-4000-8000-ffffffff0001',
      bodyKey: 'oh-house',
      voteDate: afternoonDate ?? '2026-03-18',
      startDateRaw: afternoonRaw,
      result: 'fail',
      counts: new Map([
        ['yes', 40],
        ['no', 55],
      ]),
      votes: [...makeVotes('yes', 40, 1), ...makeVotes('no', 55, 100)],
    });
    const eveningEvent = makeEvent({
      id: 'ocd-vote/00000000-0000-4000-8000-000000000002',
      bodyKey: 'oh-house',
      voteDate: eveningDate ?? '2026-03-18',
      startDateRaw: eveningRaw,
      result: 'pass',
      counts: new Map([
        ['yes', 55],
        ['no', 40],
      ]),
      votes: [...makeVotes('yes', 55, 1), ...makeVotes('no', 40, 100)],
    });

    const afternoonKey = extractRollNumber(afternoonEvent);
    const eveningKey = extractRollNumber(eveningEvent);
    expect(afternoonKey < eveningKey).toBe(true);

    const afternoonBuilt = build(afternoonEvent);
    const eveningBuilt = build(eveningEvent);
    if (afternoonBuilt === null || eveningBuilt === null) {
      throw new Error('expected built roll calls');
    }
    const classified = [afternoonBuilt.rollCall, eveningBuilt.rollCall].map((row) => ({
      ...row,
      kind: 'passage' as const,
      yes_relation: 'for_measure' as const,
      fast_track_statute: null,
      rule_id: 'passage',
      contest: 'contested' as const,
    }));
    const decided = decideRollCalls(classified, []);
    const byKey = new Map(decided.map((row) => [row.source_key, row]));
    expect(byKey.get(afternoonBuilt.rollCall.source_key)?.not_counted_reason).toBe('not_deciding');
    expect(byKey.get(eveningBuilt.rollCall.source_key)?.not_counted_reason).toBe('no_version');
    expect(byKey.get(eveningBuilt.rollCall.source_key)?.passed).toBe(true);
  });
});

describe('resolveRollCallVoteDate', () => {
  it('covers exactly the 10 UTC-emitting states with their capital IANA time zones', () => {
    expect(UTC_ROLL_CALL_TIMEZONES).toEqual({
      OH: 'America/New_York',
      RI: 'America/New_York',
      PA: 'America/New_York',
      WY: 'America/Denver',
      MT: 'America/Denver',
      ND: 'America/Chicago',
      OR: 'America/Los_Angeles',
      CA: 'America/Los_Angeles',
      UT: 'America/Denver',
      AR: 'America/Chicago',
    });
  });

  it.each([
    ['OH', '2026-03-19T01:30:00+00:00', '2026-03-18'],
    ['RI', '2026-03-19T02:15:00+00:00', '2026-03-18'],
    ['PA', '2026-03-19T03:45:00Z', '2026-03-18'],
    ['WY', '2026-02-20T04:10:00+00:00', '2026-02-19'],
    ['MT', '2026-04-15T05:30:00+00:00', '2026-04-14'],
    ['ND', '2026-04-15T04:30:00+00:00', '2026-04-14'],
    ['OR', '2026-05-10T06:30:00+00:00', '2026-05-09'],
    ['CA', '2026-05-10T03:00:00+00:00', '2026-05-09'],
    ['UT', '2026-03-04T05:59:59+00:00', '2026-03-03'],
    ['AR', '2026-03-19T04:15:00+00:00', '2026-03-18'],
  ])(
    'shifts evening UTC timestamp to local capital date for %s (%s -> %s)',
    (state, raw, expected) => {
      expect(resolveRollCallVoteDate(state, raw)).toEqual({ date: expected, shifted: true });
    },
  );

  it('handles DST transitions automatically for affected states', () => {
    // 04:30 UTC in OH: 23:30 EST (previous day) in winter vs 00:30 EDT (same day) in summer.
    expect(resolveRollCallVoteDate('OH', '2026-01-15T04:30:00+00:00')).toEqual({
      date: '2026-01-14',
      shifted: true,
    });
    expect(resolveRollCallVoteDate('OH', '2026-06-15T04:30:00+00:00')).toEqual({
      date: '2026-06-15',
      shifted: false,
    });
  });

  it('leaves daytime UTC timestamps in affected states on the same date with shifted: false', () => {
    expect(resolveRollCallVoteDate('OH', '2026-03-18T18:30:00+00:00')).toEqual({
      date: '2026-03-18',
      shifted: false,
    });
    expect(resolveRollCallVoteDate('CA', '2026-05-10T20:00:00Z')).toEqual({
      date: '2026-05-10',
      shifted: false,
    });
  });

  it('leaves Iowa (IA) UTC timestamps untouched', () => {
    expect(resolveRollCallVoteDate('IA', '2026-02-10T05:00:00+00:00')).toEqual({
      date: '2026-02-10',
      shifted: false,
    });
    expect(resolveRollCallVoteDate('IA', '2026-02-10T02:00:00+00:00')).toEqual({
      date: '2026-02-10',
      shifted: false,
    });
  });

  it.each(['NC', 'IN', 'KY', 'NH', 'OH'])(
    'leaves local-offset timestamps untouched for %s',
    (state) => {
      expect(resolveRollCallVoteDate(state, '2026-03-18T21:30:00-04:00')).toEqual({
        date: '2026-03-18',
        shifted: false,
      });
    },
  );

  it('leaves bare dates untouched for all states', () => {
    expect(resolveRollCallVoteDate('OH', '2026-03-18')).toEqual({
      date: '2026-03-18',
      shifted: false,
    });
    expect(resolveRollCallVoteDate('CA', '2026-03-18')).toEqual({
      date: '2026-03-18',
      shifted: false,
    });
    expect(resolveRollCallVoteDate('IA', '2026-03-18')).toEqual({
      date: '2026-03-18',
      shifted: false,
    });
  });

  it('returns null for missing or invalid dates', () => {
    expect(resolveRollCallVoteDate('OH', null)).toEqual({ date: null, shifted: false });
    expect(resolveRollCallVoteDate('OH', '')).toEqual({ date: null, shifted: false });
    expect(resolveRollCallVoteDate('OH', '2026-02-30T01:30:00+00:00')).toEqual({
      date: null,
      shifted: false,
    });
  });
});
