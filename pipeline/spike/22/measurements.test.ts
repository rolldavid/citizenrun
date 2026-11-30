import { describe, expect, it } from 'vitest';
import type { LabelManifest } from '../../extract/manifest.ts';
import type { LabelFindingsFile } from '../../records/label-collect.ts';
import {
  LABEL_CACHE_MIN_HIT_BP,
  MeasuresJsonSchema,
  SCREEN_KEEP_MIN_REMOVED_BP,
  computeMeasurements,
  dist,
  labelCacheFor,
  screenDecisionFor,
} from './measurements.ts';
import {
  agreeingPair,
  findings,
  fixturePlan,
  fixtureVersion,
  sha,
} from './measurements.fixtures.ts';

function manifest(
  batchId: string,
  cache: boolean,
  items: { sha: string; kind: 'label_a' | 'label_b' | 'issue_screen'; version: string | null }[],
): LabelManifest {
  return {
    run_id: 'zz-fixture-run-labels',
    created_at: '2026-11-30T12:00:00.000Z',
    purpose: 'labels',
    model: 'claude-haiku-5-5',
    prompt_versions: { label: 'label-v1', screen: 'screen-v1' },
    cache,
    vocabulary: { issues: [], families: [], countries: [], rubric_versions: {} },
    batch_id: batchId,
    items: items.map((item) => {
      const customId =
        item.kind === 'issue_screen'
          ? `S${item.sha.slice(0, 40)}`
          : `L${item.sha.slice(0, 40)}${item.kind === 'label_b' ? 'B' : 'A'}`;
      return {
        custom_id: customId,
        kind: item.kind,
        text_sha256: item.sha,
        version_key: item.version,
        body: 'us-house',
        items: null,
        attempt: 1,
        basis: null,
        entry: {
          kind: item.kind,
          text_sha256: item.sha,
          body: 'us-house',
          version_key: item.version,
          items: null,
          page_url: null,
          last_vote_on: null,
          est_input_tokens: 1000,
          attempt: 1,
          enqueued_at: '2026-11-30T12:00:00.000Z',
        },
        reserved_micro_usd: 0,
      };
    }),
  };
}

describe('the measurements', () => {
  it('a hit rate of 5,300 sets LABEL_CACHE true and 5,299 false', () => {
    expect(LABEL_CACHE_MIN_HIT_BP).toBe(5300);
    expect(labelCacheFor(5300)).toBe(true);
    expect(labelCacheFor(5299)).toBe(false);
    expect(labelCacheFor(null)).toBeNull();

    // Through the run: half one's batch read 53 of every 100 cached tokens.
    const v = fixtureVersion(1);
    const plan = fixturePlan({ halves: { one: [v.version_key], two: [] } });
    const la = findings('LA', sha(1), {
      usage: { cache_read_tokens: 5300, cache_write_tokens: 4700 },
    });
    const m = computeMeasurements({
      plan,
      draw: 1,
      computedAt: '2026-11-30T12:00:00.000Z',
      versions: [v],
      findings: new Map([[sha(1), { la, lb: null }]]),
      screenFindings: [],
      manifests: [
        manifest('msgbatch_fake_1', true, [
          { sha: sha(1), kind: 'label_a', version: v.version_key },
        ]),
      ],
      tokenCounts: null,
    });
    expect(m.cache_hit_rate_bp).toBe(5300);
    expect(m.label_cache).toBe(true);
    expect(m.batches).toEqual([
      {
        batch_id: 'msgbatch_fake_1',
        kind: 'label_a',
        half: 'one',
        cache: true,
        requests: 1,
        cache_write_tokens: 4700,
        cache_read_tokens: 5300,
      },
    ]);
  });

  it('a screen removing 2,499 of 10,000 is off and 2,500 on', () => {
    expect(SCREEN_KEEP_MIN_REMOVED_BP).toBe(2500);
    expect(screenDecisionFor(Math.floor((2499 * 10_000) / 10_000))).toBe('off');
    expect(screenDecisionFor(Math.floor((2500 * 10_000) / 10_000))).toBe('on');
    expect(screenDecisionFor(null)).toBeNull();

    // Through the run: 4 Washington measures, 1 keyword hit, the model flags 2 of the other 3.
    const versions = [1, 2, 3, 4].map((n) =>
      fixtureVersion(n, { group: 'washington', keyword_issues: n === 1 ? ['climate'] : [] }),
    );
    const screen = findings('S', sha(9, 'c'), {
      items: [
        { n: 1, measure_key: versions[1]?.measure_key ?? '', issues: ['climate'] },
        { n: 2, measure_key: versions[2]?.measure_key ?? '', issues: ['rent-housing'] },
        { n: 3, measure_key: versions[3]?.measure_key ?? '', issues: [] },
      ],
    });
    const m = computeMeasurements({
      plan: fixturePlan(),
      draw: 1,
      computedAt: '2026-11-30T12:00:00.000Z',
      versions,
      findings: new Map(),
      screenFindings: [screen],
      manifests: [],
      tokenCounts: null,
    });
    expect(m.screen).toEqual({
      measures_in: 4,
      keyword_hits: 1,
      model_additions: 2,
      dropped: 1,
      removed_bp: 2500,
      decision: 'on',
    });
  });

  it('the agreement counts versions, not labels', () => {
    // Version 1 has two parts, both agreeing; version 2 one part agreeing and one not; version 3
    // has no direction.
    const v1 = fixtureVersion(1, {
      parts: [
        { text_sha256: sha(11), heading: 'DIVISION A', quote_source: 'text', chars: 10 },
        { text_sha256: sha(12), heading: 'DIVISION B', quote_source: 'text', chars: 10 },
      ],
    });
    const v2 = fixtureVersion(2, {
      parts: [
        { text_sha256: sha(21), heading: 'DIVISION A', quote_source: 'text', chars: 10 },
        { text_sha256: sha(22), heading: 'DIVISION B', quote_source: 'text', chars: 10 },
      ],
    });
    const v3 = fixtureVersion(3);
    const family = 'climate.emission-limits';
    const map = new Map<string, { la: LabelFindingsFile | null; lb: LabelFindingsFile | null }>([
      [sha(11), agreeingPair(sha(11), family, 'advances')],
      [sha(12), agreeingPair(sha(12), family, 'reverses')],
      [sha(21), agreeingPair(sha(21), family, 'advances')],
      [sha(22), agreeingPair(sha(22), family, 'advances', false)],
      [sha(3), { la: findings('LA', sha(3)), lb: null }],
    ]);
    const m = computeMeasurements({
      plan: fixturePlan(),
      draw: 1,
      computedAt: '2026-11-30T12:00:00.000Z',
      versions: [v1, v2, v3],
      findings: map,
      screenFindings: [],
      manifests: [],
      tokenCounts: null,
    });
    expect(m.two_pass_agreement).toEqual({
      measures_with_direction: 2,
      agreeing: 1,
      rate_bp: 5000,
    });
    expect(m.label_run).toBe('made');
    // Every quote returned grounded: 4 pass A labels and 4 pass B lines.
    expect(m.grounding).toEqual({ quotes_returned: 8, quotes_grounded: 8, rate_bp: 10_000 });
  });

  it('p95 by nearest rank', () => {
    expect(dist([])).toBeNull();
    const hundred = Array.from({ length: 100 }, (_, i) => 100 - i);
    expect(dist(hundred)).toEqual({ n: 100, median: 50, p95: 95, max: 100 });
    expect(dist([7])).toEqual({ n: 1, median: 7, p95: 7, max: 7 });
    expect(dist([1, 2, 3])).toEqual({ n: 3, median: 2, p95: 3, max: 3 });

    // Input tokens of a call are input, cache read and cache write.
    const v = fixtureVersion(1);
    const la = findings('LA', sha(1), {
      usage: { input_tokens: 100, cache_read_tokens: 20, cache_write_tokens: 3, output_tokens: 40 },
    });
    const m = computeMeasurements({
      plan: fixturePlan(),
      draw: 1,
      computedAt: '2026-11-30T12:00:00.000Z',
      versions: [v],
      findings: new Map([[sha(1), { la, lb: null }]]),
      screenFindings: [],
      manifests: [],
      tokenCounts: null,
    });
    expect(m.label_p95).toEqual({ input: 123, output: 40 });
    expect(m.calls.label_a.input_tokens).toEqual({ n: 1, median: 123, p95: 123, max: 123 });
    expect(m.calls.label_a.thinking_tokens).toBeNull();
  });

  it('everything is pending without the label run', () => {
    const m = computeMeasurements({
      plan: fixturePlan(),
      draw: 1,
      computedAt: '2026-11-30T12:00:00.000Z',
      versions: [fixtureVersion(1), fixtureVersion(2, { group: 'washington' })],
      findings: new Map(),
      screenFindings: [],
      manifests: [],
      tokenCounts: null,
    });
    expect(MeasuresJsonSchema.parse(m)).toEqual(m);
    expect(m.label_run).toBe('pending');
    expect(m.cache_hit_rate_bp).toBeNull();
    expect(m.label_cache).toBeNull();
    expect(m.label_p95).toEqual({ input: null, output: null });
    expect(m.grounding.rate_bp).toBeNull();
    expect(m.two_pass_agreement).toEqual({
      measures_with_direction: 0,
      agreeing: 0,
      rate_bp: null,
    });
    expect(m.screen).toMatchObject({
      model_additions: null,
      dropped: null,
      removed_bp: null,
      decision: null,
    });
    expect(m.token_counts).toEqual({ fixed_block: null, texts: null });
    expect(m.calls.label_a).toMatchObject({
      calls: 0,
      input_tokens: null,
      max_tokens_share_bp: null,
    });
  });

  it('counts the refusals, the truncations and the share cut at max_tokens', () => {
    const files = [
      findings('LA', sha(1), { status: 'no_label' }),
      findings('LA', sha(2), { attempt: 2 }),
      findings('LA', sha(3), { attempt: 2, status: 'truncated' }),
      findings('LA', sha(4)),
    ];
    const m = computeMeasurements({
      plan: fixturePlan(),
      draw: 1,
      computedAt: '2026-11-30T12:00:00.000Z',
      versions: [1, 2, 3, 4].map((n) => fixtureVersion(n)),
      findings: new Map(files.map((f) => [f.text_sha256, { la: f, lb: null }])),
      screenFindings: [],
      manifests: [],
      tokenCounts: {
        fixed_block: { chars: 15000, estimated: 6000, counted: 5100 },
        texts: [
          { version_key: 'a', chars: 10, estimated: 100, counted: 90 },
          { version_key: 'b', chars: 10, estimated: 100, counted: 110 },
        ],
      },
    });
    // Six requests were sent for four results; two were cut off at max_tokens.
    expect(m.calls.label_a).toMatchObject({
      calls: 4,
      refusals: 1,
      truncated: 1,
      max_tokens_share_bp: 3333,
    });
    expect(m.token_counts).toEqual({
      fixed_block: { chars: 15000, estimated: 6000, counted: 5100 },
      texts: { n: 2, median_counted: 90, p95_counted: 110, median_ratio_bp: 9000 },
    });
  });
});
