import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { runStage, type StageModule } from '../../lib/runner.ts';
import { payClaim, payReceipts, payStamps, PAY_EVIDENCE_FILE } from '../../pay/evidence.ts';
import { PAY_FILES, type PayRegisterRow, type StatutePayRow } from '../../pay/schema.ts';
import type { TemplateOutput } from '../../templates/output.ts';
import { payFeedback } from './pay-feedback.ts';
import { verifiedChecks } from './refresh.ts';

const now = new Date('2026-06-01T12:00:00.000Z'),
  day = '2026-06-01',
  state = 'ZZ';
const checked = '2026-06-01T06:00:00.000Z';
const origin = {
  source_url: 'https://example.gov/county/current',
  quote: 'Clerk annual rate is 100 dollars.',
  checked_at: checked,
};
const pay = { kind: 'salary', period: 'year', amount_cents: 10000 } as const;
const reg: PayRegisterRow = {
  ...origin,
  register: 'zz-register',
  year: 2026,
  jurisdiction_key: 'census:123456',
  office_type_id: 'county-clerk',
  title_contains: null,
  position: 'Clerk',
  rows_reported: 1,
  pay,
  benefits: null,
};
const meta = { ...origin, confidence: 'medium' };
const office = {
  slug: 'zz-county-clerk',
  title: 'ZZ County Clerk',
  jurisdiction_key: reg.jurisdiction_key,
  district_key: 'county:12345',
  office_type_id: reg.office_type_id,
  seats: 1,
  placeholder: false,
  pay_kind: pay.kind,
  pay_period: pay.period,
  pay_amount_cents: pay.amount_cents,
  pay_annual_cents: pay.amount_cents,
  field_meta: { pay_kind: meta, pay_amount_cents: meta, pay_period: meta, pay_annual_cents: meta },
};
const row = {
  unit: office.jurisdiction_key,
  type: office.office_type_id,
  district: office.district_key,
  seats: 1,
  hits: 0,
  page: false,
  due: null,
};
const offices = new Map([[office.slug, row]]);
const claim = payClaim(office, day);
if (!claim) throw Error('Invalid fixture');
const claims = new Map([[office.slug, claim]]);
const stamps = {
  register: { finished: now.toISOString(), sha: 'a'.repeat(64) },
  statute: { finished: now.toISOString(), sha: 'b'.repeat(64) },
  template: { finished: now.toISOString(), sha: 'c'.repeat(64) },
};
const payroll = { register: [reg], statute: [] };
const checkedOffice = payReceipts(state, now, [office], stamps, null, payroll);
const source = { ...origin, checked_at: undefined, citation: 'Section 1' };
const law = {
  state,
  office_types: [reg.office_type_id],
  pay: { ...pay, ...source },
  grounded: { pay: { grounded: true, checked_at: checked, reason: 'grounded' } },
} as unknown as StatutePayRow;
function template(reason: 'grounded' | 'carried' = 'grounded') {
  return {
    state,
    template: { sample: [{ office_type: reg.office_type_id, pay: { ...pay, ...source } }] },
    grounded: {
      'sample.0.pay': { grounded: true, reason, checked_at: checked, text_sha256: 'e'.repeat(64) },
    },
  } as unknown as TemplateOutput;
}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(now);
});
afterEach(() => {
  vi.useRealTimers();
});

describe('direct compensation receipts', () => {
  it('keeps the correct unit, scope and source in the digest and publishes no raw evidence', () => {
    expect(checkedOffice).toHaveLength(1);
    expect(checkedOffice[0]).toMatchObject({
      office: office.slug,
      from: 'register',
      checked,
      input: stamps.register.sha,
      digest: claim.digest,
    });
    expect(JSON.stringify(checkedOffice)).not.toMatch(
      /example\.gov|county:12345|100 dollars|ZZ County Clerk/u,
    );
    for (const change of [
      { seats: 2 },
      { jurisdiction_key: 'census:000777' },
      { district_key: 'county:12346' },
      { slug: 'zz-another-clerk' },
      { title: 'Another clerk' },
      { office_type_id: 'county-exec' },
      { pay_amount_cents: 11000, pay_annual_cents: 11000 },
    ]) {
      expect(payClaim({ ...office, ...change }, day)?.digest).not.toBe(claim.digest);
    }
  });
  it('requires all stated components without conflicting, secondary, derived, or weak proofs', () => {
    for (const p of [
      { ...meta, confidence: 'low' },
      { ...meta, quote: 'Altered' },
      { ...meta, source_url: 'http://example.gov/unsafe' },
      { ...meta, conflict: [] },
      { ...meta, second_source_url: 'https://example.gov/other' },
      { ...meta, derived: { rule: 'example' } },
      { ...meta, checked_at: '2026-05-10T00:00:00.000Z' },
    ]) {
      expect(
        payClaim({ ...office, field_meta: { ...office.field_meta, pay_period: p } }, day),
      ).toBeUndefined();
    }
    for (const changed of [
      { placeholder: true },
      { pay_annual_cents: null },
      { pay_amount_cents: 0, pay_annual_cents: 0 },
      { pay_kind: null, pay_annual_cents: null, pay_amount_cents: null, pay_max_cents: 10000 },
      { pay_period: 'day' },
      { pay_period: 'month' },
      { pay_period: 'meeting' },
    ])
      expect(payClaim({ ...office, ...changed }, day)).toBeUndefined();
    const perDay = payClaim(
      { ...office, pay_period: 'day', pay_kind: 'stipend', pay_annual_cents: null },
      day,
    );
    expect(perDay).toBeDefined();
    const unpaid = payClaim(
      { ...office, pay_kind: 'none', pay_amount_cents: 0, pay_annual_cents: 0 },
      day,
    );
    expect(unpaid?.unpaid).toBe(true);
  });
  it('withholds mismatches, old payroll, ambiguous rows, missing files and post-stage checks', () => {
    const candidates = [
      { ...reg, year: 2025 },
      { ...reg, year: 2027 },
      { ...reg, office_type_id: 'mayor' },
      { ...reg, jurisdiction_key: 'census:666666' },
      { ...reg, pay: null },
      { ...reg, source_url: 'https://example.gov/wrong' },
      { ...reg, quote: 'other' },
      { ...reg, pay: { ...pay, amount_cents: 1 } },
    ];
    for (const r of candidates)
      expect(
        payReceipts(state, now, [office], stamps, null, { register: [r], statute: [] }),
      ).toHaveLength(0);
    expect(
      payReceipts(state, now, [office], stamps, null, { register: [reg, reg], statute: [] }),
    ).toHaveLength(0);
    expect(payReceipts(state, now, [office], {}, null, payroll)).toHaveLength(0);
    expect(
      payReceipts(
        state,
        now,
        [office],
        { register: { ...stamps.register, finished: '2026-06-01T05:00:00.000Z' } },
        null,
        payroll,
      ),
    ).toHaveLength(0);
  });
  it('allows exact grounded roles and rejects a carry, wrong state, or conflicting assignment', () => {
    const actual = { statute: [law], register: [] };
    expect(payReceipts(state, now, [office], stamps, null, actual)[0]?.from).toBe('statute');
    expect(payReceipts(state, now, [office], stamps, template())[0]?.from).toBe('template');
    expect(payReceipts(state, now, [office], stamps, template('carried'))).toHaveLength(0);
    expect(payReceipts('YY', now, [office], stamps, template(), actual)).toHaveLength(0);
    expect(payReceipts(state, now, [office], stamps, template(), actual)).toHaveLength(0);
    expect(payReceipts(state, now, [office], stamps, template(), payroll)).toHaveLength(0);
    expect(
      payReceipts(state, now, [office], stamps, null, {
        register: [],
        statute: [{ ...law, grounded: {} }],
      }),
    ).toHaveLength(0);
  });
});

async function fixture() {
  const bucket = createMemoryBucket();
  const ctx = fixtureContext({ bucket, now, fetcher: fakeFetcher(bucket, {}) });
  async function write(
    stage: StageModule['id'],
    name: string,
    rows: readonly Record<string, unknown>[],
    fail?: string,
  ) {
    const m: StageModule = {
      id: stage,
      milestone: 2,
      states: () => Promise.resolve([state]),
      blockingChecks: [],
      async run(_ctx, _st, opts) {
        const checks = ['known', 'roster_known_keys', 'slug_unique'].map((key) => ({
          name: key,
          detail: 'fixture',
          passed: true,
        }));
        if (fail) checks.push({ name: fail, detail: 'fixture', passed: false });
        return { files: [await opts.out.writeRows(name, rows)], checks, datasets: {} };
      },
    };
    await runStage(m, ctx, [state], { dryRun: false });
  }
  await write('s03-pay', PAY_FILES.register, [reg]);
  await write('s03-templates', 'template', [{ edition: 1 }]);
  const current = await payStamps(bucket, state);
  const rates = payReceipts(state, now, [office], current, null, payroll);
  expect(rates).toHaveLength(1);
  await write('s04-expand', PAY_EVIDENCE_FILE, rates);
  const read = () => payFeedback(bucket, state, now, now.toISOString(), offices, claims);
  return { bucket, write, read, rates, current };
}
describe('private compensation readback', () => {
  it('credits only the exact published office and respects its original clock', async () => {
    const { bucket, read } = await fixture();
    const found = await read(),
      check = found.get(office.slug);
    if (!check) throw Error('Missing check');
    expect(check.from).toBe('register');
    const verified = verifiedChecks(office.slug, row, day, { pay: check }, new Map());
    expect([...(verified ?? [])]).toEqual([
      ['paySignal', day],
      ['citedPay', day],
    ]);
    expect(
      verifiedChecks(office.slug, { ...row, seats: 2 }, day, { pay: check }, new Map())?.size,
    ).toBe(0);
    expect(
      verifiedChecks(office.slug, row, day, { pay: { ...check, unpaid: true } }, new Map())?.get(
        'unpaid',
      ),
    ).toBe(day);
    for (const map of [
      new Map([[office.slug, { ...claim, digest: 'd'.repeat(64) }]]),
      new Map([[office.slug, { ...claim, seats: 2 }]]),
    ])
      expect((await payFeedback(bucket, state, now, now.toISOString(), offices, map)).size).toBe(0);
    expect((await payFeedback(bucket, state, now, checked, offices, claims)).size).toBe(0);
    expect(
      (await payFeedback(bucket, state, new Date('2026-06-03'), now.toISOString(), offices, claims))
        .size,
    ).toBe(0);
    expect(
      (
        await payFeedback(
          bucket,
          state,
          new Date('2026-06-01T05:00Z'),
          now.toISOString(),
          offices,
          claims,
        )
      ).size,
    ).toBe(0);
  });
  it('invalidates a replaced or failed source, not an unrelated template', async () => {
    const { write, read } = await fixture();
    await write('s03-templates', 'template', [{ edition: 2 }]);
    expect((await read()).size).toBe(1);
    await write('s03-pay', PAY_FILES.register, [{ ...reg, year: 2025 }]);
    expect((await read()).size).toBe(0);
    await write('s03-pay', PAY_FILES.register, [reg], 'invalid');
    expect((await read()).size).toBe(0);
  });
  it('rejects a duplicate and holds failed office checks separately from person imports', async () => {
    const { write, read, rates, current } = await fixture();
    await write('s04-expand', PAY_EVIDENCE_FILE, [...rates, ...rates]);
    await expect(read()).rejects.toThrow(/Duplicate/u);
    await write('s04-expand', PAY_EVIDENCE_FILE, rates, 'office_conflict');
    expect((await read()).size).toBe(0);
    await write('s02-known', PAY_EVIDENCE_FILE, rates, 'holder_dates:openstates-people');
    expect((await read()).size).toBe(0);
    const chambers = payReceipts(state, now, [office], current, template());
    await write('s02-known', PAY_EVIDENCE_FILE, chambers, 'holder_dates:openstates-people');
    expect((await read()).get(office.slug)?.from).toBe('template');
    await write('s02-known', PAY_EVIDENCE_FILE, chambers, 'wrong_geometry');
    expect((await read()).size).toBe(0);
  });
});
