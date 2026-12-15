// The issue steps of `records-build` (DL-S18): rules 6 and 7 reach the labels queue, an executive
// order is queued once, findings and the rule file give executive action labels, and the labels
// plan sums what the queue would reserve.
import { createHash } from 'node:crypto';
import { labelReservationMicroUsd } from '@citizenrun/ai';
import type { BExecutiveAction } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { DataBucket } from '../lib/bucket.ts';
import { runStage } from '../lib/runner.ts';
import type { StageModule } from '../lib/runner.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  CLIMATE_LABEL,
  HOUSE_MEMBERS,
  congressIngest,
  passA,
  passB,
} from './__fixtures__/build/zz-world.ts';
import { PRESIDENT_OFFICE, fixtureHolderIndex } from './__fixtures__/executive/full/zz-full.ts';
import { runRecordsBuild } from './build.ts';
import {
  ExecutiveTextRowSchema,
  assembleExecutiveActionLabels,
  enqueueExecutiveDocuments,
  executiveTextsKey,
  labelsPlanLines,
  planLabels,
  readExecutiveTexts,
} from './build-issues.ts';
import type { LabelsPlanInputs } from './build-issues.ts';
import {
  buildContext,
  cacheTexts,
  fixtureInputs,
  putFindings,
  writeFixtureHome,
  writeIngest,
} from './build-testing.ts';
import { readScopeOutput } from './bundle-rows.ts';
import { buildExecutiveOutput } from './executive-holders.ts';
import { EXECUTIVE_STAGE, writeExecutiveOutput } from './executive-io.ts';
import type { ExecutiveDraft, ExecutiveOutput } from './executive-types.ts';
import type { LabelFindingsFile } from './label-collect.ts';
import { readLabelQueue } from './label-queue.ts';
import type { LabelQueueEntry } from './label-queue.ts';
import { writeRecordsState } from './io.ts';

const LATER = '2026-12-09T10:00:00.000Z';
const SPONSORED = 'congress:119:hr:4010';
const SIGNED = 'congress:119:hr:4011';
const TEXT_SPONSORED = 'Fixture bill 4010. An act to remove a limit on greenhouse-gas emissions.';
const TEXT_SIGNED_IH = 'Fixture bill 4011 as introduced. An act naming a fixture courthouse.';
const TEXT_SIGNED_ENR = 'Fixture bill 4011 as enrolled. An act naming a fixture courthouse.';
const TEXT_ORDER =
  'Executive Order 14999. Sec. 1. The agencies shall remove a limit on greenhouse-gas emissions.';
const ORDER_URL = 'https://www.federalregister.gov/documents/full_text/text/2025/03/10/99999.txt';
const ORDER_KEY = 'exec:US:executive_order:14999';

function sha(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** Stores the scope's executive texts as `records-executive`'s text step writes them. */
async function writeTexts(
  bucket: DataBucket,
  rows: readonly { url: string; sha256: string; chars: number; basis: 'text' | 'capped' }[],
): Promise<void> {
  await writeRecordsState(
    buildContext(bucket),
    executiveTextsKey('US'),
    rows,
    ExecutiveTextRowSchema,
  );
}

/** The fixture US ingest with a sponsored-only bill and an unvoted bill the President signed. */
function ingestWithRules(): ReturnType<typeof congressIngest> {
  const base = congressIngest();
  const measure = base.measures.find((row) => row.source_key === 'congress:119:hr:4003');
  const version = base.versions.find((row) => row.measure_key === 'congress:119:hr:4003');
  if (measure === undefined || version === undefined) throw new Error('fixture changed');
  const measureOf = (key: string, n: string) => ({
    ...measure,
    source_key: key,
    identifier: `H.R. ${n}`,
    title: `Fixture Act ${n}`,
    source_url: `https://congress.example.test/bill/${n}`,
  });
  const versionOf = (key: string, code: string, date: string | null, text: string) => ({
    ...version,
    source_key: `${key}@${code}`,
    measure_key: key,
    version_code: code,
    version_date: date,
    full_text_sha256: sha(text),
    full_text_chars: Array.from(text).length,
    text_sha256: sha(text),
    text_chars: Array.from(text).length,
  });
  const primary = HOUSE_MEMBERS[3] ?? '';
  return {
    ...base,
    measures: [...base.measures, measureOf(SPONSORED, '4010'), measureOf(SIGNED, '4011')],
    versions: [
      ...base.versions,
      versionOf(SPONSORED, 'ih', '2026-02-02', TEXT_SPONSORED),
      versionOf(SIGNED, 'ih', '2026-01-05', TEXT_SIGNED_IH),
      versionOf(SIGNED, 'enr', null, TEXT_SIGNED_ENR),
    ],
    sponsors: [
      ...base.sponsors,
      {
        source_key: `${SPONSORED}|${primary}`,
        measure_key: SPONSORED,
        person_key: primary,
        role: 'primary',
      },
    ],
  };
}

function draft(over: Partial<ExecutiveDraft>): ExecutiveDraft {
  return {
    scope: 'US',
    kind: 'executive_order',
    ref: '14999',
    officeKey: PRESIDENT_OFFICE,
    namedActor: null,
    measureKey: null,
    identifier: null,
    title: 'A fixture order on emissions',
    date: '2026-03-10',
    actionText: 'Executive order signed.',
    number: '14999',
    agreementModel: null,
    sourceUrl: 'https://www.federalregister.gov/d/2026-99999',
    documentUrl: ORDER_URL,
    ...over,
  };
}

function usExecutive(extra: readonly ExecutiveDraft[] = []): ExecutiveOutput {
  return buildExecutiveOutput(fixtureHolderIndex(), {
    scope: 'US',
    checkedAt: '2026-12-07T07:00:00.000Z',
    drafts: [
      draft({}),
      draft({
        kind: 'bill_signed',
        ref: SIGNED,
        measureKey: SIGNED,
        identifier: 'H.R. 4011',
        title: 'Fixture Act 4011',
        actionText: 'Signed by President.',
        number: null,
        sourceUrl: 'https://www.congress.gov/bill/119th-congress/house-bill/4011',
        documentUrl: 'https://www.govinfo.gov/content/pkg/BILLS-119hr4011enr/html/x.htm',
      }),
      ...extra,
    ],
  });
}

async function writeExecutive(bucket: DataBucket, output: ExecutiveOutput): Promise<void> {
  const module: StageModule = {
    id: EXECUTIVE_STAGE,
    milestone: 15,
    blockingChecks: [],
    states: () => Promise.resolve(['US']),
    async run(_ctx, scope, opts) {
      const files = await writeExecutiveOutput(
        opts.out,
        scope,
        output.rows,
        output.queues,
        output.report,
      );
      return { files, checks: [], datasets: {} };
    },
  };
  const { exitCode } = await runStage(module, buildContext(bucket), ['US'], { dryRun: false });
  expect(exitCode).toBe(0);
}

/** The fixture home with rules 6 and 7's bills, the executive part and the order's stored text. */
async function home(bucket: DataBucket) {
  const inputs = await fixtureInputs();
  await writeFixtureHome(bucket, inputs);
  await writeIngest(bucket, 'US', ingestWithRules());
  await cacheTexts(bucket, [TEXT_SPONSORED, TEXT_SIGNED_ENR, TEXT_ORDER]);
  await writeExecutive(bucket, usExecutive());
  await writeTexts(bucket, [
    {
      url: ORDER_URL,
      sha256: sha(TEXT_ORDER),
      chars: Array.from(TEXT_ORDER).length,
      basis: 'text',
    },
  ]);
  return inputs;
}

function labelA(queue: readonly LabelQueueEntry[], text: string): LabelQueueEntry[] {
  return queue.filter((entry) => entry.kind === 'label_a' && entry.text_sha256 === sha(text));
}

describe('records-build with rules 6 and 7 and executive orders', { timeout: 60_000 }, () => {
  it('a scope with a signed bill and a sponsored-only bill enqueues both, and the order once', async () => {
    const bucket = createMemoryBucket();
    const inputs = await home(bucket);
    await runRecordsBuild(buildContext(bucket), 'US', { inputs });
    const queue = await readLabelQueue(bucket);
    expect(labelA(queue, TEXT_SPONSORED).map((e) => [e.body, e.version_key])).toEqual([
      ['us-house', `${SPONSORED}@ih`],
    ]);
    // The signed bill is labelled at its enrolled text, dated by the signature.
    expect(
      labelA(queue, TEXT_SIGNED_ENR).map((e) => [e.body, e.version_key, e.last_vote_on]),
    ).toEqual([['us-house', `${SIGNED}@enr`, '2026-03-10']]);
    expect(labelA(queue, TEXT_SIGNED_IH)).toEqual([]);
    const order = labelA(queue, TEXT_ORDER);
    expect(order.map((e) => [e.body, e.version_key, e.tier, e.last_vote_on])).toEqual([
      [null, ORDER_KEY, 0, '2026-03-10'],
    ]);
    // A second build adds nothing: the order is in the queue once.
    await runRecordsBuild(buildContext(bucket, { now: LATER }), 'US', { inputs });
    const again = await readLabelQueue(bucket);
    expect(labelA(again, TEXT_ORDER)).toHaveLength(1);
    expect(again).toHaveLength(queue.length);
  });

  it('two orders with one text share one entry; an order with no stored text waits', async () => {
    const bucket = createMemoryBucket();
    await cacheTexts(bucket, [TEXT_ORDER]);
    await writeTexts(bucket, [
      { url: ORDER_URL, sha256: sha(TEXT_ORDER), chars: 90, basis: 'text' },
    ]);
    const rows = usExecutive([
      draft({ ref: '14998', number: '14998' }),
      draft({ ref: '14997', number: '14997', documentUrl: `${ORDER_URL}?unread` }),
    ]).rows;
    const docs = await enqueueExecutiveDocuments(buildContext(bucket), 'US', { rows }, 1000);
    expect(docs.entries).toHaveLength(1);
    expect(docs.counts).toEqual({ orders: 3, text_missing: 1 });
    expect([...docs.texts.keys()].sort()).toEqual([
      'exec:US:executive_order:14998',
      'exec:US:executive_order:14999',
    ]);
    expect(await readExecutiveTexts(buildContext(bucket), 'US')).toHaveProperty('size', 1);
  });

  it('findings give the order its labels, the sponsored bill its label, and the bundle rows carry them', async () => {
    const bucket = createMemoryBucket();
    const inputs = await home(bucket);
    const rubric = inputs.rubric;
    const finding = (text: string, versionKey: string, body: string) => ({
      text,
      versionKey,
      body,
      rubric,
      label: CLIMATE_LABEL,
    });
    await putFindings(bucket, passA(finding(TEXT_SPONSORED, `${SPONSORED}@ih`, 'us-house')));
    await putFindings(bucket, passB(finding(TEXT_SPONSORED, `${SPONSORED}@ih`, 'us-house')));
    await putFindings(bucket, passA(finding(TEXT_ORDER, ORDER_KEY, 'us-house')));
    await putFindings(bucket, passB(finding(TEXT_ORDER, ORDER_KEY, 'us-house')));
    await runRecordsBuild(buildContext(bucket), 'US', { inputs });
    const output = await readScopeOutput(buildContext(bucket), 'US');
    expect(output?.executive?.labels).toEqual([
      {
        source_key: `${ORDER_KEY}|climate|${CLIMATE_LABEL.family}`,
        action_key: ORDER_KEY,
        issue_id: 'climate',
        family_id: CLIMATE_LABEL.family,
        quote: CLIMATE_LABEL.quote,
        quote_source: 'text',
        method: 'two_pass',
        rule_basis: null,
        rubric_version: expect.stringMatching(/^\d{4}\.\d+$/),
        model: 'fixture-model',
        checked_at: '2026-12-01T00:00:00.000Z',
      },
    ]);
    // No direction field for an executive document (R2).
    expect(JSON.stringify(output?.executive?.labels)).not.toContain('yes_means');
    const labels = output?.rows.measure_labels.filter((row) => row.measure_key === SPONSORED);
    expect(labels?.map((row) => [row.issue_id, row.version_key])).toEqual([
      ['climate', `${SPONSORED}@ih`],
    ]);
    expect(output?.rows.measures.map((row) => row.source_key)).toContain(SPONSORED);
    expect(
      output?.rows.measure_sponsors
        .filter((row) => row.measure_key === SPONSORED)
        .map((row) => [row.person_key, row.role]),
    ).toEqual([[HOUSE_MEMBERS[3], 'primary']]);
    // The texts with findings are not queued again.
    const queue = await readLabelQueue(bucket);
    expect(labelA(queue, TEXT_ORDER)).toEqual([]);
    expect(labelA(queue, TEXT_SPONSORED)).toEqual([]);
  });
});

describe('assembleExecutiveActionLabels', () => {
  const action = (over: Partial<BExecutiveAction>): BExecutiveAction => {
    const order = usExecutive().rows.find((row) => row.kind === 'executive_order');
    if (order === undefined) throw new Error('fixture changed');
    return { ...order, ...over };
  };
  const text = { url: ORDER_URL, sha256: sha(TEXT_ORDER), chars: 90, basis: 'text' as const };

  async function assemble(
    found: Record<string, LabelFindingsFile | null>,
    rows: BExecutiveAction[],
  ) {
    const inputs = await fixtureInputs();
    const versions = new Map(
      [...inputs.rubric.values()].flatMap((file) =>
        file.families.map((family) => [family.id, file.version] as const),
      ),
    );
    return assembleExecutiveActionLabels({
      reads: { findings: (s, pass) => Promise.resolve(found[`${s}|${pass}`] ?? null) },
      executive: { rows },
      texts: new Map([[ORDER_KEY, text]]),
      ruleFile: [
        {
          id: '287g-policing',
          kind: 'agreement_287g',
          issue: 'policing-justice',
          basis: 'A fixture basis sentence naming the statute that defines the agreement.',
          written_on: '2026-12-01',
        },
      ],
      familyVersions: versions,
    });
  }

  it('waits for pass B after a pass A label, and gives the rule label of a 287(g) agreement', async () => {
    const inputs = await fixtureInputs();
    const la = passA({
      text: TEXT_ORDER,
      versionKey: ORDER_KEY,
      body: 'us-house',
      rubric: inputs.rubric,
      label: CLIMATE_LABEL,
    });
    const agreement = action({
      key: 'exec:US:agreement_287g:fixture-sheriff@2026-02-01',
      kind: 'agreement_287g',
      document_url: null,
      number: null,
      agreement_model: 'task_force',
    });
    const work = await assemble({ [`${sha(TEXT_ORDER)}|LA`]: la }, [action({}), agreement]);
    expect(work.counts).toEqual({
      two_pass: 0,
      tag_only: 0,
      rule: 1,
      pass_a_pending: 0,
      pass_b_pending: 1,
      family_retired: 0,
    });
    expect(work.labels.map((label) => [label.action_key, label.method, label.issue_id])).toEqual([
      [agreement.key, 'rule', 'policing-justice'],
    ]);
    expect(work.labelled.map((entry) => entry.textSha256)).toEqual([sha(TEXT_ORDER)]);
  });

  it('with no pass A findings the order is pending; agreement on the issue alone gives tag_only', async () => {
    expect((await assemble({}, [action({})])).counts.pass_a_pending).toBe(1);
    const inputs = await fixtureInputs();
    const la = passA({
      text: TEXT_ORDER,
      versionKey: ORDER_KEY,
      body: 'us-house',
      rubric: inputs.rubric,
      label: CLIMATE_LABEL,
    });
    // Pass B answered with no line of the family: the issue stands on pass A's grounded quote alone.
    const lb = {
      ...passB({
        text: TEXT_ORDER,
        versionKey: ORDER_KEY,
        body: 'us-house',
        rubric: inputs.rubric,
        label: CLIMATE_LABEL,
      }),
      lines: [],
    };
    const work = await assemble({ [`${sha(TEXT_ORDER)}|LA`]: la, [`${sha(TEXT_ORDER)}|LB`]: lb }, [
      action({}),
    ]);
    expect(work.labels.map((label) => [label.method, label.family_id, label.quote])).toEqual([
      ['tag_only', null, CLIMATE_LABEL.quote],
    ]);
  });
});

describe('the labels plan', () => {
  const entry = (over: Partial<LabelQueueEntry>): LabelQueueEntry => ({
    kind: 'label_a',
    text_sha256: 'a'.repeat(64),
    body: 'us-house',
    version_key: 'congress:119:hr:1@ih',
    items: null,
    page_url: null,
    last_vote_on: null,
    est_input_tokens: 5000,
    attempt: 1,
    enqueued_at: '2026-12-08T10:00:00.000Z',
    ...over,
  });
  const inputs: LabelsPlanInputs = {
    bodyTiers: new Map([
      ['us-house', 0],
      ['wa-house', 2],
    ]),
    fixedTokens: { label_a: 3000, label_b: 3000, issue_screen: 400, own_words: 500, tag_only: 300 },
  };

  it('counts by kind and tier in the queue order and sums each entry reservation', () => {
    const entries = [
      entry({}),
      entry({ text_sha256: 'b'.repeat(64), body: 'wa-house' }),
      entry({ text_sha256: 'c'.repeat(64), kind: 'label_b', attempt: 2 }),
      entry({
        text_sha256: 'd'.repeat(64),
        kind: 'own_words',
        body: null,
        version_key: null,
        page_url: 'https://county.example.test/commissioner',
        tier: 3,
      }),
      entry({ text_sha256: 'e'.repeat(64), body: 'zz-unknown-body' }),
    ];
    const plan = planLabels(entries, inputs);
    // Pass B first, as the queue serves it; within a kind top down by tier.
    expect(plan.lines.map((line) => [line.kind, line.tier, line.entries])).toEqual([
      ['label_b', 'federal', 1],
      ['label_a', 'federal', 1],
      ['label_a', 'state_legislature', 1],
      ['label_a', 'unknown', 1],
      ['own_words', 'county', 1],
    ]);
    const one = labelReservationMicroUsd({
      fixedTokens: 3000,
      variableTokens: 2000,
      maxTokens: 2500,
      cacheOn: true,
    });
    expect(plan.lines[1]?.reservedMicroUsd).toBe(one);
    expect(plan.entries).toBe(5);
    expect(plan.reservedMicroUsd).toBe(
      plan.lines.reduce((sum, line) => sum + line.reservedMicroUsd, 0),
    );
    expect(labelsPlanLines(plan).at(-1)).toMatch(/^total entries=5 reserved_usd=\d+\.\d{2}$/);
    expect(planLabels([], inputs)).toEqual({ lines: [], entries: 0, reservedMicroUsd: 0 });
  });

  it('the text state key is per scope and its rows are strict', () => {
    expect(executiveTextsKey('US')).toBe('pipeline-state/records/executive-texts/us.ndjson.gz');
    expect(() => executiveTextsKey('us')).toThrow(RangeError);
    expect(
      ExecutiveTextRowSchema.safeParse({ url: ORDER_URL, sha256: sha('x'), chars: 1, basis: 'x' })
        .success,
    ).toBe(false);
  });
});
