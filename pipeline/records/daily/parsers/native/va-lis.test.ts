import { describe, expect, it } from 'vitest';
import { OwnSiteFormatError } from '../common.ts';
import type { NativeDocument } from './common.ts';
import {
  LOWER,
  SESSION,
  UPPER,
  countsOf,
  fixture,
  fixtureBill,
  fixtureContext,
  optionsOf,
} from './native.fixtures.ts';
import type { FixtureContextInput } from './native.fixtures.ts';
import { parseHistory, parseMembers, parseRollCalls, parseVoteRows, vaFileUrl } from './va-lis.ts';

const VOTE = fixture('va-lis', 'VOTE-20261.csv');
const HISTORY = fixture('va-lis', 'HISTORY-20261.csv');
const MEMBERS = fixture('va-lis', 'Members-20261.csv');

const DOCS: NativeDocument[] = [
  { url: vaFileUrl('20261', 'VOTE.CSV'), body: VOTE },
  { url: vaFileUrl('20261', 'HISTORY.CSV'), body: HISTORY },
  { url: vaFileUrl('20261', 'Members.csv'), body: MEMBERS },
];

const MEMBER_LIST = [...parseMembers(MEMBERS).values()];

function context(extra: Partial<FixtureContextInput> = {}) {
  return fixtureContext({
    chambers: { 'va-house': LOWER, 'va-senate': UPPER },
    session: { id: SESSION, identifier: '2026', start: '2026-01-14', end: '2026-04-22' },
    bills: ['HB 1', 'HB 2'],
    names: MEMBER_LIST.map((m) => ({ orgId: m.chamber === 'H' ? LOWER : UPPER, name: m.name })),
    ...extra,
  });
}

describe('va-lis files', () => {
  it('reads the members, the vote rows and the actions', () => {
    const members = parseMembers(MEMBERS);
    expect(members.size).toBe(148);
    expect(members.get('H0386')).toEqual({ chamber: 'H', name: 'Jessica L. Anderson' });
    const rows = parseVoteRows(VOTE);
    expect([...rows.keys()]).toEqual([
      '26111325',
      '2619916',
      'H14V2610034',
      'SV1590',
      'SV899',
      'VSV999',
    ]);
    expect(rows.get('2619916')).toHaveLength(100);
    expect(rows.get('SV899')).toHaveLength(40);
    expect(rows.get('VSV999')).toEqual([]);
    const actions = parseHistory(HISTORY);
    expect(actions[0]).toEqual({
      billId: 'HB1',
      date: '2025-11-17',
      description: 'H Prefiled and ordered printed; Offered 01-14-2026 26101997D',
      refid: '26101997D',
    });
  });
});

describe('va-lis roll calls', () => {
  it('reads each floor vote with a vote row, its tally reconciling with the members listed', () => {
    const result = parseRollCalls(DOCS, context());
    expect(
      result.rollCalls.map((rc) => [rc.bodyKey, rc.voteDate, rc.billIdentifier, rc.motionText]),
    ).toEqual([
      ['va-house', '2026-02-03', 'HB 1', 'Read third time and passed House'],
      ['va-senate', '2026-03-04', 'HB 1', 'Passed Senate'],
      ['va-house', '2026-04-22', 'HB 2', "House concurred in Governor's recommendation"],
      ['va-senate', '2026-04-22', 'HB 2', "Senate concurred in Governor's recommendation"],
    ]);
    // Every stated tally equals the members the vote row lists under it.
    expect(result.reports).toEqual([]);
    expect(result.counts['tally_mismatch']).toBeUndefined();
    // The committee votes are left out; the floor votes whose row the excerpt lacks are counted.
    expect(result.counts['committee_skipped']).toBe(7);
    expect(result.counts['vote_row_missing']).toBe(4);
    expect(result.counts['roll_calls']).toBe(4);

    const [house, senate, , senateGov] = result.rollCalls.map((rc) => rc.voteEventId);
    expect(countsOf(result, house)).toEqual([
      ['yes', '64'],
      ['no', '34'],
      ['abstain', '0'],
      ['not voting', '2'],
    ]);
    expect(optionsOf(result, house)).toEqual({ yes: 64, no: 34, 'not voting': 2 });
    expect(countsOf(result, senate)).toEqual([
      ['yes', '21'],
      ['no', '19'],
      ['abstain', '0'],
      ['not voting', '0'],
    ]);
    expect(optionsOf(result, senate)).toEqual({ yes: 21, no: 19 });
    expect(optionsOf(result, senateGov)).toEqual({ yes: 21, no: 17, 'not voting': 2 });
    expect(result.rows.opencivicdata_voteevent[1]).toEqual({
      id: senate,
      motion_text: 'Passed Senate',
      motion_classification: '{}',
      start_date: '2026-03-04',
      result: 'pass',
      organization_id: UPPER,
      legislative_session_id: SESSION,
      bill_id: fixtureBill(1),
    });
    expect(new Set(result.rows.opencivicdata_votesource.map((s) => s['url']))).toEqual(
      new Set(['https://lis.blob.core.windows.net/lisfiles/20261/VOTE.CSV']),
    );
    expect(result.counts['members_linked']).toBe(100 + 40 + 100 + 40);
    for (const vote of result.rows.opencivicdata_personvote) expect(vote['voter_name']).toBeNull();
  });

  it('reports a stated tally that differs from the members listed', () => {
    // One Senate yea of SV899 turned into a nay: the action still states 21-Y 19-N.
    const changed = VOTE.replace(/^("SV899",(?:"[^"]*",)*?"S\d+",)"Y"/mu, '$1"N"');
    expect(changed).not.toBe(VOTE);
    const docs = DOCS.map((doc) => (doc.body === VOTE ? { ...doc, body: changed } : doc));
    const result = parseRollCalls(docs, context());
    expect(result.reports).toEqual([
      {
        voteEventId: result.rollCalls[1]?.voteEventId,
        sourceUrl: 'https://lis.blob.core.windows.net/lisfiles/20261/VOTE.CSV',
        reason: 'tally_mismatch',
        detail: 'yes stated 21 listed 20; no stated 19 listed 20',
      },
    ]);
  });

  it('leaves out roll calls before the from day, of an unknown chamber, and unlinked names', () => {
    const late = parseRollCalls(DOCS, context({ from: '2026-04-01' }));
    expect(late.rollCalls.map((rc) => rc.voteDate)).toEqual(['2026-04-22', '2026-04-22']);
    expect(late.counts['before_from']).toBe(2);
    const houseOnly = parseRollCalls(DOCS, context({ chambers: { 'va-house': LOWER } }));
    expect(houseOnly.rollCalls.map((rc) => rc.bodyKey)).toEqual(['va-house', 'va-house']);
    expect(houseOnly.counts['chamber_unknown']).toBe(2);
    const skip = parseRollCalls(DOCS, context({ skip: ['Jessica L. Anderson'] }));
    expect(skip.counts['members_unmatched']).toBe(2);
  });

  it('refuses a set without its three files, or files of two sessions', () => {
    expect(() => parseRollCalls(DOCS.slice(0, 2), context())).toThrow(OwnSiteFormatError);
    const mixed = [...DOCS.slice(0, 2), { url: vaFileUrl('20262', 'Members.csv'), body: MEMBERS }];
    expect(() => parseRollCalls(mixed, context())).toThrow(OwnSiteFormatError);
  });
});
