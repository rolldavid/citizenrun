import { describe, it, expect } from 'vitest';
import { bit, fields } from './engine.ts';
import type { Plan } from './engine.ts';
import type { Observation } from './feedback.ts';
import { buildLedger, LedgerSchema, ledgerKey, officeSteps } from './office-ledger.ts';
import type { Ledger } from './office-ledger.ts';

const first: Plan = {
  state: 'IA',
  version: '20261215T000001Z-full',
  day: '2026-12-18',
  receipts: [],
  actions: [],
  metrics: [],
  access: [],
  pending: 0,
};
const second = { ...first, version: '20261216T000001Z-full' };
const third = { ...first, version: '20261217T000001Z-full' };
const office: Observation = {
  seats: 1,
  unit: 'census:111111',
  district: null,
  type: 'mayor',
  due: null,
  hits: bit('nonPlaceholder'),
  page: false,
};
const data = (o: Observation = office) => new Map([['mayor', o]]);
function steps(book: Ledger, i = 0) {
  const row = book.offices[i];
  if (!row) throw Error('Office absent');
  return officeSteps(book, row);
}
const read = (book: Ledger, field: string, i = 0) => steps(book, i).find((s) => s.field === field);
describe('office collection instructions', () => {
  it('covers more than the action sample with shared programs and distinguishes unmeasured checks', () => {
    const rows = new Map(
      Array.from({ length: 2105 }, (_, i) => ['mayor-' + String(i), office] as const),
    );
    const { book } = buildLedger(first, rows, null);
    LedgerSchema.parse(book);
    expect(book.offices).toHaveLength(rows.size);
    expect(book.programs).toHaveLength(1);
    expect(book.fields).toHaveLength(54);
    expect(book.fields).toEqual(expect.arrayContaining([...fields]));
    expect(read(book, 'withHolder')).toMatchObject({ status: 'research' });
    expect(read(book, 'voteLinked')).toMatchObject({ status: 'check-applicability' });
    expect(read(book, 'sourcedRoster')).toMatchObject({ status: 'research' });
    expect(read(book, 'nearThreshold')).toMatchObject({ status: 'outside-window', checkOn: null });
    expect(
      new Set(
        book.offices
          .slice(0, 80)
          .map((o) => officeSteps(book, o).find((s) => s.field === 'termLength')?.checkOn),
      ).size,
    ).toBeGreaterThan(1);
    expect(ledgerKey('IA')).toBe('reports/collection/v2/offices/IA.json');
    expect(() => ledgerKey('../')).toThrow();
  });
  it('upgrades the original signal layout without inventing flat checks or losing prior losses', () => {
    const old = buildLedger(
      first,
      data({ ...office, hits: office.hits | bit('contact') }),
      null,
    ).book;
    old.signals = old.signals.slice(0, 15);
    for (const row of old.offices) row.flat = row.flat.slice(0, 15);
    LedgerSchema.parse(old);
    const next = buildLedger(second, data(), old).book;
    expect(next.signals).toEqual(fields);
    expect(read(next, 'contact')?.status).toBe('recover');
    expect(next.offices[0]?.flat[fields.indexOf('withHolder')]).toBe(0);
    expect(next.offices[0]?.flat[fields.indexOf('powers')]).toBe(1);
    expect(buildLedger(second, data(), next).book).toEqual(next);
    expect(
      buildLedger(third, data(), next).book.offices[0]?.flat[fields.indexOf('withHolder')],
    ).toBe(1);
    old.signals.reverse();
    expect(() => buildLedger(second, data(), old)).toThrow('Incompatible signal layout');
  });
  it('remembers a lost signal across inventory changes, decides once per edition and clears on recovery', () => {
    const prior = buildLedger(
      first,
      data({ ...office, hits: office.hits | bit('sourcedRoster') }),
      null,
    ).book;
    const next = data();
    next.set('sibling', office);
    const { book, scores } = buildLedger(second, next, prior);
    expect(read(book, 'sourcedRoster')).toMatchObject({ status: 'recover', checkOn: first.day });
    expect(scores.get(office.unit)).toBe(3);
    expect(read(book, 'sourcedRoster', 1)?.status).toBe('research');
    expect(buildLedger(second, next, book).book).toEqual(book);
    const later = buildLedger(third, data(), book).book;
    expect(read(later, 'sourcedRoster')?.status).toBe('recover');
    expect(later.offices[0]?.flat[fields.indexOf('contact')]).toBe(2);
    const fixed = buildLedger(
      { ...first, version: '20261218T000001Z-full' },
      data({ ...office, hits: office.hits | bit('sourcedRoster') }),
      later,
    ).book;
    expect(read(fixed, 'sourcedRoster')?.status).toBe('monitor');
    expect(fixed.offices[0]?.lost).toBe(0);
  });
  it('resets mismatched identity and changed filing windows and rejects stale or invalid plans', () => {
    const due = '2026-12-20';
    const prior = buildLedger(
      first,
      data({ ...office, due, hits: bit('contact') | bit('nearBasics') }),
      null,
    ).book;
    for (const change of [
      { district: 'ward:2' },
      { seats: 2 },
      { type: 'sheriff' },
      { unit: 'census:111112' },
    ]) {
      const next = buildLedger(second, data({ ...office, ...change, due }), prior).book;
      expect(next.offices[0]?.lost).toBe(0);
    }
    const later = buildLedger(second, data({ ...office, due: '2026-12-28' }), prior).book;
    expect(later.offices[0]?.lost).toBe(bit('contact'));
    expect(read(later, 'nearBasics')).toMatchObject({ status: 'research', days: 1 });
    expect(() => buildLedger(first, data(), later)).toThrow();
    expect(() => buildLedger({ ...third, state: 'AL' }, data(), later)).toThrow();
    expect(LedgerSchema.safeParse({ ...later, programs: [] }).success).toBe(false);
    expect(
      LedgerSchema.safeParse({ ...later, offices: [...later.offices, ...later.offices] }).success,
    ).toBe(false);
  });
  it('keeps proof conflicts and exact party chair instructions local to one office', () => {
    const unit = 'party:TX:48001:democratic',
      district = 'county_approx:' + unit,
      type = 'party-committee';
    const chair = 'tx-one-democratic-party-county-chair';
    const party = { ...office, unit, district, type };
    const plan: Plan = {
      ...first,
      state: 'TX',
      receipts: [
        {
          unit,
          district,
          type,
          office: chair,
          seats: 1,
          method: 'state-directory',
          digest: 'a'.repeat(64),
          date: first.day,
          rejected: true,
        },
      ],
    };
    const { book } = buildLedger(
      plan,
      new Map([
        [chair, party],
        ['tx-two-party-committee', party],
      ]),
      null,
    );
    LedgerSchema.parse(book);
    expect(read(book, 'sourcedRoster')).toMatchObject({
      rule: 'verify-single-chair',
      review: 'identity',
    });
    expect(read(book, 'sourcedRoster', 1)?.review).toBe('free');
    expect(read(book, 'sourcedRoster', 1)?.rule).not.toBe('verify-single-chair');
  });
  it('accepts verified pay and calendar check timestamps in the published ledger schema', () => {
    const observed: Observation = {
      ...office,
      hits:
        office.hits |
        bit('paySignal') |
        bit('citedPay') |
        bit('upcoming') |
        bit('track') |
        bit('filingDestination') |
        bit('cutoffTime'),
      evidence: {
        pay: {
          office: 'mayor',
          unit: office.unit,
          type: office.type,
          district: null,
          seats: 1,
          checked: first.day,
          unpaid: true,
          from: 'statute',
        },
        calendar: {
          office: 'mayor',
          unit: office.unit,
          type: office.type,
          district: null,
          seats: 1,
          fields: {
            upcoming: first.day,
            track: first.day,
            filingDestination: first.day,
            cutoffTime: first.day,
          },
        },
      },
    };
    const { book } = buildLedger(first, data(observed), null);
    expect(LedgerSchema.parse(book)).toEqual(book);
    for (const field of [
      'paySignal',
      'citedPay',
      'unpaid',
      'upcoming',
      'track',
      'filingDestination',
      'cutoffTime',
    ] as const) {
      expect(read(book, field)?.lastVerified).toBe(first.day);
    }
  });
});

describe('source channels in office ledgers', () => {
  it('expands legacy rules without paid escalation and rejects corrupt channels', () => {
    const { book } = buildLedger(first, data(), null);
    const legacy = LedgerSchema.parse({
      ...book,
      rules: book.rules.map((r) => {
        const copy = { ...r };
        delete copy.channels;
        return copy;
      }),
    });
    expect(steps(legacy)).toEqual(steps(book));
    expect(buildLedger(second, data(), legacy).book).toEqual(
      buildLedger(second, data(), book).book,
    );
    const initial = book.rules[0];
    for (const channels of [
      ['replay', 'unknown'],
      ['replay', 'replay'],
      ['replay', 'owner-review', 'paid-discovery-review'],
    ])
      expect(
        LedgerSchema.safeParse({
          ...book,
          rules: [{ ...initial, channels }, ...book.rules.slice(1)],
        }).success,
      ).toBe(false);
  });
  it('only queues discovery review for a measured unresolved office after every method failed', () => {
    const receipts: Plan['receipts'] = (['body-page', 'roster-page'] as const).map((method, i) => ({
      method,
      office: 'mayor',
      unit: office.unit,
      type: office.type,
      district: null,
      seats: 1,
      date: first.day,
      digest: String(i).repeat(64),
      rejected: true,
    }));
    const exhausted = { ...first, receipts };
    const selected = buildLedger(exhausted, data(), null).book;
    expect(read(selected, 'sourcedRoster')?.channels.slice(-2)).toEqual([
      'owner-review',
      'paid-discovery-review',
    ]);
    const row = selected.offices[0];
    if (!row) throw Error('Missing office');
    expect(officeSteps(selected, row, 'terms-stop').every((s) => s.channels.length === 0)).toBe(
      true,
    );
    const paid = (plan: Plan, observed = office) =>
      steps(buildLedger(plan, data(observed), null).book).some((s) =>
        s.channels.includes('paid-discovery-review'),
      );
    expect(paid({ ...exhausted, pending: 1 })).toBe(false);
    expect(paid({ ...first, receipts: receipts.slice(0, 1) })).toBe(false);
    expect(paid(exhausted, { ...office, hits: 0 })).toBe(false);
    expect(paid(exhausted, { ...office, hits: office.hits | bit('sourcedRoster') })).toBe(false);
    expect(
      paid({
        ...first,
        receipts: [
          ...receipts,
          ...receipts.map((r) => ({ ...r, rejected: false, digest: 'a' + r.digest.slice(1) })),
        ],
      }),
    ).toBe(false);
  });

  it('tracks untried newly-discovered official routes and boosts their unit scores without affecting tried or verified offices', () => {
    const paged: Observation = {
      ...office,
      page: true,
      hits: bit('nonPlaceholder') | bit('bodyPage'),
    };
    const firstBuild = buildLedger(first, data(paged), null);
    expect(firstBuild.untriedByRoute.get('pipeline-crawl|roster-page|sourcedRoster')).toBe(1);
    expect(firstBuild.scores.get(office.unit)).toBe(1);

    // Once a prior receipt exists for (office, sourcedRoster, roster-page), it is no longer untried.
    const triedPlan: Plan = {
      ...first,
      receipts: [
        {
          office: 'mayor',
          seats: 1,
          unit: office.unit,
          district: null,
          type: office.type,
          method: 'roster-page',
          date: first.day,
          digest: 'b'.repeat(64),
          rejected: false,
          outcome: 'zero_yield',
        },
      ],
    };
    const triedBuild = buildLedger(triedPlan, data(paged), null);
    expect(
      triedBuild.untriedByRoute.get('pipeline-crawl|roster-page|sourcedRoster'),
    ).toBeUndefined();

    // Newly gaining a bodyPage on a previously unpaged office marks it as an untried newly-discovered route.
    const unpagedPrior = buildLedger(first, data(office), null).book;
    expect(
      buildLedger(first, data(office), null).untriedByRoute.get(
        'pipeline-crawl|roster-page|sourcedRoster',
      ),
    ).toBeUndefined();
    const newlyPaged = buildLedger(second, data(paged), unpagedPrior);
    expect(newlyPaged.untriedByRoute.get('pipeline-crawl|roster-page|sourcedRoster')).toBe(1);
    expect(newlyPaged.scores.get(office.unit)).toBe(1);

    // Bounded recovery probe temporarily promotes an upgraded method for up to N units only.
    const multi = new Map<string, Observation>([
      ['mayor-a', { ...office, unit: 'census:111111' }],
      ['mayor-b', { ...office, unit: 'census:111112' }],
    ]);
    const zeroPlan: Plan = {
      ...first,
      receipts: [
        {
          office: 'mayor-a',
          seats: 1,
          unit: 'census:111111',
          district: null,
          type: office.type,
          method: 'roster-page',
          date: first.day,
          digest: 'c'.repeat(64),
          rejected: false,
          outcome: 'zero_yield',
        },
      ],
    };
    const withoutProbe = buildLedger(zeroPlan, multi, null);
    expect(read(withoutProbe.book, 'sourcedRoster', 0)?.methods[0]).toBe('body-page');
    const withProbe = buildLedger(zeroPlan, multi, null, undefined, {
      recoveryProbes: new Map([['roster-page', 1]]),
    });
    expect(read(withProbe.book, 'sourcedRoster', 0)?.methods[0]).toBe('roster-page');
    expect(read(withProbe.book, 'sourcedRoster', 1)?.methods[0]).toBe('body-page');

    // Actively cooling-down methods shift behind healthy alternatives, and chronic zero-yield units lose steady-state boosts.
    const cooled = buildLedger(first, data(paged), null, undefined, {
      coolingDownMethods: new Set(['roster-page']),
      chronicZeroYieldUnits: new Set([office.unit]),
    });
    LedgerSchema.parse(cooled.book);
    expect(read(cooled.book, 'sourcedRoster')?.methods).toEqual(['body-page', 'roster-page']);
    expect(cooled.scores.get(office.unit)).toBeUndefined();
    expect(cooled.untriedByRoute.size).toBe(0);
  });

  it('puts offices with a vanished sitting name first in the work list with daily refresh cadence', () => {
    const seated: Observation = {
      ...office,
      hits: bit('nonPlaceholder') | bit('sourcedRoster') | bit('withHolder'),
    };
    const built = buildLedger(first, data(seated), null, undefined, {
      vanishedOffices: new Map([['mayor', first.day]]),
    });
    LedgerSchema.parse(built.book);
    expect(built.scores.get(office.unit)).toBe(4);
    const rosterStep = read(built.book, 'sourcedRoster');
    expect(rosterStep?.days).toBe(1);
    expect(rosterStep?.checkOn).toBe(first.day);
  });
});
