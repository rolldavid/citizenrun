// Test fixtures of the label flow: a made-up measure, page and local matter, their stored texts, a
// resolver building the five call kinds from them, a rubric with a family for every fixture issue,
// made-up minutes with a resolver for the two minutes passes, and queue entries. Nothing here is a
// real measure, page, body or person.
import {
  LABEL_RULES_V1,
  SCREEN_ISSUE_LINES,
  SCREEN_RULES_V1,
  buildIssueScreenRequest,
  buildLabelARequest,
  buildLabelBRequest,
  buildOwnWordsRequest,
  buildTagOnlyRequest,
  estimateTokens,
  ownWordsFixedBlock,
  tagDocument,
  tagOnlyCustomId,
  tagOnlyFixedBlock,
} from '@citizenrun/ai';
import type {
  IssueLine,
  LabelMeasureInput,
  MinutesInput,
  MinutesOutput,
  ScreenItemInput,
  TagOnlyInput,
} from '@citizenrun/ai';
import { storeText, textSha256 } from '../crawlers/text-store.ts';
import type { DataBucket } from '../lib/bucket.ts';
import type { RubricFile } from '../lib/data-files-records.ts';
import type { RunContext } from '../lib/runner.ts';
import type { MinutesResolver } from '../extract/minutes-submit.ts';
import { fixtureContext } from '../extract/queue.fixtures.ts';
import type { LabelQueueEntry } from './label-queue-entry.ts';
import { labelMaxTokens } from './label-queue.ts';
import type { LabelResolver, LabelSubmitDeps } from './label-queue.ts';
import type { RubricGateInputs } from './rubric.ts';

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
/** The own-words issue lines of the fixture issues. */
export const FIXTURE_ISSUE_LINES: readonly IssueLine[] = [
  { id: 'defund-israel', name: 'Fixture issue one' },
  { id: 'climate', name: 'Fixture issue two' },
];
export const FIXTURE_PAGE_URL = 'https://fixture.example.test/on-the-issues';

/** The made-up local body of the tag fixtures. */
export const FIXTURE_LOCAL_BODY = 'legistar:fixture-city';
export const QUOTE_RENT =
  'No rent for a fixture unit may rise by more than five percent in one year.';
/** A made-up local matter: its title shares words with its text, as real titles do. */
export const FIXTURE_MATTER: TagOnlyInput = {
  title: 'An ordinance limiting rent increases for fixture rental housing',
  text: [
    'Section 1. Purpose. This ordinance concerns rent increases for fixture rental housing.',
    `Section 2. Limit. ${QUOTE_RENT}`,
    'Section 3. Effective date. This ordinance takes effect thirty days after adoption.',
  ].join('\n'),
};

/** The made-up minutes body of the minutes fixtures. */
export const FIXTURE_MINUTES_BODY = 'legistar:minutes-fixture-city-zz-city-council';
export const MINUTES_VOTES_QUOTE =
  'Ayes: Fixture Member 1, Fixture Member 2, Fixture Member 3. Nays: Fixture Member 4.';
export const MINUTES_MOTION_QUOTE = 'Motion to approve the contract for fixture paving.';
/** Made-up minutes of one meeting; the members are `Fixture Member <n>`. */
export const FIXTURE_MINUTES: MinutesInput = {
  bodyName: 'Fixture City City Council',
  meetingDate: '2026-10-06',
  text: [
    'Minutes of the regular meeting of the Fixture City City Council, October 6, 2026.',
    'Present: Fixture Member 1, Fixture Member 2, Fixture Member 3, Fixture Member 4.',
    `Item 5. ${MINUTES_MOTION_QUOTE}`,
    `${MINUTES_VOTES_QUOTE} The motion carried 3-1.`,
  ].join('\n'),
};
/** One answer of either pass on the fixture minutes, as printed. */
export const FIXTURE_MINUTES_ANSWER: MinutesOutput = {
  meeting_date: '2026-10-06',
  meeting_date_quote: 'October 6, 2026',
  attendance: {
    present: ['Fixture Member 1', 'Fixture Member 2', 'Fixture Member 3', 'Fixture Member 4'],
    absent: [],
    quote: 'Present: Fixture Member 1, Fixture Member 2, Fixture Member 3, Fixture Member 4.',
  },
  items: [
    {
      ordinal: 1,
      item_label: 'Item 5',
      title_quote: 'the contract for fixture paving',
      motion_quote: MINUTES_MOTION_QUOTE,
      outcome: 'passed',
      outcome_quote: 'The motion carried 3-1.',
      unanimous: false,
      votes: [
        { name: 'Fixture Member 1', option: 'yes' },
        { name: 'Fixture Member 2', option: 'yes' },
        { name: 'Fixture Member 3', option: 'yes' },
        { name: 'Fixture Member 4', option: 'no' },
      ],
      votes_quote: MINUTES_VOTES_QUOTE,
    },
  ],
};

/** The minutes sources of a test: each stored minutes text with its body's name and date. */
export class FixtureMinutes {
  readonly texts = new Map<string, MinutesInput>();

  /** Stores the minutes text under `cache/text/` and returns its hash. */
  async add(bucket: DataBucket, minutes: MinutesInput = FIXTURE_MINUTES): Promise<string> {
    const sha = await storeText(bucket, minutes.text);
    this.texts.set(sha, minutes);
    return sha;
  }

  readonly resolve: MinutesResolver = (entry) =>
    Promise.resolve(this.texts.get(entry.text_sha256) ?? null);
}

/** A rubric file of `issue` holding the given family names (none: an empty family list). */
export function fixtureRubricFile(issue: string, names: readonly string[]): RubricFile {
  return {
    // A fixture issue id may be outside the 19; the rubric gate reads only the map's keys.
    issue: issue as RubricFile['issue'],
    version: '2026.1',
    topic_name: `Fixture topic ${issue}`,
    topic_name_es: null,
    families: names.map((name, i) => ({
      id: `${issue}.${name}`,
      topic_name: `Fixture family ${name}`,
      effect_phrase: `change fixture ${name}`,
      reverse_phrase: `undo fixture ${name}`,
      outcome_name: `fixture ${name}`,
      topic_name_es: null,
      effect_phrase_es: null,
      reverse_phrase_es: null,
      outcome_name_es: null,
      exclusions: [],
      country: null,
      audit_full: false,
      sort: i + 1,
      version: '2026.1',
      examples: { counted: [], not_counted: [] },
    })),
    money: {
      subject: `Fixture subject ${issue}`,
      scan_terms: [],
      exclusions: [],
      approved_on: null,
    },
  };
}

/** The rubric gate's inputs with a family for every fixture issue: the gate is open. */
export const FIXTURE_RUBRIC: RubricGateInputs = {
  issueIds: FIXTURE_VOCABULARY.issues,
  files: new Map(
    FIXTURE_VOCABULARY.issues.map((issue) => [issue, fixtureRubricFile(issue, ['fixture-family'])]),
  ),
};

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
  const page = kind === 'own_words';
  const tag = kind === 'tag_only';
  const minutes = kind === 'minutes_a' || kind === 'minutes_b';
  return {
    kind,
    text_sha256: textSha,
    body: page ? null : tag ? FIXTURE_LOCAL_BODY : minutes ? FIXTURE_MINUTES_BODY : 'us-house',
    version_key: tag
      ? `${FIXTURE_LOCAL_BODY}:101@t${textSha.slice(0, 12)}`
      : kind === 'issue_screen' || page || minutes
        ? null
        : `us-house:fixture-${textSha.slice(0, 8)}:ih`,
    items: null,
    page_url: page ? FIXTURE_PAGE_URL : null,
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
  readonly pages = new Map<string, string>();
  readonly matters = new Map<string, TagOnlyInput>();

  /** Stores a matter's tag document under `cache/text/` and returns its hash. */
  async addMatter(bucket: DataBucket, matter: TagOnlyInput = FIXTURE_MATTER): Promise<string> {
    const sha = await storeText(bucket, tagDocument(matter));
    this.matters.set(sha, matter);
    return sha;
  }

  /** Stores a page's text under `cache/text/` and returns its hash. */
  async addPage(bucket: DataBucket, text: string): Promise<string> {
    const sha = await storeText(bucket, text);
    this.pages.set(sha, text);
    return sha;
  }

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
    if (entry.kind === 'tag_only') {
      const matter = this.matters.get(entry.text_sha256);
      if (matter === undefined) return Promise.resolve(null);
      return Promise.resolve({
        request: buildTagOnlyRequest(tagOnlyCustomId(entry.text_sha256), matter, SCREEN_ISSUE_LINES)
          .request,
        fixedTokens: estimateTokens(tagOnlyFixedBlock(SCREEN_ISSUE_LINES).length),
      });
    }
    if (entry.kind === 'own_words') {
      const text = this.pages.get(entry.text_sha256);
      if (text === undefined || entry.page_url === null) return Promise.resolve(null);
      return Promise.resolve({
        request: buildOwnWordsRequest(
          { pageUrl: entry.page_url, retrieved: entry.enqueued_at.slice(0, 10), text },
          FIXTURE_ISSUE_LINES,
        ),
        fixedTokens: estimateTokens(ownWordsFixedBlock(FIXTURE_ISSUE_LINES).length),
      });
    }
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
    rubric: () => Promise.resolve(FIXTURE_RUBRIC),
    ...overrides,
  };
}
