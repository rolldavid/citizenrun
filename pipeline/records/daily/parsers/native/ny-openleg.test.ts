// The Open Legislation API answers only with a key, which this build does not hold, so no answer
// was saved. These answers are built here in the shape the API's documentation gives for a bill
// and for the updates list, with fixture member names; they are not records of real votes.
import { describe, expect, it } from 'vitest';
import { OwnSiteFormatError } from '../common.ts';
import {
  LOWER,
  SESSION,
  UPPER,
  countsOf,
  fixtureBill,
  fixtureContext,
  optionsOf,
} from './native.fixtures.ts';
import type { FixtureContextInput } from './native.fixtures.ts';
import {
  billApiUrl,
  billPageUrl,
  parseRollCalls,
  parseVoteUpdates,
  voteUpdatesUrl,
} from './ny-openleg.ts';

const memberName = (n: number): string => `Fixture Member ${String(n).padStart(2, '0')}`;

/** A code group of `size` with members `from` to `from + count - 1`. */
function group(from: number, count: number, size = count) {
  return {
    items: Array.from({ length: count }, (_, i) => ({
      memberId: from + i,
      shortName: `MEMBER${String(from + i)}`,
      sessionYear: 2025,
      fullName: memberName(from + i),
      districtCode: from + i,
    })),
    size,
  };
}

function billAnswer(ayeSize = 40) {
  const billId = { basePrintNo: 'S1234', session: 2025, printNo: 'S1234A', version: 'A' };
  return {
    success: true,
    message: 'Data for bill S1234-2025',
    responseType: 'bill',
    result: {
      basePrintNo: 'S1234',
      session: 2025,
      printNo: 'S1234A',
      actions: {
        items: [
          { billId, date: '2026-03-10', chamber: 'SENATE', sequenceNo: 5, text: 'PASSED SENATE' },
          {
            billId,
            date: '2026-03-10',
            chamber: 'SENATE',
            sequenceNo: 6,
            text: 'DELIVERED TO ASSEMBLY',
          },
        ],
        size: 2,
      },
      votes: {
        items: [
          {
            version: '',
            voteType: 'COMMITTEE',
            voteDate: '2026-02-03',
            committee: { chamber: 'SENATE', name: 'Rules' },
            memberVotes: { items: { AYE: group(1, 20) }, size: 1 },
          },
          {
            version: 'A',
            voteType: 'FLOOR',
            voteDate: '2026-03-10',
            committee: null,
            memberVotes: {
              items: {
                AYE: group(1, 40, ayeSize),
                AYEWR: group(41, 2),
                NAY: group(43, 18),
                EXC: group(61, 2),
                ABS: group(63, 1),
              },
              size: 5,
            },
          },
        ],
        size: 2,
      },
    },
  };
}

const URL = billApiUrl(2025, 'S1234');
const DOCS = [{ url: URL, body: JSON.stringify(billAnswer()) }];

function context(extra: Partial<FixtureContextInput> = {}) {
  return fixtureContext({
    chambers: { 'ny-house': LOWER, 'ny-senate': UPPER },
    session: { id: SESSION, identifier: '2025-2026', start: '2025-01-08', end: null },
    bills: ['S 1234'],
    names: Array.from({ length: 63 }, (_, i) => ({ orgId: UPPER, name: memberName(i + 1) })),
    ...extra,
  });
}

describe('ny-openleg URLs and the updates list', () => {
  it('name the answers without a key, and list the bills whose votes changed', () => {
    expect(URL).toBe('https://legislation.nysenate.gov/api/3/bills/2025/S1234');
    expect(voteUpdatesUrl('2026-03-10T00:00:00', '2026-03-11T00:00:00')).toBe(
      'https://legislation.nysenate.gov/api/3/bills/updates/2026-03-10T00:00:00/2026-03-11T00:00:00?filter=vote&limit=1000',
    );
    const updates = {
      success: true,
      message: '',
      responseType: 'update-token list',
      total: 3,
      result: {
        items: [
          { id: { basePrintNo: 'S1826', session: 2025, basePrintNoStr: 'S1826-2025' } },
          { id: { basePrintNo: 'S1826', session: 2025, basePrintNoStr: 'S1826-2025' } },
          { id: { basePrintNo: 'A450', session: 2025, basePrintNoStr: 'A450-2025' } },
        ],
        size: 3,
      },
    };
    expect(parseVoteUpdates(JSON.stringify(updates))).toEqual([
      { session: 2025, basePrintNo: 'S1826' },
      { session: 2025, basePrintNo: 'A450' },
    ]);
    expect(() => parseVoteUpdates('{"success":false}')).toThrow(OwnSiteFormatError);
  });
});

describe('ny-openleg floor votes', () => {
  it('reads each floor vote, every code group reconciling with the members it lists', () => {
    const result = parseRollCalls(DOCS, context());
    expect(
      result.rollCalls.map((rc) => [rc.bodyKey, rc.voteDate, rc.billIdentifier, rc.motionText]),
    ).toEqual([['ny-senate', '2026-03-10', 'S 1234', 'PASSED SENATE']]);
    expect(result.counts['committee_skipped']).toBe(1);
    expect(result.reports).toEqual([]);
    const id = result.rollCalls[0]?.voteEventId;
    expect(countsOf(result, id)).toEqual([
      ['yes', '42'],
      ['no', '18'],
      ['absent', '1'],
      ['excused', '2'],
      ['abstain', '0'],
    ]);
    expect(optionsOf(result, id)).toEqual({ yes: 42, no: 18, excused: 2, absent: 1 });
    expect(result.rows.opencivicdata_voteevent[0]).toEqual({
      id,
      motion_text: 'PASSED SENATE',
      motion_classification: '{}',
      start_date: '2026-03-10',
      result: 'pass',
      organization_id: UPPER,
      legislative_session_id: SESSION,
      bill_id: fixtureBill(1),
    });
    expect(result.rows.opencivicdata_votesource[0]?.['url']).toBe(billPageUrl(2025, 'S1234'));
    expect(billPageUrl(2025, 'S1234')).toBe(
      'https://www.nysenate.gov/legislation/bills/2025/S1234',
    );
  });

  type Answer = ReturnType<typeof billAnswer>;
  const floor = (answer: Answer) => {
    const vote = answer.result.votes.items.find((item) => item.voteType === 'FLOOR');
    if (!vote) throw new Error('Missing fixture floor vote');
    return vote;
  };
  const passage = (answer: Answer) => {
    const action = answer.result.actions.items[0];
    if (!action) throw new Error('Missing fixture action');
    return action;
  };
  const document = (answer: Answer) => ({
    url: URL,
    body: JSON.stringify(answer),
  });

  it('requires an explicit Senate disposition even when the yeas outnumber the nays', () => {
    for (const text of [
      '',
      'NOT PASSED SENATE',
      'PASSED ASSEMBLY',
      'AMENDMENT ADOPTED',
      'PASSED SENATE AFTER RECONSIDERATION',
    ]) {
      const answer = billAnswer();
      Object.assign(passage(answer), { text });
      expect(parseRollCalls([document(answer)], context()).rollCalls).toHaveLength(0);
    }
    const missing = billAnswer();
    missing.result.actions.items = [];
    expect(parseRollCalls([document(missing)], context()).rows.opencivicdata_voteevent).toEqual([]);
    const failed = billAnswer();
    passage(failed).text = 'FAILED IN SENATE';
    expect(
      parseRollCalls([document(failed)], context()).rows.opencivicdata_voteevent[0]?.['result'],
    ).toBe('fail');
  });

  it('checks the vote’s own bill identity when supplied', () => {
    const answer = billAnswer();
    Object.assign(floor(answer), { billId: { ...passage(answer).billId } });
    expect(parseRollCalls([document(answer)], context()).rollCalls).toHaveLength(1);
    for (const change of [
      { basePrintNo: 'S1235' },
      { version: '' },
      { printNo: 'S1234B' },
      { session: 2023 },
      { version: undefined },
    ]) {
      Object.assign(floor(answer), { billId: { ...passage(answer).billId, ...change } });
      expect(() => parseRollCalls([document(answer)], context())).toThrow(OwnSiteFormatError);
    }
  });

  it('rejects unrelated bills, versions, dates, chambers and non-floor evidence', () => {
    for (const change of [
      { session: 2023 },
      { basePrintNo: 'S1235' },
      { version: 'B' },
      { version: undefined },
      { printNo: 'S1234C' },
    ]) {
      const answer = billAnswer();
      Object.assign(passage(answer).billId, change);
      expect(parseRollCalls([document(answer)], context()).rollCalls).toHaveLength(0);
    }
    for (const change of [{ chamber: 'ASSEMBLY' }, { date: '2026-03-09' }, { billId: undefined }]) {
      const answer = billAnswer();
      Object.assign(passage(answer), change);
      expect(parseRollCalls([document(answer)], context()).rollCalls).toHaveLength(0);
    }
    for (const change of [
      { chamber: 'ASSEMBLY' },
      { committee: { chamber: 'SENATE' } },
      { memberVotes: { items: {} } },
    ]) {
      const answer = billAnswer();
      Object.assign(floor(answer), change);
      expect(parseRollCalls([document(answer)], context()).rollCalls).toHaveLength(0);
    }
    expect(() =>
      parseRollCalls(
        [{ url: billApiUrl(2025, 'S1235'), body: JSON.stringify(billAnswer()) }],
        context(),
      ),
    ).toThrow(OwnSiteFormatError);
  });

  it('withholds a member list that expressly identifies another session or chamber', () => {
    for (const change of [{ sessionYear: 2023 }, { chamber: 'ASSEMBLY' }]) {
      const answer = billAnswer();
      const member = floor(answer).memberVotes.items.AYE.items[0];
      if (!member) throw new Error('Missing fixture member');
      Object.assign(member, change);
      expect(() => parseRollCalls([document(answer)], context())).toThrow(OwnSiteFormatError);
    }
  });

  it('never chooses the first of two votes for the same source or linked member', () => {
    for (const change of [{ memberId: 43 }, { fullName: memberName(43) }]) {
      const answer = billAnswer();
      const member = floor(answer).memberVotes.items.AYE.items[0];
      if (!member) throw new Error('Missing fixture member');
      Object.assign(member, change);
      expect(() => parseRollCalls([document(answer)], context())).toThrow(OwnSiteFormatError);
    }
  });

  it('matches an explicitly unamended vote, independent of the bill’s later print number', () => {
    const answer = billAnswer();
    floor(answer).version = '';
    Object.assign(passage(answer).billId, { version: '', printNo: 'S1234' });
    expect(parseRollCalls([document(answer)], context()).rollCalls).toHaveLength(1);
    Object.assign(floor(answer), { version: undefined });
    expect(() => parseRollCalls([document(answer)], context())).toThrow(OwnSiteFormatError);
  });

  it('declines conflicting outcomes or different votes that would share one action', () => {
    const actions = billAnswer();
    actions.result.actions.items.push({
      ...passage(actions),
      sequenceNo: 7,
      text: 'FAILED IN SENATE',
    });
    expect(parseRollCalls([document(actions)], context()).rollCalls).toHaveLength(0);
    const votes = billAnswer();
    votes.result.votes.items.push(floor(billAnswer(41)));
    expect(parseRollCalls([document(votes)], context()).rollCalls).toHaveLength(0);
    for (const docs of [
      [...DOCS, document(actions)],
      [document(actions), ...DOCS],
    ]) {
      expect(parseRollCalls(docs, context()).rollCalls).toHaveLength(0);
    }
  });

  it('replays identical evidence once, with stable ids and member rows', () => {
    const answer = billAnswer();
    answer.result.actions.items.push(passage(answer));
    answer.result.votes.items.push(floor(answer));
    const docs = [document(answer), document(answer)];
    expect(parseRollCalls(docs, context()).rows).toEqual(parseRollCalls(DOCS, context()).rows);
  });

  it('rejects invalid dates and never falls back to an out-of-range or special session', () => {
    for (const voteDate of ['2026-02-30', '2026-03-10extra']) {
      const answer = billAnswer();
      floor(answer).voteDate = voteDate;
      expect(() => parseRollCalls([document(answer)], context())).toThrow(OwnSiteFormatError);
    }
    for (const change of [
      { end: '2026-03-09' },
      { start: '2026-03-11' },
      { identifier: '2025E1' },
    ]) {
      const session = {
        id: SESSION,
        identifier: '2025-2026',
        start: '2025-01-08',
        end: null,
        ...change,
      };
      expect(parseRollCalls(DOCS, context({ session })).rollCalls).toHaveLength(0);
    }
  });

  it('reports a group whose size differs from the members it lists', () => {
    const result = parseRollCalls([{ url: URL, body: JSON.stringify(billAnswer(41)) }], context());
    expect(result.reports.map((r) => r.detail)).toEqual(['yes stated 43 listed 42']);
  });

  it('leaves out a day before from, an unknown chamber or session', () => {
    expect(parseRollCalls(DOCS, context({ from: '2026-03-11' })).counts['before_from']).toBe(1);
    expect(
      parseRollCalls(DOCS, context({ chambers: { 'ny-house': LOWER } })).counts['chamber_unknown'],
    ).toBe(1);
    const other = parseRollCalls(
      DOCS,
      context({
        session: { id: SESSION, identifier: '2023-2024', start: '2023-01-04', end: '2024-12-31' },
      }),
    );
    expect(other.counts['session_unknown']).toBe(1);
  });

  it('refuses an answer without its result, print number or a group size', () => {
    expect(() => parseRollCalls([{ url: URL, body: 'not json' }], context())).toThrow(
      OwnSiteFormatError,
    );
    const noPrint = billAnswer();
    noPrint.result.basePrintNo = '';
    expect(() => parseRollCalls([{ url: URL, body: JSON.stringify(noPrint) }], context())).toThrow(
      OwnSiteFormatError,
    );
    const noSize = JSON.stringify(billAnswer()).replace('"size":18', '"size":"18"');
    expect(() => parseRollCalls([{ url: URL, body: noSize }], context())).toThrow(
      OwnSiteFormatError,
    );
  });
});
