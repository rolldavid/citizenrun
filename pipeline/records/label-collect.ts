// Collect of the label call kinds (PIPE-ai-label "Collect"): grounding of every quote against the
// exact text sent (D-286), the clean-or-mixed flag (PC12B-59), the max_tokens retry (PC12B-57),
// pass B queued only after a pass A direction, and the two-pass agreement; own words; and the
// local tags, grounded in the matter's text part only; and an executive document's two passes,
// routed to its executive labels. A findings file holds ids, enums and grounded quotes only; no
// sentence the model writes is kept (INV-72).
import { gunzipSync } from 'node:zlib';
import {
  AI_MODEL,
  LABEL_QUOTE_MAX,
  costMicroUsd,
  parseIssueScreen,
  parseJsonOutput,
  parseLabelA,
  parseLabelB,
  parseOwnWordsResult,
  parseTagOnlyResult,
  splitTagDocument,
} from '@citizenrun/ai';
import type { AiBatchResult, AiOutcome, AiUsage } from '@citizenrun/ai';
import { ISSUE_IDS, IsoInstantSchema, SafeUrlSchema, SourceKeySchema } from '@citizenrun/shared';
import { BMeasureLabelSchema, IssueIdSchema, Sha256Schema } from '@citizenrun/shared/kinds';
import type { BMeasureLabel } from '@citizenrun/shared/kinds';
import type { BExecutiveActionLabel } from '@citizenrun/shared';
import { measureLabelKey } from '@citizenrun/shared/record';
import { z } from 'zod';
import { isQuoteGrounded, textKeys, tightKey } from '../extract/grounding.ts';
import type { TextKeys } from '../extract/grounding.ts';
import { labelItemSubject } from '../extract/manifest.ts';
import type { LabelManifest, LabelManifestItem } from '../extract/manifest.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import { assembleExecutiveLabels } from './executive-labels.ts';
import { Sha256 } from './label-queue-entry.ts';
import type { LabelQueueEntry } from './label-queue-entry.ts';
import { labelFindingsKey } from './label-queue.ts';

const Quote = z.string().max(600);

export const LabelFindingsFileSchema = z.strictObject({
  text_sha256: Sha256,
  pass: z.enum(['LA', 'LB', 'S']),
  version_key: z.string().nullable(),
  body: z.string().nullable(),
  basis: z.enum(['whole', 'abstract', 'capped', 'title']).nullable(),
  batch_id: z.string(),
  custom_id: z.string(),
  model: z.string(),
  prompt_version: z.string(),
  rubric_versions: z.record(z.string(), z.string()),
  status: z.enum(['ok', 'no_label', 'truncated', 'invalid']),
  attempt: z.union([z.literal(1), z.literal(2)]),
  collected_at: IsoInstantSchema,
  labels: z.array(
    z.strictObject({
      issue: z.string(),
      family: z.string(),
      country: z.string().nullable(),
      yes_means: z.enum(['advances', 'reverses', 'unclear']),
      quote: Quote,
      method: z.enum(['two_pass', 'title_only']),
    }),
  ),
  unrelated: z.strictObject({ value: z.boolean(), quote: Quote.nullable() }).nullable(),
  binding: z.boolean().nullable(),
  lines: z.array(
    z.strictObject({
      issue: z.string(),
      family: z.string(),
      country: z.string().nullable(),
      direction: z.enum(['advances', 'reverses', 'none']),
      clean: z.enum(['clean', 'mixed']),
      quote: Quote,
      // D-953: present, and true, when the quote is the API's cited text cut to the cap.
      quote_cut: z.literal(true).optional(),
    }),
  ),
  items: z.array(
    z.strictObject({ n: z.int(), measure_key: z.string(), issues: z.array(z.string()) }),
  ),
  dropped: z.record(z.string(), z.int().min(0)),
  usage: z.strictObject({
    input_tokens: z.int(),
    output_tokens: z.int(),
    cache_read_tokens: z.int(),
    cache_write_tokens: z.int(),
  }),
});
export type LabelFindingsFile = z.infer<typeof LabelFindingsFileSchema>;

const ZERO_USAGE: AiUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheWrite5mTokens: 0,
  cacheWrite1hTokens: 0,
  cacheReadTokens: 0,
};

let lastKeys: { readonly text: string; readonly keys: TextKeys } | null = null;

function keysOf(text: string): TextKeys {
  if (lastKeys?.text !== text) {
    lastKeys = { text, keys: textKeys(text) };
  }
  return lastKeys.keys;
}

/** Each run of control characters becomes one space; the tight key collapses it like whitespace. */
function storedQuote(quote: string): string {
  let out = '';
  let inRun = false;
  for (const char of quote) {
    const code = char.charCodeAt(0);
    if (code <= 0x1f || code === 0x7f) {
      if (!inRun) out += ' ';
      inRun = true;
    } else {
      out += char;
      inRun = false;
    }
  }
  return out.trim();
}

/**
 * PIPE-grounding rules 1, 2 and 4 for a label quote: too long above LABEL_QUOTE_MAX characters
 * (PC12B-58), otherwise grounded by the tight key or a skeleton of at least 20 characters.
 */
export function groundLabelQuote(
  quote: string,
  sentText: string,
): 'grounded' | 'not_grounded' | 'too_long' {
  if (quote.length > LABEL_QUOTE_MAX) return 'too_long';
  return isQuoteGrounded(quote, keysOf(sentText)) ? 'grounded' : 'not_grounded';
}

/** The shortest a cut at a sentence boundary may leave; a shorter one cuts at a word instead. */
const SENTENCE_CUT_MIN = LABEL_QUOTE_MAX / 2;
/** A clause or sentence end: `.`, `;`, `?` or `!` before a space or a list item's parenthesis. */
const SENTENCE_END = /[.;?!](?=\s|\()/g;

/**
 * D-953: the API's cited text cut to at most LABEL_QUOTE_MAX characters (PC12B-58), at its last
 * sentence or clause end when that keeps at least half the cap, else at its last word
 * boundary, else at the cap itself. The result is always a prefix of the cited text, so it is
 * still an exact substring of the text sent and grounds as the whole would; `cut` marks it.
 */
export function trimCitedText(cited: string): { quote: string; cut: boolean } {
  if (cited.length <= LABEL_QUOTE_MAX) return { quote: cited, cut: false };
  // One character past the cap, to see whether the cap itself falls on a boundary.
  const head = cited.slice(0, LABEL_QUOTE_MAX + 1);
  let sentence = -1;
  for (const match of head.matchAll(SENTENCE_END)) {
    if (match.index + 1 <= LABEL_QUOTE_MAX) sentence = match.index + 1;
  }
  const atSentence = sentence === -1 ? '' : cited.slice(0, sentence);
  if (atSentence.length >= SENTENCE_CUT_MIN) return { quote: atSentence, cut: true };
  const space = head.search(/\s\S*$/);
  const atWord = space <= 0 ? '' : cited.slice(0, space).trimEnd();
  if (atWord.length > 0) return { quote: atWord, cut: true };
  return { quote: cited.slice(0, LABEL_QUOTE_MAX), cut: true };
}

/** The text a request sent, exactly as stored; null when it is not in the bucket. */
async function readSentText(ctx: RunContext, textSha256: string): Promise<string | null> {
  const bytes = await ctx.bucket.getBytes(bucketKeys.textCache(textSha256));
  return bytes === null ? null : gunzipSync(bytes).toString('utf8');
}

function count(dropped: Record<string, number>, key: string): void {
  dropped[key] = (dropped[key] ?? 0) + 1;
}

/**
 * What collect gives for an executive document's pass: its action key, the labels its findings
 * give so far (5.4 for an executive document), and whether pass B is still to come.
 */
export type ExecutiveCollected = {
  readonly actionKey: string;
  readonly awaitingPassB: boolean;
  readonly labels: readonly BExecutiveActionLabel[];
};

type CollectedItem = {
  findings: LabelFindingsFile | null;
  /** An executive document's labels; null for every other subject. */
  executive: ExecutiveCollected | null;
  /** The `W` findings of an own-words item; null for every other kind. */
  ownWords: OwnWordsFindings | null;
  /** The `T` findings of a tag item; null for every other kind. */
  tags: TagFindings | null;
  requeue: readonly LabelQueueEntry[];
  settle: { microUsd: number; usage: AiUsage };
};

/**
 * One label batch item, after 08's handling of each result type: errored, canceled and expired
 * settle at 0 and go back in the queue; a succeeded item settles from its usage and writes its
 * findings file to `labels/findings/<text_sha256>/<pass>.json` (a repeated collect writes the same).
 * An own-words item writes `W.json` by PIPE-own-words' strict grounding; a tag item writes
 * `T.json`, grounded in the matter's text part, with no retry.
 */
export async function collectLabelItem(
  ctx: RunContext,
  m: LabelManifest,
  item: LabelManifestItem,
  result: AiBatchResult,
): Promise<CollectedItem> {
  if (result.type !== 'succeeded') {
    return {
      findings: null,
      executive: null,
      ownWords: null,
      tags: null,
      requeue: [item.entry],
      settle: { microUsd: 0, usage: ZERO_USAGE },
    };
  }
  if (m.batch_id === null) {
    throw new Error('a label manifest without its batch id cannot be collected');
  }
  const outcome = result.outcome;
  const settle = { microUsd: costMicroUsd(AI_MODEL, 'batch', outcome.usage), usage: outcome.usage };
  if (item.kind === 'own_words') {
    const ownWords = await collectOwnWords(ctx, m, item, outcome);
    return { findings: null, executive: null, ownWords, tags: null, requeue: [], settle };
  }
  if (item.kind === 'tag_only') {
    const tags = await collectTagOnly(ctx, m, item, outcome);
    return { findings: null, executive: null, ownWords: null, tags, requeue: [], settle };
  }
  const pass: LabelFindingsFile['pass'] =
    item.kind === 'label_a' ? 'LA' : item.kind === 'label_b' ? 'LB' : 'S';
  const isScreen = item.kind === 'issue_screen';
  // An executive order's text, read by the same two passes (5.3 and 5.4 for an executive document).
  const isDocument = !isScreen && labelItemSubject(item) === 'executive_document';
  const dropped: Record<string, number> = {};
  const usage = outcome.usage;
  const base = {
    text_sha256: item.text_sha256,
    pass,
    version_key: item.version_key,
    body: item.body,
    basis: isScreen ? null : item.basis,
    batch_id: m.batch_id,
    custom_id: item.custom_id,
    model: m.model,
    prompt_version: isScreen ? m.prompt_versions.screen : m.prompt_versions.label,
    // The family versions of the rubric block the request was sent with.
    rubric_versions: isScreen ? {} : { ...(item.family_versions ?? m.vocabulary.rubric_versions) },
    attempt: item.attempt,
    collected_at: ctx.now.toISOString(),
    usage: {
      input_tokens: usage.inputTokens,
      output_tokens: usage.outputTokens,
      cache_read_tokens: usage.cacheReadTokens,
      cache_write_tokens: usage.cacheWrite5mTokens + usage.cacheWrite1hTokens,
    },
  };
  const empty = { labels: [], unrelated: null, binding: null, lines: [], items: [] };
  const requeue: LabelQueueEntry[] = [];
  let findings: LabelFindingsFile | null;

  if (outcome.kind === 'refusal') {
    // Step 1: no label for this version and pass; the measure stays listed with no tag.
    findings = { ...base, ...empty, status: 'no_label', dropped };
  } else if (outcome.kind === 'max_tokens') {
    // Step 2 (PC12B-57): one retry of a label pass at 4,000 tokens, then truncated.
    if (!isScreen && item.attempt === 1) {
      findings = null;
      requeue.push({ ...item.entry, attempt: 2, enqueued_at: ctx.now.toISOString() });
    } else {
      findings = { ...base, ...empty, status: 'truncated', dropped };
    }
  } else if (isScreen) {
    findings = screenFindings(base, outcome, item, m, dropped);
  } else {
    const stored = await readSentText(ctx, item.text_sha256);
    if (stored === null) count(dropped, 'text_missing');
    // Grounding reads only the text that was sent; without it nothing grounds.
    const sentText = stored ?? '';
    if (item.kind === 'label_a') {
      findings = passAFindings(base, outcome, item, m, sentText, dropped);
      const directed = findings.labels.some(
        (label) => label.yes_means === 'advances' || label.yes_means === 'reverses',
      );
      // An executive document's labels stand only on pass B's confirmation of issue and family,
      // whatever the direction, so pass B follows any grounded label of it.
      const confirm = isDocument ? findings.labels.length > 0 : directed;
      if (findings.status === 'ok' && confirm) {
        // Step 5: pass B only after a grounded pass A direction. Its estimate is pass A's: the
        // same fixed block and text, the instruction in place of the markup.
        requeue.push({
          kind: 'label_b',
          text_sha256: item.text_sha256,
          body: item.entry.body,
          version_key: item.entry.version_key,
          items: null,
          page_url: null,
          last_vote_on: item.entry.last_vote_on,
          est_input_tokens: item.entry.est_input_tokens,
          attempt: 1,
          enqueued_at: ctx.now.toISOString(),
        });
      }
    } else {
      findings = passBFindings(base, outcome, m, sentText, dropped);
    }
  }

  if (findings !== null) {
    const checked = LabelFindingsFileSchema.parse(findings);
    await ctx.bucket.putJson(
      bucketKeys.labelFindings(checked.text_sha256, checked.pass),
      checked,
      LabelFindingsFileSchema,
    );
    findings = checked;
  }
  const executive = isDocument
    ? await collectExecutive(ctx, m, item, findings, requeue.length > 0)
    : null;
  return { findings, executive, ownWords: null, tags: null, requeue, settle };
}

/**
 * The executive labels of a document pass: awaiting pass B while it is queued (or a pass is
 * retried); otherwise the labels of its pass A findings and, after pass B, pass B's, assembled by
 * assembleExecutiveLabels. Nothing about a direction leaves the findings (R2).
 */
async function collectExecutive(
  ctx: RunContext,
  m: LabelManifest,
  item: LabelManifestItem,
  findings: LabelFindingsFile | null,
  requeued: boolean,
): Promise<ExecutiveCollected> {
  const actionKey = item.version_key ?? item.entry.version_key;
  if (actionKey === null) {
    throw new Error('an executive document item without its action key cannot be collected');
  }
  if (requeued || findings === null) {
    return { actionKey, awaitingPassB: true, labels: [] };
  }
  const passA =
    item.kind === 'label_a'
      ? findings
      : await ctx.bucket.getJson(
          bucketKeys.labelFindings(item.text_sha256, 'LA'),
          LabelFindingsFileSchema,
        );
  const passB = item.kind === 'label_b' ? findings : null;
  const versions = item.family_versions ?? m.vocabulary.rubric_versions;
  const labels = assembleExecutiveLabels({
    actionKey,
    passA,
    passB,
    familyVersions: new Map(Object.entries(versions)),
  });
  return { actionKey, awaitingPassB: false, labels };
}

type Base = Omit<
  LabelFindingsFile,
  'status' | 'labels' | 'unrelated' | 'binding' | 'lines' | 'items' | 'dropped'
>;

function passAFindings(
  base: Base,
  outcome: AiOutcome,
  item: LabelManifestItem,
  m: LabelManifest,
  sentText: string,
  dropped: Record<string, number>,
): LabelFindingsFile {
  const parsed = parseLabelA(outcome, m.vocabulary);
  if (parsed.kind !== 'labels') {
    return {
      ...base,
      status: 'invalid',
      labels: [],
      unrelated: null,
      binding: null,
      lines: [],
      items: [],
      dropped,
    };
  }
  const rejected = parsed.rawLabelCount - parsed.labels.length;
  if (rejected > 0) dropped['outside_vocabulary'] = rejected;
  const method = item.basis === 'title' ? 'title_only' : 'two_pass';
  const labels: LabelFindingsFile['labels'] = [];
  for (const label of parsed.labels) {
    const grounded = groundLabelQuote(label.quote, sentText);
    if (grounded === 'too_long') {
      count(dropped, 'quote_too_long');
      continue;
    }
    if (grounded === 'not_grounded') {
      count(dropped, 'not_grounded');
      continue;
    }
    const quote = storedQuote(label.quote);
    if (quote === '') {
      count(dropped, 'not_grounded');
      continue;
    }
    labels.push({
      issue: label.issue,
      family: label.family,
      country: label.country,
      yes_means: label.yesMeans,
      quote,
      method,
    });
  }
  // Step 4 (PC12B-59): the flag stands whether or not its quote grounds; only a grounded quote is kept.
  const flagQuote = parsed.unrelated.quote;
  const keptQuote =
    flagQuote !== null && groundLabelQuote(flagQuote, sentText) === 'grounded'
      ? storedQuote(flagQuote) || null
      : null;
  if (parsed.unrelated.value && keptQuote === null) {
    count(dropped, 'mixed_flag_ungrounded');
  }
  return {
    ...base,
    status: 'ok',
    labels,
    unrelated: { value: parsed.unrelated.value, quote: keptQuote },
    binding: parsed.binding,
    lines: [],
    items: [],
    dropped,
  };
}

function passBFindings(
  base: Base,
  outcome: AiOutcome,
  m: LabelManifest,
  sentText: string,
  dropped: Record<string, number>,
): LabelFindingsFile {
  const parsed = parseLabelB(outcome, m.vocabulary);
  const empty = { labels: [], unrelated: null, binding: null, items: [] };
  if (parsed.kind !== 'lines') {
    return { ...base, ...empty, status: 'invalid', lines: [], dropped };
  }
  // A line in the form of a label whose values were not read is counted by its reason.
  for (const reason of parsed.rejected) count(dropped, `line_${reason}`);
  const lines: LabelFindingsFile['lines'] = [];
  for (const line of parsed.lines) {
    // The first cited text that grounds, cut to the cap when longer (D-953), is the line's
    // quote; a line with none is dropped.
    let kept: { quote: string; cut: boolean } | undefined;
    for (const cited of line.citedTexts) {
      const trimmed = trimCitedText(cited);
      if (groundLabelQuote(trimmed.quote, sentText) === 'grounded') {
        kept = trimmed;
        break;
      }
    }
    if (kept === undefined) {
      count(dropped, 'no_citation');
      continue;
    }
    const quote = storedQuote(kept.quote);
    if (quote === '') {
      count(dropped, 'no_citation');
      continue;
    }
    lines.push({
      issue: line.issue,
      family: line.family,
      country: line.country,
      direction: line.direction,
      clean: line.clean,
      quote,
      ...(kept.cut ? { quote_cut: true as const } : {}),
    });
  }
  return { ...base, ...empty, status: 'ok', lines, dropped };
}

function screenFindings(
  base: Base,
  outcome: AiOutcome,
  item: LabelManifestItem,
  m: LabelManifest,
  dropped: Record<string, number>,
): LabelFindingsFile {
  const keys = item.items ?? [];
  const empty = { labels: [], unrelated: null, binding: null, lines: [] };
  const parsed = parseIssueScreen(outcome, m.vocabulary.issues, keys.length);
  if (parsed.kind !== 'items') {
    return { ...base, ...empty, status: 'invalid', items: [], dropped };
  }
  const items: LabelFindingsFile['items'] = [];
  for (const answer of parsed.items) {
    const measureKey = keys[answer.n - 1];
    if (measureKey === undefined) continue;
    // Step 6: n maps to the measure key at position n - 1 of the request's items.
    items.push({ n: answer.n, measure_key: measureKey, issues: [...answer.issues] });
  }
  return { ...base, ...empty, status: 'ok', items, dropped };
}

export type StoredLabel = {
  issue: string;
  family: string;
  country: string | null;
  quote: string;
  yesMeans: 'advances' | 'reverses' | null;
  method: 'two_pass' | 'title_only';
  status: 'tagged';
  labelReason: 'non_binding' | null;
  mixed: boolean;
};

type PassBLine = LabelFindingsFile['lines'][number];

function lineFor(
  lb: LabelFindingsFile | null,
  label: { issue: string; family: string; country: string | null },
): PassBLine | undefined {
  if (lb === null || lb.status !== 'ok') return undefined;
  return lb.lines.find(
    (line) =>
      line.issue === label.issue && line.family === label.family && line.country === label.country,
  );
}

/**
 * The stored labels of one text (the agreement table of PIPE-ai-label): a pass A direction is kept
 * only when pass B's line for the same issue, family and country gives the same direction; pass B
 * never adds a tag; `binding: false` leaves every label without a direction, `non_binding`.
 */
export function combineLabels(
  la: LabelFindingsFile,
  lb: LabelFindingsFile | null,
  codeMixed: boolean,
): readonly StoredLabel[] {
  const nonBinding = la.binding === false;
  const flag = la.unrelated?.value === true;
  const flagGrounded = flag && la.unrelated?.quote != null;
  return la.labels.map((label) => {
    const line = lineFor(lb, label);
    const lineMixed = line?.clean === 'mixed';
    const mixed = codeMixed || flag || lineMixed;
    let yesMeans: StoredLabel['yesMeans'] = null;
    if (
      !nonBinding &&
      label.yes_means !== 'unclear' &&
      line !== undefined &&
      line.direction === label.yes_means
    ) {
      yesMeans = label.yes_means;
    }
    // PC12B-59: an unrelated-provisions flag whose quote did not ground, as the only signal of
    // mixed, leaves the label with no direction.
    if (flag && !flagGrounded && !codeMixed && !lineMixed) {
      yesMeans = null;
    }
    return {
      issue: label.issue,
      family: label.family,
      country: label.country,
      quote: label.quote,
      yesMeans,
      method: label.method,
      status: 'tagged',
      labelReason: nonBinding ? 'non_binding' : null,
      mixed,
    };
  });
}

/**
 * The spike's agreement for one version: null when pass A gave no direction; otherwise true
 * exactly when every pass A label with a direction has a pass B line equal on issue, family,
 * country, direction and the clean-or-mixed value pass A gives.
 */
export function versionAgrees(
  la: LabelFindingsFile,
  lb: LabelFindingsFile | null,
  codeMixed: boolean,
): boolean | null {
  const directed = la.labels.filter(
    (label) => label.yes_means === 'advances' || label.yes_means === 'reverses',
  );
  if (directed.length === 0) return null;
  const clean = codeMixed || la.unrelated?.value === true ? 'mixed' : 'clean';
  return directed.every((label) => {
    const line = lineFor(lb, label);
    return line !== undefined && line.direction === label.yes_means && line.clean === clean;
  });
}

// --- own words: the strict grounding and the `W` findings (PIPE-own-words steps 3 and 4) -------

/** An own-words quote is 20 to 500 characters of the page's own text (PC12B-50). */
const OWN_WORDS_QUOTE_MIN = 20;
const OWN_WORDS_QUOTE_MAX = 500;

export const OwnWordsFindingsSchema = z.strictObject({
  kind: z.literal('own_words'),
  page_url: SafeUrlSchema,
  text_sha256: Sha256Schema,
  model: z.string().max(60),
  stop: z.enum(['end_turn', 'refusal', 'truncated', 'invalid']),
  quotes: z
    .array(
      z.strictObject({
        issue: IssueIdSchema,
        quote: z.string().min(OWN_WORDS_QUOTE_MIN).max(OWN_WORDS_QUOTE_MAX),
      }),
    )
    .max(19),
  dropped: z.strictObject({
    ungrounded: z.int().min(0),
    length: z.int().min(0),
    unknown_issue: z.int().min(0),
  }),
});
export type OwnWordsFindings = z.infer<typeof OwnWordsFindingsSchema>;

/** The `W` findings of a page text; null when absent; throws naming the key when invalid. */
export async function readOwnWordsFindings(
  bucket: DataBucket,
  textSha256: string,
): Promise<OwnWordsFindings | null> {
  return bucket.getJson(labelFindingsKey(textSha256, 'W'), OwnWordsFindingsSchema);
}

/** A tight key with, for each of its UTF-16 units, the span of the source text it came from. */
type MappedKey = { readonly key: string; readonly start: number[]; readonly end: number[] };

/** One base character with its combining marks, or a run of marks with no base. */
const SEGMENT = /\P{M}\p{M}*|\p{M}+/gu;
const SPACE = /^\s+$/u;

/**
 * PIPE-grounding rule 2's tight key, built one character (with its marks) at a time so every
 * key unit maps back to the source span it came from: each character's own tight key, and a run
 * of whitespace as one space, none at either end. The quote and the page are keyed the same way.
 */
function mappedTightKey(text: string): MappedKey {
  let key = '';
  const start: number[] = [];
  const end: number[] = [];
  let pendingSpace: { start: number; end: number } | null = null;
  for (const match of text.matchAll(SEGMENT)) {
    const segment = match[0];
    const from = match.index;
    const to = from + segment.length;
    if (SPACE.test(segment.normalize('NFKC'))) {
      if (key !== '' && pendingSpace === null) pendingSpace = { start: from, end: to };
      continue;
    }
    const piece = tightKey(segment);
    if (piece === '') continue;
    if (pendingSpace !== null) {
      key += ' ';
      start.push(pendingSpace.start);
      end.push(pendingSpace.end);
      pendingSpace = null;
    }
    for (let i = 0; i < piece.length; i += 1) {
      start.push(from);
      end.push(to);
    }
    key += piece;
  }
  return { key, start, end };
}

type OwnWordsGrounding =
  | { readonly ok: true; readonly span: string }
  | { readonly ok: false; readonly reason: 'ungrounded' | 'length' };

function groundOwnWords(pageText: string, quote: string): OwnWordsGrounding {
  const needle = mappedTightKey(quote).key;
  if (needle === '') return { ok: false, reason: 'ungrounded' };
  const page = mappedTightKey(pageText);
  const at = page.key.indexOf(needle);
  if (at === -1) return { ok: false, reason: 'ungrounded' };
  const span = storedQuote(pageText.slice(page.start[at], page.end[at + needle.length - 1]));
  if (span.length < OWN_WORDS_QUOTE_MIN || span.length > OWN_WORDS_QUOTE_MAX) {
    return { ok: false, reason: 'length' };
  }
  return { ok: true, span };
}

/**
 * PIPE-own-words step 4 (PC12B-50): the page's own span from the first to the last character of
 * the quote's tight-key match in the page's tight key, 20 to 500 characters; no skeleton match and
 * never the model's string. Null otherwise.
 */
export function groundOwnWordsQuote(pageText: string, quote: string): string | null {
  const grounded = groundOwnWords(pageText, quote);
  return grounded.ok ? grounded.span : null;
}

/** Any issue string, so a quote of an unknown issue is dropped and counted, not the whole answer. */
const OwnWordsAnswerSchema = z.strictObject({
  quotes: z.array(z.strictObject({ issue: z.string(), quote: z.string() })),
});

const KNOWN_ISSUES: ReadonlySet<string> = new Set(ISSUE_IDS);

/**
 * An own-words result: the stop reason first; an end_turn's quotes of the 19 issues grounded
 * against the exact text sent (D-286), at most one a issue. No retry: a max_tokens stop is
 * `truncated` (PC12B-57 is the label kinds').
 */
async function collectOwnWords(
  ctx: RunContext,
  m: LabelManifest,
  item: LabelManifestItem,
  outcome: AiOutcome,
): Promise<OwnWordsFindings> {
  const pageUrl = item.entry.page_url;
  if (pageUrl === null) {
    throw new Error('an own-words item without its page URL cannot be collected');
  }
  const dropped = { ungrounded: 0, length: 0, unknown_issue: 0 };
  const quotes: { issue: string; quote: string }[] = [];
  let stop: OwnWordsFindings['stop'];
  const stopped = parseOwnWordsResult(outcome, ISSUE_IDS);
  const answer =
    outcome.kind === 'end_turn' ? parseJsonOutput(outcome, OwnWordsAnswerSchema) : null;
  if (stopped.kind === 'refusal' || stopped.kind === 'truncated') {
    stop = stopped.kind;
  } else if (answer === null || !answer.ok) {
    stop = 'invalid';
  } else {
    stop = 'end_turn';
    const sent = (await readSentText(ctx, item.text_sha256)) ?? '';
    const seen = new Set<string>();
    for (const found of answer.value.quotes) {
      if (!KNOWN_ISSUES.has(found.issue)) {
        dropped.unknown_issue += 1;
        continue;
      }
      if (seen.has(found.issue)) continue;
      const grounded = groundOwnWords(sent, found.quote);
      if (!grounded.ok) {
        dropped[grounded.reason] += 1;
        continue;
      }
      seen.add(found.issue);
      quotes.push({ issue: found.issue, quote: grounded.span });
    }
  }
  const findings = OwnWordsFindingsSchema.parse({
    kind: 'own_words',
    page_url: pageUrl,
    text_sha256: item.text_sha256,
    model: m.model,
    stop,
    quotes,
    dropped,
  });
  await ctx.bucket.putJson(
    labelFindingsKey(item.text_sha256, 'W'),
    findings,
    OwnWordsFindingsSchema,
  );
  return findings;
}

// --- local tags: grounding in the text part, the `T` findings and their rows (PIPE-ai-label) ----

export const TagFindingsSchema = z.strictObject({
  kind: z.literal('tag_only'),
  version_key: SourceKeySchema,
  text_sha256: Sha256Schema,
  model: z.string().max(60),
  stop: z.enum(['end_turn', 'refusal', 'truncated', 'schema_error']),
  tags: z
    .array(z.strictObject({ issue: IssueIdSchema, quote: z.string().min(1).max(600) }))
    .max(19),
  dropped: z.strictObject({
    ungrounded: z.int().min(0),
    title_only: z.int().min(0),
    too_long: z.int().min(0),
    duplicate_issue: z.int().min(0),
  }),
});
export type TagFindings = z.infer<typeof TagFindingsSchema>;

type TagGrounding =
  | { readonly ok: true; readonly quote: string }
  | { readonly ok: false; readonly reason: 'ungrounded' | 'title_only' | 'too_long' };

/**
 * A tag quote against the exact document sent: kept only when it grounds in the text part by the
 * label rule (the tight key, or a skeleton of at least 20 characters; D-286), at most
 * LABEL_QUOTE_MAX characters once stored (PC12B-58). One that grounds only in the title is
 * `title_only`: the title is not evidence.
 */
function groundTag(doc: string, quote: string): TagGrounding {
  const { title, text } = splitTagDocument(doc);
  if (text !== '' && isQuoteGrounded(quote, textKeys(text))) {
    const stored = storedQuote(quote);
    if (stored === '') return { ok: false, reason: 'ungrounded' };
    if (stored.length > LABEL_QUOTE_MAX) return { ok: false, reason: 'too_long' };
    return { ok: true, quote: stored };
  }
  if (title !== '' && isQuoteGrounded(quote, textKeys(title))) {
    return { ok: false, reason: 'title_only' };
  }
  return { ok: false, reason: 'ungrounded' };
}

/** The stored quote of a tag that grounds in the document's text part; null otherwise. */
export function groundTagQuote(doc: string, quote: string): string | null {
  const grounded = groundTag(doc, quote);
  return grounded.ok ? grounded.quote : null;
}

/** The `T` findings of a tag document; null when absent; throws naming the key when invalid. */
export async function readTagFindings(
  ctx: RunContext,
  textSha256: string,
): Promise<TagFindings | null> {
  return ctx.bucket.getJson(labelFindingsKey(textSha256, 'T'), TagFindingsSchema);
}

/**
 * A tag result: the stop reason first (a refusal, a max_tokens stop and a schema error keep no
 * tag, with no retry); an end_turn's tags grounded against the cached document, never re-fetched,
 * at most one an issue.
 */
async function collectTagOnly(
  ctx: RunContext,
  m: LabelManifest,
  item: LabelManifestItem,
  outcome: AiOutcome,
): Promise<TagFindings> {
  const versionKey = item.version_key ?? item.entry.version_key;
  if (versionKey === null) {
    throw new Error('a tag item without its version key cannot be collected');
  }
  const dropped = { ungrounded: 0, title_only: 0, too_long: 0, duplicate_issue: 0 };
  const tags: { issue: string; quote: string }[] = [];
  const parsed = parseTagOnlyResult(outcome, ISSUE_IDS);
  let stop: TagFindings['stop'];
  if (parsed.kind === 'ok') {
    stop = 'end_turn';
    // Grounding reads only the document that was sent; without it nothing grounds.
    const doc = (await readSentText(ctx, item.text_sha256)) ?? '';
    const kept = new Set<string>();
    for (const tag of parsed.tags) {
      if (kept.has(tag.issue)) {
        dropped.duplicate_issue += 1;
        continue;
      }
      const grounded = groundTag(doc, tag.quote);
      if (!grounded.ok) {
        dropped[grounded.reason] += 1;
        continue;
      }
      kept.add(tag.issue);
      tags.push({ issue: tag.issue, quote: grounded.quote });
    }
  } else {
    stop = parsed.kind === 'max_tokens' ? 'truncated' : parsed.kind;
  }
  const findings = TagFindingsSchema.parse({
    kind: 'tag_only',
    version_key: versionKey,
    text_sha256: item.text_sha256,
    model: m.model,
    stop,
    tags,
    dropped,
  });
  await ctx.bucket.putJson(labelFindingsKey(item.text_sha256, 'T'), findings, TagFindingsSchema);
  return findings;
}

/** T-measure_labels' measure_labels_method_shape_check for a `tag_only` row. */
function tagRowShapeHolds(row: BMeasureLabel): boolean {
  return (
    row.method === 'tag_only' &&
    row.family_id === null &&
    row.yes_means === null &&
    row.clean === null &&
    row.country === null &&
    row.model !== null &&
    row.quote_source !== 'title'
  );
}

/**
 * The `measure_labels` rows of one local matter's version: one `tag_only` row per kept tag, with
 * no family, direction, clean flag or country (L-19); none for null findings or findings with no
 * tag. A row that fails BMeasureLabelSchema or the tag shape throws RangeError: a builder fault.
 */
export function assembleTags(input: {
  readonly versionKey: string;
  readonly measureKey: string;
  readonly findings: TagFindings | null;
  readonly checkedAt: string;
}): BMeasureLabel[] {
  if (input.findings === null) return [];
  const rows: BMeasureLabel[] = [];
  for (const tag of input.findings.tags) {
    let row: BMeasureLabel;
    try {
      row = BMeasureLabelSchema.parse({
        // The measure-label key `<version key>|<issue id>|`, family empty. Written here, not by
        // measureLabelKey, whose parser takes Congress and Open States version keys only; the
        // schema checks the key against its fields.
        source_key: `${input.versionKey}|${tag.issue}|`,
        version_key: input.versionKey,
        measure_key: input.measureKey,
        issue_id: tag.issue,
        family_id: null,
        country: null,
        yes_means: null,
        clean: null,
        clean_quote: null,
        binding: null,
        quote: tag.quote,
        quote_source: 'text',
        method: 'tag_only',
        status: 'tagged',
        rubric_version: null,
        model: input.findings.model,
        audited_on: null,
        checked_at: input.checkedAt,
      });
    } catch {
      throw new RangeError('a tag row failed the measure label schema');
    }
    if (!tagRowShapeHolds(row)) {
      throw new RangeError('a tag row failed the tag_only shape');
    }
    rows.push(row);
  }
  return rows;
}

// --- the assembled labels and re-labelling (PIPE-ai-label) --------------------------------------

export type LabelAFindings = LabelFindingsFile;
export type LabelBFindings = LabelFindingsFile;

export type AssembleInput = {
  readonly version: {
    readonly key: string;
    readonly measureKey: string;
    readonly textBasis: 'whole' | 'abstract' | 'capped' | 'title';
    readonly units: number;
    readonly unitsFromSummary: boolean;
    readonly codeHalf: { readonly mixed: boolean; readonly quote: string | null };
  };
  /** Grounded pass A findings, one per unit, in document order. */
  readonly passA: readonly LabelAFindings[];
  /** Per unit; null where pass B did not run. */
  readonly passB: readonly (LabelBFindings | null)[];
  readonly familyVersions: ReadonlyMap<string, string>;
  /** Each family's country in the current rubric; null for a family that takes none. */
  readonly familyCountries: ReadonlyMap<string, string | null>;
  readonly model: string;
  readonly checkedAt: string;
};

type QuoteSource = BMeasureLabel['quote_source'];

function quoteSourceOf(version: AssembleInput['version']): QuoteSource {
  if (version.textBasis === 'title') return 'title';
  if (version.unitsFromSummary) return 'summary';
  return version.textBasis === 'abstract' ? 'abstract' : 'text';
}

/**
 * The `measure_labels` rows of one version by PIPE-ai-label's agreement table: per issue and family the
 * first unit in document order with a grounded pass A label gives it; a direction only where pass
 * B's line of the same issue, family and country agrees, the version is binding, and no mixed
 * signal lacks a grounded quote (PC12B-59); mixed when the code half, pass A's flag or pass B's
 * line says so, with the quote of pass B's line, pass A's flag, or the code half, in that order.
 * A pass A label whose country is not its family's in the current rubric gives no row. A `title`
 * basis gives one `title_only` label per issue. Every row passes BMeasureLabelSchema.
 */
export function assembleLabels(input: AssembleInput): BMeasureLabel[] {
  const { version } = input;
  const title = version.textBasis === 'title';
  const quoteSource = quoteSourceOf(version);
  // A version labelled by divisions is mixed, with the code half's quote.
  const codeMixed = version.codeHalf.mixed || version.units > 1;
  const codeQuote = version.codeHalf.quote;
  const seen = new Set<string>();
  const rows: BMeasureLabel[] = [];
  const row = (
    fields: Omit<
      BMeasureLabel,
      'source_key' | 'version_key' | 'measure_key' | 'status' | 'audited_on' | 'checked_at'
    > & { family_id: string | null },
  ) =>
    BMeasureLabelSchema.parse({
      source_key: measureLabelKey({
        versionKey: version.key,
        issueId: fields.issue_id,
        familyId: fields.family_id,
      }),
      version_key: version.key,
      measure_key: version.measureKey,
      ...fields,
      status: 'tagged',
      audited_on: null,
      checked_at: input.checkedAt,
    });

  input.passA.forEach((la, unit) => {
    if (la.status !== 'ok') return;
    const lb = input.passB[unit] ?? null;
    for (const label of la.labels) {
      const labelQuote = storedQuote(label.quote);
      if (labelQuote === '' || labelQuote.length > LABEL_QUOTE_MAX) continue;
      const key = title ? label.issue : `${label.issue}|${label.family}`;
      if (seen.has(key)) continue;
      if (title) {
        seen.add(key);
        rows.push(
          row({
            issue_id: label.issue,
            family_id: null,
            country: null,
            yes_means: null,
            clean: null,
            clean_quote: null,
            binding: null,
            quote: labelQuote,
            quote_source: 'title',
            method: 'title_only',
            rubric_version: null,
            model: input.model,
          }),
        );
        continue;
      }
      const rubricVersion = input.familyVersions.get(label.family);
      // A family the current rubric no longer holds has no version to store.
      if (rubricVersion === undefined) continue;
      // A country answer that is not the family's is no label of that family (records_gate_09);
      // a later unit's label of the family can still give it.
      if (input.familyCountries.get(label.family) !== label.country) continue;
      seen.add(key);
      const line = lineFor(lb, label);
      const lineMixed = line?.clean === 'mixed';
      const flag = la.unrelated?.value === true;
      const flagQuote = flag ? (la.unrelated?.quote ?? null) : null;
      // The quote of each mixed signal, in this order: pass B's line, pass A's flag, the code half.
      const lineQuote = line !== undefined && lineMixed ? line.quote : null;
      const rawMixedQuote = lineQuote ?? flagQuote ?? (codeMixed ? codeQuote : null);
      const mixedQuote = rawMixedQuote === null ? null : storedQuote(rawMixedQuote) || null;
      const mixed = lineMixed || flag || codeMixed;
      let yesMeans: 'advances' | 'reverses' | null =
        la.binding !== false &&
        label.yes_means !== 'unclear' &&
        line !== undefined &&
        line.direction === label.yes_means
          ? label.yes_means
          : null;
      let clean: 'clean' | 'mixed' = 'clean';
      let cleanQuote: string | null = null;
      if (mixed && mixedQuote !== null) {
        clean = 'mixed';
        cleanQuote = mixedQuote;
      } else if (mixed) {
        // PC12B-59: a mixed signal with no grounded quote keeps the measure out of counts with
        // no direction; a mixed label needs a grounded clean_quote (T-measure_labels).
        yesMeans = null;
      }
      rows.push(
        row({
          issue_id: label.issue,
          family_id: label.family,
          country: label.country,
          yes_means: yesMeans,
          clean,
          clean_quote: cleanQuote,
          binding: la.binding ?? true,
          quote: labelQuote,
          quote_source: quoteSource,
          method: 'two_pass',
          rubric_version: rubricVersion,
          model: input.model,
        }),
      );
    }
  });
  return rows;
}

/**
 * Re-labelling (PIPE-ai-label): a label keeps its status when its issue, family and direction
 * are unchanged and its previous quote still grounds in the new text by the tight key; otherwise
 * it changed.
 */
export function compareRelabelled(
  previous: BMeasureLabel,
  next: BMeasureLabel,
  nextText: string,
): 'keep_status' | 'changed' {
  const quote = tightKey(previous.quote);
  const same =
    previous.issue_id === next.issue_id &&
    previous.family_id === next.family_id &&
    previous.yes_means === next.yes_means &&
    quote !== '' &&
    tightKey(nextText).includes(quote);
  return same ? 'keep_status' : 'changed';
}
