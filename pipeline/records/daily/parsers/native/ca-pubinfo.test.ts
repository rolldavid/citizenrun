import { describe, expect, it } from 'vitest';
import { OwnSiteFormatError } from '../common.ts';
import type { NativeDocument } from './common.ts';
import {
  billVotesUrl,
  caBill,
  parseRollCalls,
  pubinfoUrl,
  tableRow,
  tableUrl,
} from './ca-pubinfo.ts';
import type { CaTable } from './ca-pubinfo.ts';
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

const TABLES: CaTable[] = ['BILL_SUMMARY_VOTE_TBL', 'BILL_DETAIL_VOTE_TBL', 'BILL_MOTION_TBL'];
const BODIES = Object.fromEntries(
  TABLES.map((name) => [name, fixture('ca-pubinfo', `${name}.dat`)]),
) as Record<CaTable, string>;
const DOCS: NativeDocument[] = TABLES.map((name) => ({
  url: tableUrl('Mon', name),
  body: BODIES[name],
}));

/** The detail table's member names of each floor, as the table writes them. */
function names(): { orgId: string; name: string }[] {
  return BODIES.BILL_DETAIL_VOTE_TBL.split('\n')
    .filter((line) => line !== '')
    .map((line) => tableRow(line))
    .map((row) => ({ orgId: row[1] === 'AFLOOR' ? LOWER : UPPER, name: row[2] ?? '' }));
}

function context(extra: Partial<FixtureContextInput> = {}) {
  return fixtureContext({
    chambers: { 'ca-house': LOWER, 'ca-senate': UPPER },
    session: { id: SESSION, identifier: '20272028', start: '2026-12-07', end: null },
    bills: ['HR 1', 'SCR 2'],
    names: names(),
    ...extra,
  });
}

describe('ca-pubinfo tables', () => {
  it('reads backticked text, numbers and NULL', () => {
    expect(tableRow('`202720280HR1`\t`AFLOOR`\t1001\tNULL')).toEqual([
      '202720280HR1',
      'AFLOOR',
      '1001',
      null,
    ]);
    expect(caBill('202720280SCR2')).toEqual({
      session: '20272028',
      special: '0',
      identifier: 'SCR 2',
    });
    expect(caBill('2027202801')).toBeNull();
    expect(pubinfoUrl('2025')).toBe(
      'https://downloads.leginfo.legislature.ca.gov/pubinfo_2025.zip',
    );
    expect(pubinfoUrl('Mon')).toBe(
      'https://downloads.leginfo.legislature.ca.gov/pubinfo_daily_Mon.zip',
    );
  });
});

describe('ca-pubinfo roll calls', () => {
  it('reads every floor roll call, each stated tally reconciling with the member votes', () => {
    const result = parseRollCalls(DOCS, context());
    expect(
      result.rollCalls.map((rc) => [rc.bodyKey, rc.voteDate, rc.billIdentifier, rc.motionText]),
    ).toEqual([
      ['ca-house', '2026-12-07', 'HR 1', 'HR 1 PACHECO, BLANCA Assembly Third Reading'],
      ['ca-house', '2026-12-07', 'HR 2', 'HR 2 RIVAS Assembly Third Reading By AGUIAR-CURRY'],
      ['ca-house', '2026-12-07', 'HR 3', 'HR 3 RIVAS Assembly Third Reading'],
      ['ca-senate', '2026-12-07', 'SCR 1', 'W/O REF. TO FILE SCR1 Limón'],
      ['ca-senate', '2026-12-07', 'SCR 2', 'W/O REF. TO FILE SCR2 Richardson'],
      ['ca-house', '2026-12-07', 'SCR 2', 'SCR 2 Richardson Senate Third Reading By AGUIAR-CURRY'],
      ['ca-senate', '2026-12-07', 'SR 4', 'W/O REF. TO FILE SR4 Limón'],
    ]);
    expect(result.reports).toEqual([]);
    expect(result.counts['roll_calls']).toBe(7);
    expect(result.counts['members_linked']).toBe(436);
    const ids = result.rollCalls.map((rc) => rc.voteEventId);
    expect(countsOf(result, ids[0])).toEqual([
      ['yes', '68'],
      ['no', '11'],
      ['abstain', '0'],
    ]);
    expect(optionsOf(result, ids[0])).toEqual({ yes: 68, no: 11 });
    expect(countsOf(result, ids[3])).toEqual([
      ['yes', '31'],
      ['no', '8'],
      ['abstain', '1'],
    ]);
    expect(optionsOf(result, ids[3])).toEqual({ yes: 31, no: 8, abstain: 1 });
    expect(optionsOf(result, ids[5])).toEqual({ yes: 76, abstain: 3 });
    expect(result.rows.opencivicdata_voteevent[0]).toEqual({
      id: ids[0],
      motion_text: 'HR 1 PACHECO, BLANCA Assembly Third Reading',
      motion_classification: '{}',
      start_date: '2026-12-07',
      result: 'pass',
      organization_id: LOWER,
      legislative_session_id: SESSION,
      bill_id: fixtureBill(1),
    });
    // HR 2, HR 3, SCR 1 and SR 4 are not in the context's bill list.
    expect(result.counts['bills_unknown']).toBe(4);
    expect(result.rows.opencivicdata_votesource[0]?.['url']).toBe(billVotesUrl('202720280HR1'));
    expect(billVotesUrl('202720280HR1')).toBe(
      'https://leginfo.legislature.ca.gov/faces/billVotesClient.xhtml?bill_id=202720280HR1',
    );
    // The two roll calls of SCR 2 on one day are two vote events.
    expect(new Set(ids).size).toBe(7);
  });

  it('reports a roll call whose stated tally differs from its member votes', () => {
    const detail = BODIES.BILL_DETAIL_VOTE_TBL.replace(
      /^(`202720280HR1`\t`AFLOOR`\t`[^`]+`\t[^\t]+\t1001\t)`NOE`/mu,
      '$1`AYE`',
    );
    expect(detail).not.toBe(BODIES.BILL_DETAIL_VOTE_TBL);
    const docs = DOCS.map((doc) =>
      doc.url.endsWith('#BILL_DETAIL_VOTE_TBL.dat') ? { ...doc, body: detail } : doc,
    );
    const result = parseRollCalls(docs, context());
    expect(result.reports.map((r) => [r.voteEventId, r.detail])).toEqual([
      [result.rollCalls[0]?.voteEventId, 'yes stated 68 listed 69; no stated 11 listed 10'],
    ]);
  });

  it('leaves out an unknown chamber, a day before from, and a session it cannot place', () => {
    const senate = parseRollCalls(DOCS, context({ chambers: { 'ca-senate': UPPER } }));
    expect(senate.rollCalls.map((rc) => rc.bodyKey)).toEqual([
      'ca-senate',
      'ca-senate',
      'ca-senate',
    ]);
    expect(senate.counts['chamber_unknown']).toBe(4);
    expect(parseRollCalls(DOCS, context({ from: '2026-12-08' })).counts['before_from']).toBe(7);
    const other = parseRollCalls(
      DOCS,
      context({
        session: { id: SESSION, identifier: '20252026', start: '2024-12-02', end: '2026-11-30' },
      }),
    );
    expect(other.counts['session_unknown']).toBe(7);
  });

  it('refuses an export without its three tables', () => {
    expect(() => parseRollCalls(DOCS.slice(1), context())).toThrow(OwnSiteFormatError);
  });
});
