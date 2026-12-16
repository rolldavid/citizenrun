// PIPE-money-categories: the collect step of the `donor_category` call kind (D-946). Each answer is
// parsed with the kind's parser and each item's quote grounded against the text that was sent,
// read back from the private queue (12b 5.4): a grounded code enters the cache with the quote's
// offsets into the normalised text, an ungrounded one as `ungrounded`, a `none` as `none`. A
// refusal, a truncation or an invalid answer caches nothing and leaves the text queued at attempt
// 2; a second failure drops it. Nothing here logs or writes a text outside the private queue.
import { AI_MODEL, costMicroUsd, parseDonorCategoryResult } from '@citizenrun/ai';
import type { AiUsage, DonorCategoryItem, DonorSchemeCategory } from '@citizenrun/ai';
import type { BatchResultLine } from '../../extract/batch-files.ts';
import type { DonorManifest, DonorManifestItem } from '../../extract/manifest.ts';
import type { CategoryFiles } from '../../lib/data-files-categories.ts';
import type { RunContext } from '../../lib/runner.ts';
import { CACHE_NONE, CACHE_UNGROUNDED, addToCategoryCache } from './cache.ts';
import type { CategoryCacheEntry } from './cache.ts';
import { normaliseText } from './employer-key.ts';
import { donorSchemeOf, readCategoryQueue, writeCategoryQueue } from './queue.ts';
import type { CategoryQueueEntry } from './queue.ts';

/** The shortest grounded quote, in characters of its normalised form (12b 5.4). */
export const MIN_QUOTE_CHARS = 3;
/** A grounded quote holds a word of at least this many letters outside the stop words. */
export const MIN_WORD_LETTERS = 3;

const LETTER = /\p{L}/gu;

function letters(word: string): number {
  return word.match(LETTER)?.length ?? 0;
}

/**
 * The quote's offsets into the normalised text when it grounds (12b 5.4): its normalised form is at
 * least three characters long, holds one word of three or more letters outside the stop words, and
 * is a substring of the normalised text of the item. Null otherwise.
 */
export function groundDonorQuote(
  quote: string,
  text: string,
  stopWords: ReadonlySet<string>,
): { readonly start: number; readonly end: number } | null {
  const q = normaliseText(quote);
  if (q.length < MIN_QUOTE_CHARS) return null;
  if (!q.split(' ').some((word) => letters(word) >= MIN_WORD_LETTERS && !stopWords.has(word))) {
    return null;
  }
  const start = normaliseText(text).indexOf(q);
  return start === -1 ? null : { start, end: start + q.length };
}

export type DonorCollectReport = {
  readonly requests: number;
  readonly grounded: number;
  readonly ungrounded: number;
  readonly none: number;
  /** Texts back in the queue: an errored, expired or cancelled request, or a first failure. */
  readonly requeued: number;
  /** Texts dropped after a second refusal, truncation or invalid answer. */
  readonly dropped: number;
  /** Texts whose request was asked under a scheme or prompt version that is no longer current. */
  readonly stale: number;
  /** Items whose text was no longer in the queue, so nothing could ground. */
  readonly textMissing: number;
  readonly cacheSize: number | null;
};

const ZERO_USAGE: AiUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheWrite5mTokens: 0,
  cacheWrite1hTokens: 0,
  cacheReadTokens: 0,
};

/**
 * One collect run's donor items: `item` per manifest item returns the cost to settle on `donors`,
 * and `finish` writes the cache and the queue once.
 */
export class DonorCollector {
  readonly #ctx: RunContext;
  readonly #scheme: readonly DonorSchemeCategory[];
  readonly #schemeVersion: string;
  readonly #stopWords: ReadonlySet<string>;
  readonly #queue: Map<string, CategoryQueueEntry>;
  readonly #cache: CategoryCacheEntry[] = [];
  #queueChanged = false;
  #requests = 0;
  #grounded = 0;
  #ungrounded = 0;
  #none = 0;
  #requeued = 0;
  #dropped = 0;
  #stale = 0;
  #textMissing = 0;

  private constructor(ctx: RunContext, files: CategoryFiles, queue: readonly CategoryQueueEntry[]) {
    this.#ctx = ctx;
    this.#scheme = donorSchemeOf(files);
    this.#schemeVersion = files.scheme.scheme_version;
    this.#stopWords = new Set(files.rules.stop_words);
    this.#queue = new Map(queue.map((entry) => [entry.hash, entry]));
  }

  static async open(ctx: RunContext, files: CategoryFiles): Promise<DonorCollector> {
    return new DonorCollector(ctx, files, await readCategoryQueue(ctx.bucket));
  }

  /** Grounds one request's answer; returns the cost to settle (0 for a request with no answer). */
  item(
    manifest: DonorManifest,
    item: DonorManifestItem,
    result: BatchResultLine | undefined,
  ): { readonly microUsd: number; readonly usage: AiUsage } {
    this.#requests += 1;
    if (result === undefined || result.type !== 'succeeded') {
      // errored, cancelled, expired or absent: settled at 0 and waiting again at the same attempt.
      for (const text of item.texts) this.#release(text.hash);
      return { microUsd: 0, usage: ZERO_USAGE };
    }
    const outcome = result.outcome;
    const settle = {
      microUsd: costMicroUsd(AI_MODEL, 'batch', outcome.usage),
      usage: outcome.usage,
    };
    // The manifest schema admits only the current prompt version; a scheme change is checked here.
    if (manifest.scheme_version !== this.#schemeVersion) {
      for (const text of item.texts) this.#remove(text.hash);
      this.#stale += item.texts.length;
      return settle;
    }
    const items: DonorCategoryItem[] = item.texts.map((text) => ({
      n: text.n,
      field: text.field,
      text: this.#queue.get(text.hash)?.text ?? '',
    }));
    const parsed = parseDonorCategoryResult(outcome, { items }, this.#scheme);
    if (parsed.kind !== 'items') {
      for (const text of item.texts) this.#failed(text.hash);
      return settle;
    }
    const answers = new Map(parsed.items.map((answer) => [answer.n, answer]));
    for (const text of item.texts) {
      const entry = this.#queue.get(text.hash);
      if (entry === undefined) {
        this.#textMissing += 1;
        continue;
      }
      const answer = answers.get(text.n);
      if (answer === undefined) {
        this.#failed(text.hash);
        continue;
      }
      let code: string = CACHE_NONE;
      let quote: { readonly start: number; readonly end: number } | null = null;
      if (answer.code === CACHE_NONE) {
        this.#none += 1;
      } else {
        quote = groundDonorQuote(answer.quote, entry.text, this.#stopWords);
        if (quote === null) {
          code = CACHE_UNGROUNDED;
          this.#ungrounded += 1;
        } else {
          code = answer.code;
          this.#grounded += 1;
        }
      }
      this.#cache.push({
        hash: text.hash,
        field: text.field,
        code,
        quote_start: quote?.start ?? null,
        quote_end: quote?.end ?? null,
        model: manifest.model,
        scheme_version: manifest.scheme_version,
        prompt_version: manifest.prompt_version,
        decided_on: this.#ctx.today,
      });
      this.#remove(text.hash);
    }
    return settle;
  }

  /** Writes the cache, then the queue, each once; returns the counts. */
  async finish(): Promise<DonorCollectReport> {
    const { bucket, log } = this.#ctx;
    const cacheSize = await addToCategoryCache(bucket, this.#cache);
    if (this.#queueChanged) await writeCategoryQueue(bucket, this.#queue.values());
    const report: DonorCollectReport = {
      requests: this.#requests,
      grounded: this.#grounded,
      ungrounded: this.#ungrounded,
      none: this.#none,
      requeued: this.#requeued,
      dropped: this.#dropped,
      stale: this.#stale,
      textMissing: this.#textMissing,
      cacheSize: this.#cache.length > 0 ? cacheSize : null,
    };
    log.info('donor_collect.done', report);
    return report;
  }

  /** The text waits again at the same attempt. */
  #release(hash: string): void {
    const entry = this.#queue.get(hash);
    if (entry === undefined) {
      this.#textMissing += 1;
      return;
    }
    this.#queue.set(hash, { ...entry, batch_id: null });
    this.#queueChanged = true;
    this.#requeued += 1;
  }

  /** A first failure waits again at attempt 2; a second drops the text. */
  #failed(hash: string): void {
    const entry = this.#queue.get(hash);
    if (entry === undefined) {
      this.#textMissing += 1;
      return;
    }
    if (entry.attempt === 2) {
      this.#remove(hash);
      this.#dropped += 1;
      return;
    }
    this.#queue.set(hash, { ...entry, attempt: 2, batch_id: null });
    this.#queueChanged = true;
    this.#requeued += 1;
  }

  #remove(hash: string): void {
    if (this.#queue.delete(hash)) this.#queueChanged = true;
  }
}
