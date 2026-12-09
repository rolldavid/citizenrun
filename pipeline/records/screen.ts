// PIPE-issue-screen: for state bodies with the screen on, keyword rules first, then the model screen
// for what the rules did not flag, then the union and its measurement. A keyword hit only queues a
// measure and is never agreement with the model's tag; the screen's issues never reach pass A.
import { createHash } from 'node:crypto';
import {
  SCREEN_EXCERPT_CHARS,
  SCREEN_ITEMS_MAX,
  screenUserText,
  toScreenItemInput,
} from '@citizenrun/ai';
import type { ScreenItemInput } from '@citizenrun/ai';
import type { RecordsBodyEntry, ScreenKeywordsFile } from '../lib/data-files-records.ts';
import type { LabelFindingsFile } from './label-collect.ts';
import type { ScreenBlock } from './label-queue.ts';

export type ScreenMeasure = {
  readonly measureKey: string;
  readonly body: string;
  readonly identifier: string;
  readonly title: string;
  readonly subjects: readonly string[];
  readonly abstract: string | null;
  readonly text: string | null;
  readonly lastVoteOn: string | null;
};

/** The `S` findings the model flags are read from. */
export type ScreenFindings = Pick<LabelFindingsFile, 'status' | 'items'>;

export type ScreenUnionValue = 'keyword' | 'model' | 'both' | 'dropped';

/** The screen runs for a state body whose `screen` is on, and for no other body. */
export function screenApplies(entry: RecordsBodyEntry): boolean {
  return entry.tier === 'state' && entry.screen === 'on';
}

type CompiledIssue = {
  readonly issue: string;
  readonly keywords: readonly RegExp[];
  readonly negatives: readonly RegExp[];
};

function compile(file: ScreenKeywordsFile): readonly CompiledIssue[] {
  return file.map((row) => ({
    issue: row.issue,
    keywords: row.keywords.map((pattern) => new RegExp(pattern, 'iu')),
    negatives: row.negatives.map((pattern) => new RegExp(pattern, 'iu')),
  }));
}

/** The fields the keyword rules read: the title, each subject tag and the abstract. */
function fieldsOf(measure: ScreenMeasure): readonly string[] {
  return [
    measure.title,
    ...measure.subjects,
    ...(measure.abstract === null ? [] : [measure.abstract]),
  ];
}

/**
 * Step 1: an issue's keyword patterns over the title, subject tags and abstract; a hit is
 * cancelled when one of the same issue's negative patterns matches any of them. A measure with no
 * remaining hit goes to the model, in input order.
 */
export function keywordScreen(
  measures: readonly ScreenMeasure[],
  file: ScreenKeywordsFile,
): { flagged: ReadonlyMap<string, readonly string[]>; toModel: readonly string[] } {
  const issues = compile(file);
  const flagged = new Map<string, readonly string[]>();
  const toModel: string[] = [];
  for (const measure of measures) {
    const fields = fieldsOf(measure);
    const matches = (pattern: RegExp) => fields.some((field) => pattern.test(field));
    const hits = issues
      .filter((rule) => rule.keywords.some(matches) && !rule.negatives.some(matches))
      .map((rule) => rule.issue);
    if (hits.length > 0) {
      flagged.set(measure.measureKey, hits);
    } else {
      toModel.push(measure.measureKey);
    }
  }
  return { flagged, toModel };
}

function excerptOf(measure: ScreenMeasure): string {
  const source =
    measure.abstract !== null && measure.abstract !== '' ? measure.abstract : (measure.text ?? '');
  return source.slice(0, SCREEN_EXCERPT_CHARS);
}

/** An item's fields cut to the screen input's limits; nothing else of the measure is copied. */
function itemOf(measure: ScreenMeasure, n: number): ScreenItemInput {
  const title = measure.title === '' ? measure.identifier : measure.title;
  return toScreenItemInput(
    {
      body: measure.body,
      identifier: measure.identifier.slice(0, 60),
      title: title.slice(0, 2000),
      subjects: measure.subjects.slice(0, 50).map((subject) => subject.slice(0, 200)),
      excerpt: excerptOf(measure),
    },
    n,
  );
}

function newest(dates: readonly (string | null)[]): string | null {
  let out: string | null = null;
  for (const date of dates) {
    if (date !== null && (out === null || date > out)) out = date;
  }
  return out;
}

/**
 * Step 2: the measures to the model in input order, 25 to a block and one body to a block; the
 * block text is screenUserText of its items, NFC, and its UTF-8 SHA-256 is the entry's hash.
 */
export function screenBlocks(measures: readonly ScreenMeasure[]): ScreenBlock[] {
  const chunks: ScreenMeasure[][] = [];
  for (const measure of measures) {
    const last = chunks.at(-1);
    if (last !== undefined && last.length < SCREEN_ITEMS_MAX && last[0]?.body === measure.body) {
      last.push(measure);
    } else {
      chunks.push([measure]);
    }
  }
  return chunks.map((chunk) => {
    const text = screenUserText(chunk.map((measure, i) => itemOf(measure, i + 1))).normalize('NFC');
    return {
      body: chunk[0]?.body ?? '',
      text,
      sha256: createHash('sha256').update(text, 'utf8').digest('hex'),
      items: chunk.map((measure) => measure.measureKey),
      lastVoteOn: newest(chunk.map((measure) => measure.lastVoteOn)),
    };
  });
}

/** The model's flags: each answered `n` with at least one issue, as the measure key at n - 1. */
export function modelFlags(
  findings: ScreenFindings,
  items: readonly string[],
): ReadonlyMap<string, readonly string[]> {
  const out = new Map<string, readonly string[]>();
  if (findings.status !== 'ok') return out;
  for (const answer of findings.items) {
    const key = items[answer.n - 1];
    if (key !== undefined && answer.issues.length > 0) out.set(key, [...answer.issues]);
  }
  return out;
}

/** Step 3: flagged by either goes on to the label queue; flagged by neither is dropped. */
export function screenUnion(
  keyword: ReadonlyMap<string, readonly string[]>,
  model: ReadonlyMap<string, readonly string[]>,
  measureKeys: readonly string[],
): ReadonlyMap<string, ScreenUnionValue> {
  const out = new Map<string, ScreenUnionValue>();
  for (const key of measureKeys) {
    const byKeyword = (keyword.get(key)?.length ?? 0) > 0;
    const byModel = (model.get(key)?.length ?? 0) > 0;
    out.set(
      key,
      byKeyword && byModel ? 'both' : byKeyword ? 'keyword' : byModel ? 'model' : 'dropped',
    );
  }
  return out;
}

/** Step 4: measures in, keyword hits, model additions and measures dropped, per state and run. */
export function screenMeasurement(union: ReadonlyMap<string, ScreenUnionValue>): {
  measures_in: number;
  keyword_hits: number;
  model_additions: number;
  dropped: number;
} {
  const values = [...union.values()];
  return {
    measures_in: values.length,
    keyword_hits: values.filter((v) => v === 'keyword' || v === 'both').length,
    model_additions: values.filter((v) => v === 'model').length,
    dropped: values.filter((v) => v === 'dropped').length,
  };
}
