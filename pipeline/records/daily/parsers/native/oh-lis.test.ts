import { describe, expect, it } from 'vitest';
import { NameIndex, OwnSiteFormatError } from '../common.ts';
import type { NativeContext } from './common.ts';
import {
  ohBillActionsUrl,
  ohLegislationListUrl,
  ohLegislatorsUrl,
  parseOhLegislationList,
  parseRollCalls,
} from './oh-lis.ts';

const HOUSE_ORG = 'ocd-organization/00000000-0000-4000-8000-000000000101';
const SENATE_ORG = 'ocd-organization/00000000-0000-4000-8000-000000000102';
const REP_A = 'ocd-person/00000000-0000-4000-8000-000000000201';
const REP_B = 'ocd-person/00000000-0000-4000-8000-000000000202';
const SEN_A = 'ocd-person/00000000-0000-4000-8000-000000000203';

function makeContext(from?: string): NativeContext {
  const names = new NameIndex({
    dumpLinks: [],
    aliases: [],
    memberships: new Map([
      [REP_A, [{ orgId: HOUSE_ORG, start: '2027-01-04', end: null }]],
      [REP_B, [{ orgId: HOUSE_ORG, start: '2027-01-04', end: null }]],
      [SEN_A, [{ orgId: SENATE_ORG, start: '2027-01-04', end: null }]],
    ]),
    roster: [
      {
        personId: REP_A,
        orgId: HOUSE_ORG,
        name: 'Alex Rivera',
        givenName: 'Alex',
        familyName: 'Rivera',
        district: '14',
        party: 'R',
      },
      {
        personId: REP_B,
        orgId: HOUSE_ORG,
        name: 'Jordan Patel',
        givenName: 'Jordan',
        familyName: 'Patel',
        district: '22',
        party: 'D',
      },
      {
        personId: SEN_A,
        orgId: SENATE_ORG,
        name: 'Casey Brooks',
        givenName: 'Casey',
        familyName: 'Brooks',
        district: '7',
        party: 'R',
      },
    ],
  });
  return {
    chambers: { 'oh-house': HOUSE_ORG, 'oh-senate': SENATE_ORG },
    sessions: [{ id: 'sess-137', identifier: '137', start: '2027-01-04', end: '2028-12-31' }],
    bills: new Map([['sess-137|HB 1', 'ocd-bill/00000000-0000-4000-8000-000000000301']]),
    names,
    ...(from === undefined ? {} : { from }),
  };
}

describe('oh-lis native roll-call parser', () => {
  it('parses floor and committee roll calls with legislators LPID mapping and sorts legislation slugs by revno', () => {
    const slugs = parseOhLegislationList(
      JSON.stringify([
        { number: 'hb1', revno: 100 },
        { number: 'sb4', revno: 250 },
        { number: 'hb1', revno: 50 },
      ]),
    );
    expect(slugs).toEqual(['sb4', 'hb1']);

    const legDoc = {
      url: ohLegislatorsUrl(137),
      body: JSON.stringify([
        {
          lpid: 'rep_rivera_alex_1',
          displayname: 'Alex Rivera',
          firstname: 'Alex',
          lastname: 'Rivera',
          district: '14',
          party: 'party_republican_1',
        },
        {
          lpid: 'rep_patel_jordan_1',
          displayname: 'Jordan Patel',
          firstname: 'Jordan',
          lastname: 'Patel',
          district: '22',
          party: 'party_democrat_1',
        },
      ]),
    };

    const actionsDoc = {
      url: ohBillActionsUrl(137, 'hb1'),
      body: JSON.stringify([
        {
          revno: 901,
          chamber: 'House',
          occurred: '2027-01-12T15:10:00-05:00',
          action_code: 'pass_300',
          action: 'Passed',
          description: 'Passed',
          cmte_name: null,
          committee: '',
          yeas: ['rep_rivera_alex_1'],
          nays: ['rep_patel_jordan_1'],
          result: 'Passed',
        },
        {
          revno: 902,
          chamber: 'Senate',
          occurred: '2027-01-14T11:00:00-05:00',
          action_code: 'cmte_400',
          action: 'Reported',
          cmte_name: 'Finance',
          committee: 'Finance',
          // Fallback LPID decoding when legislator was absent from legislators/
          yeas: ['sen_brooks_casey_1'],
          nays: [],
          result: 'Passed',
        },
        {
          revno: 903,
          chamber: 'House',
          occurred: '2027-01-05T10:00:00-05:00',
          action: 'Introduced',
        },
      ]),
    };

    const result = parseRollCalls([legDoc, actionsDoc], makeContext('2027-01-10'));
    expect(result.rollCalls).toHaveLength(2);
    expect(result.rollCalls[0]).toMatchObject({
      bodyKey: 'oh-house',
      voteDate: '2027-01-12',
      billIdentifier: 'HB 1',
      motionText: 'Passed',
      venue: 'floor',
      sourceUrl: ohBillActionsUrl(137, 'hb1'),
    });
    expect(result.rollCalls[1]).toMatchObject({
      bodyKey: 'oh-senate',
      voteDate: '2027-01-14',
      billIdentifier: 'HB 1',
      motionText: 'Finance: Reported',
      venue: 'committee',
      committeeName: 'Finance',
    });
    expect(result.rows.opencivicdata_personvote).toHaveLength(3);
    expect(result.reports).toEqual([]);
  });

  it('skips documents on non-official hosts and throws OwnSiteFormatError on invalid JSON', () => {
    const skipped = parseRollCalls(
      [
        {
          url: 'https://unofficial.example.org/api/v2/general_assembly_137/legislation/hb1/actions/',
          body: '[]',
        },
      ],
      makeContext(),
    );
    expect(skipped.rollCalls).toHaveLength(0);
    expect(skipped.counts['unofficial_host_skipped']).toBe(1);

    expect(() =>
      parseRollCalls([{ url: ohBillActionsUrl(137, 'hb1'), body: 'not-json' }], makeContext()),
    ).toThrow(OwnSiteFormatError);
    expect(ohLegislationListUrl(137)).toBe(
      'https://search-prod.lis.state.oh.us/api/v2/general_assembly_137/legislation/',
    );
  });
});
