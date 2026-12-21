// TEST-records-label-flow, the collect half, and TEST-records-ai-inputs on the findings file: the
// grounding, the clean-or-mixed flag, the retry, pass B and the two-pass agreement, own words and
// the local tags, with FakeAi.
import { join } from 'node:path';
import { tagDocument } from '@citizenrun/ai';
import type { AiOutcome, TagOnlyInput } from '@citizenrun/ai';
import { BMeasureLabelSchema } from '@citizenrun/shared/kinds';
import type { BMeasureLabel } from '@citizenrun/shared/kinds';
import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import { storeText } from '../crawlers/text-store.ts';
import { tightKey } from '../extract/grounding.ts';
import { LabelManifestSchema } from '../extract/manifest.ts';
import { billXmlToText } from '../sources/govinfo-text.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import { runCollect } from '../extract/collect.ts';
import { readLedgerObjects } from '../extract/ledger.ts';
import { FIXTURE_NOW } from '../extract/queue.fixtures.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { FakeAi } from '../testing/fakes/ai.ts';
import type { FakeScript } from '../testing/fakes/ai.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  OwnWordsFindingsSchema,
  TagFindingsSchema,
  assembleLabels,
  assembleTags,
  collectLabelItem,
  combineLabels,
  compareRelabelled,
  groundLabelQuote,
  groundOwnWordsQuote,
  groundTagQuote,
  LabelFindingsFileSchema,
  readOwnWordsFindings,
  readTagFindings,
  versionAgrees,
} from './label-collect.ts';
import type {
  AssembleInput,
  LabelFindingsFile,
  OwnWordsFindings,
  TagFindings,
} from './label-collect.ts';
import { fixturesDir } from './motion-rules.fixtures.ts';
import { codeHalfMixed } from './versions.ts';
import {
  FIXTURE_LOCAL_BODY,
  FIXTURE_MATTER,
  FIXTURE_TEXT,
  FIXTURE_TITLE,
  FIXTURE_VOCABULARY,
  FixtureLabels,
  QUOTE_DIRECTION,
  QUOTE_OFFSET,
  QUOTE_RENT,
  fixtureMeasure,
  labelContext,
  labelEntry,
  submitDeps,
} from './label-queue.fixtures.ts';
import {
  customIdForLabel,
  labelFindingsKey,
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

  it('distinguishes a vocabulary rejection from an answer with no labels', async () => {
    const { bucket, labels, sha, ai } = await setup();
    await run(bucket, labels, ai, [
      [labelEntry('label_a', sha), passA([['climate', AID[1], null, 'unclear', QUOTE_DIRECTION]])],
    ]);
    expect(await findings(bucket, sha, 'LA')).toMatchObject({
      status: 'ok',
      labels: [],
      dropped: { outside_vocabulary: 1 },
    });
    expect(await readLabelQueue(bucket)).toEqual([]);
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

// --- the assembled labels, re-labelling (PIPE-ai-label) and own words (PIPE-own-words) -------

const VERSION_KEY = 'congress:118:hr:9001@eh';
const VERSION: AssembleInput['version'] = {
  key: VERSION_KEY,
  measureKey: 'congress:118:hr:9001',
  textBasis: 'whole',
  units: 1,
  unitsFromSummary: false,
  codeHalf: { mixed: false, quote: null },
};
const FAMILY_VERSIONS = new Map([
  [AID[1], '2026.1'],
  [CLIMATE[1], '2026.3'],
]);
const FAMILY_COUNTRIES = new Map<string, string | null>([
  [AID[1], AID[2]],
  [CLIMATE[1], CLIMATE[2]],
]);
const CHECKED_AT = FIXTURE_NOW.toISOString();

function laFile(
  labels: readonly Label[],
  unrelated: { value: boolean; quote: string | null } = { value: false, quote: null },
  binding = true,
): LabelFindingsFile {
  return fileWith({
    labels: labels.map(([issue, family, country, yes, quote]) => ({
      issue,
      family,
      country,
      yes_means: yes,
      quote,
      method: 'two_pass' as const,
    })),
    unrelated,
    binding,
  });
}

function lbFile(
  lines: readonly (readonly [
    issue: string,
    family: string,
    country: string | null,
    direction: 'advances' | 'reverses' | 'none',
    clean: 'clean' | 'mixed',
    quote: string,
  ])[],
  status: LabelFindingsFile['status'] = 'ok',
): LabelFindingsFile {
  return fileWith({
    pass: 'LB',
    status,
    labels: [],
    unrelated: null,
    binding: null,
    lines: lines.map(([issue, family, country, direction, clean, quote]) => ({
      issue,
      family,
      country,
      direction,
      clean,
      quote,
    })),
  });
}

function assemble(
  passA: readonly LabelFindingsFile[],
  passB: readonly (LabelFindingsFile | null)[],
  version: Partial<AssembleInput['version']> = {},
): BMeasureLabel[] {
  return assembleLabels({
    version: { ...VERSION, ...version },
    passA,
    passB,
    familyVersions: FAMILY_VERSIONS,
    familyCountries: FAMILY_COUNTRIES,
    model: 'claude-haiku-5-5',
    checkedAt: CHECKED_AT,
  });
}

const AID_LINE = [...AID, 'reverses', 'clean', QUOTE_DIRECTION] as const;

describe('assembleLabels', () => {
  it('agreement table: pass A direction and the same pass B line keep the direction', () => {
    const [row] = assemble([laFile([[...AID, 'reverses', QUOTE_DIRECTION]])], [lbFile([AID_LINE])]);
    expect(row).toEqual({
      source_key: `${VERSION_KEY}|defund-israel|defund-israel.military-aid-israel`,
      version_key: VERSION_KEY,
      measure_key: 'congress:118:hr:9001',
      issue_id: 'defund-israel',
      family_id: 'defund-israel.military-aid-israel',
      country: 'IL',
      yes_means: 'reverses',
      clean: 'clean',
      clean_quote: null,
      binding: true,
      quote: QUOTE_DIRECTION,
      quote_source: 'text',
      method: 'two_pass',
      status: 'tagged',
      rubric_version: '2026.1',
      model: 'claude-haiku-5-5',
      audited_on: null,
      checked_at: CHECKED_AT,
    });
  });

  it('pass B disagreement on direction stores no direction and keeps the tag', () => {
    const la = laFile([[...AID, 'reverses', QUOTE_DIRECTION]]);
    const cases: (LabelFindingsFile | null)[] = [
      lbFile([[...AID, 'advances', 'clean', QUOTE_DIRECTION]]),
      lbFile([[...AID, 'none', 'clean', QUOTE_DIRECTION]]),
      lbFile([]),
      lbFile([], 'no_label'),
      lbFile([], 'truncated'),
      // Another country is another line.
      lbFile([
        [
          'defund-israel',
          'defund-israel.military-aid-israel',
          'IR',
          'reverses',
          'clean',
          QUOTE_DIRECTION,
        ],
      ]),
      null,
    ];
    for (const lb of cases) {
      const rows = assemble([la], [lb]);
      expect(rows.map((r) => [r.issue_id, r.family_id, r.yes_means, r.status])).toEqual([
        ['defund-israel', 'defund-israel.military-aid-israel', null, 'tagged'],
      ]);
    }
  });

  it('unclear runs no pass B and stores no direction', () => {
    const rows = assemble([laFile([[...AID, 'unclear', QUOTE_DIRECTION]])], [null]);
    expect(rows.map((r) => [r.yes_means, r.method, r.clean])).toEqual([
      [null, 'two_pass', 'clean'],
    ]);
  });

  it('a pass B line for a family pass A did not return is ignored', () => {
    const rows = assemble(
      [laFile([[...AID, 'reverses', QUOTE_DIRECTION]])],
      [lbFile([AID_LINE, [...CLIMATE, 'advances', 'clean', QUOTE_OFFSET]])],
    );
    expect(rows.map((r) => r.family_id)).toEqual(['defund-israel.military-aid-israel']);
  });

  it("pass B's mixed line makes the family mixed with its quote", () => {
    const [row] = assemble(
      [laFile([[...AID, 'reverses', QUOTE_DIRECTION]])],
      [lbFile([[...AID, 'reverses', 'mixed', QUOTE_OFFSET]])],
    );
    expect(row).toMatchObject({ yes_means: 'reverses', clean: 'mixed', clean_quote: QUOTE_OFFSET });
  });

  it('binding false stores no direction', () => {
    const [row] = assemble(
      [laFile([[...AID, 'reverses', QUOTE_DIRECTION]], undefined, false)],
      [lbFile([AID_LINE])],
    );
    expect(row).toMatchObject({ yes_means: null, binding: false, method: 'two_pass' });
  });

  it('normalizes control characters in stored label and clean quotes', () => {
    const [row] = assemble(
      [laFile([[...AID, 'reverses', 'Line one.\n\tLine two.']])],
      [lbFile([[...AID, 'reverses', 'mixed', 'Unrelated\r\nprovision.']])],
    );
    expect(row).toMatchObject({
      quote: 'Line one. Line two.',
      clean: 'mixed',
      clean_quote: 'Unrelated provision.',
    });
  });

  it('a title basis tag is title_only and passes the shape check', () => {
    const rows = assemble(
      [
        laFile([
          [...AID, 'reverses', FIXTURE_TITLE],
          ['defund-israel', 'defund-israel.anti-boycott-laws', 'IL', 'advances', FIXTURE_TITLE],
        ]),
      ],
      [null],
      { textBasis: 'title' },
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      source_key: `${VERSION_KEY}|defund-israel|`,
      method: 'title_only',
      family_id: null,
      country: null,
      yes_means: null,
      clean: null,
      clean_quote: null,
      binding: null,
      rubric_version: null,
      quote_source: 'title',
    });
  });

  it('a refusal leaves the measure untagged', () => {
    expect(
      assemble(
        [fileWith({ status: 'no_label', labels: [], unrelated: null, binding: null })],
        [null],
      ),
    ).toEqual([]);
  });

  it('mixed by the code half', async () => {
    const xml = Buffer.from(
      (await readSavedSample(join(fixturesDir('us-house'), 'texts/BILLS-118hr6126eh.xml'))).bytes,
    ).toString('utf8');
    const text = billXmlToText(xml).text;
    const quote =
      text
        .split('\n')
        .find((line) => /\brescinded\b/u.test(line))
        ?.trim() ?? null;
    expect(codeHalfMixed(null, text)).toBe(true);
    expect(quote).not.toBeNull();
    const [row] = assemble(
      [laFile([[...AID, 'reverses', QUOTE_DIRECTION]])],
      [lbFile([AID_LINE])],
      {
        key: 'congress:118:hr:6126@eh',
        measureKey: 'congress:118:hr:6126',
        codeHalf: { mixed: true, quote: (quote ?? '').slice(0, 600) },
      },
    );
    expect(row).toMatchObject({ clean: 'mixed', clean_quote: (quote ?? '').slice(0, 600) });
    // A grounded mixed signal keeps the agreed direction.
    expect(row?.yes_means).toBe('reverses');
  });

  it("mixed by pass A's grounded flag", () => {
    const [row] = assemble(
      [laFile([[...AID, 'reverses', QUOTE_DIRECTION]], { value: true, quote: QUOTE_OFFSET })],
      [lbFile([AID_LINE])],
    );
    expect(row).toMatchObject({ clean: 'mixed', clean_quote: QUOTE_OFFSET, yes_means: 'reverses' });
  });

  it('ungrounded flag gives no direction', () => {
    // Collect kept the flag and dropped its ungrounded quote (counted mixed_flag_ungrounded).
    const [row] = assemble(
      [laFile([[...AID, 'reverses', QUOTE_DIRECTION]], { value: true, quote: null })],
      [lbFile([AID_LINE])],
    );
    expect(row).toMatchObject({ yes_means: null, clean: 'clean', clean_quote: null });
    // With pass B's mixed line as another signal, the label is mixed with that quote.
    const [other] = assemble(
      [laFile([[...AID, 'reverses', QUOTE_DIRECTION]], { value: true, quote: null })],
      [lbFile([[...AID, 'reverses', 'mixed', QUOTE_OFFSET]])],
    );
    expect(other).toMatchObject({
      yes_means: 'reverses',
      clean: 'mixed',
      clean_quote: QUOTE_OFFSET,
    });
  });

  it('divisions merged, first unit wins', () => {
    const rows = assemble(
      [
        laFile([[...AID, 'reverses', QUOTE_DIRECTION]]),
        laFile([
          [...AID, 'advances', QUOTE_OFFSET],
          [...CLIMATE, 'unclear', QUOTE_OFFSET],
        ]),
      ],
      [lbFile([AID_LINE]), null],
      { units: 2, codeHalf: { mixed: false, quote: 'DIVISION A—Fixture' } },
    );
    expect(rows.map((r) => [r.family_id, r.quote, r.yes_means, r.clean, r.clean_quote])).toEqual([
      [
        'defund-israel.military-aid-israel',
        QUOTE_DIRECTION,
        'reverses',
        'mixed',
        'DIVISION A—Fixture',
      ],
      ['climate.emissions-limits', QUOTE_OFFSET, null, 'mixed', 'DIVISION A—Fixture'],
    ]);
    expect(rows[1]?.rubric_version).toBe('2026.3');
  });

  it("a label whose country is not its family's gives no row", () => {
    const rows = assemble(
      [
        laFile([
          [AID[0], AID[1], null, 'reverses', QUOTE_DIRECTION],
          [CLIMATE[0], CLIMATE[1], 'IL', 'unclear', QUOTE_OFFSET],
        ]),
      ],
      [lbFile([[AID[0], AID[1], null, 'reverses', 'clean', QUOTE_DIRECTION]])],
    );
    expect(rows).toEqual([]);
  });

  it("a later unit's label with the family's country gives the family", () => {
    const rows = assemble(
      [
        laFile([[AID[0], AID[1], 'IR', 'reverses', QUOTE_DIRECTION]]),
        laFile([[...AID, 'unclear', QUOTE_OFFSET]]),
      ],
      [null, null],
      { units: 2, codeHalf: { mixed: false, quote: 'DIVISION A—Fixture' } },
    );
    expect(rows.map((r) => [r.family_id, r.country, r.quote, r.yes_means])).toEqual([
      ['defund-israel.military-aid-israel', 'IL', QUOTE_OFFSET, null],
    ]);
  });

  it('quote over 600 characters dropped', () => {
    // A findings file holds no longer quote; a caller's own pass A input is checked again.
    const la = laFile([[...CLIMATE, 'unclear', 'x'.repeat(600)]]);
    const long = { ...LA_LABEL, quote: 'x'.repeat(601) };
    const rows = assemble([{ ...la, labels: [long, ...la.labels] }], [null]);
    expect(rows.map((r) => r.family_id)).toEqual(['climate.emissions-limits']);
  });

  it('rows pass BMeasureLabelSchema and the T-measure_labels checks', () => {
    const rows = [
      ...assemble([laFile([[...AID, 'reverses', QUOTE_DIRECTION]])], [lbFile([AID_LINE])]),
      ...assemble(
        [laFile([[...AID, 'reverses', QUOTE_DIRECTION]], { value: true, quote: QUOTE_OFFSET })],
        [null],
      ),
      ...assemble([laFile([[...AID, 'unclear', FIXTURE_TITLE]])], [null], { textBasis: 'title' }),
      ...assemble([laFile([[...CLIMATE, 'unclear', QUOTE_OFFSET]])], [null], {
        textBasis: 'abstract',
      }),
      ...assemble([laFile([[...CLIMATE, 'unclear', QUOTE_OFFSET]])], [null], {
        unitsFromSummary: true,
      }),
    ];
    expect(rows.map((r) => r.quote_source)).toEqual([
      'text',
      'text',
      'title',
      'abstract',
      'summary',
    ]);
    for (const row of rows) {
      expect(BMeasureLabelSchema.safeParse(row).success).toBe(true);
      if (row.method === 'two_pass') expect(row.rubric_version).toMatch(/^\d{4}\.\d+$/);
      if (row.clean === 'mixed') expect(row.clean_quote).not.toBeNull();
    }
    // The checks refuse a mixed label with no quote and a title_only label with a family.
    const [two] = rows;
    if (two === undefined) throw new Error('expected a row');
    expect(
      BMeasureLabelSchema.safeParse({ ...two, clean: 'mixed', clean_quote: null }).success,
    ).toBe(false);
    expect(BMeasureLabelSchema.safeParse({ ...two, method: 'title_only' }).success).toBe(false);
  });

  it('keep status when unchanged, tagged when changed', () => {
    const [previous] = assemble(
      [laFile([[...AID, 'reverses', QUOTE_DIRECTION]])],
      [lbFile([AID_LINE])],
    );
    if (previous === undefined) throw new Error('expected a row');
    const nextText = `SEC. 9. NEW.\n${QUOTE_DIRECTION.replace('Israel.', 'Israel.  ')}`;
    expect(compareRelabelled(previous, { ...previous }, nextText)).toBe('keep_status');
    expect(compareRelabelled(previous, { ...previous, yes_means: null }, nextText)).toBe('changed');
    expect(compareRelabelled(previous, { ...previous }, 'SEC. 1. Other text.')).toBe('changed');
    expect(
      compareRelabelled(
        previous,
        { ...previous, family_id: 'defund-israel.anti-boycott-laws' },
        nextText,
      ),
    ).toBe('changed');
  });
});

const OWN_PAGE = [
  'Fixture Campaign for State House',
  'On housing: “We will cap rent increases at three percent every year for every tenant.” That is the plan.',
  'Paid for by a fixture committee.',
].join('\n');
const OWN_PAGE_URL = 'https://fixture.example.test/issues';

/** Collects one own-words result over `pageText` as collect's label branch does. */
async function collectOwnWordsResult(
  pageText: string,
  outcome: AiOutcome,
): Promise<{ bucket: DataBucket; sha: string; findings: OwnWordsFindings | null }> {
  const bucket = createMemoryBucket();
  const sha = await storeText(bucket, pageText);
  const entry = labelEntry('own_words', sha, { page_url: OWN_PAGE_URL });
  const manifest = LabelManifestSchema.parse({
    run_id: 'run-1-labels',
    created_at: CHECKED_AT,
    purpose: 'labels',
    model: 'claude-haiku-5-5',
    prompt_versions: { label: 'label-v2', screen: 'screen-v1' },
    cache: false,
    vocabulary: { issues: [], families: [], countries: [], rubric_versions: {} },
    batch_id: 'msgbatch_fixture_1',
    items: [
      {
        custom_id: `W${sha.slice(0, 40)}`,
        kind: 'own_words',
        text_sha256: sha,
        version_key: null,
        body: null,
        items: null,
        attempt: 1,
        basis: null,
        entry,
        reserved_micro_usd: 1,
      },
    ],
  });
  const [item] = manifest.items;
  if (item === undefined) throw new Error('expected an item');
  const collected = await collectLabelItem(labelContext(bucket), manifest, item, {
    customId: item.custom_id,
    type: 'succeeded',
    outcome,
  });
  expect(collected.findings).toBeNull();
  expect(collected.requeue).toEqual([]);
  return { bucket, sha, findings: collected.ownWords };
}

const USAGE = {
  inputTokens: 100,
  outputTokens: 10,
  cacheWrite5mTokens: 0,
  cacheWrite1hTokens: 0,
  cacheReadTokens: 0,
};

function quotesOutcome(quotes: readonly { issue: string; quote: string }[]): AiOutcome {
  return {
    kind: 'end_turn',
    blocks: [{ text: JSON.stringify({ quotes }), citedTexts: [] }],
    usage: USAGE,
  };
}

describe('own words', () => {
  it("own words: smart quotes in the page and straight quotes from the model ground and store the page's span", async () => {
    const model = '"We will cap rent increases at three percent every year for every tenant."';
    const span = groundOwnWordsQuote(OWN_PAGE, model);
    expect(span).toBe('“We will cap rent increases at three percent every year for every tenant.”');
    expect(OWN_PAGE).toContain(span);
    const { findings } = await collectOwnWordsResult(
      OWN_PAGE,
      quotesOutcome([{ issue: 'rent-housing', quote: model }]),
    );
    expect(findings).toEqual({
      kind: 'own_words',
      page_url: OWN_PAGE_URL,
      text_sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
      model: 'claude-haiku-5-5',
      stop: 'end_turn',
      quotes: [{ issue: 'rent-housing', quote: span }],
      dropped: { ungrounded: 0, length: 0, unknown_issue: 0 },
    });
  });

  it('a paraphrase does not ground', async () => {
    const paraphrase = 'We are going to limit rent increases to three percent a year for tenants.';
    expect(groundOwnWordsQuote(OWN_PAGE, paraphrase)).toBeNull();
    const { findings } = await collectOwnWordsResult(
      OWN_PAGE,
      quotesOutcome([{ issue: 'rent-housing', quote: paraphrase }]),
    );
    expect(findings).toMatchObject({
      quotes: [],
      dropped: { ungrounded: 1, length: 0, unknown_issue: 0 },
    });
  });

  it('19 characters refused, 20 kept, 500 kept, 501 refused', async () => {
    const page = `Start of the page. ${'q'.repeat(600)} End of the page.`;
    expect(groundOwnWordsQuote(page, 'q'.repeat(19))).toBeNull();
    expect(groundOwnWordsQuote(page, 'q'.repeat(20))).toBe('q'.repeat(20));
    expect(groundOwnWordsQuote(page, 'q'.repeat(500))).toBe('q'.repeat(500));
    expect(groundOwnWordsQuote(page, 'q'.repeat(501))).toBeNull();
    const { findings } = await collectOwnWordsResult(
      page,
      quotesOutcome([
        { issue: 'rent-housing', quote: 'q'.repeat(19) },
        { issue: 'climate', quote: 'q'.repeat(501) },
        { issue: 'transit', quote: 'q'.repeat(20) },
      ]),
    );
    expect(findings).toMatchObject({
      quotes: [{ issue: 'transit', quote: 'q'.repeat(20) }],
      dropped: { ungrounded: 0, length: 2, unknown_issue: 0 },
    });
  });

  it('skeleton-only match refused', () => {
    const page = 'We must, now, act on rent for every tenant in the state.';
    const quote = 'We must now act on rent for every tenant in the state.';
    // The label rule grounds it by the skeleton key; the own-words rule does not.
    expect(groundLabelQuote(quote, page)).toBe('grounded');
    expect(groundOwnWordsQuote(page, quote)).toBeNull();
  });

  it('unknown issue dropped', async () => {
    const model = 'We will cap rent increases at three percent every year for every tenant.';
    const { findings } = await collectOwnWordsResult(
      OWN_PAGE,
      quotesOutcome([
        { issue: 'not-an-issue', quote: model },
        { issue: 'rent-housing', quote: model },
      ]),
    );
    expect(findings?.quotes.map((q) => q.issue)).toEqual(['rent-housing']);
    expect(findings?.dropped).toEqual({ ungrounded: 0, length: 0, unknown_issue: 1 });
  });

  it('refusal, truncated and invalid write no quote', async () => {
    const cases: readonly [AiOutcome, OwnWordsFindings['stop']][] = [
      [{ kind: 'refusal', usage: USAGE }, 'refusal'],
      [{ kind: 'max_tokens', usage: USAGE }, 'truncated'],
      [{ kind: 'other_stop', stopReason: 'pause_turn', usage: USAGE }, 'invalid'],
      [
        { kind: 'end_turn', blocks: [{ text: 'not json', citedTexts: [] }], usage: USAGE },
        'invalid',
      ],
    ];
    for (const [outcome, stop] of cases) {
      const { findings } = await collectOwnWordsResult(OWN_PAGE, outcome);
      expect(findings).toMatchObject({ stop, quotes: [] });
    }
  });

  it('W findings parse with OwnWordsFindingsSchema', async () => {
    const { bucket, sha } = await collectOwnWordsResult(
      OWN_PAGE,
      quotesOutcome([
        {
          issue: 'rent-housing',
          quote: 'We will cap rent increases at three percent every year for every tenant.',
        },
      ]),
    );
    const raw = await bucket.getBytes(labelFindingsKey(sha, 'W'));
    expect(raw).not.toBeNull();
    const parsed = OwnWordsFindingsSchema.safeParse(
      JSON.parse(Buffer.from(raw ?? []).toString('utf8')),
    );
    expect(parsed.success).toBe(true);
    expect(labelFindingsKey(sha, 'W')).toBe(`labels/findings/${sha}/W.json`);
  });

  it('readOwnWordsFindings', async () => {
    const { bucket, sha, findings } = await collectOwnWordsResult(OWN_PAGE, quotesOutcome([]));
    expect(await readOwnWordsFindings(bucket, sha)).toEqual(findings);
    expect(await readOwnWordsFindings(bucket, 'e'.repeat(64))).toBeNull();
    const key = labelFindingsKey(sha, 'W');
    await bucket.putBytes(key, Buffer.from('{"kind":"own_words"}'), 'application/json');
    await expect(readOwnWordsFindings(bucket, sha)).rejects.toMatchObject({ objectKey: key });
  });
});

describe('family versions', () => {
  it("collect copies the manifest item's family versions into pass A's findings", async () => {
    const { bucket, labels, sha, ai } = await setup();
    await run(bucket, labels, ai, [
      [labelEntry('label_a', sha), passA([[...AID, 'unclear', QUOTE_DIRECTION]])],
    ]);
    const la = await findings(bucket, sha, 'LA');
    expect(la?.rubric_versions).toEqual(FIXTURE_VOCABULARY.rubricVersions);
  });
});

// --- local tags ---------------------------------------------------------------------------------

const TAG_MEASURE = `${FIXTURE_LOCAL_BODY}:101`;
const TAG_VERSION = `${TAG_MEASURE}@t${'0'.repeat(12)}`;
const QUOTE_EFFECTIVE = 'This ordinance takes effect thirty days after adoption.';
const NO_DROP = { ungrounded: 0, title_only: 0, too_long: 0, duplicate_issue: 0 };

function tagsOutcome(tags: readonly { issue: string; quote: string }[]): AiOutcome {
  return {
    kind: 'end_turn',
    blocks: [{ text: JSON.stringify({ tags }), citedTexts: [] }],
    usage: USAGE,
  };
}

/** Collects one tag item for a stored matter document with the given outcome. */
async function collectTagResult(
  matter: TagOnlyInput,
  outcome: AiOutcome,
): Promise<{ bucket: DataBucket; sha: string; findings: TagFindings | null }> {
  const bucket = createMemoryBucket();
  const sha = await storeText(bucket, tagDocument(matter));
  const entry = labelEntry('tag_only', sha, { version_key: TAG_VERSION });
  const manifest = LabelManifestSchema.parse({
    run_id: 'run-1-labels',
    created_at: CHECKED_AT,
    purpose: 'labels',
    model: 'claude-haiku-5-5',
    prompt_versions: { label: 'label-v2', screen: 'screen-v1' },
    cache: false,
    vocabulary: { issues: [], families: [], countries: [], rubric_versions: {} },
    batch_id: 'msgbatch_fixture_1',
    items: [
      {
        custom_id: `T${sha.slice(0, 40)}`,
        kind: 'tag_only',
        text_sha256: sha,
        version_key: TAG_VERSION,
        body: FIXTURE_LOCAL_BODY,
        items: null,
        attempt: 1,
        basis: null,
        entry,
        reserved_micro_usd: 1,
      },
    ],
  });
  const [item] = manifest.items;
  if (item === undefined) throw new Error('expected an item');
  const collected = await collectLabelItem(labelContext(bucket), manifest, item, {
    customId: item.custom_id,
    type: 'succeeded',
    outcome,
  });
  expect(collected.findings).toBeNull();
  expect(collected.ownWords).toBeNull();
  expect(collected.requeue).toEqual([]);
  return { bucket, sha, findings: collected.tags };
}

describe('local tags', () => {
  it('a quote from the text is kept', async () => {
    const doc = tagDocument(FIXTURE_MATTER);
    expect(groundTagQuote(doc, QUOTE_RENT)).toBe(QUOTE_RENT);
    const { findings, sha } = await collectTagResult(
      FIXTURE_MATTER,
      tagsOutcome([{ issue: 'rent-housing', quote: QUOTE_RENT }]),
    );
    expect(findings).toEqual({
      kind: 'tag_only',
      version_key: TAG_VERSION,
      text_sha256: sha,
      model: 'claude-haiku-5-5',
      stop: 'end_turn',
      tags: [{ issue: 'rent-housing', quote: QUOTE_RENT }],
      dropped: NO_DROP,
    });
  });

  it('a quote only in the title is dropped', async () => {
    const doc = tagDocument(FIXTURE_MATTER);
    expect(groundTagQuote(doc, FIXTURE_MATTER.title)).toBeNull();
    const { findings } = await collectTagResult(
      FIXTURE_MATTER,
      tagsOutcome([{ issue: 'rent-housing', quote: FIXTURE_MATTER.title }]),
    );
    expect(findings).toMatchObject({ tags: [], dropped: { ...NO_DROP, title_only: 1 } });
  });

  it('a 601-character quote is dropped', async () => {
    const long = `R${'x'.repeat(599)}Z`;
    const matter = { title: 'A fixture resolution', text: `Section 1. ${long} End.` };
    const doc = tagDocument(matter);
    expect(groundTagQuote(doc, long)).toBeNull();
    expect(groundTagQuote(doc, long.slice(0, 600))).toBe(long.slice(0, 600));
    const { findings } = await collectTagResult(
      matter,
      tagsOutcome([
        { issue: 'rent-housing', quote: long },
        { issue: 'transit', quote: long.slice(0, 600) },
      ]),
    );
    expect(findings).toMatchObject({
      tags: [{ issue: 'transit', quote: long.slice(0, 600) }],
      dropped: { ...NO_DROP, too_long: 1 },
    });
  });

  it('a paraphrase does not ground', async () => {
    const paraphrase = 'Rents on fixture units cannot go up more than five percent each year.';
    expect(groundTagQuote(tagDocument(FIXTURE_MATTER), paraphrase)).toBeNull();
    const { findings } = await collectTagResult(
      FIXTURE_MATTER,
      tagsOutcome([{ issue: 'rent-housing', quote: paraphrase }]),
    );
    expect(findings).toMatchObject({ tags: [], dropped: { ...NO_DROP, ungrounded: 1 } });
  });

  it('two tags for one issue keep the first', async () => {
    const second = 'Section 1. Purpose. This ordinance concerns rent increases';
    const { findings } = await collectTagResult(
      FIXTURE_MATTER,
      tagsOutcome([
        { issue: 'rent-housing', quote: QUOTE_RENT },
        { issue: 'rent-housing', quote: second },
      ]),
    );
    expect(findings).toMatchObject({
      tags: [{ issue: 'rent-housing', quote: QUOTE_RENT }],
      dropped: { ...NO_DROP, duplicate_issue: 1 },
    });
  });

  it('a refusal leaves the matter untagged', async () => {
    const { findings } = await collectTagResult(FIXTURE_MATTER, {
      kind: 'refusal',
      usage: USAGE,
    });
    expect(findings).toMatchObject({ stop: 'refusal', tags: [], dropped: NO_DROP });
    const rows = assembleTags({
      versionKey: TAG_VERSION,
      measureKey: TAG_MEASURE,
      findings,
      checkedAt: CHECKED_AT,
    });
    expect(rows).toEqual([]);
  });

  it('a schema error or another stop writes no tag', async () => {
    const outcomes: readonly AiOutcome[] = [
      tagsOutcome([{ issue: 'not-an-issue', quote: QUOTE_RENT }]),
      { kind: 'end_turn', blocks: [{ text: 'not json', citedTexts: [] }], usage: USAGE },
      { kind: 'other_stop', stopReason: 'pause_turn', usage: USAGE },
    ];
    for (const outcome of outcomes) {
      const { findings } = await collectTagResult(FIXTURE_MATTER, outcome);
      expect(findings).toMatchObject({ stop: 'schema_error', tags: [] });
    }
  });

  it('max_tokens records truncated and queues no retry', async () => {
    const bucket = createMemoryBucket();
    const labels = new FixtureLabels();
    const sha = await labels.addMatter(bucket);
    const ai = new FakeAi({ now: () => FIXTURE_NOW });
    await run(bucket, labels, ai, [[labelEntry('tag_only', sha), { kind: 'max_tokens' }]]);
    expect(await readTagFindings(labelContext(bucket), sha)).toMatchObject({
      stop: 'truncated',
      tags: [],
    });
    expect(await readLabelQueue(bucket)).toEqual([]);
    // Settled from usage on the labels line, as the other kinds.
    const settles = (await readLedgerObjects(bucket, '2026-11'))
      .flatMap((object) => object.entries)
      .filter((e) => e.kind === 'settle');
    expect(settles.map((e) => e.line)).toEqual(['labels']);
    expect(settles[0]?.micro_usd).toBeGreaterThan(0);
  });

  it('T findings parse with TagFindingsSchema', async () => {
    const { bucket, sha, findings } = await collectTagResult(
      FIXTURE_MATTER,
      tagsOutcome([{ issue: 'rent-housing', quote: QUOTE_RENT }]),
    );
    expect(labelFindingsKey(sha, 'T')).toBe(`labels/findings/${sha}/T.json`);
    const raw = await bucket.getBytes(labelFindingsKey(sha, 'T'));
    expect(raw).not.toBeNull();
    const parsed = TagFindingsSchema.safeParse(JSON.parse(Buffer.from(raw ?? []).toString('utf8')));
    expect(parsed.success).toBe(true);
    expect(await readTagFindings(labelContext(bucket), sha)).toEqual(findings);
    expect(await readTagFindings(labelContext(bucket), 'e'.repeat(64))).toBeNull();
    const emptyQuote = { ...findings, tags: [{ issue: 'rent-housing', quote: '' }] };
    expect(TagFindingsSchema.safeParse(emptyQuote).success).toBe(false);
  });

  it('assembled rows pass BMeasureLabelSchema and the tag_only shape', async () => {
    const { findings } = await collectTagResult(
      FIXTURE_MATTER,
      tagsOutcome([
        { issue: 'rent-housing', quote: QUOTE_RENT },
        { issue: 'transit', quote: QUOTE_EFFECTIVE },
      ]),
    );
    const rows = assembleTags({
      versionKey: TAG_VERSION,
      measureKey: TAG_MEASURE,
      findings,
      checkedAt: CHECKED_AT,
    });
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(BMeasureLabelSchema.parse(row)).toEqual(row);
      expect(row).toMatchObject({
        version_key: TAG_VERSION,
        measure_key: TAG_MEASURE,
        method: 'tag_only',
        status: 'tagged',
        yes_means: null,
        family_id: null,
        clean: null,
        clean_quote: null,
        country: null,
        binding: null,
        rubric_version: null,
        quote_source: 'text',
        model: 'claude-haiku-5-5',
        audited_on: null,
        checked_at: CHECKED_AT,
      });
      expect(row.source_key).toBe(`${TAG_VERSION}|${row.issue_id}|`);
      expect(row.source_key.endsWith('|')).toBe(true);
    }
    expect(rows.map((row) => [row.issue_id, row.quote])).toEqual([
      ['rent-housing', QUOTE_RENT],
      ['transit', QUOTE_EFFECTIVE],
    ]);
    // A builder fault, never data: a version key that is not one of the measure's throws.
    expect(() =>
      assembleTags({
        versionKey: TAG_VERSION,
        measureKey: `${FIXTURE_LOCAL_BODY}:999`,
        findings,
        checkedAt: CHECKED_AT,
      }),
    ).toThrow(RangeError);
  });

  it('no findings give no row', () => {
    const base = { versionKey: TAG_VERSION, measureKey: TAG_MEASURE, checkedAt: CHECKED_AT };
    expect(assembleTags({ ...base, findings: null })).toEqual([]);
    const empty = TagFindingsSchema.parse({
      kind: 'tag_only',
      version_key: TAG_VERSION,
      text_sha256: 'a'.repeat(64),
      model: 'claude-haiku-5-5',
      stop: 'end_turn',
      tags: [],
      dropped: NO_DROP,
    });
    expect(assembleTags({ ...base, findings: empty })).toEqual([]);
  });
});

describe('executive documents', () => {
  const ORDER_KEY = 'exec:US:executive_order:14999';
  const ORDER_TEXT =
    'Sec. 2. Review. The Attorney General shall establish an independent review board for complaints against fixture police departments.';
  const FAMILY = 'policing-justice.police-oversight';

  /** Collects one pass A answer for an item of `versionKey`, with `subject` when given. */
  async function collectPassA(
    versionKey: string,
    subject?: 'measure_version' | 'executive_document',
  ) {
    const bucket = createMemoryBucket();
    const sha = await storeText(bucket, ORDER_TEXT);
    const entry = labelEntry('label_a', sha, { body: null, version_key: versionKey });
    const manifest = LabelManifestSchema.parse({
      run_id: 'run-1-labels',
      created_at: CHECKED_AT,
      purpose: 'labels',
      model: 'claude-haiku-5-5',
      prompt_versions: { label: 'label-v2', screen: 'screen-v1' },
      cache: false,
      vocabulary: {
        issues: ['policing-justice'],
        families: [FAMILY],
        countries: [],
        rubric_versions: { [FAMILY]: '2026.1' },
      },
      batch_id: 'msgbatch_fixture_1',
      items: [
        {
          custom_id: customIdForLabel(entry),
          kind: 'label_a',
          text_sha256: sha,
          version_key: versionKey,
          body: null,
          items: null,
          attempt: 1,
          basis: 'whole',
          entry,
          reserved_micro_usd: 1,
          ...(subject === undefined ? {} : { subject }),
        },
      ],
    });
    const [item] = manifest.items;
    if (item === undefined) throw new Error('expected an item');
    const outcome: AiOutcome = {
      kind: 'end_turn',
      blocks: [
        {
          text: JSON.stringify({
            labels: [
              {
                issue: 'policing-justice',
                family: FAMILY,
                country: null,
                yes_means: 'unclear',
                quote: ORDER_TEXT.slice('Sec. 2. Review. '.length),
              },
            ],
            has_unrelated_provisions: { value: false, quote: null },
            binding: true,
          }),
          citedTexts: [],
        },
      ],
      usage: USAGE,
    };
    return collectLabelItem(labelContext(bucket), manifest, item, {
      customId: item.custom_id,
      type: 'succeeded',
      outcome,
    });
  }

  it('an executive_document item is routed and a measure_version item is not', async () => {
    const document = await collectPassA(ORDER_KEY, 'executive_document');
    expect(document.executive).toEqual({ actionKey: ORDER_KEY, awaitingPassB: true, labels: [] });
    // A document's grounded label goes to pass B even with no direction: pass B confirms its family.
    expect(document.requeue).toEqual([
      expect.objectContaining({ kind: 'label_b', body: null, version_key: ORDER_KEY }),
    ]);
    const measure = await collectPassA('us-house:fixture-version:ih', 'measure_version');
    expect(measure.executive).toBeNull();
    expect(measure.requeue).toEqual([]);
    expect(measure.findings?.labels).toHaveLength(1);
    // A manifest item written without the field takes its subject from its version key.
    const unmarked = await collectPassA(ORDER_KEY);
    expect(unmarked.executive?.actionKey).toBe(ORDER_KEY);
  });
});
