// TEST-records-label-flow, the collect half, and TEST-records-ai-inputs on the findings file: the
// grounding, the clean-or-mixed flag, the retry, pass B and the two-pass agreement, with FakeAi.
import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import { tightKey } from '../extract/grounding.ts';
import { runCollect } from '../extract/collect.ts';
import { readLedgerObjects } from '../extract/ledger.ts';
import { FIXTURE_NOW } from '../extract/queue.fixtures.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { FakeAi } from '../testing/fakes/ai.ts';
import type { FakeScript } from '../testing/fakes/ai.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  combineLabels,
  groundLabelQuote,
  LabelFindingsFileSchema,
  versionAgrees,
} from './label-collect.ts';
import type { LabelFindingsFile } from './label-collect.ts';
import {
  FIXTURE_TEXT,
  FIXTURE_TITLE,
  FixtureLabels,
  QUOTE_DIRECTION,
  QUOTE_OFFSET,
  fixtureMeasure,
  labelContext,
  labelEntry,
  submitDeps,
} from './label-queue.fixtures.ts';
import {
  customIdForLabel,
  readLabelQueue,
  runLabelSubmit,
  writeLabelQueue,
} from './label-queue.ts';
import type { LabelQueueEntry } from './label-queue.ts';

const AID = ['defund-israel', 'defund-israel.military-aid-israel', 'IL'] as const;
const CLIMATE = ['climate', 'climate.emissions-limits', null] as const;

type Label = readonly [
  issue: string,
  family: string,
  country: string | null,
  yes: 'advances' | 'reverses' | 'unclear',
  quote: string,
];

function passA(
  labels: readonly Label[],
  unrelated: { value: boolean; quote: string | null } = { value: false, quote: null },
  binding = true,
): FakeScript {
  return {
    kind: 'json',
    value: {
      labels: labels.map(([issue, family, country, yes, quote]) => ({
        issue,
        family,
        country,
        yes_means: yes,
        quote,
      })),
      has_unrelated_provisions: unrelated,
      binding,
    },
  };
}

let round = 0;

/** Queues the entries, scripts each answer, submits them in one batch and collects it. */
async function run(
  bucket: DataBucket,
  labels: FixtureLabels,
  ai: FakeAi,
  scripts: readonly (readonly [LabelQueueEntry, FakeScript])[],
  opts: { readonly keepQueue?: boolean } = {},
): Promise<void> {
  round += 1;
  if (opts.keepQueue !== true) {
    await writeLabelQueue(
      bucket,
      scripts.map(([entry]) => entry),
    );
  }
  for (const [entry, script] of scripts) ai.script(customIdForLabel(entry), script);
  const report = await runLabelSubmit(
    labelContext(bucket, { runId: `submit-${String(round)}` }),
    submitDeps(labels, ai),
  );
  expect(report.batches).toHaveLength(1);
  ai.endAllBatches();
  const collected = await runCollect(
    labelContext(bucket, { runId: `collect-${String(round)}`, now: FIXTURE_NOW }),
    { ai, budgetUsd: 42, rebuildStates: () => Promise.resolve() },
  );
  expect(collected.exitCode).toBe(0);
}

async function findings(
  bucket: DataBucket,
  sha: string,
  pass: 'LA' | 'LB' | 'S',
): Promise<LabelFindingsFile | null> {
  return bucket.getJson(bucketKeys.labelFindings(sha, pass), LabelFindingsFileSchema);
}

async function setup(measure = fixtureMeasure()) {
  const bucket = createMemoryBucket();
  const labels = new FixtureLabels();
  const sha = await labels.addMeasure(bucket, measure);
  const ai = new FakeAi({ now: () => FIXTURE_NOW });
  return { bucket, labels, sha, ai };
}

function fileWith(overrides: Partial<LabelFindingsFile>): LabelFindingsFile {
  return LabelFindingsFileSchema.parse({
    text_sha256: 'a'.repeat(64),
    pass: 'LA',
    version_key: 'us-house:fixture:ih',
    body: 'us-house',
    basis: 'whole',
    batch_id: 'msgbatch_fixture_1',
    custom_id: `L${'a'.repeat(40)}A`,
    model: 'claude-haiku-5-5',
    prompt_version: 'label-v1',
    rubric_versions: { 'defund-israel': 'fixture-r1' },
    status: 'ok',
    attempt: 1,
    collected_at: FIXTURE_NOW.toISOString(),
    labels: [],
    unrelated: { value: false, quote: null },
    binding: true,
    lines: [],
    items: [],
    dropped: {},
    usage: { input_tokens: 1, output_tokens: 1, cache_read_tokens: 0, cache_write_tokens: 0 },
    ...overrides,
  });
}

const LA_LABEL = {
  issue: AID[0],
  family: AID[1],
  country: AID[2],
  yes_means: 'reverses',
  quote: QUOTE_DIRECTION,
  method: 'two_pass',
} as const;
const LB_LINE = {
  issue: AID[0],
  family: AID[1],
  country: AID[2],
  direction: 'reverses',
  clean: 'clean',
  quote: QUOTE_DIRECTION,
} as const;

describe('label collect', () => {
  it('a pass-B disagreement on direction stores no direction and keeps the tag', async () => {
    const { bucket, labels, sha, ai } = await setup();
    await run(bucket, labels, ai, [
      [labelEntry('label_a', sha), passA([[...AID, 'reverses', QUOTE_DIRECTION]])],
    ]);
    const la = await findings(bucket, sha, 'LA');
    expect(la?.labels).toHaveLength(1);
    // Pass A gave a direction: pass B is queued and run on the same text.
    const queued = await readLabelQueue(bucket);
    expect(queued.map((e) => [e.kind, e.text_sha256])).toEqual([['label_b', sha]]);
    await run(
      bucket,
      labels,
      ai,
      [
        [
          labelEntry('label_b', sha),
          {
            kind: 'lines',
            lines: [
              {
                line: 'defund-israel, defund-israel.military-aid-israel, IL, advances, clean',
                citedText: QUOTE_DIRECTION,
              },
            ],
          },
        ],
      ],
      { keepQueue: true },
    );
    const lb = await findings(bucket, sha, 'LB');
    expect(lb?.lines.map((l) => l.direction)).toEqual(['advances']);
    if (la === null || lb === null) throw new Error('expected both findings files');
    const stored = combineLabels(la, lb, false);
    expect(stored).toEqual([
      expect.objectContaining({ yesMeans: null, status: 'tagged', method: 'two_pass' }),
    ]);
    // The same direction is kept.
    const agreeing = { ...lb, lines: [{ ...LB_LINE }] };
    expect(combineLabels(la, agreeing, false)[0]?.yesMeans).toBe('reverses');
    // The labels line was settled by collect.
    const objects = await readLedgerObjects(bucket, '2026-11');
    const settles = objects.flatMap((o) => o.entries).filter((e) => e.kind === 'settle');
    expect(settles.length).toBe(2);
    expect(settles.every((e) => e.line === 'labels')).toBe(true);
  });

  it('a quote found only in the title is dropped', async () => {
    const { bucket, labels, sha, ai } = await setup();
    await run(bucket, labels, ai, [
      [labelEntry('label_a', sha), passA([[...AID, 'reverses', FIXTURE_TITLE]])],
    ]);
    const la = await findings(bucket, sha, 'LA');
    expect(la?.labels).toEqual([]);
    expect(la?.dropped).toEqual({ not_grounded: 1 });
    expect(await readLabelQueue(bucket)).toEqual([]);
  });

  it('a title basis tag is title_only', async () => {
    const { bucket, labels, sha, ai } = await setup(
      fixtureMeasure({ basis: 'title', text: FIXTURE_TITLE }),
    );
    await run(bucket, labels, ai, [
      [labelEntry('label_a', sha), passA([[...AID, 'unclear', FIXTURE_TITLE]])],
    ]);
    const la = await findings(bucket, sha, 'LA');
    expect(la?.basis).toBe('title');
    expect(la?.labels.map((l) => l.method)).toEqual(['title_only']);
  });

  it('a refusal leaves the measure untagged', async () => {
    const { bucket, labels, sha, ai } = await setup();
    await run(bucket, labels, ai, [[labelEntry('label_a', sha), { kind: 'refusal' }]]);
    const la = await findings(bucket, sha, 'LA');
    expect(la).toMatchObject({ status: 'no_label', labels: [], binding: null, unrelated: null });
    expect(await readLabelQueue(bucket)).toEqual([]);
  });

  it('a first max_tokens stop is retried at 4,000 and a second records truncated', async () => {
    const { bucket, labels, sha, ai } = await setup();
    await run(bucket, labels, ai, [[labelEntry('label_a', sha), { kind: 'max_tokens' }]]);
    expect(await findings(bucket, sha, 'LA')).toBeNull();
    const queued = await readLabelQueue(bucket);
    expect(queued.map((e) => [e.kind, e.attempt])).toEqual([['label_a', 2]]);
    await run(bucket, labels, ai, [[labelEntry('label_a', sha), { kind: 'max_tokens' }]], {
      keepQueue: true,
    });
    const retry = ai.requests.at(-1);
    expect((retry?.params as { max_tokens: number }).max_tokens).toBe(4_000);
    expect(await findings(bucket, sha, 'LA')).toMatchObject({ status: 'truncated', attempt: 2 });
    expect(await readLabelQueue(bucket)).toEqual([]);
  });

  it('binding false gives no direction and non_binding', async () => {
    const { bucket, labels, sha, ai } = await setup();
    await run(bucket, labels, ai, [
      [
        labelEntry('label_a', sha),
        passA([[...AID, 'reverses', QUOTE_DIRECTION]], { value: false, quote: null }, false),
      ],
    ]);
    const la = await findings(bucket, sha, 'LA');
    if (la === null) throw new Error('expected findings');
    expect(la.binding).toBe(false);
    const stored = combineLabels(la, fileWith({ pass: 'LB', lines: [{ ...LB_LINE }] }), false);
    expect(stored).toEqual([
      expect.objectContaining({ yesMeans: null, labelReason: 'non_binding', status: 'tagged' }),
    ]);
  });

  it('unrelated provisions make the measure mixed even when the quote does not ground', async () => {
    const { bucket, labels, sha, ai } = await setup();
    await run(bucket, labels, ai, [
      [
        labelEntry('label_a', sha),
        passA([[...AID, 'reverses', QUOTE_DIRECTION]], {
          value: true,
          quote: 'A rescission the measure does not contain.',
        }),
      ],
    ]);
    const la = await findings(bucket, sha, 'LA');
    if (la === null) throw new Error('expected findings');
    expect(la.unrelated).toEqual({ value: true, quote: null });
    expect(la.dropped).toEqual({ mixed_flag_ungrounded: 1 });
    const lb = fileWith({ pass: 'LB', lines: [{ ...LB_LINE }] });
    // Alone, the ungrounded flag leaves the label with no direction (PC12B-59).
    expect(combineLabels(la, lb, false)).toEqual([
      expect.objectContaining({ mixed: true, yesMeans: null }),
    ]);
    // A grounded flag keeps its quote and makes the measure mixed.
    await run(bucket, labels, ai, [
      [
        labelEntry('label_a', sha),
        passA([[...AID, 'reverses', QUOTE_DIRECTION]], { value: true, quote: QUOTE_OFFSET }),
      ],
    ]);
    const grounded = await findings(bucket, sha, 'LA');
    expect(grounded?.unrelated).toEqual({ value: true, quote: QUOTE_OFFSET });
  });

  it('pass B is queued only when pass A gave a direction', async () => {
    const { bucket, labels, sha, ai } = await setup();
    await run(bucket, labels, ai, [
      [labelEntry('label_a', sha), passA([[...AID, 'unclear', QUOTE_DIRECTION]])],
    ]);
    expect(await readLabelQueue(bucket)).toEqual([]);
    await run(bucket, labels, ai, [
      [labelEntry('label_a', sha), passA([[...AID, 'advances', QUOTE_DIRECTION]])],
    ]);
    expect((await readLabelQueue(bucket)).map((e) => [e.kind, e.attempt, e.version_key])).toEqual([
      ['label_b', 1, labelEntry('label_a', sha).version_key],
    ]);
  });

  it('a pass B line for a family pass A did not return is ignored', () => {
    const la = fileWith({ labels: [{ ...LA_LABEL }] });
    const lb = fileWith({
      pass: 'LB',
      lines: [
        { ...LB_LINE },
        {
          issue: CLIMATE[0],
          family: CLIMATE[1],
          country: CLIMATE[2],
          direction: 'advances',
          clean: 'clean',
          quote: QUOTE_OFFSET,
        },
      ],
    });
    const stored = combineLabels(la, lb, false);
    expect(stored.map((s) => [s.family, s.yesMeans])).toEqual([[AID[1], 'reverses']]);
  });

  it('a 601-character quote is dropped', async () => {
    const long = `Fixture ${'a'.repeat(592)}.`;
    expect(long.length).toBe(601);
    const { bucket, labels, sha, ai } = await setup(
      fixtureMeasure({ text: `${FIXTURE_TEXT}\n${long}` }),
    );
    await run(bucket, labels, ai, [
      [
        labelEntry('label_a', sha),
        passA([
          [...AID, 'reverses', long],
          [...CLIMATE, 'unclear', QUOTE_OFFSET],
        ]),
      ],
    ]);
    const la = await findings(bucket, sha, 'LA');
    expect(la?.labels.map((l) => l.family)).toEqual([CLIMATE[1]]);
    expect(la?.dropped).toEqual({ quote_too_long: 1 });
    expect(groundLabelQuote(long.slice(0, 600), long)).toBe('grounded');
    expect(groundLabelQuote(long, long)).toBe('too_long');
  });

  it('pass B lines take the first cited text that grounds; a line with none is dropped', async () => {
    const { bucket, labels, sha, ai } = await setup();
    await run(bucket, labels, ai, [
      [
        labelEntry('label_b', sha),
        {
          kind: 'lines',
          lines: [
            {
              line: 'defund-israel, defund-israel.military-aid-israel, IL, reverses, clean',
              citedText: QUOTE_DIRECTION,
            },
            {
              line: 'climate, climate.emissions-limits, none, advances, mixed',
              citedText: 'A sentence the measure does not contain at all.',
            },
          ],
        },
      ],
    ]);
    const lb = await findings(bucket, sha, 'LB');
    expect(lb?.lines).toEqual([{ ...LB_LINE }]);
    expect(lb?.dropped).toEqual({ no_citation: 1 });
  });

  it('pass B reads a markdown row and counts a line it cannot read by its reason', async () => {
    const { bucket, labels, sha, ai } = await setup();
    await run(bucket, labels, ai, [
      [
        labelEntry('label_b', sha),
        {
          kind: 'lines',
          lines: [
            {
              line: '**defund-israel** | **military-aid-israel** | IL | **reverses** | **clean**',
              citedText: null,
            },
            { line: 'The measure blocks the aid: ', citedText: QUOTE_DIRECTION },
            {
              line: '**climate | Climate: emission limits | none | advances | mixed**',
              citedText: null,
            },
          ],
        },
      ],
    ]);
    const lb = await findings(bucket, sha, 'LB');
    expect(lb?.lines).toEqual([{ ...LB_LINE }]);
    expect(lb?.dropped).toEqual({ line_family: 1 });
  });

  it('a cited text over the cap is cut at a boundary and kept, marked as cut (D-953)', async () => {
    const provision = `${'The Secretary shall carry out the fixture program in each fiscal year. '.repeat(9)}${QUOTE_DIRECTION}`;
    const { bucket, labels, sha, ai } = await setup(
      fixtureMeasure({ text: `${FIXTURE_TEXT}\nSEC. 4. PROGRAM.\n${provision}` }),
    );
    expect(provision.length).toBeGreaterThan(600);
    await run(bucket, labels, ai, [
      [
        labelEntry('label_b', sha),
        {
          kind: 'lines',
          lines: [
            {
              line: 'defund-israel, defund-israel.military-aid-israel, IL, reverses, clean: ',
              citedText: provision,
            },
          ],
        },
      ],
    ]);
    const lb = await findings(bucket, sha, 'LB');
    const quote = 'The Secretary shall carry out the fixture program in each fiscal year. '
      .repeat(8)
      .trimEnd();
    expect(lb?.lines).toEqual([{ ...LB_LINE, quote, quote_cut: true }]);
    expect(lb?.dropped).toEqual({});
  });

  it('screen answers map back to measure keys', async () => {
    const bucket = createMemoryBucket();
    const labels = new FixtureLabels();
    const items = [1, 2, 3].map((n) => ({
      n,
      body: 'wa-house',
      identifier: `HB ${String(1000 + n)}`,
      title: `Fixture bill ${String(n)}`,
      subjects: [],
      excerpt: 'Fixture excerpt.',
    }));
    const screen = labels.addScreen(items);
    const keys = ['wa-house:hb-1001', 'wa-house:hb-1002', 'wa-house:hb-1003'];
    const ai = new FakeAi({ now: () => FIXTURE_NOW });
    await run(bucket, labels, ai, [
      [
        labelEntry('issue_screen', screen, { items: keys, body: 'wa-house' }),
        {
          kind: 'json',
          value: {
            items: [
              { n: 3, issues: ['climate', 'not-an-issue'] },
              { n: 1, issues: [] },
              { n: 7, issues: ['climate'] },
            ],
          },
        },
      ],
    ]);
    const s = await findings(bucket, screen, 'S');
    expect(s).toMatchObject({ status: 'ok', prompt_version: 'screen-v1', rubric_versions: {} });
    expect(s?.items).toEqual([
      { n: 3, measure_key: 'wa-house:hb-1003', issues: ['climate'] },
      { n: 1, measure_key: 'wa-house:hb-1001', issues: [] },
    ]);
  });

  it('versionAgrees', () => {
    const la = fileWith({ labels: [{ ...LA_LABEL }] });
    const lb = fileWith({ pass: 'LB', lines: [{ ...LB_LINE }] });
    expect(versionAgrees(la, lb, false)).toBe(true);
    expect(
      versionAgrees(la, fileWith({ pass: 'LB', lines: [{ ...LB_LINE, country: null }] }), false),
    ).toBe(false);
    expect(
      versionAgrees(fileWith({ labels: [{ ...LA_LABEL, yes_means: 'unclear' }] }), lb, false),
    ).toBeNull();
    expect(versionAgrees(la, lb, true)).toBe(false);
    expect(versionAgrees(la, null, false)).toBe(false);
  });

  it('findings hold no model prose', async () => {
    // Every string field of the findings file is an id, an enum, a name of the run, or a quote.
    const allowed = new Set([
      'text_sha256',
      'version_key',
      'body',
      'batch_id',
      'custom_id',
      'model',
      'prompt_version',
      'rubric_versions',
      'collected_at',
      'issue',
      'family',
      'country',
      'quote',
      'measure_key',
      'issues',
    ]);
    const free: string[] = [];
    const walk = (node: unknown, name: string): void => {
      if (Array.isArray(node)) {
        for (const inner of node) walk(inner, name);
        return;
      }
      if (node === null || typeof node !== 'object') return;
      const schema = node as Record<string, unknown>;
      if (schema.type === 'string' && schema.enum === undefined && schema.const === undefined) {
        free.push(name);
      }
      for (const [key, inner] of Object.entries(schema)) {
        // A record's keys are the counter and issue names collect writes, not model text.
        if (key === 'propertyNames') continue;
        if (key === 'properties' && inner !== null && typeof inner === 'object') {
          for (const [prop, sub] of Object.entries(inner)) walk(sub, prop);
        } else {
          walk(inner, name);
        }
      }
    };
    walk(z.toJSONSchema(LabelFindingsFileSchema), '');
    expect(free.filter((name) => !allowed.has(name))).toEqual([]);

    // Every stored quote of a collect run is in the text sent, after the tight key.
    const { bucket, labels, sha, ai } = await setup();
    await run(bucket, labels, ai, [
      [
        labelEntry('label_a', sha),
        passA(
          [
            [...AID, 'reverses', QUOTE_DIRECTION],
            [...CLIMATE, 'advances', 'Model prose that is not in the measure.'],
          ],
          { value: true, quote: QUOTE_OFFSET },
        ),
      ],
    ]);
    const la = await findings(bucket, sha, 'LA');
    const quotes = [...(la?.labels.map((l) => l.quote) ?? []), la?.unrelated?.quote ?? null];
    expect(quotes).toHaveLength(2);
    for (const quote of quotes) {
      if (quote !== null) expect(tightKey(FIXTURE_TEXT)).toContain(tightKey(quote));
    }
  });
});
