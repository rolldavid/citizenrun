import { createHash } from 'node:crypto';
import type { BElection, BFilingTrack, FieldMetaRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { runStage, type StageModule } from '../../lib/runner.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { fixtureContext, fakeFetcher } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import {
  CALENDAR_EVIDENCE_FILE,
  calendarReceipts,
  calendarClaims,
} from '../../templates/calendar-evidence.ts';
import { RULE_CHECKS_FILE, readRuleChecks } from '../../templates/rule-checks.ts';
import { calendarFeedback } from './calendar-feedback.ts';
import { verifiedChecks } from './refresh.ts';

const now = new Date('2026-12-21T10:15:00.000Z');
const checked_at = '2026-12-21T10:00:00.000Z';
const day = checked_at.slice(0, 10),
  state = 'ZZ',
  office = 'zz-fixture-mayor';
const published = '2099-01-01T00:00:00.000Z';
const row = {
  unit: 'census:123456',
  type: 'mayor',
  district: 'city:123456',
  seats: 1,
  due: null,
  hits: 0,
  page: false,
};
const ref = {
  slug: office,
  office_type_id: row.type,
  jurisdiction_key: row.unit,
  district_key: row.district,
  seats: row.seats,
};
const p: FieldMetaRow = {
  source_url: 'https://example.test/zz/code',
  rule_citation: 'ZZ 445',
  quote: 'The election is on May 1. File with the clerk March 1 to 3 by noon.',
  checked_at,
  confidence: 'medium',
};
const id = createHash('sha256')
  .update(JSON.stringify([state, p.source_url, p.quote, p.rule_citation]))
  .digest('hex');
const rule = {
  state,
  id,
  reason: 'grounded',
  checked_at,
  text_sha256: 'b'.repeat(64),
  elections: 1,
  tracks: 1,
  fields: 2,
};
const e: BElection = {
  office_key: office,
  source_key: 'zz-race',
  kind: 'general',
  party: null,
  election_date: '2027-05-01',
  turnout_class: 'odd_year_general',
  elects_outright: null,
  deadline_conflict: null,
  field_meta: { election_date: p },
};
const path: BFilingTrack = {
  source_key: 'zz-file',
  election_key: e.source_key,
  track: 'nonpartisan',
  basis: 'computed',
  fee_cents: null,
  signatures: null,
  petition_due: null,
  petition_opens: null,
  where_to_file: 'Clerk',
  opens_on: '2027-03-01',
  closes_on: '2027-03-03',
  closes_time: '12:00',
  source_url: p.source_url,
  quote: p.quote,
  confidence: p.confidence,
  checked_at,
  rule_citation: p.rule_citation ?? null,
  field_meta: { where_to_file: p, closes_time: p },
};
const common = {
  state,
  day,
  now,
  refs: [ref],
  elections: [e],
  checks: new Map([[id, checked_at]]),
  sha256: 'e'.repeat(64),
};
const complete = { upcoming: day, track: day, filingDestination: day, cutoffTime: day };

async function setup() {
  const bucket = createMemoryBucket();
  const ctx = fixtureContext({ bucket, now, fetcher: fakeFetcher(bucket, {}) });
  async function write(
    stage: StageModule['id'],
    rows: readonly Record<string, unknown>[],
    passed = true,
  ) {
    const module: StageModule = {
      id: stage,
      milestone: 2,
      states: () => Promise.resolve([state]),
      blockingChecks: [],
      async run(_ctx, _state, opts) {
        const file = await opts.out.writeRows(
          stage === 's03-templates' ? RULE_CHECKS_FILE : CALENDAR_EVIDENCE_FILE,
          rows,
        );
        return {
          files: [file],
          checks: [{ name: 'check', passed, detail: 'fixture' }],
          datasets: {},
        };
      },
    };
    await runStage(module, ctx, [state], { dryRun: false });
  }
  await write('s03-templates', [rule]);
  const input: { sha256?: string } = {};
  const checks = await readRuleChecks(ctx, state, {
    elections: [e],
    tracks: [path],
    receipts: [],
    input,
  });
  expect(input.sha256).toBeTruthy();
  const opts = { ...common, ...input, checks };
  const dates = calendarReceipts(opts),
    routes = calendarReceipts({ ...opts, tracks: [path] });
  expect(dates).toHaveLength(1);
  expect(routes).toHaveLength(3);
  await write('s04-expand', dates);
  await write('s05-deadlines', routes);
  async function read(
    change: {
      e?: BElection;
      scope?: typeof row;
      paths?: BFilingTrack[];
      at?: Date;
      published?: string;
    } = {},
  ) {
    const scope = change.scope ?? row;
    const scan = calendarClaims(day);
    const event = scan.election(change.e ?? e);
    for (const t of change.paths ?? [path]) scan.track(event, t);
    const claims = scan.take(state, office, scope) ?? {};
    return (
      await calendarFeedback(
        bucket,
        state,
        change.at ?? now,
        change.published ?? published,
        new Map([[office, scope]]),
        new Map([[office, claims]]),
      )
    ).get(office);
  }
  return { dates, routes, write, read };
}
describe('refresh calendar evidence', () => {
  it('binds every date, explicit destination and cutoff to its current office and source', async () => {
    const { read } = await setup();
    expect(await read()).toEqual(complete);
    const evidence = { calendar: { ...row, office, fields: complete } };
    expect(Object.fromEntries(verifiedChecks(office, row, day, evidence, new Map()) ?? [])).toEqual(
      complete,
    );
    for (const scope of [
      { ...row, seats: 2 },
      { ...row, district: 'city:654321' },
      { ...row, unit: 'census:654321' },
      { ...row, type: 'clerk' },
    ]) {
      expect(await read({ scope })).toBeUndefined();
      expect(verifiedChecks(office, scope, day, evidence, new Map())?.size).toBe(0);
    }
    expect(await read({ e: { ...e, election_date: '2027-06-01' } })).toBeUndefined();
    expect(
      await read({
        e: {
          ...e,
          field_meta: { election_date: { ...p, source_url: 'https://example.test/zz/other' } },
        },
      }),
    ).toBeUndefined();
    expect(await read({ published: '2000-01-01T00:00:00.000Z' })).toBeUndefined();
    expect(await read({ at: new Date('2026-12-21T09:59:00.000Z') })).toBeUndefined();
    expect(await read({ at: new Date('2027-03-20T10:00:00.000Z') })).toBeUndefined();
  });
  it('does not splice two routes or credit changed input, even if their statute is shared', async () => {
    const { read } = await setup();
    const extra = { ...path, source_key: 'zz-other' };
    for (const paths of [
      [path, extra],
      [{ ...path, fee_cents: 0 }],
      [{ ...path, where_to_file: 'State' }],
      [{ ...path, closes_time: null }],
      [{ ...path, checked_at: '2026-12-20T12:00:00.000Z' }],
      [path, path],
    ]) {
      expect(await read({ paths })).toEqual({ upcoming: day });
    }
    const fields = (tracks: BFilingTrack[]) =>
      calendarReceipts({ ...common, tracks }).map((r) => r.field);
    expect(fields([path, { ...extra, where_to_file: null }])).toEqual(['track', 'cutoffTime']);
    expect(fields([path, { ...extra, closes_time: null }])).toEqual(['track', 'filingDestination']);
    expect(
      fields([
        path,
        { ...extra, field_meta: { ...extra.field_meta, opens_on: { ...p, confidence: 'low' } } },
      ]),
    ).toEqual([]);
    expect(fields([path, { ...extra, basis: 'scraped' }])).toEqual([]);
    expect(fields([path, { ...extra, closes_on: '2027-10-01' }])).toEqual([]);
    expect(fields([{ ...path, field_meta: {} }])).toEqual(['track']);
    const rows = (tracks: BFilingTrack[]) => calendarReceipts({ ...common, tracks });
    expect(rows([path, extra])).toEqual(rows([extra, path]));
  });
  it('rejects incomplete bulk reads, carried evidence, ambiguous offices and stale or withdrawn proofs', async () => {
    const next = { ...e, source_key: 'next', field_meta: {} };
    expect(calendarReceipts({ ...common, elections: [e, next] })).toEqual([]);
    expect(calendarReceipts({ ...common, refs: [ref, ref] })).toEqual([]);
    expect(
      calendarReceipts({ ...common, checks: new Map([[id + ':carried', checked_at]]) }),
    ).toEqual([]);
    expect(calendarReceipts({ ...common, now: new Date('2027-12-21') })).toEqual([]);
    const { write, read, dates } = await setup();
    await write('s04-expand', [...dates, ...dates]);
    await expect(read()).rejects.toThrow('Conflicting calendar evidence');
    await write('s04-expand', dates);
    await write('s03-templates', [{ ...rule, text_sha256: 'c'.repeat(64) }]);
    expect(await read()).toBeUndefined();
    await write('s03-templates', [rule], false);
    expect(await read()).toBeUndefined();
  });
});
