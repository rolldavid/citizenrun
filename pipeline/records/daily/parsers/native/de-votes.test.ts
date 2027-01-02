import { describe, expect, it } from 'vitest';
import { OwnSiteFormatError } from '../common.ts';
import {
  DE_VOTES_PARSER_ID,
  deRollCallListBody,
  deRollCallVoteUrl,
  parseDeRollCallList,
  parseRollCalls,
} from './de-votes.ts';
import { nativeContext, syntheticRoster } from './native.test-helpers.ts';

const LIST_JSON = JSON.stringify({
  Data: [
    { RollCallId: 60001, TakenAtDateTime: '/Date(1800028800000)/' },
    { RollCallId: 59990, TakenAtDateTime: '/Date(1700000000000)/' },
  ],
  Total: 2,
});

const HOUSE_VOTE_JSON = JSON.stringify({
  Success: true,
  Model: {
    RollCallId: 60001,
    LegislationDisplayName: 'SB 10',
    ChamberName: 'House',
    TakenAtDateTime: '1/15/27 02:30 PM',
    RollCallStatus: 'Passed',
    RollCallVoteType: 'SM',
    YesVoteCount: 2,
    NoVoteCount: 1,
    NotVotingCount: 0,
    ConflictVoteCount: 0,
    AbsentVoteCount: 1,
    AssemblyMemberVotes: [
      { ShortName: 'Rivers', SelectVoteTypeCode: 'Y' },
      { ShortName: 'Mercer', SelectVoteTypeCode: 'Y' },
      { ShortName: 'Hale', SelectVoteTypeCode: 'N' },
      { ShortName: 'Quinn', SelectVoteTypeCode: 'A' },
    ],
  },
});

function deCtx() {
  const roster = syntheticRoster('de', {
    'de-house': [
      { id: 'h1', name: 'Morgan Rivers', familyName: 'Rivers', district: '1' },
      { id: 'h2', name: 'Casey Mercer', familyName: 'Mercer', district: '2' },
      { id: 'h3', name: 'Taylor Hale', familyName: 'Hale', district: '3' },
      { id: 'h4', name: 'Avery Quinn', familyName: 'Quinn', district: '4' },
    ],
  });
  return nativeContext({
    roster,
    sessions: [{ id: 'sess-154', identifier: '154', start: '2027-01-12', end: '2028-06-30' }],
    bills: new Map([['sess-154|SB 10', 'ocd-bill/de-sb-10']]),
  });
}

describe('de-votes native parser', () => {
  it('builds POST bodies and filters listed roll calls by from date', () => {
    expect(deRollCallListBody(154, 2, 1, 50)).toContain('assemblyId=154&chamberId=2');
    const list = parseDeRollCallList(LIST_JSON, '2027-01-01');
    expect(list.total).toBe(2);
    expect(list.items.map((i) => i.rollCallId)).toEqual([60001]);
  });

  it('parses roll-call vote JSON and verifies stated tallies', () => {
    const res = parseRollCalls([{ url: deRollCallVoteUrl(60001), body: HOUSE_VOTE_JSON }], deCtx());
    expect(DE_VOTES_PARSER_ID).toBe('de-votes');
    expect(res.reports).toEqual([]);
    expect(res.rows.opencivicdata_voteevent).toHaveLength(1);
    expect(res.rows.opencivicdata_personvote).toHaveLength(4);
  });

  it('flags tally mismatches and skips unofficial hosts', () => {
    const bad = HOUSE_VOTE_JSON.replace('"YesVoteCount":2', '"YesVoteCount":5');
    const res = parseRollCalls(
      [
        { url: 'https://mirror.example.com/vote/60001', body: HOUSE_VOTE_JSON },
        { url: deRollCallVoteUrl(60001), body: bad },
      ],
      deCtx(),
    );
    expect(res.counts['unofficial_host_skipped']).toBe(1);
    expect(res.reports).toHaveLength(1);
    expect(res.reports[0]?.reason).toBe('tally_mismatch');
  });

  it('throws OwnSiteFormatError on invalid JSON', () => {
    expect(() =>
      parseRollCalls([{ url: deRollCallVoteUrl(60001), body: '{bad' }], deCtx()),
    ).toThrow(OwnSiteFormatError);
  });
});
