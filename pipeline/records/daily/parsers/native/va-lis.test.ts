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
import {
  classifyVoteAction,
  parseCommittees,
  parseHistory,
  parseMembers,
  parseRollCalls,
  parseVoteRows,
  vaFileUrl,
} from './va-lis.ts';

const VOTE = fixture('va-lis', 'VOTE-20261.csv');
const HISTORY = fixture('va-lis', 'HISTORY-20261.csv');
const MEMBERS = fixture('va-lis', 'Members-20261.csv');
const COMMITTEES = fixture('va-lis', 'Committees-20261.csv');

const DOCS: NativeDocument[] = [
  { url: vaFileUrl('20261', 'VOTE.CSV'), body: VOTE },
  { url: vaFileUrl('20261', 'HISTORY.CSV'), body: HISTORY },
  { url: vaFileUrl('20261', 'Members.csv'), body: MEMBERS },
  { url: vaFileUrl('20261', 'Committees.csv'), body: COMMITTEES },
];

const MEMBER_LIST = [...parseMembers(MEMBERS).values()];

function context(extra: Partial<FixtureContextInput> = {}) {
  return fixtureContext({
    chambers: { 'va-house': LOWER, 'va-senate': UPPER },
    session: { id: SESSION, identifier: '2026', start: '2026-01-14', end: '2026-04-22' },
    bills: ['HB 1', 'HB 2', 'HB 43', 'HB 62', 'HB 128', 'HB 183', 'HB 248', 'HB 887', 'SB 306'],
    names: MEMBER_LIST.map((m) => ({ orgId: m.chamber === 'H' ? LOWER : UPPER, name: m.name })),
    ...extra,
  });
}

describe('va-lis files', () => {
  it('reads the members, the committees, the vote rows and the actions', () => {
    const members = parseMembers(MEMBERS);
    expect(members.size).toBe(148);
    expect(members.get('H0386')).toEqual({ chamber: 'H', name: 'Jessica L. Anderson' });
    const committees = parseCommittees(COMMITTEES);
    expect(committees.size).toBe(25);
    expect(committees.get('H14')).toEqual({ chamber: 'H', name: 'Labor and Commerce' });
    expect(committees.get('S02')).toEqual({ chamber: 'S', name: 'Commerce and Labor' });
    expect(committees.get('S13')).toEqual({ chamber: 'S', name: 'Courts of Justice' });
    expect(() => parseCommittees('CHAMBER,OTHER\nH,Foo\n')).toThrow(OwnSiteFormatError);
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
    expect(rows.get('H14V2610034')).toHaveLength(22);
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

  it('classifies floor, committee, subcommittee, bill-number and empty-refid actions accurately', () => {
    expect(
      classifyVoteAction({
        billId: 'HB1',
        date: '2026-02-03',
        description: 'H Read third time and passed House (64-Y 34-N 0-A)',
        refid: '2619916',
      }),
    ).toEqual({ venue: 'floor', chamber: 'H', committeeCode: null, isSubcommittee: false });

    expect(
      classifyVoteAction({
        billId: 'HB1',
        date: '2026-03-04',
        description: 'S Passed Senate (21-Y 19-N 0-A)',
        refid: 'SV899',
      }),
    ).toEqual({ venue: 'floor', chamber: 'S', committeeCode: null, isSubcommittee: false });

    expect(
      classifyVoteAction({
        billId: 'HB1',
        date: '2026-01-20',
        description: 'H Reported from Labor and Commerce and referred to Appropriations (15-Y 7-N)',
        refid: 'H14V2610034',
      }),
    ).toEqual({ venue: 'committee', chamber: 'H', committeeCode: 'H14', isSubcommittee: false });

    expect(
      classifyVoteAction({
        billId: 'HB1',
        date: '2026-02-23',
        description:
          'S Reported from Commerce and Labor and rereferred to Finance and Appropriations (8-Y 5-N)',
        refid: 'S2V1869',
      }),
    ).toEqual({ venue: 'committee', chamber: 'S', committeeCode: 'S02', isSubcommittee: false });

    expect(
      classifyVoteAction({
        billId: 'HB2',
        date: '2026-01-20',
        description: 'H Subcommittee recommends reporting with substitute (7-Y 2-N)',
        refid: 'H14003V2610048',
      }),
    ).toEqual({ venue: 'committee', chamber: 'H', committeeCode: 'H14', isSubcommittee: true });

    expect(
      classifyVoteAction({
        billId: 'SB1',
        date: '2026-01-20',
        description: 'S Subcommittee recommends reporting (4-Y 1-N)',
        refid: 'S04001V99',
      }),
    ).toEqual({ venue: 'committee', chamber: 'S', committeeCode: 'S04', isSubcommittee: true });

    // Bill-number refids on incorporation actions are committee votes, never floor votes.
    expect(
      classifyVoteAction({
        billId: 'SB16',
        date: '2026-02-12',
        description: 'S Incorporated by Education and Health (SB200-VanValkenburg) (14-Y 0-N)',
        refid: 'SB200',
      }),
    ).toEqual({ venue: 'committee', chamber: 'S', committeeCode: null, isSubcommittee: false });

    // Empty refids on floor actions stay classified as floor votes, never committee votes.
    expect(
      classifyVoteAction({
        billId: 'HB1384',
        date: '2026-01-29',
        description: 'S Passed Senate (21-Y 19-N 0-A)',
        refid: '',
      }),
    ).toEqual({ venue: 'floor', chamber: 'S', committeeCode: null, isSubcommittee: false });
    expect(
      classifyVoteAction({
        billId: 'HB187',
        date: '2026-02-25',
        description: 'S Defeated by Senate (25-Y 15-N 0-A)',
        refid: '',
      }),
    ).toEqual({ venue: 'floor', chamber: 'S', committeeCode: null, isSubcommittee: false });
    expect(
      classifyVoteAction({
        billId: 'SB823',
        date: '2026-03-12',
        description: 'H House insisted on substitute (0-Y 40-N 0-A)',
        refid: '',
      }),
    ).toEqual({ venue: 'floor', chamber: 'H', committeeCode: null, isSubcommittee: false });
  });
});

describe('va-lis roll calls', () => {
  it('reads floor and committee votes distinctly, resolving committee names from Committees.csv', () => {
    const result = parseRollCalls(DOCS, context());
    expect(
      result.rollCalls.map((rc) => [
        rc.venue,
        rc.committeeName ?? null,
        rc.bodyKey,
        rc.voteDate,
        rc.billIdentifier,
        rc.motionText,
      ]),
    ).toEqual([
      [
        'committee',
        'Labor and Commerce',
        'va-house',
        '2026-01-20',
        'HB 1',
        'Labor and Commerce: Reported from Labor and Commerce and referred to Appropriations',
      ],
      ['floor', null, 'va-house', '2026-02-03', 'HB 1', 'Read third time and passed House'],
      ['floor', null, 'va-senate', '2026-03-04', 'HB 1', 'Passed Senate'],
      [
        'floor',
        null,
        'va-house',
        '2026-04-22',
        'HB 2',
        "House concurred in Governor's recommendation",
      ],
      [
        'floor',
        null,
        'va-senate',
        '2026-04-22',
        'HB 2',
        "Senate concurred in Governor's recommendation",
      ],
    ]);
    // Every stated tally equals the members the vote row lists under it.
    expect(result.reports).toEqual([]);
    expect(result.counts['tally_mismatch']).toBeUndefined();
    expect(result.counts['committee_skipped']).toBeUndefined();
    expect(result.counts['committee_roll_calls']).toBe(1);
    expect(result.counts['floor_roll_calls']).toBe(4);
    expect(result.counts['roll_calls']).toBe(5);
    // 4 floor actions + 6 committee/subcommittee actions in HISTORY-20261 lack rows in VOTE-20261.
    expect(result.counts['floor_vote_row_missing']).toBe(4);
    expect(result.counts['committee_vote_row_missing']).toBe(6);
    expect(result.counts['vote_row_missing']).toBe(10);

    const [committee, house, senate, , senateGov] = result.rollCalls.map((rc) => rc.voteEventId);
    expect(countsOf(result, committee)).toEqual([
      ['yes', '15'],
      ['no', '7'],
      ['abstain', '0'],
      ['not voting', '0'],
    ]);
    expect(optionsOf(result, committee)).toEqual({ yes: 15, no: 7 });
    expect(result.rows.opencivicdata_voteevent[0]).toEqual({
      id: committee,
      motion_text:
        'Labor and Commerce: Reported from Labor and Commerce and referred to Appropriations',
      motion_classification: '{committee-passage}',
      start_date: '2026-01-20',
      result: 'pass',
      organization_id: LOWER,
      legislative_session_id: SESSION,
      bill_id: fixtureBill(1),
    });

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
    expect(result.rows.opencivicdata_voteevent[2]).toEqual({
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
    expect(result.counts['members_linked']).toBe(22 + 100 + 40 + 100 + 40);
    for (const vote of result.rows.opencivicdata_personvote) expect(vote['voter_name']).toBeNull();
  });

  it('handles subcommittees under parent committee, Senate 1-digit codes, 3-part tallies, block votes, untallied votes, voice votes, and non-standard refids', () => {
    // Sanitized real 20261 rows covering every committee/subcommittee and trap shape.
    const historyBody = [
      'Bill_id,History_date,History_description,History_refid',
      '"HB2","1/20/2026","H Subcommittee recommends reporting with substitute (7-Y 2-N)","H14003V2610048"',
      '"HB1","2/23/2026","S Reported from Commerce and Labor and rereferred to Finance and Appropriations (8-Y 5-N)","S2V1869"',
      '"HB43","2/18/2026","S Reported from Courts of Justice (10-Y 3-N 1-A)","S13V1709"',
      '"HB62","2/23/2026","S Reported from Local Government (14-Y 0-N)","S7V1836"',
      '"HB248","2/23/2026","S Reported from Local Government (14-Y 0-N)","S7V1836"',
      '"HB887","2/23/2026","S Reported from Local Government (14-Y 0-N)","S7V1836"',
      '"HB183","1/21/2026","H Subcommittee recommends reporting with substitute ","H02001V2610096"',
      '"HB26","2/5/2026","H Reported from Courts of Justice with substitute and referred to Appropriations (14-Y 6-N)","H08V2610807"',
      '"HB26","2/5/2026","H Referred to Committee on Appropriations","H08V2610807"',
      '"HJ16","2/27/2026","S Reported from Rules (Voice Vote)","S10V33"',
      '"HB128","1/23/2026","H Subcommittee recommends reporting (10-Y 0-N)","H08001V2610369"',
      '"SB306","1/22/2026","S Passed by indefinitely in Transportation (6-Y 9-N)","S11V515"',
      '"SB16","2/12/2026","S Incorporated by Education and Health (SB200-VanValkenburg)  (14-Y 0-N)","SB200"',
      '"HB1384","1/29/2026","S Passed Senate (21-Y 19-N 0-A)",""',
      '"HB187","2/25/2026","S Defeated by Senate (25-Y 15-N 0-A)",""',
    ].join('\n');

    const voteBody = [
      '"10458X"',
      '"H14003V2610048","H0056","N","H0231","N","H0269","Y","H0336","Y","H0344","Y","H0348","Y","H0353","Y","H0360","Y","H0397","Y"',
      '"S2V1869","S0019","Y","S0062","Y","S0067","Y","S0068","N","S0069","N","S0078","N","S0080","X","S0082","X","S0096","N","S0098","Y","S0100","Y","S0105","N","S0106","Y","S0113","Y","S0114","Y"',
      '"S13V1709","S0062","Y","S0068","N","S0069","N","S0078","Y","S0082","A","S0086","Y","S0099","N","S0100","Y","S0105","Y","S0106","Y","S0114","X","S0115","Y","S0117","Y","S0125","Y","S0127","Y"',
      '"S7V1836","S0082","Y","S0088","X","S0098","Y","S0099","Y","S0112","Y","S0115","Y","S0119","Y","S0120","Y","S0124","Y","S0126","Y","S0129","Y","S0130","Y","S0132","Y","S0133","Y","S0135","Y"',
      '"H02001V2610096","H0212","Y","H0281","Y","H0327","Y"',
      '"H08V2610807","H0056","N","H0108","Y","H0124","N","H0136","N","H0173","Y","H0207","Y","H0208","Y","H0212","Y","H0219","Y","H0224","N","H0227","Y","H0231","N","H0238","N","H0239","Y","H0264","Y","H0266","Y","H0267","Y","H0269","Y","H0281","Y","H0284","Y","H0285","X","H0294","X"',
      '"S10V33","S0019","X","S0062","X","S0067","X","S0069","X","S0080","X","S0086","X","S0098","X","S0100","X","S0101","X","S0111","X","S0113","X","S0114","X","S0115","X","S0118","X","S0129","X"',
      '"H08001V2610369","H0108","Y","H0219","Y","H0294","Y","H0348","Y","H0354","Y","H0356","Y","H0357","Y","H0366","Y","H0396","Y","H0401","Y","H0402","Y"',
      '"S11V515","S0080","Y","S0096","N","S0099","N","S0101","N","S0106","N","S0112","N","S0114","Y","S0115","N","S0119","N","S0124","Y","S0126","Y","S0131","N","S0132","N","S0133","Y","S0134","Y"',
    ].join('\n');

    const result = parseRollCalls(
      [
        { url: vaFileUrl('20261', 'VOTE.CSV'), body: voteBody },
        { url: vaFileUrl('20261', 'HISTORY.CSV'), body: historyBody },
        { url: vaFileUrl('20261', 'Members.csv'), body: MEMBERS },
        { url: vaFileUrl('20261', 'Committees.csv'), body: COMMITTEES },
      ],
      context(),
    );

    expect(
      result.rollCalls.map((rc) => [
        rc.venue,
        rc.committeeName,
        rc.billIdentifier,
        rc.motionText,
        rc.heldBack ?? false,
      ]),
    ).toEqual([
      [
        'committee',
        'Labor and Commerce',
        'HB 2',
        'Labor and Commerce: Subcommittee recommends reporting with substitute',
        false,
      ],
      [
        'committee',
        'Commerce and Labor',
        'HB 1',
        'Commerce and Labor: Reported from Commerce and Labor and rereferred to Finance and Appropriations',
        false,
      ],
      [
        'committee',
        'Courts of Justice',
        'HB 43',
        'Courts of Justice: Reported from Courts of Justice',
        false,
      ],
      [
        'committee',
        'Local Government',
        'HB 62',
        'Local Government: Reported from Local Government',
        false,
      ],
      [
        'committee',
        'Local Government',
        'HB 248',
        'Local Government: Reported from Local Government',
        false,
      ],
      [
        'committee',
        'Local Government',
        'HB 887',
        'Local Government: Reported from Local Government',
        false,
      ],
      [
        'committee',
        'Appropriations',
        'HB 183',
        'Appropriations: Subcommittee recommends reporting with substitute',
        false,
      ],
      [
        'committee',
        'Courts of Justice',
        'HB 26',
        'Courts of Justice: Reported from Courts of Justice with substitute and referred to Appropriations',
        false,
      ],
      [
        'committee',
        'Courts of Justice',
        'HB 128',
        'Courts of Justice: Subcommittee recommends reporting',
        true,
      ],
      [
        'committee',
        'Transportation',
        'SB 306',
        'Transportation: Passed by indefinitely in Transportation',
        false,
      ],
    ]);

    // Every emitted row is tagged with `{committee-passage}` apart from floor votes.
    for (const ev of result.rows.opencivicdata_voteevent) {
      expect(ev['motion_classification']).toBe('{committee-passage}');
    }
    // 3-part committee tally with abstention (HB 43, S13V1709).
    const courtsId = result.rollCalls[2]?.voteEventId;
    expect(countsOf(result, courtsId)).toEqual([
      ['yes', '10'],
      ['no', '3'],
      ['abstain', '1'],
      ['not voting', '1'],
    ]);
    // Untallied subcommittee vote (HB 183, H02001V2610096) derives counts from VOTE.CSV.
    const appropSubId = result.rollCalls[6]?.voteEventId;
    expect(countsOf(result, appropSubId)).toEqual([
      ['yes', '3'],
      ['no', '0'],
      ['abstain', '0'],
      ['not voting', '0'],
    ]);
    // "Passed by indefinitely" with 6-Y 9-N resolves to fail, not pass.
    expect(result.rows.opencivicdata_voteevent[9]?.['result']).toBe('fail');
    // Real upstream LIS tally mismatch (10 stated vs 11 listed) is reported and held back.
    expect(result.reports).toEqual([
      {
        voteEventId: result.rollCalls[8]?.voteEventId,
        sourceUrl: 'https://lis.blob.core.windows.net/lisfiles/20261/VOTE.CSV',
        reason: 'tally_mismatch',
        detail: 'yes stated 10 listed 11',
      },
    ]);
    // Voice vote skipped; bill-number refid counted as committee missing; empty refids as floor missing.
    expect(result.counts['voice_vote_skipped']).toBe(1);
    expect(result.counts['committee_vote_row_missing']).toBe(1);
    expect(result.counts['floor_vote_row_missing']).toBe(2);
    expect(result.counts['subcommittee_roll_calls']).toBe(3);
    expect(result.counts['committee_roll_calls']).toBe(7);
    expect(result.counts['committee_name_missing']).toBeUndefined();
  });

  it('reports a stated tally that differs from the members listed', () => {
    // One Senate yea of SV899 turned into a nay: the action still states 21-Y 19-N.
    const changed = VOTE.replace(/^("SV899",(?:"[^"]*",)*?"S\d+",)"Y"/mu, '$1"N"');
    expect(changed).not.toBe(VOTE);
    const docs = DOCS.map((doc) => (doc.body === VOTE ? { ...doc, body: changed } : doc));
    const result = parseRollCalls(docs, context());
    expect(result.reports).toEqual([
      {
        voteEventId: result.rollCalls[2]?.voteEventId,
        sourceUrl: 'https://lis.blob.core.windows.net/lisfiles/20261/VOTE.CSV',
        reason: 'tally_mismatch',
        detail: 'yes stated 21 listed 20; no stated 19 listed 20',
      },
    ]);
  });

  it('leaves out roll calls before the from day, of an unknown chamber, and unlinked names', () => {
    const late = parseRollCalls(DOCS, context({ from: '2026-04-01' }));
    expect(late.rollCalls.map((rc) => rc.voteDate)).toEqual(['2026-04-22', '2026-04-22']);
    expect(late.counts['before_from']).toBe(3);
    const houseOnly = parseRollCalls(DOCS, context({ chambers: { 'va-house': LOWER } }));
    expect(houseOnly.rollCalls.map((rc) => rc.bodyKey)).toEqual([
      'va-house',
      'va-house',
      'va-house',
    ]);
    expect(houseOnly.counts['chamber_unknown']).toBe(2);
    const skip = parseRollCalls(DOCS, context({ skip: ['Jessica L. Anderson'] }));
    expect(skip.counts['members_unmatched']).toBe(2);
  });

  it('keeps committee votes classified when Committees.csv is absent without inventing names', () => {
    const result = parseRollCalls(DOCS.slice(0, 3), context());
    expect(result.rollCalls).toHaveLength(5);
    expect(result.rollCalls[0]?.venue).toBe('committee');
    expect(result.rollCalls[0]?.committeeName).toBeNull();
    expect(result.rollCalls[0]?.motionText).toBe(
      'Reported from Labor and Commerce and referred to Appropriations',
    );
    expect(result.rows.opencivicdata_voteevent[0]?.['motion_classification']).toBe(
      '{committee-passage}',
    );
    expect(result.counts['committee_name_missing']).toBe(1);
  });

  it('refuses a set without its three required files, or files of two sessions', () => {
    expect(() => parseRollCalls(DOCS.slice(0, 2), context())).toThrow(OwnSiteFormatError);
    const mixed = [...DOCS.slice(0, 2), { url: vaFileUrl('20262', 'Members.csv'), body: MEMBERS }];
    expect(() => parseRollCalls(mixed, context())).toThrow(OwnSiteFormatError);
    const mixedCommittees = [
      ...DOCS.slice(0, 3),
      { url: vaFileUrl('20262', 'Committees.csv'), body: COMMITTEES },
    ];
    expect(() => parseRollCalls(mixedCommittees, context())).toThrow(OwnSiteFormatError);
  });
});
