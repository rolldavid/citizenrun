import {
  BDonorEntityNameSchema,
  BDonorEntitySchema,
  BEntityTopicLinkSchema,
  BFinanceFilerLinkSchema,
  BLabelChangeSchema,
  BMoneyCategoryBreakdownSchema,
  BMoneyPersonCycleSchema,
  BMoneyReceiptSchema,
  BMoneyScopeSchema,
  BMoneySpendingLineSchema,
  BMoneySpendingPayeeSchema,
} from '@citizenrun/shared/kinds';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { bucketKeys, isPrivateKey } from '../../lib/bucket.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import { NO_FETCHER, createRunContext, readStageMeta, readStageRows } from '../../lib/runner.ts';
import type { RunContext, StageMeta } from '../../lib/runner.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { getTestBucket, resetStorage, testRunId } from '../../testing/setup.ts';
import { BUILD_ENV } from '../build-testing.ts';
import { stateFixtureTopicFiles } from '../__fixtures__/topics-state/zz-topics-state.ts';
import type { BMoneyPersonCycle } from '../types.ts';
import {
  fakeRepo,
  fakeAdapterData,
  fakeEntries,
  fakeLocalEntry,
  fakeLocalRepo,
  fakeStatewideEntry,
  fakeStatewideRepo,
  makeFakeEntry,
} from './__fixtures__/fake/zz-fake-adapter.ts';
import {
  writeFakeLocalInputs,
  writeFakeNicknames,
  writeFakeStageInputs,
} from './__fixtures__/fake/zz-fake-stage.ts';
import { readStateInputs, stateReportPaths } from '../bundle-state.ts';
import {
  AGREEMENT_QUEUE_FILE,
  SPENDING_AGREEMENT_QUEUE_FILE,
  STATE_TOPIC_MATCH_FILE,
  STATE_TOPIC_QUEUE_FILE,
  StateAgreementQueueFileSchema,
  StateLinkQueueFileSchema,
  StateRunReportSchema,
  moneyStateCommand,
  runMoneyState,
} from './run.ts';
import type { MoneyStateDeps } from './run.ts';
import { StateSpendingAgreementQueueSchema } from './spending.ts';
import { StateTopicMatchReportSchema } from './topics-match.ts';
import { StateTopicQueuesSchema } from './topics.ts';
import type { StateAdapterEntry, StateSummaryRow } from './types.ts';

const NOW = '2026-06-01T12:00:00.000Z';
const STAGE = 's07-money-state';
const OUT_PREFIX = `stage-out/${STAGE}/`;

const ZZ_ANDREW = 'openstates:ocd-person/zz-fixture-0001';
const ZZ_BETH = 'openstates:ocd-person/zz-fixture-0002';
const ZZ_CARL = 'openstates:ocd-person/zz-fixture-0003';
const ZZ_EVAN = 'filing:zz-sos:evan-fixturely';
const ZZ_DANA = 'filing:zz-sos:dana-fixturewood';
const ZZ_GWEN = 'openstates:ocd-person/zz-fixture-0010';
const ZZ_HANK = 'roster:zz-attorney-general:fixture-0011';

let bucket: DataBucket;

beforeEach(async () => {
  await resetStorage();
  bucket = (await getTestBucket('data')).bucket;
});

function context(opts: { bucket?: DataBucket; fetcher?: Fetcher } = {}) {
  const { log, lines } = captureLogger();
  const ctx = createRunContext({
    env: { ...BUILD_ENV, PIPELINE_RUN_ID: testRunId() },
    now: new Date(NOW),
    bucket: opts.bucket ?? bucket,
    fetcher: opts.fetcher ?? NO_FETCHER,
    log,
  });
  return {
    ctx,
    lines,
    events: (event: string) =>
      lines
        .map((line) => line.parsed)
        .filter(
          (line) =>
            line['event'] === event && (!event.startsWith('stage.') || line['stage'] === STAGE),
        ),
  };
}

function deps(adapters: readonly StateAdapterEntry[] = fakeEntries()): MoneyStateDeps {
  return { repoRoot: fakeRepo(), adapters };
}

async function loadInputs(ctx: RunContext, states: readonly ('ZZ' | 'LA' | 'ZX')[]) {
  for (const state of states) {
    await writeFakeStageInputs(ctx, state);
  }
  await writeFakeNicknames(ctx);
}

async function keys(prefix = ''): Promise<string[]> {
  const out: string[] = [];
  for await (const info of bucket.list(prefix)) {
    out.push(info.key);
  }
  return out.sort();
}

async function rows<T>(state: string, file: string, schema: z.ZodType<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const row of readStageRows(bucket, STAGE, state, file, schema)) {
    out.push(row);
  }
  return out;
}

async function json<T>(state: string, file: string, schema: z.ZodType<T>): Promise<T> {
  const value = await bucket.getJson(bucketKeys.stageOut(STAGE, state, file), schema);
  if (value === null) throw new Error(`no ${file}`);
  return value;
}

async function meta(state: string): Promise<StageMeta | null> {
  return readStageMeta(bucket, STAGE, state);
}

/** A ZZ entry over the fixture data with the given profile keys. */
function zzWith(
  profile: Parameters<typeof makeFakeEntry>[2],
  data = fakeAdapterData('ZZ'),
): StateAdapterEntry[] {
  return [makeFakeEntry('ZZ', data, profile), ...fakeEntries().filter((e) => e.state !== 'ZZ')];
}

/** The fixture entries with ZZ's replaced by one that lists its statewide campaigns. */
function withStatewideZz(): StateAdapterEntry[] {
  const zz = fakeStatewideEntry('ZZ');
  return [zz, ...fakeEntries().filter((e) => e.state !== zz.state)];
}

/** A fetcher that records every call and answers none. */
function recordingFetcher(): Fetcher & { calls: FetchRequest[] } {
  const calls: FetchRequest[] = [];
  const refuse = (req: FetchRequest) => {
    calls.push(req);
    return Promise.reject(new Error('a refused state makes no request'));
  };
  return { calls, fetch: refuse, download: refuse, stream: refuse };
}

/** The bucket with every method call recorded. */
function recordingBucket(inner: DataBucket): { bucket: DataBucket; calls: string[] } {
  const calls: string[] = [];
  const proxy = new Proxy(inner, {
    get(target, property, receiver) {
      const value: unknown = Reflect.get(target, property, receiver);
      if (typeof value !== 'function') {
        return value;
      }
      return (...args: unknown[]) => {
        calls.push(String(property));
        return (value as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
  return { bucket: proxy, calls };
}

describe('money-state', { timeout: 60_000 }, () => {
  it('money-state refuses ZX, whose donor table lacks reviewed_on, with no_reviewed_table and writes nothing', async () => {
    const { ctx, events } = context();
    await loadInputs(ctx, ['ZX']);
    const result = await runMoneyState(ctx, 'ZX', deps());
    expect(result).toEqual({ outcome: 'refused', reason: 'no_reviewed_table', result: null });
    expect(events('money_state.refused')).toEqual([
      expect.objectContaining({ state: 'ZX', reason: 'no_reviewed_table' }),
    ]);
    expect(await keys(OUT_PREFIX)).toEqual([]);
  });

  it('a state with no registered adapter is refused with no_adapter', async () => {
    const { ctx, events } = context();
    expect(await runMoneyState(ctx, 'WA', deps())).toEqual({
      outcome: 'refused',
      reason: 'no_adapter',
      result: null,
    });
    // The repository's own registry registers no adapter for a state code it does not list.
    expect((await runMoneyState(ctx, 'ZQ', { repoRoot: fakeRepo() })).reason).toBe('no_adapter');
    expect(events('money_state.refused')).toHaveLength(2);
    expect(await keys(OUT_PREFIX)).toEqual([]);
  });

  it('ZZ with a reviewed table and reviewed links writes the six files and the two JSON files, each row parsing with its B- schema, and the same inputs twice give byte-identical files', async () => {
    const first = context();
    await loadInputs(first.ctx, ['ZZ']);
    const result = await runMoneyState(first.ctx, 'ZZ', deps());
    expect(result.outcome).toBe('written');
    const written = await meta('ZZ');
    expect(written?.files.map((f) => f.name)).toEqual([
      'donor_entities',
      'donor_entity_names',
      'finance_filer_links',
      'money_receipts',
      'money_person_cycles',
      'money_scopes',
      'money_category_breakdowns',
      'entity_topic_links',
      'label_changes',
      'money_spending_lines',
      'money_spending_payees',
      'queue-state-links.json',
      'queue-state-agreement.json',
      'report-state.json',
      'queue-state-topics.json',
      'report-topic-match.json',
      'queue-state-spending-agreement.json',
    ]);
    expect(written?.checks).toContainEqual({
      name: 'donor_table',
      passed: true,
      detail: expect.stringMatching(/^sha256=[0-9a-f]{64}; reviewed_on=2026-05-01$/),
    });
    expect(written?.datasets).toEqual({
      'wa-pdc-contributions': {
        edition: 'fixture',
        downloaded_on: '2026-05-01',
        source_url: 'https://fixture.example/data',
      },
    });
    // No federal-only table is written for a state.
    const objects = await keys(`${OUT_PREFIX}ZZ/`);
    for (const absent of [
      'money_filers',
      'money_filings',
      'entity_links',
      'entity_groups',
      'money_comparisons',
    ]) {
      expect(objects.some((key) => key.includes(absent))).toBe(false);
    }

    const entities = await rows('ZZ', 'donor_entities', BDonorEntitySchema);
    expect(entities).toHaveLength(4);
    expect(await rows('ZZ', 'donor_entity_names', BDonorEntityNameSchema)).toHaveLength(5);
    const links = await rows('ZZ', 'finance_filer_links', BFinanceFilerLinkSchema);
    expect(links.map((l) => [l.source_key, l.method, l.reviewed_on, l.committee_name])).toEqual([
      [`${ZZ_EVAN}|ZZ:ZZ-F-400|2026`, 'state_rule', '2026-05-01', 'Evan Fixturely'],
      [`${ZZ_ANDREW}|ZZ:ZZ-F-100|2026`, 'state_rule', '2026-05-01', 'Andrew Fixture'],
      [`${ZZ_BETH}|ZZ:ZZ-F-200|2024`, 'state_rule', '2026-05-01', 'Beth Fixturson'],
    ]);
    const receipts = await rows('ZZ', 'money_receipts', BMoneyReceiptSchema);
    expect(receipts.map((r) => [r.source_key, r.gross_cents, r.count, r.source_url])).toEqual([
      [
        'ZZ:2024:ZZ-F-200:state:ZZ:fixture-teachers-union:state_direct',
        150_000,
        1,
        'https://fixture.example/report/R200-1',
      ],
      [
        'ZZ:2026:ZZ-F-100:state:ZZ:fixture-builders-association:state_direct',
        105_000,
        2,
        'https://fixture.example/report/R100-3',
      ],
      [
        'ZZ:2026:ZZ-F-100:state:ZZ:fixture-builders-association:state_ie:support',
        75_000,
        null,
        'https://fixture.example/report/S-2',
      ],
      [
        'ZZ:2026:ZZ-F-100:state:ZZ:fixture-party-caucus:state_direct',
        120_000,
        1,
        'https://fixture.example/report/R100-2',
      ],
    ]);
    expect(
      receipts.every(
        (r) => r.source_files === null && r.filer_status === 'complete' && !r.matched_by_name,
      ),
    ).toBe(true);
    const cycles = await rows('ZZ', 'money_person_cycles', BMoneyPersonCycleSchema);
    expect(cycles.map((c) => [c.source_key, c.role, c.coverage, c.total_receipts_cents])).toEqual([
      [`${ZZ_DANA}|ZZ|2026`, 'candidate', 'race_pending', null],
      [`${ZZ_EVAN}|ZZ|2026`, 'candidate', 'covered', 5_000],
      [`${ZZ_ANDREW}|ZZ|2026`, 'both', 'covered', 634_999],
      [`${ZZ_BETH}|ZZ|2024`, 'officeholder', 'covered', 190_000],
      [`${ZZ_CARL}|ZZ|2026`, 'both', 'race_pending', null],
    ]);
    const andrew = cycles.find((c) => c.person_key === ZZ_ANDREW);
    expect(andrew).toMatchObject({
      committee_money_cents: 574_999,
      individual_itemised_cents: 50_000,
      type_breakdown: [{ fec_kind: 'party', cents: 120_000 }],
      election_key: 'zz-house-district-1|2026-11-03|general|',
      window_from: '2025-03-01',
      window_to: '2025-10-02',
    });
    const scopes = await rows('ZZ', 'money_scopes', BMoneyScopeSchema);
    expect(scopes).toHaveLength(1);
    expect(scopes[0]).toMatchObject({
      scope: 'ZZ',
      cycles: [2024, 2026],
      current_cycle: 2026,
      through: '2026-02-01',
      periods: [
        { cycle: 2024, summary_through: '2024-02-02', spending_through: '2024-12-31' },
        { cycle: 2026, summary_through: '2026-02-01', spending_through: '2026-05-01' },
      ],
      window_rule: 'latest_campaign',
      topic_lines_live: false,
      totals_as_filed: false,
      official_hosts: ['fixture.example'],
      state_site_url: 'https://fixture.example/search',
      rule_m: null,
    });
    const queue = await json('ZZ', 'queue-state-links.json', StateLinkQueueFileSchema);
    expect(queue.map((q) => [q.kind, q.personKey, q.filerId, q.cycle])).toEqual([
      ['state_no_filer', ZZ_DANA, null, null],
      ['state_link_proposed', ZZ_CARL, 'ZZ-F-300', 2026],
      ['state_reviewed_filer_absent', ZZ_CARL, 'ZZ-F-999', 2026],
    ]);
    const queueText = JSON.stringify(queue);
    for (const name of ['Carl', 'Fixtureman', 'Dana']) expect(queueText).not.toContain(name);
    const report = await json('ZZ', 'report-state.json', StateRunReportSchema);
    expect(report).toMatchObject({
      state: 'ZZ',
      adapter: 'wa-pdc',
      run_id: first.ctx.runId,
      persons: { officeholder: 1, candidate: 2, both: 2 },
      links_used: { state_rule: 3, name_match: 0 },
      link_recovered_without_office: 0,
      rows_read: 12,
      rows_by_category: { organisation: 6, party_caucus: 1, individual: 4, self: 1 },
      unnamed_org: { rows: 2, cents: 260_000 },
      below_floor: 1,
      negative_total: 0,
      receipts: { state_direct: 3, state_ie: 1 },
      person_cycles: { covered: 3, race_pending: 2 },
      races_pending: 1,
      requests: 0,
    });
    const reportText = JSON.stringify(report);
    for (const text of ['FIXTURE', 'Fixture', 'Andrew']) expect(reportText).not.toContain(text);

    const second = context();
    expect((await runMoneyState(second.ctx, 'ZZ', deps())).outcome).toBe('written');
    const again = await meta('ZZ');
    const sha = (m: StageMeta | null) =>
      (m?.files ?? []).filter((f) => f.name !== 'report-state.json').map((f) => [f.name, f.sha256]);
    expect(again?.run_id).toBe(second.ctx.runId);
    expect(sha(again)).toEqual(sha(written));
  });

  it('a fixture state run scans its reviewed donors by rule P and writes the topic rows, the queues and the match report', async () => {
    const topicDeps = { ...deps(), topicFiles: () => stateFixtureTopicFiles('zz-state-run.yaml') };
    const first = context();
    await loadInputs(first.ctx, ['ZZ']);
    expect((await runMoneyState(first.ctx, 'ZZ', topicDeps)).outcome).toBe('written');
    const teachers = 'state:ZZ:fixture-teachers-union';
    const builders = 'state:ZZ:fixture-builders-association';
    const links = await rows('ZZ', 'entity_topic_links', BEntityTopicLinkSchema);
    expect(links.map((l) => [l.source_key, l.status, l.basis, l.term, l.method])).toEqual([
      [`${teachers}|schools`, 'listed', 'name', 'TEACHERS', 'term_scan'],
    ]);
    const changes = await rows('ZZ', 'label_changes', BLabelChangeSchema);
    expect(changes.map((c) => [c.subject_key, c.old_value, c.reason])).toEqual([
      [`${teachers}|schools`, null, 'owner_review'],
    ]);
    const queues = await json('ZZ', STATE_TOPIC_QUEUE_FILE, StateTopicQueuesSchema);
    expect(queues.map((q) => [q.issue_id, q.state, q.counts])).toEqual([
      ['rent-housing', 'ZZ', { queued: 1, listed: 0, rejected: 0 }],
      ['schools', 'ZZ', { queued: 0, listed: 1, rejected: 0 }],
      ['defund-israel', 'ZZ', { queued: 0, listed: 0, rejected: 0 }],
    ]);
    expect(queues[0]?.entries.map((e) => [e.entity_key, e.reason, e.matches])).toEqual([
      [builders, 'new_hit', [{ term: 'BUILDERS', in: 'name' }]],
    ]);
    const match = await json('ZZ', STATE_TOPIC_MATCH_FILE, StateTopicMatchReportSchema);
    expect(match).toMatchObject({
      state: 'ZZ',
      donors: 4,
      scanned: 4,
      issues_with_approved_block: 2,
      matched: false,
      checked_at: NOW,
    });
    expect(match.queued_by_issue['rent-housing']).toBe(1);
    expect(match.listed_by_issue['schools']).toBe(1);
    expect(JSON.stringify(match)).not.toContain('fixture');
    // The run never sets the scope's topic switches: they stay as scopes.yaml has them.
    const scopes = await rows('ZZ', 'money_scopes', BMoneyScopeSchema);
    expect(scopes.map((s) => [s.topic_lines_live, s.topics_matched_on])).toEqual([[false, null]]);
    // Nothing is written under reports/: the bundle copies the state's files there.
    expect((await keys('reports/')).length).toBe(0);

    // A second run reads the first one's rows: the listing is unchanged, so no change row.
    const second = context();
    expect((await runMoneyState(second.ctx, 'ZZ', topicDeps)).outcome).toBe('written');
    expect(await rows('ZZ', 'label_changes', BLabelChangeSchema)).toEqual([]);
    expect((await rows('ZZ', 'entity_topic_links', BEntityTopicLinkSchema)).length).toBe(1);
  });

  it('a source_url on no official host fails source_url_host and keeps the last good output', async () => {
    const { ctx } = context();
    await loadInputs(ctx, ['ZZ']);
    expect((await runMoneyState(ctx, 'ZZ', deps())).outcome).toBe('written');
    const good = await meta('ZZ');
    const off = context();
    const result = await runMoneyState(
      off.ctx,
      'ZZ',
      deps(zzWith({ reportUrl: () => 'https://elsewhere.example/r' })),
    );
    expect(result.outcome).toBe('failed');
    expect(result.result?.checks).toContainEqual(
      expect.objectContaining({ name: 'source_url_host', passed: false }),
    );
    expect(off.events('stage.failed')).toEqual([
      expect.objectContaining({ state: 'ZZ', failedChecks: ['source_url_host'] }),
    ]);
    expect(await meta('ZZ')).toEqual(good);
  });

  it('a fake filer with a reviewed links.yaml entry whose candidateName matches a personal-data pattern fails personal_data, naming the file, the key and the field, never the value, and keeps the last good output', async () => {
    const { ctx } = context();
    await loadInputs(ctx, ['ZZ']);
    expect((await runMoneyState(ctx, 'ZZ', deps())).outcome).toBe('written');
    const good = await meta('ZZ');
    const data = fakeAdapterData('ZZ');
    const phone = '206-555-0100';
    const personal = {
      ...data,
      filers: data.filers.map((f) =>
        f.filerId === 'ZZ-F-100' ? { ...f, candidateName: `Andrew Fixture ${phone}` } : f,
      ),
    };
    const bad = context();
    const result = await runMoneyState(bad.ctx, 'ZZ', deps(zzWith({}, personal)));
    expect(result.outcome).toBe('failed');
    const check = result.result?.checks.find((c) => c.name === 'personal_data');
    expect(check?.passed).toBe(false);
    expect(check?.detail).toBe(`finance_filer_links:${ZZ_ANDREW}|ZZ:ZZ-F-100|2026:committee_name`);
    expect(bad.lines.some((line) => line.raw.includes(phone))).toBe(false);
    expect(await meta('ZZ')).toEqual(good);
  });

  it('a registered fake state with no scopes.yaml entry is refused with no_scope_entry, makes no request, logs one money_state.refused line and writes nothing', async () => {
    const fetcher = recordingFetcher();
    const recorded = recordingBucket(bucket);
    const { ctx, events, lines } = context({ bucket: recorded.bucket, fetcher });
    const result = await runMoneyState(
      ctx,
      'ZW',
      deps([makeFakeEntry('ZW', fakeAdapterData('ZZ')), ...fakeEntries()]),
    );
    expect(result).toEqual({ outcome: 'refused', reason: 'no_scope_entry', result: null });
    expect(fetcher.calls).toEqual([]);
    expect(recorded.calls).toEqual([]);
    expect(events('money_state.refused')).toEqual([
      expect.objectContaining({ state: 'ZW', reason: 'no_scope_entry' }),
    ]);
    expect(lines).toHaveLength(1);
    expect(await keys()).toEqual([]);
  });

  it('--state all runs LA and ZZ only and one failing state does not stop the other', async () => {
    const { ctx, events } = context();
    await loadInputs(ctx, ['ZZ', 'LA', 'ZX']);
    const zz = makeFakeEntry('ZZ', fakeAdapterData('ZZ'));
    const failing: StateAdapterEntry = {
      ...zz,
      create(classifier) {
        const adapter = zz.create(classifier);
        return {
          ...adapter,
          filers: () => {
            throw new TypeError('fixture adapter failure');
          },
        };
      },
    };
    const code = await moneyStateCommand(
      ctx,
      { state: 'all' },
      deps([failing, ...fakeEntries().filter((e) => e.state !== 'ZZ')]),
    );
    expect(code).toBe(1);
    expect(events('stage.done').map((line) => line['state'])).toEqual(['LA']);
    expect(events('stage.failed')).toEqual([
      expect.objectContaining({ state: 'ZZ', failedChecks: ['adapter_error'] }),
    ]);
    expect(await meta('LA')).not.toBeNull();
    expect(await meta('ZZ')).toBeNull();
    expect(await meta('ZX')).toBeNull();
    const all = context();
    expect(await moneyStateCommand(all.ctx, { state: 'all' }, deps())).toBe(0);
    expect(all.events('stage.done').map((line) => line['state'])).toEqual(['LA', 'ZZ']);
  });

  it('nothing is written under bundles/, reports/, datasets/ or a private prefix', async () => {
    const { ctx } = context();
    await loadInputs(ctx, ['ZZ', 'LA']);
    const before = new Set(await keys());
    expect(await moneyStateCommand(ctx, { state: 'all' }, deps())).toBe(0);
    const added = (await keys()).filter((key) => !before.has(key));
    expect(added.length).toBeGreaterThan(0);
    for (const key of added) {
      expect(key.startsWith(OUT_PREFIX)).toBe(true);
      expect(isPrivateKey(key)).toBe(false);
    }
    const all = await keys();
    for (const prefix of ['bundles/', 'reports/', 'datasets/']) {
      expect(all.filter((key) => key.startsWith(prefix) && !before.has(key))).toEqual([]);
    }
    expect(all.filter((key) => isPrivateKey(key))).toEqual([]);
  });

  it("LA's name-matched rows all carry matched_by_name and its scope totals_as_filed", async () => {
    const { ctx } = context();
    await loadInputs(ctx, ['LA']);
    expect((await runMoneyState(ctx, 'LA', deps())).outcome).toBe('written');
    const receipts = await rows('LA', 'money_receipts', BMoneyReceiptSchema);
    expect(receipts.map((r) => [r.source_key, r.gross_cents])).toEqual([
      ['LA:2023:LA-1:state:LA:fixture-energy-council:state_direct', 200_000],
    ]);
    expect(receipts.every((r) => r.matched_by_name)).toBe(true);
    const links = await rows('LA', 'finance_filer_links', BFinanceFilerLinkSchema);
    expect(links.map((l) => [l.person_key, l.state_filer_id, l.method, l.reviewed_on])).toEqual([
      ['openstates:ocd-person/la-fixture-0001', 'LA-1', 'name_match', null],
    ]);
    const scopes = await rows('LA', 'money_scopes', BMoneyScopeSchema);
    expect(scopes.map((s) => [s.totals_as_filed, s.window_rule, s.state_site_url])).toEqual([
      [true, 'election_cycle_by_chamber', 'https://fixture.example/la-search'],
    ]);
    // A name that matches two filers makes no link: both are queued as ambiguous.
    const queue = await json('LA', 'queue-state-links.json', StateLinkQueueFileSchema);
    expect(queue.map((q) => [q.kind, q.filerId])).toEqual([
      ['state_ambiguous', 'LA-2'],
      ['state_ambiguous', 'LA-3'],
    ]);
    const cycles = await rows('LA', 'money_person_cycles', BMoneyPersonCycleSchema);
    expect(cycles.map((c) => [c.person_key, c.cycle, c.window_from, c.window_to])).toEqual([
      ['openstates:ocd-person/la-fixture-0001', 2023, '2020-01-01', '2023-12-31'],
    ]);
  });

  it('the run takes the party fact from the profile', async () => {
    const { ctx } = context();
    await loadInputs(ctx, ['ZZ']);
    expect((await runMoneyState(ctx, 'ZZ', deps())).outcome).toBe('written');
    const withParty = (await rows('ZZ', 'money_person_cycles', BMoneyPersonCycleSchema)).filter(
      (c) => c.campaign_report_filed,
    );
    expect(withParty.length).toBe(3);
    for (const row of withParty) {
      expect(row.type_breakdown).toHaveLength(1);
      expect(row.type_breakdown?.[0]?.fec_kind).toBe('party');
    }
    const noParty = context();
    const result = await runMoneyState(
      noParty.ctx,
      'ZZ',
      deps(
        zzWith({
          classes: { ORG: 'organisation', PTY: 'organisation', IND: 'individual', SELF: 'self' },
        }),
      ),
    );
    expect(result.outcome).toBe('written');
    const without = (await rows('ZZ', 'money_person_cycles', BMoneyPersonCycleSchema)).filter(
      (c) => c.campaign_report_filed,
    );
    const totals = (list: BMoneyPersonCycle[]) =>
      list.map((c) => [
        c.source_key,
        c.total_receipts_cents,
        c.committee_money_cents,
        c.individual_itemised_cents,
      ]);
    expect(totals(without)).toEqual(totals(withParty));
    for (const row of without) {
      expect(row.type_breakdown).toBeNull();
      expect(row.total_receipts_cents).not.toBeNull();
    }
  });
});

describe('the state run: donor categories (D-946)', () => {
  it("writes each covered person window's breakdowns and the scope's split, with no name and no count under five", async () => {
    const data = fakeAdapterData('ZZ');
    // The classifier's two fields as an adapter yields them: Andrew's individuals by category with
    // five contributors each, Beth's of two, Evan's from a source that cannot count.
    const contributions = data.contributions.map((row) => {
      if (row.contributorClass !== 'IND') return row;
      if (row.filerId === 'ZZ-F-100') {
        return row.reportId === 'R100-1'
          ? { ...row, industryKey: 'naics-54', contributorsCapped: 5 }
          : { ...row, industryKey: null, contributorsCapped: 5 };
      }
      if (row.filerId === 'ZZ-F-200')
        return { ...row, industryKey: 'naics-54', contributorsCapped: 2 };
      return { ...row, industryKey: 'naics-54', contributorsCapped: null };
    });
    const { ctx } = context();
    await loadInputs(ctx, ['ZZ']);
    const result = await runMoneyState(ctx, 'ZZ', deps(zzWith({}, { ...data, contributions })));
    expect(result.outcome).toBe('written');
    const breakdowns = await rows('ZZ', 'money_category_breakdowns', BMoneyCategoryBreakdownSchema);
    expect(
      breakdowns.map((b) => [
        b.source_key,
        b.withheld,
        b.base_cents,
        b.lines,
        b.smaller_cents,
        b.not_classified_cents,
        b.agreement,
      ]),
    ).toEqual([
      [
        `cat|ZZ|2024|person|${ZZ_BETH}|committees`,
        null,
        150_000,
        [{ code: 'ig-labor', cents: 150_000 }],
        null,
        0,
        'no_second_source',
      ],
      [
        `cat|ZZ|2024|person|${ZZ_BETH}|individuals`,
        'few_contributors',
        null,
        [],
        null,
        null,
        'no_second_source',
      ],
      [
        `cat|ZZ|2026|person|${ZZ_EVAN}|individuals`,
        'no_count',
        null,
        [],
        null,
        null,
        'no_second_source',
      ],
      [
        `cat|ZZ|2026|person|${ZZ_ANDREW}|committees`,
        null,
        574_999,
        [
          { code: 'ig-labor', cents: 99_999 },
          { code: 'ig-business-assoc', cents: 105_000 },
        ],
        null,
        370_000,
        'no_second_source',
      ],
      [
        `cat|ZZ|2026|person|${ZZ_ANDREW}|individuals`,
        null,
        50_000,
        [{ code: 'naics-54', cents: 30_000 }],
        null,
        20_000,
        'no_second_source',
      ],
    ]);
    // Each giver kind links to the report of its latest dated row.
    expect(
      breakdowns.find((b) => b.source_key.endsWith(`${ZZ_ANDREW}|individuals`))?.source_url,
    ).toBe('https://fixture.example/report/R100-2');
    const scopes = await rows('ZZ', 'money_scopes', BMoneyScopeSchema);
    expect(scopes[0]?.category_split).toEqual([
      {
        cycle: 2024,
        givers: 'individuals',
        rule_bp: 10_000,
        model_bp: 0,
        review_bp: 0,
        filed_code_bp: 0,
        not_classified_bp: 0,
      },
      {
        cycle: 2024,
        givers: 'committees',
        rule_bp: 0,
        model_bp: 0,
        review_bp: 10_000,
        filed_code_bp: 0,
        not_classified_bp: 0,
      },
      {
        cycle: 2026,
        givers: 'individuals',
        rule_bp: 6_364,
        model_bp: 0,
        review_bp: 0,
        filed_code_bp: 0,
        not_classified_bp: 3_636,
      },
      {
        cycle: 2026,
        givers: 'committees',
        rule_bp: 0,
        model_bp: 0,
        review_bp: 3_565,
        filed_code_bp: 0,
        not_classified_bp: 6_435,
      },
    ]);
    const text = JSON.stringify(breakdowns);
    for (const name of ['FIXTURE', 'Fixture', 'Andrew']) expect(text).not.toContain(name);
    const report = await json('ZZ', 'report-state.json', StateRunReportSchema);
    expect(report.category_breakdowns).toEqual({
      individuals: 1,
      committees: 2,
      withheld_few_contributors: 1,
      withheld_no_count: 1,
      below_zero: 0,
    });
  });
});

describe('the state run: the totals check (D-944)', () => {
  /** ZZ's fixture with its summaries replaced by `summaries` (null: an adapter without them). */
  function zzSummaries(summaries: StateSummaryRow[] | null): StateAdapterEntry[] {
    return zzWith({}, { ...fakeAdapterData('ZZ'), summaries });
  }

  /** ZZ's summaries with report R100-2's contributions raised so Andrew's sum is 1% above his rows. */
  function onePercentHigher(): StateSummaryRow[] {
    return (fakeAdapterData('ZZ').summaries ?? []).map((row) =>
      row.reportId === 'R100-2'
        ? { ...row, contributionsCents: row.contributionsCents + 6_350 }
        : row,
    );
  }

  const checkOf = (c: BMoneyPersonCycle) => [
    c.source_key,
    c.totals_agreement,
    c.total_receipts_cents,
    c.second_source_cents,
    c.second_source_url,
  ];

  it('a state with summaries stores agrees for matching totals', async () => {
    const { ctx } = context();
    await loadInputs(ctx, ['ZZ']);
    expect((await runMoneyState(ctx, 'ZZ', deps())).outcome).toBe('written');
    const cycles = await rows('ZZ', 'money_person_cycles', BMoneyPersonCycleSchema);
    expect(cycles.map(checkOf)).toEqual([
      [`${ZZ_DANA}|ZZ|2026`, 'no_second_source', null, null, null],
      [`${ZZ_EVAN}|ZZ|2026`, 'agrees', 5_000, 5_000, 'https://fixture.example/report/R400-1'],
      // R100-1's unitemised line is subtracted, and R100-2's earlier filing gives way to its last.
      [`${ZZ_ANDREW}|ZZ|2026`, 'agrees', 634_999, 634_999, 'https://fixture.example/report/R100-3'],
      [`${ZZ_BETH}|ZZ|2024`, 'agrees', 190_000, 190_000, 'https://fixture.example/report/R200-1'],
      [`${ZZ_CARL}|ZZ|2026`, 'no_second_source', null, null, null],
    ]);
    expect(await json('ZZ', AGREEMENT_QUEUE_FILE, StateAgreementQueueFileSchema)).toEqual([]);
    const report = await json('ZZ', 'report-state.json', StateRunReportSchema);
    expect(report.totals_agreement).toEqual({ agrees: 3, conflict: 0, no_second_source: 2 });
    // R300-1's filer is in no window: read, counted and dropped.
    expect(report.summary_rows).toEqual({ read: 7, kept: 5, outside_filers: 1 });
  });

  it('a summary 1% above the rows stores conflict, queues it and changes no figure', async () => {
    const agreeing = context();
    await loadInputs(agreeing.ctx, ['ZZ']);
    expect((await runMoneyState(agreeing.ctx, 'ZZ', deps())).outcome).toBe('written');
    const before = await rows('ZZ', 'money_person_cycles', BMoneyPersonCycleSchema);
    const receiptsBefore = await rows('ZZ', 'money_receipts', BMoneyReceiptSchema);

    const { ctx } = context();
    expect((await runMoneyState(ctx, 'ZZ', deps(zzSummaries(onePercentHigher())))).outcome).toBe(
      'written',
    );
    const after = await rows('ZZ', 'money_person_cycles', BMoneyPersonCycleSchema);
    const andrew = after.find((c) => c.person_key === ZZ_ANDREW);
    expect(andrew).toMatchObject({
      totals_agreement: 'conflict',
      total_receipts_cents: 634_999,
      second_source_cents: 641_349,
      second_source_url: 'https://fixture.example/report/R100-3',
      coverage: 'covered',
    });
    // Neither figure nor any other field is adjusted, and no row is dropped.
    const figures = (c: BMoneyPersonCycle) => ({
      ...c,
      second_source_cents: null,
      second_source_url: null,
      totals_agreement: null,
    });
    expect(after.map(figures)).toEqual(before.map(figures));
    expect(await rows('ZZ', 'money_receipts', BMoneyReceiptSchema)).toEqual(receiptsBefore);
    expect(after.filter((c) => c.totals_agreement === 'conflict')).toHaveLength(1);
    expect(await json('ZZ', AGREEMENT_QUEUE_FILE, StateAgreementQueueFileSchema)).toEqual([
      {
        personKey: ZZ_ANDREW,
        cycle: 2026,
        totalReceiptsCents: 634_999,
        secondSourceCents: 641_349,
        reportIds: ['R100-1', 'R100-2', 'R100-3'],
      },
    ]);
    const report = await json('ZZ', 'report-state.json', StateRunReportSchema);
    expect(report.totals_agreement).toEqual({ agrees: 2, conflict: 1, no_second_source: 2 });
    // The bundle carries the queue as the run wrote it, to queues/state-ZZ-agreement.json.
    // Only ZZ has run in this bucket, so it is the one state the bundle reads.
    const [carried, ...others] = await readStateInputs(ctx, fakeRepo());
    expect(others).toEqual([]);
    expect(carried?.state).toBe('ZZ');
    const written = await bucket.getBytes(bucketKeys.stageOut(STAGE, 'ZZ', AGREEMENT_QUEUE_FILE));
    expect(carried?.agreement).not.toBeNull();
    expect(Buffer.from(carried?.agreement ?? []).equals(Buffer.from(written ?? [1]))).toBe(true);
    expect(stateReportPaths('ZZ').agreement).toBe('queues/state-ZZ-agreement.json');
  });

  it('an adapter without summaries stores no_second_source', async () => {
    const { ctx } = context();
    await loadInputs(ctx, ['ZZ']);
    expect((await runMoneyState(ctx, 'ZZ', deps(zzSummaries(null)))).outcome).toBe('written');
    const cycles = await rows('ZZ', 'money_person_cycles', BMoneyPersonCycleSchema);
    expect(cycles.length).toBe(5);
    for (const c of cycles) {
      expect(
        [c.totals_agreement, c.second_source_cents, c.second_source_url],
        c.source_key,
      ).toEqual(['no_second_source', null, null]);
    }
    expect(
      cycles.filter((c) => c.coverage === 'covered').map((c) => c.total_receipts_cents),
    ).toEqual([5_000, 634_999, 190_000]);
    const report = await json('ZZ', 'report-state.json', StateRunReportSchema);
    expect(report.totals_agreement).toEqual({ agrees: 0, conflict: 0, no_second_source: 5 });
    expect(report.summary_rows).toEqual({ read: 0, kept: 0, outside_filers: 0 });
    expect(await json('ZZ', AGREEMENT_QUEUE_FILE, StateAgreementQueueFileSchema)).toEqual([]);
  });

  it('the agreement queue holds no name', async () => {
    const { ctx } = context();
    await loadInputs(ctx, ['ZZ']);
    expect((await runMoneyState(ctx, 'ZZ', deps(zzSummaries(onePercentHigher())))).outcome).toBe(
      'written',
    );
    const queue = await json('ZZ', AGREEMENT_QUEUE_FILE, StateAgreementQueueFileSchema);
    expect(queue).toHaveLength(1);
    for (const item of queue) {
      expect(Object.keys(item).sort()).toEqual([
        'cycle',
        'personKey',
        'reportIds',
        'secondSourceCents',
        'totalReceiptsCents',
      ]);
    }
    const text = JSON.stringify(queue);
    for (const name of ['FIXTURE', 'Fixture ', 'Andrew', 'Beth', 'BUILDERS', 'UNION']) {
      expect(text).not.toContain(name);
    }
  });

  it("ZZ's governor gets a covered person cycle whose office is the governor's office", async () => {
    const { ctx } = context();
    await loadInputs(ctx, ['ZZ']);
    const statewide = {
      repoRoot: fakeStatewideRepo(),
      adapters: withStatewideZz(),
    };
    expect((await runMoneyState(ctx, 'ZZ', statewide)).outcome).toBe('written');
    const written = await meta('ZZ');
    expect(written?.checks).toContainEqual({ name: 'input:s09-people', passed: true, detail: '' });
    const cycles = await rows('ZZ', 'money_person_cycles', BMoneyPersonCycleSchema);
    const governor = cycles.find((c) => c.person_key === ZZ_GWEN);
    expect(governor).toMatchObject({
      source_key: `${ZZ_GWEN}|ZZ|2026`,
      office_key: 'zz-governor',
      election_key: 'zz-governor|2026-11-03|general|',
      role: 'both',
      coverage: 'covered',
      total_receipts_cents: 150_000,
      committee_money_cents: 120_000,
      individual_itemised_cents: 30_000,
      second_source_cents: 150_000,
      totals_agreement: 'agrees',
      linked_committees: [{ filer_id: 'ZZ-F-500', link_kind: 'campaign' }],
    });
    // The legislators' person cycles are as without statewide offices; no other office is covered.
    expect(
      cycles.map((c) => [c.source_key, c.office_key, c.coverage, c.total_receipts_cents]),
    ).toEqual([
      [`${ZZ_DANA}|ZZ|2026`, 'zz-house-district-3', 'race_pending', null],
      [`${ZZ_EVAN}|ZZ|2026`, 'zz-house-district-1', 'covered', 5_000],
      [`${ZZ_ANDREW}|ZZ|2026`, 'zz-house-district-1', 'covered', 634_999],
      [`${ZZ_BETH}|ZZ|2024`, 'zz-senate-district-2', 'covered', 190_000],
      [`${ZZ_CARL}|ZZ|2026`, 'zz-house-district-3', 'race_pending', null],
      [`${ZZ_GWEN}|ZZ|2026`, 'zz-governor', 'covered', 150_000],
    ]);
    const links = await rows('ZZ', 'finance_filer_links', BFinanceFilerLinkSchema);
    expect(links.find((l) => l.person_key === ZZ_GWEN)).toMatchObject({
      state_filer_id: 'ZZ-F-500',
      method: 'state_rule',
      committee_name: 'Gwen Fixtureholt',
    });
    const receipts = await rows('ZZ', 'money_receipts', BMoneyReceiptSchema);
    expect(receipts.map((r) => r.source_key)).toContain(
      'ZZ:2026:ZZ-F-500:state:ZZ:fixture-builders-association:state_direct',
    );
    // The attorney general's campaign of the same family name is proposed, never used.
    const queue = await json('ZZ', 'queue-state-links.json', StateLinkQueueFileSchema);
    expect(
      queue
        .filter((q) => q.personKey === ZZ_HANK)
        .map((q) => [q.kind, q.filerId, q.cycle, q.evidence.tier]),
    ).toEqual([['state_link_proposed', 'ZZ-F-600', 2026, 'office_full_name']]);
    expect(queue.some((q) => q.personKey === ZZ_GWEN)).toBe(false);
  });

  it('a statewide state with no stage 9 output covers the statewide candidates only and says so in a non-blocking check', async () => {
    const { ctx } = context();
    await writeFakeStageInputs(ctx, 'ZZ', ['s09-people']);
    await writeFakeNicknames(ctx);
    const statewide = {
      repoRoot: fakeStatewideRepo(),
      adapters: withStatewideZz(),
    };
    expect((await runMoneyState(ctx, 'ZZ', statewide)).outcome).toBe('written');
    expect((await meta('ZZ'))?.checks).toContainEqual({
      name: 'input:s09-people',
      passed: false,
      detail: 'no complete output; no statewide holders',
    });
    const cycles = await rows('ZZ', 'money_person_cycles', BMoneyPersonCycleSchema);
    expect(
      cycles
        .filter((c) => c.office_key === 'zz-governor')
        .map((c) => [c.person_key, c.role, c.coverage]),
    ).toEqual([['filing:zz-sos:gwen-fixtureholt', 'candidate', 'race_pending']]);
  });

  it('a state whose entry does not say statewide reads no stage 9 output and covers no statewide office', async () => {
    const { ctx } = context();
    await loadInputs(ctx, ['ZZ']);
    const deps = {
      repoRoot: fakeRepo(),
      adapters: withStatewideZz(),
    };
    expect((await runMoneyState(ctx, 'ZZ', deps)).outcome).toBe('written');
    expect((await meta('ZZ'))?.checks.some((c) => c.name === 'input:s09-people')).toBe(false);
    const cycles = await rows('ZZ', 'money_person_cycles', BMoneyPersonCycleSchema);
    expect(cycles.some((c) => c.office_key === 'zz-governor')).toBe(false);
    const queue = await json('ZZ', 'queue-state-links.json', StateLinkQueueFileSchema);
    expect(queue.some((q) => q.personKey === ZZ_HANK || q.personKey === ZZ_GWEN)).toBe(false);
  });
});

describe('the state run: spending lines', () => {
  it('ZZ writes spending lines that parse with BMoneySpendingLineSchema', async () => {
    const { ctx, events } = context();
    await loadInputs(ctx, ['ZZ']);
    expect((await runMoneyState(ctx, 'ZZ', deps())).outcome).toBe('written');
    const lines = await rows('ZZ', 'money_spending_lines', BMoneySpendingLineSchema);
    expect(lines.map((l) => [l.source_key, l.basis, l.amount_cents, l.count])).toEqual([
      ['ZZ:2024:ZZ-F-200:spend:advertising', 'filed_code', 50_000, 1],
      ['ZZ:2026:ZZ-F-100:spend:advertising', 'filed_code', 200_000, 2],
      ['ZZ:2026:ZZ-F-100:spend:materials', 'filed_code', 0, 2],
      ['ZZ:2026:ZZ-F-100:spend:not_categorised', 'none', 34_000, 2],
      ['ZZ:2026:ZZ-F-100:spend:travel', 'filed_code', 15_000, 1],
      ['ZZ:2026:ZZ-F-400:spend:travel', 'filed_code', 3_000, 1],
    ]);
    for (const line of lines) {
      expect(BMoneySpendingLineSchema.safeParse(line).success, line.source_key).toBe(true);
      expect(line).toMatchObject({
        scope: 'ZZ',
        filer_kind: 'state_filer',
        built_from: 'state_file',
        checked_at: NOW,
      });
    }
    // Each line's filer and cycle is one of the run's finance links.
    const links = await rows('ZZ', 'finance_filer_links', BFinanceFilerLinkSchema);
    const linked = new Set(links.map((l) => JSON.stringify([l.state_filer_id, l.cycle])));
    for (const line of lines) {
      expect(linked.has(JSON.stringify([line.state_filer_id, line.cycle])), line.source_key).toBe(
        true,
      );
    }
    const payees = await rows('ZZ', 'money_spending_payees', BMoneySpendingPayeeSchema);
    expect(payees.map((p) => [p.line_source_key, p.payee_name, p.amount_cents])).toEqual([
      ['ZZ:2024:ZZ-F-200:spend:advertising', 'Fixture Signs Committee', 50_000],
      ['ZZ:2026:ZZ-F-100:spend:advertising', 'FIXTURE MEDIA GROUP, LLC', 200_000],
      ['ZZ:2026:ZZ-F-100:spend:materials', 'Fixture Print Shop', 0],
      ['ZZ:2026:ZZ-F-100:spend:not_categorised', 'Fixture Print Shop', 9_000],
    ]);
    expect(
      await json('ZZ', SPENDING_AGREEMENT_QUEUE_FILE, StateSpendingAgreementQueueSchema),
    ).toEqual([]);
    const report = await json('ZZ', 'report-state.json', StateRunReportSchema);
    expect(report.spending_lines).toMatchObject({
      read: true,
      lines_by_basis: { filed_code: 5, purpose_map: 0, none: 1 },
      filers_by_agreement: { agrees: 2, conflict: 0, no_second_source: 1 },
      filers_withheld: { negative_group: 0 },
    });
    // No purpose text and no individual payee leaves the run, in its files or its log.
    const written = JSON.stringify([lines, payees, report]);
    const logged = JSON.stringify(events('money_state.spending'));
    for (const text of [
      'FIXTURE STAFF WAGES',
      'FIXTURE RADIO SPOTS',
      'Fixture Person',
      'Fixture Staffer',
    ]) {
      expect(written).not.toContain(text);
      expect(logged).not.toContain(text);
    }
    expect(events('money_state.spending')).toEqual([
      expect.objectContaining({ state: 'ZZ', lines: 6, payees: 4, conflict: 0 }),
    ]);
  });

  it('an adapter without expenditures writes no spending line', async () => {
    const { ctx } = context();
    await loadInputs(ctx, ['ZZ']);
    const data = { ...fakeAdapterData('ZZ'), expenditures: null, expenditureTotals: null };
    expect((await runMoneyState(ctx, 'ZZ', deps(zzWith({}, data)))).outcome).toBe('written');
    expect(await rows('ZZ', 'money_spending_lines', BMoneySpendingLineSchema)).toEqual([]);
    expect(await rows('ZZ', 'money_spending_payees', BMoneySpendingPayeeSchema)).toEqual([]);
    const report = await json('ZZ', 'report-state.json', StateRunReportSchema);
    expect(report.spending_lines.read).toBe(false);
  });

  it("itemised spending above the reports' totals is stored as a conflict and queued", async () => {
    const { ctx } = context();
    await loadInputs(ctx, ['ZZ']);
    const data = fakeAdapterData('ZZ');
    const lower = (data.expenditureTotals ?? []).map((t) =>
      t.reportId === 'R100-3' ? { ...t, totalCents: 20_000 } : t,
    );
    expect(
      (await runMoneyState(ctx, 'ZZ', deps(zzWith({}, { ...data, expenditureTotals: lower }))))
        .outcome,
    ).toBe('written');
    const lines = await rows('ZZ', 'money_spending_lines', BMoneySpendingLineSchema);
    for (const line of lines.filter((l) => l.state_filer_id === 'ZZ-F-100')) {
      expect(line).toMatchObject({
        filer_itemised_cents: 249_000,
        second_source_cents: 240_000,
        totals_agreement: 'conflict',
      });
    }
    expect(
      await json('ZZ', SPENDING_AGREEMENT_QUEUE_FILE, StateSpendingAgreementQueueSchema),
    ).toEqual([
      {
        filerId: 'ZZ-F-100',
        cycle: 2026,
        itemisedCents: 249_000,
        secondSourceCents: 240_000,
        reportIds: ['R100-1', 'R100-2', 'R100-3'],
      },
    ]);
  });
});

describe('the state run: a local scope', { timeout: 60_000 }, () => {
  const MIA = 'roster:zz-fixtureville-mayor:fixture-0101';
  const NORA = 'roster:zz-fixtureville-council:fixture-0102';
  const OMAR = 'roster:zz-fixtureville-council:fixture-0103';
  const PAT = 'roster:zz-fixture-county-commission:fixture-0104';

  function localDeps(): MoneyStateDeps {
    return { repoRoot: fakeLocalRepo(), adapters: [...fakeEntries(), fakeLocalEntry()] };
  }

  it('ZZ-TOWN writes its six files under stage-out/s07-money-state/ZZ-TOWN/ and its rows carry the scope', async () => {
    const { ctx } = context();
    await writeFakeLocalInputs(ctx);
    await writeFakeNicknames(ctx);
    const result = await runMoneyState(ctx, 'ZZ-TOWN', localDeps());
    expect(result.outcome).toBe('written');
    const written = await meta('ZZ-TOWN');
    expect(written?.state).toBe('ZZ-TOWN');
    const objects = await keys(`${OUT_PREFIX}ZZ-TOWN/`);
    for (const file of [
      'donor_entities',
      'donor_entity_names',
      'finance_filer_links',
      'money_receipts',
      'money_person_cycles',
      'money_scopes',
    ]) {
      expect(objects).toContain(`${OUT_PREFIX}ZZ-TOWN/${file}.ndjson.gz`);
    }
    // The state's own folder is untouched: the local scope is its own.
    expect(await meta('ZZ')).toBeNull();
    // The local outputs it read, and the ones it had none of, in a check that does not block.
    expect(written?.checks).toContainEqual({
      name: 'input:local',
      passed: false,
      detail: 'no complete output: s02-coops,s10-derive',
    });

    const entities = await rows('ZZ-TOWN', 'donor_entities', BDonorEntitySchema);
    const names = await rows('ZZ-TOWN', 'donor_entity_names', BDonorEntityNameSchema);
    const links = await rows('ZZ-TOWN', 'finance_filer_links', BFinanceFilerLinkSchema);
    const receipts = await rows('ZZ-TOWN', 'money_receipts', BMoneyReceiptSchema);
    const cycles = await rows('ZZ-TOWN', 'money_person_cycles', BMoneyPersonCycleSchema);
    const scopes = await rows('ZZ-TOWN', 'money_scopes', BMoneyScopeSchema);
    for (const row of [...entities, ...links, ...receipts, ...cycles, ...scopes]) {
      expect(row.scope).toBe('ZZ-TOWN');
    }
    expect(entities.map((e) => e.source_key)).toEqual(['state:ZZ-TOWN:fixture-town-builders']);
    expect(names.map((n) => n.entity_key)).toEqual(['state:ZZ-TOWN:fixture-town-builders']);
    expect(scopes).toEqual([
      expect.objectContaining({
        source_key: 'ZZ-TOWN',
        state_site_url: 'https://fixture.example/town-search',
        cycles: [2025],
      }),
    ]);
    // Fixtureville's mayor and district 1 member, linked by review; no legislator, no county
    // office and nobody outside the scope's jurisdiction.
    expect(
      cycles.map((c) => [c.source_key, c.office_key, c.coverage, c.total_receipts_cents]),
    ).toEqual([
      [`${NORA}|ZZ-TOWN|2025`, 'zz-fixtureville-council-district-1', 'covered', 120_000],
      [`${MIA}|ZZ-TOWN|2025`, 'zz-fixtureville-mayor', 'covered', 170_000],
    ]);
    expect(links.map((l) => [l.person_key, l.state_filer_id, l.method])).toEqual([
      [NORA, 'TOWN-F-2', 'state_rule'],
      [MIA, 'TOWN-F-1', 'state_rule'],
    ]);
    expect(receipts.map((r) => r.source_key)).toContain(
      'ZZ-TOWN:2025:TOWN-F-1:state:ZZ-TOWN:fixture-town-builders:state_direct',
    );
    // The district 2 member's campaign is proposed through the local tier, never used.
    const queue = await json('ZZ-TOWN', 'queue-state-links.json', StateLinkQueueFileSchema);
    expect(queue.map((q) => [q.kind, q.personKey, q.filerId, q.cycle, q.evidence.tier])).toEqual([
      ['state_link_proposed', OMAR, 'TOWN-F-3', 2025, 'jurisdiction_office_full_name'],
    ]);
    expect(queue.some((q) => q.personKey === PAT)).toBe(false);
    const report = await json('ZZ-TOWN', 'report-state.json', StateRunReportSchema);
    expect(report.state).toBe('ZZ-TOWN');
    expect(report.persons).toEqual({ officeholder: 3, candidate: 0, both: 0 });
    // A local scope's breakdowns are not stored; its covered windows are counted withheld.
    expect(
      await rows('ZZ-TOWN', 'money_category_breakdowns', BMoneyCategoryBreakdownSchema),
    ).toEqual([]);
    expect(report.category_breakdowns['withheld_local_scope']).toBe(2);
    const match = await json('ZZ-TOWN', STATE_TOPIC_MATCH_FILE, StateTopicMatchReportSchema);
    expect(match.state).toBe('ZZ-TOWN');
  });

  it('a local scope without a reviewed donor table is refused before it reads anything', async () => {
    const { ctx, events } = context();
    const repo = fakeLocalRepo();
    const table = join(repo, 'data', 'funding', 'states', 'ZZ-TOWN', 'donors.yaml');
    writeFileSync(
      table,
      readFileSync(table, 'utf8').replace('reviewed_on: 2026-05-01', 'reviewed_on: null'),
    );
    const result = await runMoneyState(ctx, 'ZZ-TOWN', {
      repoRoot: repo,
      adapters: [...fakeEntries(), fakeLocalEntry()],
    });
    expect(result).toEqual({ outcome: 'refused', reason: 'no_reviewed_table', result: null });
    expect(events('money_state.refused')).toEqual([
      expect.objectContaining({ state: 'ZZ-TOWN', reason: 'no_reviewed_table' }),
    ]);
    expect(await keys(OUT_PREFIX)).toEqual([]);
  });

  it('--state all runs the state scopes, then the local scopes', async () => {
    const { ctx, events } = context();
    await writeFakeLocalInputs(ctx);
    await writeFakeStageInputs(ctx, 'LA');
    await writeFakeNicknames(ctx);
    expect(await moneyStateCommand(ctx, { state: 'all' }, localDeps())).toBe(0);
    expect(events('stage.done').map((line) => line['state'])).toEqual(['LA', 'ZZ', 'ZZ-TOWN']);
  });
});
