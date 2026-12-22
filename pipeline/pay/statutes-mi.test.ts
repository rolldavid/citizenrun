import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadOwnerSaves } from '../lib/data-files-owner-saves.ts';
import { loadSources } from '../lib/data-files.ts';
import { matchSave } from '../owner-saves/match.ts';
import { officePay } from '../stages/expand/pay.ts';
import { groundStatutes } from '../stages/s03-pay.ts';
import { fakeFetcher, fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { cachedPayInForce, MI_SALARY_ISSUE } from './appropriations.ts';
import { loadStatutePayFile } from './data-files.ts';
import * as salary from './saved-salary.ts';
import type { StatutePayRow } from './schema.ts';

let rows: StatutePayRow[];
const savedAt = '2026-12-20T19:09:03.921Z';
beforeAll(async () => {
  const file = await loadStatutePayFile('MI');
  if (!file) throw new Error('Missing Michigan schedule');
  rows = file.entries.map((entry) => ({
    ...entry,
    state: 'MI',
    grounded: {
      pay: { grounded: true, reason: 'grounded', checked_at: savedAt },
      ...(entry.service_basis
        ? { service_basis: { grounded: true, reason: 'grounded', checked_at: savedAt } }
        : {}),
    },
  }));
});
afterEach(() => {
  vi.restoreAllMocks();
});

function rate(template: string, today = '2026-12-20', statute = rows) {
  return officePay({
    office: {
      source_key: 'fixture',
      jurisdiction_key: 'state:MI',
      jurisdiction_kind: 'state',
      special_district_function: null,
      unit_name: 'Michigan',
      population: null,
      office_type_id:
        template.startsWith('supreme') || template.startsWith('court-of-appeals')
          ? 'state-appellate-judge'
          : 'trial-judge',
      template_key: template,
      title: 'Fixture',
      placeholder: false,
    },
    template: [],
    county: null,
    inputs: { register: [], statute },
    now: new Date(today),
  });
}

describe('Michigan House Fiscal Agency judicial schedule', () => {
  it('matches regular court seats to the annual column, leaving part-time probate unresolved', () => {
    for (const [key, amount] of [
      ['supreme-court-justice', 18_148_300],
      ['court-of-appeals-judge-district-2', 20_753_812],
      ['district-judge-district-95b', 19_174_801],
      ['circuit-judge-circuit-57', 19_174_801],
      ['probate-judge-alcona', 19_174_801],
      ['probate-judge-kent', 19_174_801],
      ['probate-judge-montcalm', 19_174_801],
      ['probate-judge-wayne', 19_174_801],
      ['probate-judge-district-17', 19_174_801],
      ['probate-judge-keweenaw', null],
      ['district-judge-district-95c', null],
      ['circuit-judge-circuit-99', null],
      ['chief-justice', null],
      ['municipal-judge', null],
    ] as const)
      expect(rate(key).columns.pay_annual_cents, key).toBe(amount);
  });

  it('only prices verified values for the applicable fiscal year', () => {
    const key = 'supreme-court-justice';
    const meta = rate(key).meta['pay_annual_cents'];
    expect(
      rate(
        key,
        '2026-12-20',
        rows.map((r) => ({ ...r, grounded: {} })),
      ).columns.pay_kind,
    ).toBeNull();
    for (const [day, active] of [
      ['2026-09-30', false],
      ['2026-10-01', true],
      ['2027-09-30', true],
      ['2027-10-01', false],
    ] as const) {
      expect(rate(key, day).columns.pay_annual_cents).toBe(active ? 18_148_300 : null);
      expect(cachedPayInForce(meta, day, 18_148_300)).toBe(active);
    }
  });

  it('uses only the exact Michigan source and preserves its capture date on a transport failure', async () => {
    const id = 'mi-hfa-judicial-salaries';
    const item = matchSave('mi', 'judicial-salaries-nov-2026.pdf', await loadOwnerSaves());
    expect(item).toMatchObject({ id, url: MI_SALARY_ISSUE, seed: { kind: 'none' } });
    expect((await loadSources()).find((s) => s.id === id)).toMatchObject({
      owner_item: id,
      url: MI_SALARY_ISSUE,
    });
    const read = vi
      .spyOn(salary, 'savedSalaryText')
      .mockResolvedValue({ text: 'Supreme Court 7 $181,483.00', savedAt });
    const entries = ((await loadStatutePayFile('MI'))?.entries ?? []).filter(
      (row) => row.pay?.source_url === MI_SALARY_ISSUE,
    );
    expect(entries).toHaveLength(9);
    for (const answer of [
      { kind: 'error', reason: 'http_status', status: 404 },
      { kind: 'disallowed', reason: 'blocked_host' },
      { kind: 'challenge', status: 403 },
      { kind: 'error', reason: 'network', status: null },
    ] as const) {
      const bucket = createMemoryBucket();
      const fetcher = fakeFetcher(bucket, { [MI_SALARY_ISSUE]: answer });
      const ctx = fixtureContext({ bucket, fetcher, now: new Date('2027-01-15') });
      const result = await groundStatutes(ctx, 'MI', entries, { rows: [], pages: [] });
      if (answer.kind === 'error' && answer.reason === 'network') {
        expect(result.counts).toMatchObject({ statute_saved: 1, statute_quote_ungrounded: 8 });
        expect(result.rows.find((r) => r.key === 'supreme-court')?.grounded.pay).toMatchObject({
          grounded: true,
          checked_at: savedAt,
        });
      } else expect(read).not.toHaveBeenCalled();
    }
  });
});

describe('MCL 389.112, ordinary community college trustees', () => {
  function board(
    template = 'community-college-trustees',
    suffix = '',
    statute = rows,
    today = '2026-12-20',
  ) {
    return officePay({
      office: {
        source_key: 'fixture',
        template_key: template,
        office_type_id: 'community-college-board',
        title: 'Fixture Community College Board of Trustees' + suffix,
        placeholder: false,
        jurisdiction_key: 'census:123456',
        jurisdiction_kind: 'school_district',
        special_district_function: null,
        unit_name: 'Fixture Community College',
        population: null,
      },
      template: [],
      county: null,
      inputs: { register: [], statute },
      now: new Date(today),
    });
  }
  it('includes at-large and Wayne district trustees and excludes compensated roles', () => {
    expect(board().columns).toMatchObject({
      pay_kind: 'none',
      pay_annual_cents: 0,
      benefits: null,
    });
    const wayne = board('wayne-county-community-college-trustees', ', Trustee District 9');
    expect(wayne.columns.pay_kind).toBe('none');
    expect(wayne.meta['pay_amount_cents']?.rule_citation).toContain(
      'excluding secretary and treasurer',
    );
    for (const suffix of [' Secretary', ' Treasurer', ', Trustee District 10', ' Chair'])
      expect(board(undefined, suffix).columns.pay_kind).toBeNull();
    expect(board('university-trustees').columns.pay_kind).toBeNull();
    expect(
      board(
        undefined,
        '',
        rows.map((r) => ({ ...r, grounded: {} })),
      ).columns.pay_kind,
    ).toBeNull();
    expect(board(undefined, '', rows, '1966-09-30').columns.pay_kind).toBeNull();
  });
  it('keeps a separately supported positive rate', () => {
    const base = rows.find((row) => row.key === 'community-college-trustees');
    if (!base?.pay) throw Error('Missing trustee evidence');
    const specific: StatutePayRow = {
      ...base,
      key: 'fixture',
      pay: {
        ...base.pay,
        kind: 'stipend',
        amount_cents: 10000,
        source_url: 'https://example.test/rate',
        citation: 'Fixture',
        quote: 'Fixture member $100',
      },
    };
    for (const list of [
      [specific, base],
      [base, specific],
    ])
      expect(board(undefined, '', list).columns.pay_annual_cents).toBe(10000);
  });
});

describe('2026 PA 21 art. 3 § 351, State Board of Education per diem', () => {
  function sbe(
    today = '2026-12-20',
    statute = rows,
    title = 'Member of the State Board of Education',
  ) {
    return officePay({
      office: {
        source_key: 'fixture',
        template_key: 'state-board-of-education',
        office_type_id: 'state-education-board',
        title,
        placeholder: false,
        jurisdiction_key: 'state:MI',
        jurisdiction_kind: 'state',
        special_district_function: null,
        unit_name: 'Michigan',
        population: null,
      },
      template: [],
      county: null,
      inputs: { register: [], statute },
      now: new Date(today),
    });
  }

  it('prices the FY 2026-27 ordinary member daily stipend when both citations are grounded', () => {
    const priced = sbe();
    expect(priced.columns).toMatchObject({
      pay_kind: 'stipend',
      pay_amount_cents: 10_000,
      pay_period: 'day',
      pay_annual_cents: null,
    });
    expect(cachedPayInForce(priced.meta['pay_amount_cents'], '2026-12-20', 10_000)).toBe(true);
    expect(cachedPayInForce(priced.meta['pay_amount_cents'], '2027-10-01', 10_000)).toBe(false);
    expect(sbe('2026-09-30').columns.pay_kind).toBeNull();
    expect(sbe('2027-10-01').columns.pay_kind).toBeNull();
    expect(
      sbe('2026-12-20', rows, 'President of the State Board of Education').columns.pay_kind,
    ).toBeNull();
    expect(
      sbe(
        '2026-12-20',
        rows.map((r) =>
          r.key === 'state-board-of-education' && r.grounded.pay
            ? { ...r, grounded: { pay: r.grounded.pay } }
            : r,
        ),
      ).columns.pay_kind,
    ).toBeNull();
  });
});
