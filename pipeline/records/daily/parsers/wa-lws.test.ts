import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { RawMembership } from '../../openstates-build.ts';
import { NameIndex, OwnSiteFormatError, billKey } from './common.ts';
import type { DumpNameLink, OwnSiteContext } from './common.ts';
import {
  billsWithVotes,
  parseRollCalls,
  parseStatusChanges,
  rollCallsUrl,
  statusChangesUrl,
  waBiennium,
  waBill,
} from './wa-lws.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'wa-lws');
const ROLL_CALLS = readFileSync(join(FIXTURES, 'GetRollCalls-2025-26-1155.xml'), 'utf8');
const STATUS = readFileSync(
  join(FIXTURES, 'GetLegislativeStatusChangesByDateRange-2025-26-2026-03-05.xml'),
  'utf8',
);

// Fixture ids: the chambers, the session and the bill are named here, not read from a dump.
const HOUSE = 'ocd-organization/00000000-0000-4000-8000-000000000001';
const SENATE = 'ocd-organization/00000000-0000-4000-8000-000000000002';
const SESSION = '00000000-0000-4000-8000-000000000010';
const BILL = 'ocd-bill/00000000-0000-4000-8000-000000000020';
const fixturePerson = (n: number): string =>
  `ocd-person/00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** The roll call's member names and words, read from the fixture in the order it lists them. */
function membersOf(sequence: string): { name: string; word: string }[] {
  const start = ROLL_CALLS.indexOf(`<SequenceNumber>${sequence}</SequenceNumber>`);
  const end = ROLL_CALLS.indexOf('</RollCall>', start);
  const part = ROLL_CALLS.slice(start, end);
  return [...part.matchAll(/<Name>([^<]*)<\/Name>\s*<VOte>([^<]*)<\/VOte>/gu)].map((m) => ({
    name: m[1] ?? '',
    word: m[2] ?? '',
  }));
}

const SENATE_ROLL = membersOf('5');
const HOUSE_ROLL = membersOf('3');

/** Each member of the two roll calls linked to a fixture person serving in the chamber. */
function links(skip: readonly string[] = []): {
  dumpLinks: DumpNameLink[];
  memberships: Map<string, RawMembership[]>;
} {
  const dumpLinks: DumpNameLink[] = [];
  const memberships = new Map<string, RawMembership[]>();
  let n = 100;
  for (const [orgId, roll] of [
    [SENATE, SENATE_ROLL],
    [HOUSE, HOUSE_ROLL],
  ] as const) {
    for (const member of roll) {
      n += 1;
      if (skip.includes(member.name)) continue;
      const personId = fixturePerson(n);
      dumpLinks.push({ orgId, name: member.name, personId });
      memberships.set(personId, [{ orgId, start: '2025-01-13', end: null }]);
    }
  }
  return { dumpLinks, memberships };
}

function context(extra: Partial<OwnSiteContext> & { skip?: string[] } = {}): OwnSiteContext {
  const { skip, ...rest } = extra;
  return {
    url: rollCallsUrl('2025-26', 1155),
    chambers: { 'wa-house': HOUSE, 'wa-senate': SENATE },
    sessions: [{ id: SESSION, identifier: '2025-2026', start: '2025-01-13', end: '2026-03-12' }],
    bills: new Map([[billKey(SESSION, 'HB 1155'), BILL]]),
    names: new NameIndex({ ...links(skip ?? []), aliases: [] }),
    ...rest,
  };
}

describe('wa-lws roll calls', () => {
  it('reads every roll call of the bill with its tallies and options', () => {
    const result = parseRollCalls(ROLL_CALLS, context());
    expect(result.rollCalls.map((rc) => [rc.bodyKey, rc.voteDate, rc.motionText])).toEqual([
      ['wa-house', '2026-02-10', '3rd Reading & Final Passage (#1)'],
      ['wa-house', '2026-03-09', 'Final Passage as Amended by the Senate (#3)'],
      ['wa-senate', '2026-03-05', '3rd Reading & Final Passage as Amended by the Senate (#5)'],
    ]);
    const senate = result.rows.opencivicdata_voteevent[2];
    expect(senate).toEqual({
      id: result.rollCalls[2]?.voteEventId,
      motion_text: '3rd Reading & Final Passage as Amended by the Senate (#5)',
      motion_classification: '{}',
      start_date: '2026-03-05',
      result: 'pass',
      organization_id: SENATE,
      legislative_session_id: SESSION,
      bill_id: BILL,
    });
    const id = result.rollCalls[2]?.voteEventId;
    expect(
      result.rows.opencivicdata_votecount
        .filter((c) => c['vote_event_id'] === id)
        .map((c) => [c['option'], c['value']]),
    ).toEqual([
      ['yes', '30'],
      ['no', '19'],
      ['other', '0'],
    ]);
    // The House's final passage: 62 yeas, 33 nays, 3 excused, written as the dump writes it.
    const house = result.rollCalls[1]?.voteEventId;
    expect(
      result.rows.opencivicdata_votecount
        .filter((c) => c['vote_event_id'] === house)
        .map((c) => [c['option'], c['value']]),
    ).toEqual([
      ['yes', '62'],
      ['no', '33'],
      ['other', '3'],
    ]);
    expect(result.rows.opencivicdata_votesource.map((s) => s['url'])).toEqual([
      'https://wslwebservices.leg.wa.gov/legislationservice.asmx/GetRollCalls?billNumber=1155&biennium=2025-26',
      'https://wslwebservices.leg.wa.gov/legislationservice.asmx/GetRollCalls?billNumber=1155&biennium=2025-26',
      'https://wslwebservices.leg.wa.gov/legislationservice.asmx/GetRollCalls?billNumber=1155&biennium=2025-26',
    ]);

    // Options: Yea yes, Nay no, Excused other; each member once, linked to their fixture person.
    const senateVotes = result.rows.opencivicdata_personvote.filter(
      (v) => v['vote_event_id'] === id,
    );
    expect(senateVotes).toHaveLength(SENATE_ROLL.length);
    expect(senateVotes.filter((v) => v['option'] === 'yes')).toHaveLength(30);
    expect(senateVotes.filter((v) => v['option'] === 'no')).toHaveLength(19);
    const houseVotes = result.rows.opencivicdata_personvote.filter(
      (v) => v['vote_event_id'] === house,
    );
    expect(houseVotes.filter((v) => v['option'] === 'other')).toHaveLength(3);
    for (const vote of result.rows.opencivicdata_personvote) {
      expect(vote['voter_name']).toBeNull();
    }
    expect(result.reports).toEqual([]);
    expect(result.counts['roll_calls']).toBe(3);
  });

  it('keeps only the roll calls on or after `from`', () => {
    const result = parseRollCalls(ROLL_CALLS, context({ from: '2026-03-05' }));
    expect(result.rollCalls.map((rc) => rc.voteDate)).toEqual(['2026-03-09', '2026-03-05']);
    expect(result.counts['before_from']).toBe(1);
  });

  it('counts a member it cannot link and writes no row for them', () => {
    const missing = SENATE_ROLL[0]?.name ?? '';
    const result = parseRollCalls(ROLL_CALLS, context({ skip: [missing], from: '2026-03-05' }));
    const senate = result.rollCalls.find((rc) => rc.bodyKey === 'wa-senate')?.voteEventId;
    const written = result.rows.opencivicdata_personvote.filter(
      (v) => v['vote_event_id'] === senate,
    );
    expect(written).toHaveLength(SENATE_ROLL.length - 1);
    // The name is skipped on both chambers' lists it appears on.
    const onBoth = HOUSE_ROLL.some((m) => m.name === missing) ? 2 : 1;
    expect(result.counts['members_unmatched']).toBe(onBoth);
    // The tallies stay the service's.
    expect(
      result.rows.opencivicdata_votecount.find(
        (c) => c['vote_event_id'] === senate && c['option'] === 'yes',
      )?.['value'],
    ).toBe('30');
  });

  it('does not link a name to a person outside their service in the chamber', () => {
    const { dumpLinks, memberships } = links();
    const name = SENATE_ROLL[1]?.name ?? '';
    const person = dumpLinks.find((l) => l.orgId === SENATE && l.name === name)?.personId ?? '';
    memberships.set(person, [{ orgId: SENATE, start: '2025-01-13', end: '2026-03-04' }]);
    const result = parseRollCalls(
      ROLL_CALLS,
      context({
        from: '2026-03-05',
        names: new NameIndex({ dumpLinks, memberships, aliases: [] }),
      }),
    );
    expect(result.counts['members_unmatched']).toBe(1);
    expect(result.rows.opencivicdata_personvote.map((v) => v['voter_id'])).not.toContain(person);
  });

  it('reports a roll call whose stated tally differs from the votes listed', () => {
    const body = ROLL_CALLS.replace(
      '<YeaVotes>\n      <Count>30</Count>',
      '<YeaVotes>\n      <Count>31</Count>',
    );
    expect(body).not.toBe(ROLL_CALLS);
    const result = parseRollCalls(body, context({ from: '2026-03-05' }));
    const senate = result.rollCalls.find((rc) => rc.bodyKey === 'wa-senate');
    expect(result.reports).toEqual([
      {
        voteEventId: senate?.voteEventId,
        sourceUrl: rollCallsUrl('2025-26', 1155),
        reason: 'tally_mismatch',
        detail: 'yea stated 31 listed 30',
      },
    ]);
    expect(result.counts['tally_mismatch']).toBe(1);
  });

  it('leaves out a roll call of an unknown chamber or session, and counts an unknown bill', () => {
    expect(parseRollCalls(ROLL_CALLS, context({ chambers: {} })).counts['chamber_unknown']).toBe(3);
    expect(parseRollCalls(ROLL_CALLS, context({ sessions: [] })).counts['session_unknown']).toBe(3);
    const noBill = parseRollCalls(ROLL_CALLS, context({ bills: new Map() }));
    expect(noBill.counts['bills_unknown']).toBe(3);
    expect(noBill.rows.opencivicdata_voteevent.map((e) => e['bill_id'])).toEqual([
      null,
      null,
      null,
    ]);
  });

  it('reads an answer with no roll calls and refuses another document', () => {
    const empty =
      '<?xml version="1.0" encoding="utf-8"?>\n<ArrayOfRollCall xmlns="http://WSLWebServices.leg.wa.gov/" />';
    expect(parseRollCalls(empty, context()).rollCalls).toEqual([]);
    expect(() => parseRollCalls(STATUS, context())).toThrow(OwnSiteFormatError);
  });
});

describe('wa-lws status changes', () => {
  it('names the bills whose history records a vote that day', () => {
    const changes = parseStatusChanges(STATUS);
    expect(changes).toHaveLength(10);
    expect(changes[2]).toEqual({
      billId: 'ESHB 1155',
      billNumber: 1155,
      actionDate: '2026-03-05',
      tally: true,
    });
    expect(changes[0]?.tally).toBe(false);
    expect(billsWithVotes(changes)).toEqual([1155, 1795, 1796, 6134]);
    expect(() => parseStatusChanges(ROLL_CALLS)).toThrow(OwnSiteFormatError);
  });

  it('builds the service URLs', () => {
    expect(waBiennium(2025)).toBe('2025-26');
    expect(waBiennium(2026)).toBe('2025-26');
    expect(waBiennium(2027)).toBe('2027-28');
    expect(statusChangesUrl('2025-26', '2026-03-05', '2026-03-05')).toBe(
      'https://wslwebservices.leg.wa.gov/LegislationService.asmx/GetLegislativeStatusChangesByDateRange?biennium=2025-26&beginDate=2026-03-05&endDate=2026-03-05',
    );
  });

  it('turns the service’s bill ids into the dump’s identifiers', () => {
    expect(waBill('ESHB 1155')).toEqual({ identifier: 'HB 1155', number: 1155 });
    expect(waBill('2SSB 5001')).toEqual({ identifier: 'SB 5001', number: 5001 });
    expect(waBill('E3SHB 1960')).toEqual({ identifier: 'HB 1960', number: 1960 });
    expect(waBill('ESSB 5167')).toEqual({ identifier: 'SB 5167', number: 5167 });
    expect(waBill('ESJM 8000')).toEqual({ identifier: 'SJM 8000', number: 8000 });
    expect(waBill('HB 2091')).toEqual({ identifier: 'HB 2091', number: 2091 });
    expect(waBill('Initiative 1')).toBeNull();
  });
});
