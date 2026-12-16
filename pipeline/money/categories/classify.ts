// PIPE-money-categories: the contributor classifier (D-946), the one interface every reading
// function calls. `openClassifier` loads the rule files and the whole cache into a lookup before a
// read; `classify` is a synchronous lookup per receipt that makes no request and no write and keeps
// only a category code; `finish` queues the eligible misses privately. A contributor's employer and
// occupation are read in memory and dropped on return (12b invariant 6): a text reaches the private
// queue only when, in the pass that read it, at least five distinct contributors used it (R2), and a
// contributor is known here only by a keyed hash whose salt is drawn per run and never written.
import { createHmac, randomBytes } from 'node:crypto';
import { DONOR_PROMPT_VERSION, DONOR_TEXT_MAX } from '@citizenrun/ai';
import type { DonorField } from '@citizenrun/ai';
import { SMALL_GROUP_MIN } from '@citizenrun/shared/funding';
import { z } from 'zod';
import { loadCategoryFiles } from '../../lib/data-files-categories.ts';
import type { CategoryFiles } from '../../lib/data-files-categories.ts';
import { encodeNdjsonGz, readNdjsonGz } from '../../lib/ndjson.ts';
import type { RunContext } from '../../lib/runner.ts';
import { categoryInputHash, isCachedCode, readCategoryCache } from './cache.ts';
import type { CategoryCache, CategoryCacheEntry } from './cache.ts';
import { employerKey, normaliseText, occupationKey } from './employer-key.ts';
import { categoryReviewKey, mergeIntoCategoryQueue } from './queue.ts';
import type { CategoryQueueEntry } from './queue.ts';
import { organisationRule, ruleCategory } from './rules.ts';
import type { OrganisationInput } from './rules.ts';

/**
 * What a reader passes for one receipt: an individual's employer and occupation, or an
 * organisation's filed name and the connected organisation its own filing names. `filed` carries
 * the organisation's filed FEC codes where the reader has them (R3); a reader without them leaves
 * it out.
 */
export type ContributorText =
  | {
      readonly kind: 'individual';
      readonly employer: string | null;
      readonly occupation: string | null;
    }
  | {
      readonly kind: 'organisation';
      readonly name: string;
      readonly connectedOrg: string | null;
      readonly filed?: OrganisationInput | null;
    };

/** A scheme code and how it was found; both null when nothing decides. */
export type CategoryResult = {
  readonly code: string | null;
  readonly method: 'rule' | 'model' | null;
};

/** A contributor's keyed hash of the normalised name and five-digit ZIP code; never written. */
export type ContributorHash = string & { readonly __brand: 'ContributorHash' };

/** Counts of one pass: rows and cents by method, and counts of texts. Never a text. */
export type ClassifierPassReport = {
  readonly pass: string;
  readonly rows: { readonly rule: number; readonly model: number; readonly none: number };
  readonly cents: { readonly rule: number; readonly model: number; readonly none: number };
  readonly texts: {
    /** Texts that passed the five rule (or organisation names) and were queued. */
    readonly queued: number;
    /** Of those, texts the queue did not hold before. */
    readonly added: number;
    /** Texts that missed the cache and stayed below five contributors: dropped. */
    readonly belowFive: number;
    /** Rows whose missed text came after the pass already held MAX_PASS_TEXTS texts. */
    readonly overflowRows: number;
    /** Rows whose text was longer than its field allows the model (never queued). */
    readonly tooLongRows: number;
  };
  /** Lines written to the private review sample. */
  readonly reviewSample: number;
};

export interface ContributorClassifier {
  /** Synchronous; the texts are dropped on return. `cents` is the receipt's amount, for the counts. */
  classify(
    text: ContributorText,
    contributor: ContributorHash | null,
    cents?: number,
  ): CategoryResult;
  /** Queues the eligible misses and writes the review sample; returns counts, never texts. */
  finish(): Promise<ClassifierPassReport>;
}

/** The lookup a classification runs against: the rule files and the cache of one run. */
export type ClassifierLookup = {
  readonly files: CategoryFiles;
  readonly cache: CategoryCache;
  readonly schemeVersion: string;
  readonly promptVersion: string;
};

/** The texts one pass holds in memory waiting for five contributors (PIPE-money-categories). */
export const MAX_PASS_TEXTS = 2_000_000;
/** The review sample of each kind (rule decisions, cache hits) per pass. */
export const REVIEW_SAMPLE_SIZE = 200;
/** The candidates each sampler keeps; enough that 200 of them reach five contributors. */
const REVIEW_CANDIDATES = 10_000;
/** Distinct texts whose input hash is remembered before the memo starts again. */
const HASH_MEMO_MAX = 1_000_000;
const SALT_BYTES = 32;
const PASS_ID = /^[A-Za-z0-9._:-]{1,80}$/;
const NOT_DIGIT = /\D/g;
const ZIP_DIGITS = 5;

const NONE: CategoryResult = Object.freeze({ code: null, method: null });
const RESULTS = new Map<string, CategoryResult>();

/** One frozen result per code and method, so a lookup allocates nothing. */
function resultFor(code: string, method: 'rule' | 'model'): CategoryResult {
  const key = `${method}:${code}`;
  let found = RESULTS.get(key);
  if (found === undefined) {
    found = Object.freeze({ code, method });
    RESULTS.set(key, found);
  }
  return found;
}

type Hasher = (field: DonorField, text: string) => string;

/** What a classification reports back to the classifier object; the pure lookup passes none. */
type Sink = {
  miss(field: DonorField, text: string, hash: string): void;
  hit(field: DonorField, text: string, hash: string, entry: CategoryCacheEntry): void;
  rule(employer: string | null, occupation: string | null, code: string, ruleId: string): void;
  tooLong(): void;
};

/** The text's lookup: a cached entry, or undefined on a miss (reported to the sink). */
function cached(
  field: DonorField,
  text: string,
  lookup: ClassifierLookup,
  hasher: Hasher,
  sink: Sink | null,
): CategoryCacheEntry | undefined {
  if (text.length > DONOR_TEXT_MAX[field]) {
    sink?.tooLong();
    return undefined;
  }
  const hash = hasher(field, text);
  const entry = lookup.cache.get(hash);
  if (entry === undefined) sink?.miss(field, text, hash);
  else sink?.hit(field, text, hash, entry);
  return entry;
}

/**
 * R6's order. An individual: the rules; then the cache for the employer key, then for the occupation
 * key (an employer result other than `none` wins). An organisation: its filed codes (R3); then a
 * cached proposal for its name, then for the connected organisation's name, returned with method
 * `model` for the draft to decide on.
 */
function decide(
  text: ContributorText,
  lookup: ClassifierLookup,
  hasher: Hasher,
  sink: Sink | null,
): CategoryResult {
  if (text.kind === 'organisation') {
    if (text.filed !== undefined && text.filed !== null) {
      const filed = organisationRule(text.filed);
      if (filed !== null) return resultFor(filed.code, 'rule');
    }
    let found = NONE;
    for (const name of [text.name, text.connectedOrg]) {
      if (name === null) continue;
      const key = normaliseText(name);
      if (key === '') continue;
      const entry = cached('organisation', key, lookup, hasher, sink);
      if (found === NONE && entry !== undefined && isCachedCode(entry)) {
        found = resultFor(entry.code, 'model');
      }
    }
    return found;
  }
  const { files } = lookup;
  const rule = ruleCategory({ employer: text.employer, occupation: text.occupation }, files);
  const employer = employerKey(text.employer, files);
  const occupation = occupationKey(text.occupation, files);
  if (rule !== null) {
    sink?.rule(employer, occupation, rule.code, rule.ruleId);
    return resultFor(rule.code, 'rule');
  }
  if (employer !== null) {
    const entry = cached('employer', employer, lookup, hasher, sink);
    if (entry !== undefined && isCachedCode(entry)) return resultFor(entry.code, 'model');
  }
  if (occupation !== null) {
    const entry = cached('occupation', occupation, lookup, hasher, sink);
    if (entry !== undefined && isCachedCode(entry)) return resultFor(entry.code, 'model');
  }
  return NONE;
}

/** The pure core of `classify`, for tests and for a reader that builds its own lookup. */
export function classifyWithLookup(
  text: ContributorText,
  lookup: ClassifierLookup,
): CategoryResult {
  return decide(
    text,
    lookup,
    (field, value) => categoryInputHash(lookup.schemeVersion, lookup.promptVersion, field, value),
    null,
  );
}

/** FNV-1a over a string, continuing from `state`; 32 bits. */
function fnv(text: string, state: number): number {
  let h = state;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

const FNV_OFFSET = 0x811c9dc5;
const FNV_OFFSET_2 = 0x01000193;
const LOW_21 = 0x1fffff;
const TWO_21 = 0x200000;

/** A 53-bit seeded priority of up to two strings: the sample order of a pass. */
function priority(seed: readonly [number, number], a: string, b: string): number {
  const high = fnv(b, fnv('\u0000', fnv(a, seed[0])));
  const low = fnv(b, fnv('\u0000', fnv(a, seed[1])));
  return high * TWO_21 + (low & LOW_21);
}

/** One line of the private review sample. */
export const ReviewLineSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    pass: z.string().regex(PASS_ID),
    kind: z.literal('rule'),
    rule_id: z.string().min(1).max(120),
    code: z.string().min(1).max(40),
    employer: z.string().max(400).nullable(),
    occupation: z.string().max(400).nullable(),
  }),
  z.strictObject({
    pass: z.string().regex(PASS_ID),
    kind: z.literal('cache'),
    field: z.enum(['employer', 'occupation', 'organisation']),
    text: z.string().min(1).max(200),
    code: z.string().min(1).max(40),
    quote_start: z.int().min(0).nullable(),
    quote_end: z.int().min(0).nullable(),
  }),
]);
export type ReviewLine = z.infer<typeof ReviewLineSchema>;

type Candidate = {
  readonly prio: number;
  /** The two strings the priority was made of, to tell a collision from the same text. */
  readonly a: string;
  readonly b: string;
  readonly line: ReviewLine;
  /** Distinct contributors seen, capped at SMALL_GROUP_MIN; null once the text is eligible. */
  contributors: Set<string> | null;
};

/**
 * A seeded bottom-k sample: the candidates with the lowest priorities. The threshold only falls,
 * so a candidate kept at the end was kept from its first row and its contributor count is whole.
 */
class Sampler {
  readonly #k: number;
  readonly #heap: Candidate[] = [];
  readonly #byPrio = new Map<number, Candidate>();

  constructor(k: number) {
    this.#k = k;
  }

  find(prio: number, a: string, b: string): Candidate | null | undefined {
    const found = this.#byPrio.get(prio);
    if (found === undefined) return undefined;
    return found.a === a && found.b === b ? found : null;
  }

  admits(prio: number): boolean {
    const top = this.#heap[0];
    return this.#heap.length < this.#k || (top !== undefined && prio < top.prio);
  }

  add(candidate: Candidate): void {
    if (this.#heap.length >= this.#k) {
      const evicted = this.#pop();
      if (evicted !== undefined) this.#byPrio.delete(evicted.prio);
    }
    this.#heap.push(candidate);
    this.#up(this.#heap.length - 1);
    this.#byPrio.set(candidate.prio, candidate);
  }

  /** The eligible candidates in priority order, at most `n`. */
  eligible(n: number): ReviewLine[] {
    return [...this.#heap]
      .filter((candidate) => candidate.contributors === null)
      .sort((x, y) => x.prio - y.prio)
      .slice(0, n)
      .map((candidate) => candidate.line);
  }

  clear(): void {
    this.#heap.length = 0;
    this.#byPrio.clear();
  }

  #pop(): Candidate | undefined {
    const heap = this.#heap;
    const top = heap[0];
    const last = heap.pop();
    if (top === undefined || last === undefined || heap.length === 0) return top;
    heap[0] = last;
    let i = 0;
    for (;;) {
      const l = 2 * i + 1;
      const r = l + 1;
      let largest = i;
      if ((heap[l]?.prio ?? -1) > (heap[largest]?.prio ?? -1)) largest = l;
      if ((heap[r]?.prio ?? -1) > (heap[largest]?.prio ?? -1)) largest = r;
      if (largest === i) return top;
      this.#swap(i, largest);
      i = largest;
    }
  }

  #up(index: number): void {
    let i = index;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if ((this.#heap[parent]?.prio ?? 0) >= (this.#heap[i]?.prio ?? 0)) return;
      this.#swap(i, parent);
      i = parent;
    }
  }

  #swap(i: number, j: number): void {
    const a = this.#heap[i];
    const b = this.#heap[j];
    if (a === undefined || b === undefined) return;
    this.#heap[i] = b;
    this.#heap[j] = a;
  }
}

/** Adds a contributor to a capped set; null (eligible) once it holds SMALL_GROUP_MIN. */
function counted(set: Set<string> | null, contributor: string | null): Set<string> | null {
  if (set === null || contributor === null) return set;
  set.add(contributor);
  return set.size >= SMALL_GROUP_MIN ? null : set;
}

type Pending = {
  readonly field: DonorField;
  readonly text: string;
  cents: number;
  contributors: Set<string> | null;
};

type Method = 'rule' | 'model' | 'none';

class Classifier implements ContributorClassifier, Sink {
  readonly #ctx: RunContext;
  readonly #pass: string;
  readonly #lookup: ClassifierLookup;
  readonly #salt: Buffer;
  readonly #maxTexts: number;
  readonly #seed: readonly [number, number];
  readonly #pending = new Map<string, Pending>();
  readonly #memo = new Map<string, string>();
  readonly #rules = new Sampler(REVIEW_CANDIDATES);
  readonly #hits = new Sampler(REVIEW_CANDIDATES);
  readonly #hasher: Hasher;
  readonly #rows = { rule: 0, model: 0, none: 0 };
  readonly #cents = { rule: 0, model: 0, none: 0 };
  #overflowRows = 0;
  #tooLongRows = 0;
  #contributor: string | null = null;
  #rowCents = 0;
  #finished = false;

  constructor(
    ctx: RunContext,
    pass: string,
    lookup: ClassifierLookup,
    salt: Buffer,
    maxTexts: number,
  ) {
    this.#ctx = ctx;
    this.#maxTexts = maxTexts;
    this.#pass = pass;
    this.#lookup = lookup;
    this.#salt = salt;
    this.#seed = [fnv(pass, fnv(ctx.runId, FNV_OFFSET)), fnv(pass, fnv(ctx.runId, FNV_OFFSET_2))];
    this.#hasher = (field, text) => this.#hash(field, text);
  }

  hash(name: string, zip: string | null): ContributorHash {
    this.#open();
    const zip5 = zip === null ? '' : zip.replace(NOT_DIGIT, '').slice(0, ZIP_DIGITS);
    const digest = createHmac('sha256', this.#salt)
      .update(`${normaliseText(name)}|${zip5}`, 'utf8')
      .digest('hex');
    return digest as ContributorHash; // a brand: the compiler cannot know a digest is a contributor hash
  }

  classify(text: ContributorText, contributor: ContributorHash | null, cents = 0): CategoryResult {
    this.#open();
    this.#contributor = contributor;
    this.#rowCents = Number.isSafeInteger(cents) && cents > 0 ? cents : 0;
    const result = decide(text, this.#lookup, this.#hasher, this);
    const method: Method = result.method ?? 'none';
    this.#rows[method] += 1;
    this.#cents[method] += this.#rowCents;
    this.#contributor = null;
    return result;
  }

  miss(field: DonorField, text: string, hash: string): void {
    let pending = this.#pending.get(hash);
    if (pending === undefined) {
      if (this.#pending.size >= this.#maxTexts) {
        this.#overflowRows += 1;
        return;
      }
      // Organisation names need no count (R2 covers individuals' texts).
      pending = {
        field,
        text,
        cents: 0,
        contributors: field === 'organisation' ? null : new Set(),
      };
      this.#pending.set(hash, pending);
    }
    pending.cents += this.#rowCents;
    pending.contributors = counted(pending.contributors, this.#contributor);
  }

  hit(field: DonorField, text: string, hash: string, entry: CategoryCacheEntry): void {
    const prio = priority(this.#seed, hash, '');
    let candidate = this.#hits.find(prio, hash, '');
    if (candidate === null) return;
    if (candidate === undefined) {
      if (!this.#hits.admits(prio)) return;
      candidate = {
        prio,
        a: hash,
        b: '',
        line: {
          pass: this.#pass,
          kind: 'cache',
          field,
          text,
          code: entry.code,
          quote_start: entry.quote_start,
          quote_end: entry.quote_end,
        },
        contributors: field === 'organisation' ? null : new Set(),
      };
      this.#hits.add(candidate);
    }
    candidate.contributors = counted(candidate.contributors, this.#contributor);
  }

  rule(employer: string | null, occupation: string | null, code: string, ruleId: string): void {
    const a = employer ?? '';
    const b = occupation ?? '';
    const prio = priority(this.#seed, a, b);
    let candidate = this.#rules.find(prio, a, b);
    if (candidate === null) return;
    if (candidate === undefined) {
      if (!this.#rules.admits(prio)) return;
      candidate = {
        prio,
        a,
        b,
        line: { pass: this.#pass, kind: 'rule', rule_id: ruleId, code, employer, occupation },
        contributors: new Set(),
      };
      this.#rules.add(candidate);
    }
    candidate.contributors = counted(candidate.contributors, this.#contributor);
  }

  tooLong(): void {
    this.#tooLongRows += 1;
  }

  async finish(): Promise<ClassifierPassReport> {
    this.#open();
    this.#finished = true;
    this.#salt.fill(0);
    const { bucket, log } = this.#ctx;
    const additions: CategoryQueueEntry[] = [];
    let belowFive = 0;
    for (const [hash, pending] of this.#pending) {
      if (pending.contributors !== null) {
        belowFive += 1;
        continue;
      }
      additions.push({
        hash,
        field: pending.field,
        text: pending.text,
        cents: pending.cents,
        scheme_version: this.#lookup.schemeVersion,
        prompt_version: this.#lookup.promptVersion,
        attempt: 1,
        batch_id: null,
        enqueued_on: this.#ctx.today,
      });
    }
    this.#pending.clear();
    this.#memo.clear();
    const added = await mergeIntoCategoryQueue(bucket, additions);
    const sample = [
      ...this.#rules.eligible(REVIEW_SAMPLE_SIZE),
      ...this.#hits.eligible(REVIEW_SAMPLE_SIZE),
    ];
    this.#rules.clear();
    this.#hits.clear();
    if (sample.length > 0) await appendReviewSample(this.#ctx, sample);
    const report: ClassifierPassReport = {
      pass: this.#pass,
      rows: { ...this.#rows },
      cents: { ...this.#cents },
      texts: {
        queued: additions.length,
        added,
        belowFive,
        overflowRows: this.#overflowRows,
        tooLongRows: this.#tooLongRows,
      },
      reviewSample: sample.length,
    };
    log.info('categories.pass_done', {
      pass: report.pass,
      rows: report.rows,
      cents: report.cents,
      texts: report.texts,
      reviewSample: report.reviewSample,
    });
    return report;
  }

  #hash(field: DonorField, text: string): string {
    const key = `${field}\u0000${text}`;
    let hash = this.#memo.get(key);
    if (hash === undefined) {
      hash = categoryInputHash(this.#lookup.schemeVersion, this.#lookup.promptVersion, field, text);
      if (this.#memo.size >= HASH_MEMO_MAX) this.#memo.clear();
      this.#memo.set(key, hash);
    }
    return hash;
  }

  #open(): void {
    if (this.#finished) throw new Error('the classifier pass has finished');
  }
}

/** Appends a pass's sample to the run's private review file. */
async function appendReviewSample(ctx: RunContext, lines: readonly ReviewLine[]): Promise<void> {
  const key = categoryReviewKey(ctx.runId);
  const existing: ReviewLine[] = [];
  const found = await ctx.bucket.getStream(key);
  if (found !== null) {
    for await (const line of readNdjsonGz(found.body, ReviewLineSchema)) existing.push(line);
  }
  const rows = [...existing, ...lines].map((line) => ReviewLineSchema.parse(line));
  await ctx.bucket.putBytes(key, encodeNdjsonGz(rows), 'application/gzip');
}

export type OpenClassifierOptions = {
  /** The four donor category files; read from the data folder when absent. */
  readonly files?: CategoryFiles;
  /** The salt's random source; `crypto.randomBytes` when absent. */
  readonly randomBytes?: (size: number) => Buffer;
  /** The texts the pass holds waiting for five contributors; MAX_PASS_TEXTS when absent. */
  readonly maxTexts?: number;
};

/**
 * Opens one pass: loads the rule files and the whole cache into a lookup, and draws the pass's
 * salt (32 random bytes held only in the returned object). Call once before a read, `classify` per
 * receipt inside the reading function, `finish` once after it.
 */
export async function openClassifier(
  ctx: RunContext,
  pass: { readonly id: string },
  opts: OpenClassifierOptions = {},
): Promise<ContributorClassifier & { hash(name: string, zip: string | null): ContributorHash }> {
  if (!PASS_ID.test(pass.id)) throw new RangeError('not a pass id');
  const files = opts.files ?? (await loadCategoryFiles());
  const cache = await readCategoryCache(ctx.bucket);
  const salt = (opts.randomBytes ?? randomBytes)(SALT_BYTES);
  return new Classifier(
    ctx,
    pass.id,
    {
      files,
      cache,
      schemeVersion: files.scheme.scheme_version,
      promptVersion: DONOR_PROMPT_VERSION,
    },
    salt,
    opts.maxTexts ?? MAX_PASS_TEXTS,
  );
}
