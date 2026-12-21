import { describe, expect, it } from 'vitest';
import { washingtonIngest } from './__fixtures__/build/zz-world.ts';
import { floorReceipt } from './floor-receipts.ts';
import { stateRecessPlan } from './state-recess.ts';
import type { RecordsRollCallRow, RecordsMeasureRow } from './rows.ts';

function example(
  body: string,
  session: string,
  identifier: string,
  source: string,
  question: string,
  history = source,
) {
  const input = washingtonIngest();
  const first = input.rollCalls[0];
  const measure = input.measures[0];
  if (!first || !measure) throw Error('fixture missing');
  const m: RecordsMeasureRow = {
    ...measure,
    scope: body.slice(0, 2).toUpperCase(),
    session,
    identifier,
    measure_type: 'bill',
    source_url: history,
  };
  const r: RecordsRollCallRow = {
    ...first,
    measure_key: m.source_key,
    body_key: body,
    session,
    source_url: source,
    motion_text: question,
    question,
    kind: 'unknown',
    measure_type: 'bill',
    vote_date: '2025-01-20',
    procedure: body === 'dc-legislature' ? ['reading-3'] : [],
    yes_count: 8,
    no_count: 2,
    passed: true,
  };
  return { m, r };
}
const va = example(
  'va-house',
  '2025',
  'HB 1638',
  'https://lis.virginia.gov/vote-details/HB1638/20251/None',
  'Read third time and passed House  (8-Y 2-N)',
  'https://lis.virginia.gov/bill-details/20251/HB1638',
);
const senate = example(
  'va-senate',
  '2025',
  'SB 987',
  'https://lis.virginia.gov/vote-details/SB987/20251/None',
  'Passed Senate (8-Y 2-N)',
  'https://lis.virginia.gov/bill-details/20251/SB987',
);
const dc = example(
  'dc-legislature',
  '26',
  'B 26-0004',
  'https://lims.dccouncil.gov/api/v2/PublicData/BulkData/1/26',
  'Final Reading, CC',
);
const mt = example(
  'mt-house',
  '2025',
  'HB 1',
  'https://bills.legmt.gov/#/laws/bill/2/LC1374?open_tab=sum',
  'Do Pass',
);
const wa = example(
  'wa-senate',
  '2025-2026',
  'SB 5037',
  'https://wslwebservices.leg.wa.gov/legislationservice.asmx/GetRollCalls?billNumber=5037&biennium=2025-26',
  '3rd Reading & Final Passage (#14)',
  'https://app.leg.wa.gov/billsummary/?BillNumber=5037&Year=2025&Initiative=false',
);
describe('individual chamber receipts', () => {
  it.each([va, senate, dc, mt, wa])(
    'matches only the same bill and source in $r.body_key',
    ({ r, m }) => {
      expect(floorReceipt(r, m)).toBe(
        r.body_key === 'dc-legislature'
          ? 'https://lims.dccouncil.gov/Legislation/B26-0004'
          : r.body_key === 'wa-senate'
            ? r.source_url
            : m.source_url,
      );
      for (const patch of [
        { kind: 'passage' as const },
        { source_url: r.source_url + '.bad' },
        { question: 'other' },
        { measure_key: null },
        { tally_only: true },
        { procedure: ['committee'] },
        { motion_text: 'Failed', question: 'Failed' },
      ]) {
        expect(floorReceipt({ ...r, ...patch }, m)).toBeNull();
      }
      expect(floorReceipt(r, undefined)).toBeNull();
      for (const patch of [{ source_url: null }, { scope: 'CA' }, { session: '2031' }])
        expect(floorReceipt(r, { ...m, ...patch })).toBeNull();
    },
  );
  it('rejects tally conflicts, unrelated periods, chambers and nonfinal motions', () => {
    for (const patch of [
      { yes_count: 9 },
      { body_key: 'va-senate' },
      { vote_date: '2026-01-03' },
      { passed: false },
    ])
      expect(floorReceipt({ ...va.r, ...patch }, va.m)).toBeNull();
    for (const { r, m } of [va, dc, wa])
      expect(floorReceipt(r, { ...m, identifier: 'HB 9000' })).toBeNull();
    expect(floorReceipt({ ...dc.r, procedure: ['reading-1'] }, dc.m)).toBeNull();
    expect(
      floorReceipt({ ...mt.r, question: 'Do Concur', motion_text: 'Do Concur' }, mt.m),
    ).toBeNull();
  });
  it('repairs the citation only after service and both vote totals reconcile', () => {
    const m = va.m;
    const question = 'Read third time and passed House (50-Y 47-N)';
    const r = { ...va.r, question, motion_text: question, yes_count: 50, no_count: 47 };
    const members = Array.from({ length: 10 }, (_, i) => ({
      body_key: r.body_key,
      person_key: String(i),
      source_key: r.body_key + '|' + String(i),
      office_key: 'office-' + String(i),
      first_day: '2025-01-01',
      last_day: null,
      is_current: true,
      complete: true,
      roll_calls_in_service: 1,
      roll_calls_linked: 1,
      votes_cast: 1,
    }));
    const vote = washingtonIngest().memberVotes[0];
    if (!vote) throw Error('fixture missing');
    const memberVotes = members.map((mem, i) => ({
      ...vote,
      person_key: mem.person_key,
      roll_call_key: r.source_key,
      option: i < 8 ? ('yes' as const) : ('no' as const),
    }));
    const sourceVotes = Array.from({ length: 97 }, (_, index) => ({
      ...vote,
      person_key: String(index),
      roll_call_key: r.source_key,
      option: index < 8 || index >= 55 ? ('yes' as const) : ('no' as const),
    }));
    const options = {
      sourceVotes,
      rollCalls: [r],
      measures: new Map([[m.source_key, m]]),
      members,
      memberVotes,
      today: '2026-12-20',
      measureSent: () => true,
      versionKnown: () => true,
    };
    expect(stateRecessPlan(options).receipts.get(r.source_key)).toBe(m.source_url);
    // Former voters affect the tally without being assigned a current seat.
    expect(stateRecessPlan({ ...options, memberVotes: memberVotes.slice(1) }).retained.size).toBe(
      1,
    );
    expect(stateRecessPlan({ ...options, memberVotes: [] }).retained.size).toBe(0);
    expect(stateRecessPlan({ ...options, sourceVotes: sourceVotes.slice(1) }).retained.size).toBe(
      0,
    );
    expect(
      stateRecessPlan({ ...options, sourceVotes: sourceVotes.concat(sourceVotes.slice(0, 1)) })
        .retained.size,
    ).toBe(0);
    const short = 'Read third time and passed House (8-Y 2-N)';
    expect(
      stateRecessPlan({
        ...options,
        sourceVotes: memberVotes,
        rollCalls: [{ ...va.r, question: short, motion_text: short }],
      }).retained.size,
    ).toBe(0);
    expect(
      stateRecessPlan({
        ...options,
        members: members.map((a) => ({ ...a, first_day: '2025-02-01' })),
      }).receipts.size,
    ).toBe(0);
    expect(r.kind).toBe('unknown');
    expect(r.source_url).toMatch(/None$/);
  });
});
