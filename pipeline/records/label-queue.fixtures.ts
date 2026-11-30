// Test fixtures of the label flow: a made-up measure, its stored text, a resolver building the three
// call kinds from it, and queue entries. Nothing here is a real measure or person.
import {
  LABEL_RULES_V1,
  SCREEN_RULES_V1,
  buildIssueScreenRequest,
  buildLabelARequest,
  buildLabelBRequest,
  estimateTokens,
} from '@citizenrun/ai';
import type { LabelMeasureInput, ScreenItemInput } from '@citizenrun/ai';
import { storeText, textSha256 } from '../crawlers/text-store.ts';
import type { DataBucket } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import { fixtureContext } from '../extract/queue.fixtures.ts';
import type { LabelQueueEntry } from './label-queue-entry.ts';
import { labelMaxTokens } from './label-queue.ts';
import type { LabelResolver, LabelSubmitDeps } from './label-queue.ts';

export const QUOTE_DIRECTION =
  'No funds made available by this Act may be used for military assistance to Israel.';
export const QUOTE_OFFSET =
  'The amount made available for fixture programs is reduced by $1,000,000.';
export const FIXTURE_TITLE = 'Fixture Aid Limitation Act';
export const FIXTURE_TEXT = [
  'SEC. 1. SHORT TITLE.',
  'This Act may be cited as the Fixture Aid Act.',
  'SEC. 2. LIMITATION.',
  QUOTE_DIRECTION,
  'SEC. 3. OFFSET.',
  QUOTE_OFFSET,
].join('\n');

export const FIXTURE_VOCABULARY: LabelSubmitDeps['vocabulary'] = {
  issues: ['defund-israel', 'climate'],
  families: ['defund-israel.military-aid-israel', 'climate.emissions-limits'],
  countries: ['IL'],
  rubricVersions: { 'defund-israel': 'fixture-r1', climate: 'fixture-r1' },
};
export const LABEL_FIXED_BLOCK = `${LABEL_RULES_V1}\n\nFixture rubric block.`;
export const SCREEN_FIXED_BLOCK = `${SCREEN_RULES_V1}\n\nclimate: Fixture scope.`;

/** A made-up federal measure version; `text` is the stored text. */
export function fixtureMeasure(overrides: Partial<LabelMeasureInput> = {}): LabelMeasureInput {
  return {
    body: 'us-house',
    identifier: 'H.R. 9001',
    title: FIXTURE_TITLE,
    versionCode: 'ih',
    basis: 'whole',
    text: FIXTURE_TEXT,
    ...overrides,
  };
}

/** A queue entry of `kind` for a text. */
export function labelEntry(
  kind: LabelQueueEntry['kind'],
  textSha: string,
  overrides: Partial<LabelQueueEntry> = {},
): LabelQueueEntry {
  return {
    kind,
    text_sha256: textSha,
    body: 'us-house',
    version_key: kind === 'issue_screen' ? null : `us-house:fixture-${textSha.slice(0, 8)}:ih`,
    items: null,
    page_url: null,
    last_vote_on: '2026-10-01',
    est_input_tokens: 1000,
    attempt: 1,
    enqueued_at: '2026-11-19T10:00:00.000Z',
    ...overrides,
  };
}

/** The label sources of a test: measures by text hash and screens by block hash. */
export class FixtureLabels {
  readonly measures = new Map<string, LabelMeasureInput>();
  readonly screens = new Map<string, readonly ScreenItemInput[]>();

  /** Stores the measure's text under `cache/text/` and returns its hash. */
  async addMeasure(bucket: DataBucket, measure: LabelMeasureInput): Promise<string> {
    const sha = await storeText(bucket, measure.text);
    this.measures.set(sha, measure);
    return sha;
  }

  /** Registers a screen request's items and returns the hash of its item block. */
  addScreen(items: readonly ScreenItemInput[]): string {
    const sha = textSha256(items.map((item) => `${item.body}|${item.identifier}`).join('\n'));
    this.screens.set(sha, items);
    return sha;
  }

  readonly resolve: LabelResolver = (entry, cache) => {
    if (entry.kind === 'issue_screen') {
      const items = this.screens.get(entry.text_sha256);
      if (items === undefined) return Promise.resolve(null);
      return Promise.resolve({
        request: buildIssueScreenRequest(items, SCREEN_FIXED_BLOCK, FIXTURE_VOCABULARY.issues),
        fixedTokens: estimateTokens(SCREEN_FIXED_BLOCK.length),
      });
    }
    const measure = this.measures.get(entry.text_sha256);
    if (measure === undefined) return Promise.resolve(null);
    const options = { maxTokens: labelMaxTokens(entry), cache };
    const request =
      entry.kind === 'label_a'
        ? buildLabelARequest(measure, LABEL_FIXED_BLOCK, FIXTURE_VOCABULARY, options)
        : buildLabelBRequest(measure, LABEL_FIXED_BLOCK, options);
    return Promise.resolve({
      request,
      fixedTokens: estimateTokens(LABEL_FIXED_BLOCK.length),
      basis: measure.basis,
    });
  };
}

/** A run context with the key, AI_BUDGET_USD 42 and AI_LABELS_BUDGET_USD `labelsUsd`. */
export function labelContext(
  bucket: DataBucket,
  opts: Parameters<typeof fixtureContext>[1] & { readonly labelsUsd?: number | null } = {},
): RunContext {
  const ctx = fixtureContext(bucket, opts);
  const labelsUsd = opts.labelsUsd === undefined ? 5 : opts.labelsUsd;
  return { ...ctx, env: { ...ctx.env, AI_LABELS_BUDGET_USD: labelsUsd } };
}

/** The submit deps of a test over `labels`, with everything selected. */
export function submitDeps(
  labels: FixtureLabels,
  ai: LabelSubmitDeps['ai'],
  overrides: Partial<LabelSubmitDeps> = {},
): LabelSubmitDeps {
  return {
    ai,
    budgetUsd: 42,
    labelsBudgetUsd: 5,
    cache: false,
    resolve: labels.resolve,
    vocabulary: FIXTURE_VOCABULARY,
    select: (sorted) => sorted,
    workflow: 'ai-submit',
    ...overrides,
  };
}
