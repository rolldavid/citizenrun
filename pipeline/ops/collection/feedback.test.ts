import { describe, expect, it } from 'vitest';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  BEFORE_AS_OF,
  BEFORE_VERSION,
  editionRows,
  writeBundle,
} from '../office-coverage/report/__fixtures__/zz-editions.fixtures.ts';
import { scanOffices } from '../office-scan.ts';
import { evidenceDigest, fieldDigest, zeroYieldDigest } from './attempts.ts';
import type { Attempt } from './attempts.ts';
import { learn } from './learning.ts';
import { bit } from './engine.ts';
import {
  attemptChecks,
  observationSchema,
  outcomes,
  quarantinePlacements,
  reconcile,
} from './feedback.ts';
import type { Observation, Receipt } from './feedback.ts';

const day = '2027-05-01';
const office = 'ky-fixture-house-1';
const checked = '2027-03-01T09:14:15.016Z';
const url = 'https://fixture.invalid/roster?token=synthetic-private';
const person = 'fixture-person:synthetic-private';
const roster = bit('sourcedRoster');
const scope = { unit: 'state:KY', district: 'fixture:one', type: 'state-house' };
const current: Observation = { ...scope, hits: roster, page: true, due: null };
const offices = new Map([[office, current]]);
const digest = evidenceDigest(office, person, url, checked);
const attempt: Attempt = { office, method: 'body-page', checked, digest, rejected: false };
const receipt: Receipt = {
  ...scope,
  method: attempt.method,
  date: '2027-03-01',
  digest,
  rejected: false,
};

describe('collection feedback', () => {
  it('requires the same direct holder observation and full roster in a pinned full edition', async () => {
    const base = editionRows('before');
    const proof = { source_url: url, checked_at: checked };
    const active = {
      office_key: office,
      person_key: person,
      since: null,
      until: null,
      field_meta: { person: proof },
    };
    async function check(holder: Record<string, unknown>, seats = 1) {
      const bucket = createMemoryBucket();
      await writeBundle(bucket, {
        version: BEFORE_VERSION,
        createdAt: BEFORE_AS_OF,
        rows: {
          ...base,
          office_powers: [],
          results: [],
          offices: base.offices?.map((o) => (o['slug'] === office ? { ...o, seats } : o)) ?? [],
          officeholders: [holder],
        },
      });
      const scan = await scanOffices(bucket, BEFORE_VERSION, day);
      const ky = scan.observations.get('KY');
      if (!ky) throw Error('Missing fixture');
      return reconcile([], [attempt], ky, scan.proofs, day, roster);
    }

    const matched = await check(active);
    expect(matched.pending).toBe(0);
    expect(matched.receipts).toMatchObject([{ digest, rejected: false, office, seats: 1 }]);
    expect(JSON.stringify(matched)).not.toMatch(/https:|synthetic-private|token=|fixture-person/u);
    const pending = { receipts: [], pending: 1 };
    expect(await check(active, 2)).toEqual(pending);
    for (const holder of [
      { ...active, person_key: 'fixture-person:another' },
      { ...active, term_end: '2027-04-30' },
      { ...active, field_meta: { person: { ...proof, source_url: url + '-other' } } },
      { ...active, field_meta: { person: { ...proof, checked_at: '2027-03-01T09:14:15.017Z' } } },
      { ...active, field_meta: { person: { ...proof, derived: { rule: 'result_winner' } } } },
    ])
      expect(await check(holder)).toEqual(pending);
  });

  it('retains only scoped digests and rejects additional raw evidence fields', () => {
    expect(observationSchema.parse(receipt)).toEqual(receipt);
    for (const change of [
      { url },
      { person_key: person },
      { digest: url },
      { office: url },
      { seats: 1 },
      { office, seats: 0 },
      { office, seats: 1.5 },
      { token: 'synthetic-private' },
    ])
      expect(observationSchema.safeParse({ ...receipt, ...change }).success).toBe(false);
  });

  it('drops expired and future observations, skipping attempts without a current office', () => {
    const stale = '2027-01-30',
      future = '2027-05-02';
    const oldRows = [stale, future].map((date) => ({ ...receipt, date }));
    const attempts = [stale, future].map((date) => ({
      ...attempt,
      checked: date + checked.slice(10),
    }));
    attempts.push({ ...attempt, office: 'unknown-office' });
    expect(reconcile(oldRows, attempts, offices, new Set([digest]), day, roster)).toEqual({
      receipts: [],
      pending: 0,
    });
  });

  it('counts each pending, published and rejected observation once through replay', () => {
    expect(reconcile([], [attempt, attempt], offices, new Set(), day, roster)).toEqual({
      receipts: [],
      pending: 1,
    });
    const rejected = {
      ...attempt,
      rejected: true,
      digest: evidenceDigest(office, 'fixture-person:b', url, checked),
    };
    const rows = [attempt, rejected, attempt, rejected];
    const first = reconcile([], rows, offices, new Set([digest]), day, roster);
    expect(first.pending).toBe(0);
    expect(first.receipts).toHaveLength(2);
    expect(
      reconcile(first.receipts, rows.reverse(), offices, new Set([digest]), day, roster),
    ).toEqual(first);
    expect(outcomes('KY', first.receipts)).toEqual([
      {
        ...scope,
        office,
        state: 'KY',
        method: attempt.method,
        field: 'sourcedRoster',
        edition: receipt.date,
        attempted: 2,
        verified: 1,
        rejected: 1,
        cost: 0,
      },
    ]);
  });

  it('preserves a legacy digest only as broad evidence, even after a matching publication', () => {
    const exact = { ...receipt, office, seats: 2 };
    const now = new Map([[office, { ...current, seats: 2 }]]);
    const replay = reconcile([receipt], [attempt], now, new Set([digest]), day, roster);
    expect(replay.receipts).toEqual([receipt]);
    const legacy = outcomes('KY', [receipt]);
    expect(legacy[0]).not.toHaveProperty('office');
    expect(outcomes('KY', [exact, receipt, exact])).toEqual(legacy);
    expect(outcomes('KY', [receipt, exact, receipt])).toEqual(legacy);
  });

  it('keeps the original capacity on replay, and splits new observations by office and capacity', () => {
    const sibling = 'ky-fixture-house-2';
    const then = { ...receipt, office, seats: 1 };
    const now = new Map([
      [office, { ...current, seats: 2 }],
      [sibling, { ...current, seats: 2 }],
    ]);
    const fresh = { ...attempt, digest: evidenceDigest(office, 'fixture-person:b', url, checked) };
    const other = {
      ...attempt,
      office: sibling,
      digest: evidenceDigest(sibling, person, url, checked),
    };
    const proofs = new Set([digest, fresh.digest, other.digest]);
    const rows = reconcile([then], [attempt, fresh, other], now, proofs, day, roster);
    const history = outcomes('KY', [...rows.receipts, ...rows.receipts]);
    expect(history).toHaveLength(3);
    for (const identity of [
      { office, seats: 1 },
      { office, seats: 2 },
      { office: sibling, seats: 2 },
    ])
      expect(history).toContainEqual(
        expect.objectContaining({ ...identity, attempted: 1, verified: 1 }),
      );
    const quarantinedOffice = reconcile(
      [then],
      [{ ...attempt, office: sibling }],
      now,
      new Set(),
      day,
      roster,
    );
    expect(quarantinedOffice.receipts).toEqual([]);
    expect(quarantinedOffice.quarantined).toBe(1);
    expect(quarantinedOffice.quarantineReasons).toEqual({ office: 1 });
    for (const change of [{ office: sibling }, { seats: 2 }])
      expect(outcomes('KY', [then, { ...then, ...change }])).toEqual([]);
  });

  it('quarantines single conflicting receipts, keeps newer cost and first method/scope metadata', () => {
    const healthyDigest = evidenceDigest(office, 'fixture-person:healthy', url, checked);
    const healthyAttempt: Attempt = { ...attempt, digest: healthyDigest };
    const rejected = { ...attempt, rejected: true };
    for (const rows of [
      [attempt, rejected, healthyAttempt],
      [rejected, attempt, healthyAttempt],
    ]) {
      const res = reconcile([], rows, offices, new Set([healthyDigest]), day, roster);
      expect(res.receipts.map((r) => r.digest)).toEqual([healthyDigest]);
      expect(res.quarantined).toBe(1);
      expect(res.quarantineReasons).toEqual({ outcome: 1 });
    }
    expect(() => reconcile([], [rejected], offices, new Set([digest]), day, roster)).toThrow(
      /Conflicting/,
    );
    // Method and scope metadata differences keep the first value; cost keeps the newer value.
    const costAndMethod = reconcile(
      [{ ...receipt, cost: 1 }],
      [{ ...attempt, method: 'state-directory', cost: 4 }],
      offices,
      new Set([digest]),
      day,
      roster,
    );
    expect(costAndMethod.quarantined).toBeUndefined();
    expect(costAndMethod.receipts).toHaveLength(1);
    expect(costAndMethod.receipts[0]).toMatchObject({
      digest,
      method: receipt.method,
      unit: receipt.unit,
      type: receipt.type,
      district: receipt.district,
      cost: 4,
    });
    const scopePreserved = outcomes('KY', [
      { ...receipt, cost: 1 },
      {
        ...receipt,
        method: 'state-directory',
        unit: 'state:OH',
        type: 'mayor',
        district: 'fixture:two',
        cost: 3,
      },
    ]);
    expect(scopePreserved).toMatchObject([
      {
        method: receipt.method,
        unit: receipt.unit,
        type: receipt.type,
        district: receipt.district,
        cost: 3,
        attempted: 1,
        verified: 1,
      },
    ]);
    // A date conflict quarantines only that receipt while healthy receipts survive.
    const dateConflict = reconcile(
      [{ ...receipt, office }],
      [{ ...attempt, checked: '2027-03-02T09:14:15.016Z' }, healthyAttempt],
      offices,
      new Set([digest, healthyDigest]),
      day,
      roster,
    );
    expect(dateConflict.receipts.map((r) => r.digest)).toEqual([healthyDigest]);
    expect(dateConflict.quarantined).toBe(1);
    expect(dateConflict.quarantineReasons).toEqual({ date: 1 });
  });
});

it('matches a page link only on exact office, value, date and direct source', async () => {
  const bucket = createMemoryBucket();
  const base = editionRows('before');
  const value = 'https://fixture.invalid/board';
  const proof = { source_url: url, checked_at: checked };
  await writeBundle(bucket, {
    version: BEFORE_VERSION,
    createdAt: BEFORE_AS_OF,
    rows: {
      ...base,
      office_powers: [],
      results: [],
      officeholders: [],
      offices:
        base.offices?.map((o) =>
          o['slug'] === office
            ? {
                ...o,
                body_page_url: value,
                contact_url: value,
                field_meta: {
                  body_page_url: proof,
                  contact_url: { ...proof, derived: { rule: 'other' } },
                },
              }
            : o,
        ) ?? [],
    },
  });
  const scan = await scanOffices(bucket, BEFORE_VERSION, day);
  const ky = scan.observations.get('KY');
  if (!ky) throw Error('Missing fixture');
  const link: Attempt = {
    ...attempt,
    field: 'bodyPage',
    digest: fieldDigest(office, 'bodyPage', value, url, checked),
  };
  const rows = [
    link,
    link,
    { ...link, digest: fieldDigest(office, 'bodyPage', url, value, checked) },
    { ...link, digest: fieldDigest(office, 'bodyPage', value, url, checked.replace('09:', '08:')) },
    {
      ...link,
      field: 'contact' as const,
      digest: fieldDigest(office, 'contact', value, url, checked),
    },
  ];
  const result = reconcile([], rows, ky, scan.proofs, day, roster);
  expect(result.pending).toBe(3);
  expect(outcomes('KY', result.receipts)).toMatchObject([{ field: 'bodyPage', verified: 1 }]);
  expect(JSON.stringify(result)).not.toContain('https:');
  const fieldConflict = reconcile(
    result.receipts,
    [{ ...link, field: 'contact' }],
    ky,
    scan.proofs,
    day,
    roster,
  );
  expect(fieldConflict.receipts).toEqual([]);
  expect(fieldConflict.quarantined).toBe(1);
  expect(fieldConflict.quarantineReasons).toEqual({ field: 1 });
});

describe('collection check isolation', () => {
  const independent = ['local', 'judges', 'directories', 'rosters', 'photos', 'member_types'].map(
    (name) => ({ name, passed: true }),
  );
  const missed = { name: 'wikidata', passed: false };
  it('keeps the independent sources available when only Wikidata failed', () => {
    expect(attemptChecks([...independent, missed])).toBe('without-wikidata');
    const history = { name: 'wikidata_history', passed: false };
    expect(attemptChecks([...independent, { ...missed, passed: true }, history])).toBe(
      'without-history',
    );
    expect(() => attemptChecks([...independent, history])).toThrow('Incomplete local checks');
    expect(() => attemptChecks([...independent, missed, history])).toThrow(
      'Incomplete local checks',
    );
    expect(attemptChecks([...independent, { ...missed, passed: true }])).toBe('complete');
  });
  it('rejects missing evidence, ambiguous or failed checks on the independent path', () => {
    for (const checks of [
      [],
      [missed],
      [...independent, missed, { ...missed, passed: true }],
      [...independent, missed, { name: 'other', passed: false }],
      ...independent.map((x) => [missed, ...independent.filter((y) => x !== y)]),
      ...independent.map((x) => independent.map((y) => ({ ...y, passed: y !== x }))),
    ])
      expect(() => attemptChecks(checks)).toThrow('Incomplete local checks');
  });
});
it('isolates disputed placement digests without counting either verdict or changing the source', () => {
  const valid = { ...attempt, digest: 'f'.repeat(64) };
  const rejected = { ...attempt, rejected: true };
  const input = [rejected, valid];
  const proofs = new Set([digest, valid.digest]);
  const held = quarantinePlacements([receipt], input, proofs);
  expect(held).toEqual({ previous: [], attempts: [valid], disputed: 1 });
  expect(input).toHaveLength(2);
  expect(
    reconcile(held.previous, held.attempts, offices, proofs, day, roster).receipts.map(
      (r) => r.digest,
    ),
  ).toEqual([valid.digest]);
  expect(quarantinePlacements([{ ...receipt, rejected: true }], [attempt], proofs)).toEqual({
    previous: [],
    attempts: [],
    disputed: 1,
  });
  expect(quarantinePlacements([], input, new Set())).toEqual({
    previous: [],
    attempts: input,
    disputed: 0,
  });
  expect(quarantinePlacements([receipt], input, new Set())).toEqual({
    previous: [],
    attempts: [valid],
    disputed: 1,
  });
  expect(quarantinePlacements([], [attempt, rejected], new Set()).disputed).toBe(1);
  const malformed = quarantinePlacements([], [{ ...rejected, field: 'contact' }], proofs);
  expect(() => reconcile([], malformed.attempts, offices, proofs, day, roster)).toThrow(
    'Conflicting publication evidence',
  );
});

describe('self-improving zero-yield, cost and cross-lane feedback (ENG-06/ENG-08)', () => {
  it('records zero-yield attempts without proof and demotes non-yielding sources in learning', () => {
    const deadAttempts: Attempt[] = [1, 2, 3, 4].map((n) => ({
      office,
      method: 'body-page',
      checked: `2027-04-1${String(n)}T09:00:00Z`,
      digest: zeroYieldDigest(
        office,
        'body-page',
        'sourcedRoster',
        `2027-04-1${String(n)}T09:00:00Z`,
      ),
      rejected: false,
      outcome: 'zero_yield',
      cost: 2,
    }));
    const goodAttempt: Attempt = {
      office,
      method: 'state-directory',
      checked,
      digest,
      rejected: false,
      outcome: 'verified',
      cost: 0,
    };
    const reconciled = reconcile(
      [],
      [...deadAttempts, goodAttempt],
      offices,
      new Set([digest]),
      day,
      roster,
    );
    expect(reconciled.pending).toBe(0);
    expect(reconciled.receipts).toHaveLength(5);
    const history = outcomes('KY', reconciled.receipts);
    const deadOutcome = history.find((h) => h.method === 'body-page');
    expect(deadOutcome).toMatchObject({ attempted: 1, verified: 0, rejected: 0, cost: 2 });
    const ranked = learn(
      history,
      {
        state: 'KY',
        unit: scope.unit,
        district: scope.district,
        office,
        type: scope.type,
        field: 'sourcedRoster',
      },
      ['body-page', 'state-directory'],
    );
    expect(ranked[0]).toBe('state-directory');
  });

  it('reconciles cross-lane pay and result receipts alongside roster receipts', () => {
    const payDigest = fieldDigest(office, 'pay', '12000', url, checked);
    const payAttempt: Attempt = {
      office,
      field: 'pay',
      method: 'pay-schedule',
      checked,
      digest: payDigest,
      rejected: false,
      outcome: 'verified',
    };
    const result = reconcile([], [payAttempt], offices, new Set([payDigest]), day, roster);
    expect(result.receipts).toHaveLength(1);
    expect(outcomes('KY', result.receipts)).toMatchObject([
      { field: 'pay', method: 'pay-schedule', attempted: 1, verified: 1, rejected: 0 },
    ]);
  });
});
