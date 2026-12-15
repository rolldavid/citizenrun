// Executive actions tied to issues (PIPE-ai-label 5.3 and 5.4 for an executive document, DATA-
// records-executive-action-issues): an executive order's own text read by the two label passes,
// a 287(g) agreement tied by a published rule, and a bill or matter action reaching the issues of
// its measure's labels. No row made here holds a direction: none reaches a bundle for an
// executive document (R2); the passes' `yes_means` stays in `labels/findings/`.
import {
  LABEL_QUOTE_MAX,
  PROMPT_TOKEN_LIMIT,
  buildLabelARequest,
  buildLabelBRequest,
  estimateTokens,
  toLabelDocumentInput,
} from '@citizenrun/ai';
import type { AiRequest, LabelDocumentInput, LabelVocabulary } from '@citizenrun/ai';
import { BExecutiveActionLabelSchema, EXECUTIVE_DOCUMENT_KINDS } from '@citizenrun/shared';
import type { BExecutiveAction, BExecutiveActionLabel } from '@citizenrun/shared';
import type { BMeasureLabel } from '@citizenrun/shared/kinds';
import { executiveActionLabelKey } from '@citizenrun/shared/record';
import { decodeHtml } from '../crawlers/text-decode.ts';
import { extractHtmlText } from '../crawlers/text-html.ts';
import { storeText } from '../crawlers/text-store.ts';
import { FetchRequestError, ForbiddenHostError } from '../lib/fetch/errors.ts';
import type { ExecutiveActionIssuesFile } from '../lib/data-files.ts';
import type { RunContext } from '../lib/runner.ts';
import type { LabelFindingsFile } from './label-collect.ts';
import type { LabelQueueEntry } from './label-queue-entry.ts';
import { LABEL_TOKEN_LIMIT } from './versions.ts';

const DOCUMENT_KINDS: readonly string[] = EXECUTIVE_DOCUMENT_KINDS;
/** Characters per estimated token (PIPE-text-extract rule 6). */
const CHARS_PER_TOKEN = 2.5;
/** The most bytes of one executive document's text answer. */
const DOCUMENT_MAX_BYTES = 5_000_000;
const IDENTIFIER_MAX = 60;
const TITLE_MAX = 2000;
const HTML_TYPE = /^(text\/html|application\/xhtml\+xml)\b/i;

/** An executive action whose own text the passes read: an executive order with a document URL. */
export function isLabelledDocument(action: BExecutiveAction): boolean {
  return DOCUMENT_KINDS.includes(action.kind) && action.document_url !== null;
}

// --- the document's text -------------------------------------------------------------------------

/** One executive document's text as stored under `cache/text/` and sent in `<text>`. */
export type ExecutiveText = {
  /** The URL the text was read from (the action's `document_url`). */
  readonly url: string;
  readonly sha256: string;
  /** The stored text's length in code points. */
  readonly chars: number;
  /** `text`: the whole text; `capped`: cut under the token limit as a federal measure's text is. */
  readonly basis: LabelDocumentInput['basis'];
};

function estimate(fixedBlockChars: number, chars: number): number {
  return Math.max(1, Math.ceil((fixedBlockChars + chars) / CHARS_PER_TOKEN));
}

/**
 * The text to label, capped as PIPE-version-match caps a federal measure's: the whole text when
 * the request stays under LABEL_TOKEN_LIMIT estimated tokens with the fixed block counted, else
 * cut at the last line break that keeps it under (at the limit itself when there is none).
 */
export function capDocumentText(
  text: string,
  fixedBlockChars: number,
): { readonly text: string; readonly basis: LabelDocumentInput['basis'] } {
  const points = Array.from(text);
  if (estimate(fixedBlockChars, points.length) <= LABEL_TOKEN_LIMIT) {
    return { text, basis: 'text' };
  }
  const room = Math.max(1, Math.floor(LABEL_TOKEN_LIMIT * CHARS_PER_TOKEN) - fixedBlockChars);
  const head = points.slice(0, room).join('');
  const lineBreak = head.lastIndexOf('\n');
  const cut = lineBreak > 0 ? head.slice(0, lineBreak) : head;
  return { text: cut.trimEnd(), basis: 'capped' };
}

/**
 * The plain text of a document answer: the Federal Register's raw text, sent as plain text or
 * wrapped in an HTML page (its `<pre>`); line ends normalised, outer blank space dropped.
 */
export function documentAnswerText(bytes: Uint8Array, contentType: string | null): string {
  const type = (contentType ?? '').trim();
  const raw = HTML_TYPE.test(type)
    ? extractHtmlText(decodeHtml(bytes, contentType))
    : Buffer.from(bytes).toString('utf8');
  return raw.replace(/\r\n?/g, '\n').normalize('NFC').trim();
}

export type ExecutiveTextCounts = {
  /** Texts read now and stored. */
  fetched: number;
  /** Texts already known by URL, not read again. */
  known: number;
  /** Refused (a challenge, a 403, a blocked host): left for the local fetch (OI-local-fetches). */
  refused: number;
  /** Any other failure; the next run asks again. */
  unavailable: number;
  /** An answer with no text in it. */
  empty: number;
};

/**
 * The text of every executive order of `actions` with a document URL, through the run's fetcher
 * (class `api`, as the Federal Register's documents are read) and the text cache: each answer's
 * text, capped, is stored by its hash. A URL in `known` is not read again. One text per URL;
 * the map is keyed by action key.
 */
export async function fetchExecutiveTexts(
  ctx: RunContext,
  actions: readonly BExecutiveAction[],
  opts: {
    readonly fixedBlockChars: number;
    readonly known?: ReadonlyMap<string, ExecutiveText>;
  },
): Promise<{ texts: Map<string, ExecutiveText>; counts: ExecutiveTextCounts }> {
  const counts: ExecutiveTextCounts = {
    fetched: 0,
    known: 0,
    refused: 0,
    unavailable: 0,
    empty: 0,
  };
  const texts = new Map<string, ExecutiveText>();
  const byUrl = new Map<string, ExecutiveText | null>();
  const ordered = actions.filter(isLabelledDocument).sort((a, b) => byteOrder(a.key, b.key));
  for (const action of ordered) {
    const url = action.document_url;
    if (url === null) continue;
    const seen = byUrl.get(url);
    if (seen !== undefined) {
      if (seen !== null) texts.set(action.key, seen);
      continue;
    }
    const known = opts.known?.get(url);
    if (known !== undefined) {
      counts.known += 1;
      byUrl.set(url, known);
      texts.set(action.key, known);
      continue;
    }
    const read = await readDocument(ctx, url, opts.fixedBlockChars);
    if (typeof read === 'string') {
      counts[read] += 1;
      byUrl.set(url, null);
      continue;
    }
    counts.fetched += 1;
    byUrl.set(url, read);
    texts.set(action.key, read);
  }
  return { texts, counts };
}

async function readDocument(
  ctx: RunContext,
  url: string,
  fixedBlockChars: number,
): Promise<ExecutiveText | 'refused' | 'unavailable' | 'empty'> {
  const host = new URL(url).host;
  let result;
  try {
    result = await ctx.fetcher.fetch({
      url,
      class: 'api',
      maxBytes: DOCUMENT_MAX_BYTES,
      // A redirect off the document's own host is never followed.
      followRedirect: (target) => new URL(target).host === host,
    });
  } catch (error) {
    if (error instanceof ForbiddenHostError) return 'refused';
    if (error instanceof FetchRequestError && error.message === 'host_class') return 'refused';
    throw error;
  }
  if (result.kind === 'challenge') return 'refused';
  if (result.kind === 'error' && result.status === 403) return 'refused';
  if (result.kind === 'disallowed' && result.reason === 'blocked_host') return 'refused';
  if (result.kind !== 'ok') return 'unavailable';
  const bytes = await ctx.bucket.getBytes(result.cacheKey);
  if (bytes === null) return 'unavailable';
  const whole = documentAnswerText(bytes, result.contentType);
  if (whole === '') return 'empty';
  const capped = capDocumentText(whole, fixedBlockChars);
  const sha256 = await storeText(ctx.bucket, capped.text);
  return { url, sha256, chars: Array.from(capped.text).length, basis: capped.basis };
}

// --- the queue entries and the requests ----------------------------------------------------------

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * One `label_a` entry per executive order with a fetched text (keyed by action key in `texts`):
 * no body, the action key as its version key (its subject, `executive_document`), the act's date
 * in the date field the queue orders by, and the estimate of the fixed block, title and text. Two
 * orders with the same text share one entry and one set of findings (the custom id is the text's).
 */
export function executiveDocumentEntries(
  actions: readonly BExecutiveAction[],
  texts: ReadonlyMap<string, ExecutiveText>,
  fixedBlockChars: number,
  now: Date,
): LabelQueueEntry[] {
  const out = new Map<string, LabelQueueEntry>();
  const ordered = actions.filter(isLabelledDocument).sort((a, b) => byteOrder(a.key, b.key));
  for (const action of ordered) {
    const text = texts.get(action.key);
    if (text === undefined || out.has(text.sha256)) continue;
    const est = estimate(fixedBlockChars, text.chars + Math.min(action.title.length, TITLE_MAX));
    if (est > PROMPT_TOKEN_LIMIT) continue; // D-282: refused before it is sent, so never queued
    out.set(text.sha256, {
      kind: 'label_a',
      text_sha256: text.sha256,
      body: null,
      version_key: action.key,
      items: null,
      page_url: null,
      last_vote_on: action.action_date,
      est_input_tokens: est,
      attempt: 1,
      enqueued_at: now.toISOString(),
    });
  }
  return [...out.values()];
}

function clip(value: string, max: number): string {
  const points = Array.from(value);
  return points.length <= max ? value : points.slice(0, max).join('');
}

/**
 * The document input of an executive order: its kind, identifier (else its number, else its
 * key's reference), date, basis, title and the text exactly as stored. Nothing else of the row
 * (the office, the person, the holder basis) is read (INV-72).
 */
export function executiveDocumentInput(
  action: BExecutiveAction,
  text: string,
  basis: LabelDocumentInput['basis'],
): LabelDocumentInput {
  const identifier = action.identifier ?? action.number ?? action.key.split(':').slice(3).join(':');
  return toLabelDocumentInput({
    kind: action.kind,
    identifier: clip(identifier, IDENTIFIER_MAX),
    date: action.action_date,
    basis,
    title: clip(action.title === '' ? identifier : action.title, TITLE_MAX),
    text,
  });
}

/**
 * The request of an executive document's queue entry (pass A or pass B), with the same fixed
 * block as a measure's; `basis` is the measure text basis collect records (`whole` or `capped`).
 */
export function executiveDocumentRequest(
  entry: Pick<LabelQueueEntry, 'kind'>,
  input: LabelDocumentInput,
  labelBlock: string,
  vocabulary: LabelVocabulary,
  options: { readonly maxTokens: 2500 | 4000; readonly cache: boolean },
): { request: AiRequest; fixedTokens: number; basis: 'whole' | 'capped' } {
  if (entry.kind !== 'label_a' && entry.kind !== 'label_b') {
    throw new RangeError('an executive document is read by the two label passes only');
  }
  const request =
    entry.kind === 'label_a'
      ? buildLabelARequest(input, labelBlock, vocabulary, options)
      : buildLabelBRequest(input, labelBlock, options);
  return {
    request,
    fixedTokens: estimateTokens(labelBlock.length),
    basis: input.basis === 'capped' ? 'capped' : 'whole',
  };
}

// --- the labels of an executive document (PIPE-ai-label 5.4) ------------------------------------

export type ExecutiveFindings = {
  readonly actionKey: string;
  /** The document's pass A findings; null when none were collected. */
  readonly passA: LabelFindingsFile | null;
  /** Pass B's findings; null when pass B did not run or ended with none. */
  readonly passB: LabelFindingsFile | null;
  /** Each family's version in the rubric block pass A was sent with. */
  readonly familyVersions: ReadonlyMap<string, string>;
};

function row(fields: Omit<BExecutiveActionLabel, 'source_key'>): BExecutiveActionLabel {
  try {
    return BExecutiveActionLabelSchema.parse({
      source_key: executiveActionLabelKey(fields.action_key, fields.issue_id, fields.family_id),
      ...fields,
    });
  } catch {
    throw new RangeError('an executive label failed its schema');
  }
}

/**
 * The `executive_action_labels` rows of one executive order (5.4 for an executive document): per
 * issue and family, `two_pass` (issue, family, quote) when pass A's label grounded and pass B has
 * a line of the same issue and family, whatever direction either gave; an issue with no such
 * agreement, whose pass A quote grounded, gives one `tag_only` row with no family. Pass A's
 * findings hold grounded quotes only, so a quote that stood only in the title was dropped at
 * collect. No row carries a direction (R2).
 */
export function assembleExecutiveLabels(findings: ExecutiveFindings): BExecutiveActionLabel[] {
  const la = findings.passA;
  if (la === null || la.status !== 'ok') return [];
  const lb = findings.passB !== null && findings.passB.status === 'ok' ? findings.passB : null;
  const base = {
    action_key: findings.actionKey,
    model: la.model,
    checked_at: la.collected_at,
  };
  const agreed = new Map<string, BExecutiveActionLabel>();
  const tagged = new Map<string, BExecutiveActionLabel>();
  for (const label of la.labels) {
    if (label.method !== 'two_pass') continue; // a document has no title basis
    const quote = label.quote.trim();
    if (quote === '' || quote.length > LABEL_QUOTE_MAX) continue;
    const confirmed =
      lb?.lines.some((line) => line.issue === label.issue && line.family === label.family) === true;
    const rubricVersion = findings.familyVersions.get(label.family);
    const familyKey = `${label.issue}|${label.family}`;
    if (confirmed && rubricVersion !== undefined) {
      if (!agreed.has(familyKey)) {
        agreed.set(
          familyKey,
          row({
            ...base,
            issue_id: label.issue,
            family_id: label.family,
            quote,
            quote_source: 'text',
            method: 'two_pass',
            rule_basis: null,
            rubric_version: rubricVersion,
          }),
        );
      }
      continue;
    }
    if (!tagged.has(label.issue)) {
      tagged.set(
        label.issue,
        row({
          ...base,
          issue_id: label.issue,
          family_id: null,
          quote,
          quote_source: 'text',
          method: 'tag_only',
          rule_basis: null,
          rubric_version: null,
        }),
      );
    }
  }
  const agreedIssues = new Set([...agreed.values()].map((label) => label.issue_id));
  // An issue the passes agreed on through a family is not tagged again without one.
  const tagOnly = [...tagged.values()].filter((label) => !agreedIssues.has(label.issue_id));
  return [...agreed.values(), ...tagOnly].sort((a, b) => byteOrder(a.source_key, b.source_key));
}

// --- the rule labels and the measure links -------------------------------------------------------

/**
 * The `rule` labels (DATA-records-executive-action-issues): each action of a kind the rule file
 * names gets one row per entry of that kind, `{ method: 'rule', issue, rule_basis: <entry id> }`,
 * with no quote, family or model; checked when the action was. Never made by a model.
 */
export function ruleLabels(
  actions: readonly BExecutiveAction[],
  ruleFile: ExecutiveActionIssuesFile | null,
): BExecutiveActionLabel[] {
  if (ruleFile === null) return [];
  const rows: BExecutiveActionLabel[] = [];
  for (const action of actions) {
    for (const entry of ruleFile) {
      if (entry.kind !== action.kind) continue;
      rows.push(
        row({
          action_key: action.key,
          issue_id: entry.issue,
          family_id: null,
          quote: null,
          quote_source: null,
          method: 'rule',
          rule_basis: entry.id,
          rubric_version: null,
          model: null,
          checked_at: action.checked_at,
        }),
      );
    }
  }
  return rows.sort((a, b) => byteOrder(a.source_key, b.source_key));
}

/**
 * The issues each bill or matter action reaches through its measure's labels (a signed or vetoed
 * bill, an override, a mayoral veto): the issue ids of the measure's labels that are shown on a
 * person's record (not `title_only`, not `withdrawn`), sorted. Keyed by action key, for every
 * action that names a measure; an action whose measure has no such label maps to an empty list.
 */
export function measureLinkedIssues(
  actions: readonly BExecutiveAction[],
  measureLabels: readonly Pick<BMeasureLabel, 'measure_key' | 'issue_id' | 'method' | 'status'>[],
): Map<string, readonly string[]> {
  const byMeasure = new Map<string, Set<string>>();
  for (const label of measureLabels) {
    if (label.method === 'title_only' || label.status === 'withdrawn') continue;
    const issues = byMeasure.get(label.measure_key) ?? new Set<string>();
    issues.add(label.issue_id);
    byMeasure.set(label.measure_key, issues);
  }
  const out = new Map<string, readonly string[]>();
  for (const action of actions) {
    if (action.measure_key === null) continue;
    out.set(action.key, [...(byMeasure.get(action.measure_key) ?? [])].sort(byteOrder));
  }
  return out;
}
